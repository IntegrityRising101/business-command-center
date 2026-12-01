-- Issue #87: fail-closed proposal gate for the first task-assignment action.
-- Review-branch draft only. Do not apply to production until the Edge Function
-- and proposal-submission path are implemented and security-reviewed.
--
-- This migration deliberately does NOT widen activity_audit.entity_type:
-- its live CHECK permits only task and daily_log. Proposal events use a
-- separate owner-scoped, append-only bot_proposal_audit table.
--
-- The existing task audit and task approval triggers are preserved. The
-- executor changes tasks.assigned_to and tasks.updated_at only.

begin;

create table if not exists public.bridge_config (
  id boolean primary key default true check (id),
  global_safe_mode boolean not null default true,
  safe_mode_reason text not null default 'Fail-closed until Issue #87 security tests pass',
  default_proposal_ttl_hours integer not null default 24
    check (default_proposal_ttl_hours between 24 and 72),
  max_handoffs_per_trace integer not null default 4
    check (max_handoffs_per_trace between 1 and 4),
  max_retries integer not null default 2
    check (max_retries between 0 and 2),
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);

insert into public.bridge_config (id, global_safe_mode)
values (true, true)
on conflict (id) do nothing;

alter table public.bridge_config enable row level security;
revoke all on public.bridge_config from anon, authenticated;
grant select on public.bridge_config to authenticated;
grant all on public.bridge_config to service_role;

drop policy if exists "Authenticated users can read bridge_config"
  on public.bridge_config;
create policy "Authenticated users can read bridge_config"
  on public.bridge_config for select to authenticated
  using (true);

create table if not exists public.bot_proposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid not null references public.tasks(id) on delete cascade,
  bot_name text not null,
  action_type text not null default 'assign_task'
    check (action_type = 'assign_task'),
  proposed_payload jsonb not null
    check (jsonb_typeof(proposed_payload) = 'object'),
  target_snapshot jsonb not null
    check (jsonb_typeof(target_snapshot) = 'object'),
  status text not null default 'awaiting_approval'
    check (status in (
      'awaiting_approval', 'executing', 'completed', 'rejected',
      'expired', 'stale_invalidated', 'failed'
    )),
  expires_at timestamptz not null,
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  decision_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bot_proposals_bot_name_check check (bot_name in (
    'Boss Bot','Tasky','Deadline Bot','Doc Bot','Scout','Brainy','Maily',
    'Cheer Bot','Program Manager Bot','Build Secretary','Secretary Bot',
    'Security & Policy Monitor'
  ))
);

create index if not exists bot_proposals_owner_status_created_idx
  on public.bot_proposals (user_id, status, created_at desc);
create index if not exists bot_proposals_task_created_idx
  on public.bot_proposals (task_id, created_at desc);

alter table public.bot_proposals enable row level security;
revoke all on public.bot_proposals from anon, authenticated;
grant select on public.bot_proposals to authenticated;
grant all on public.bot_proposals to service_role;

drop policy if exists "Owners can view their bot proposals"
  on public.bot_proposals;
create policy "Owners can view their bot proposals"
  on public.bot_proposals for select to authenticated
  using (auth.uid() = user_id);

create table if not exists public.bot_proposal_audit (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references public.bot_proposals(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null check (action in (
    'proposal_rejected', 'proposal_expired', 'proposal_stale_invalidated',
    'proposal_execution_blocked_safe_mode', 'proposal_executed'
  )),
  details jsonb not null default '{}'::jsonb
    check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default now()
);

create index if not exists bot_proposal_audit_owner_created_idx
  on public.bot_proposal_audit (user_id, created_at desc);

alter table public.bot_proposal_audit enable row level security;
revoke all on public.bot_proposal_audit from anon, authenticated;
grant select on public.bot_proposal_audit to authenticated;
revoke all on public.bot_proposal_audit from service_role;

drop policy if exists "Owners can view their proposal audit"
  on public.bot_proposal_audit;
create policy "Owners can view their proposal audit"
  on public.bot_proposal_audit for select to authenticated
  using (auth.uid() = user_id);

alter table public.bot_jobs
  add column if not exists proposal_id uuid
  references public.bot_proposals(id) on delete set null;

create unique index if not exists bot_jobs_one_job_per_proposal_uidx
  on public.bot_jobs (proposal_id)
  where proposal_id is not null;

-- Explicitly retain the existing owner-scoped idempotency index and add no
-- competing uniqueness rule for workspace_review jobs.
create or replace function public.execute_task_assignment_proposal(
  p_proposal_id uuid,
  p_user_id uuid,
  p_decision text,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_cfg public.bridge_config%rowtype;
  v_proposal public.bot_proposals%rowtype;
  v_task public.tasks%rowtype;
  v_job public.bot_jobs%rowtype;
  v_current_snapshot jsonb;
  v_reason text;
begin
  if p_proposal_id is null or p_user_id is null
     or p_decision is null
     or p_decision not in ('approve', 'reject') then
    raise exception 'Invalid proposal decision request';
  end if;

  select * into v_proposal
    from public.bot_proposals
   where id = p_proposal_id and user_id = p_user_id
   for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;

  if v_proposal.status <> 'awaiting_approval' then
    return jsonb_build_object(
      'ok', false, 'code', 'not_pending', 'status', v_proposal.status
    );
  end if;

  v_reason := left(coalesce(p_reason, ''), 1000);

  if p_decision = 'reject' then
    update public.bot_proposals
       set status = 'rejected',
           decided_by = p_user_id,
           decided_at = pg_catalog.now(),
           decision_reason = v_reason,
           updated_at = pg_catalog.now()
     where id = v_proposal.id;

    insert into public.bot_proposal_audit
      (proposal_id, user_id, action, details)
    values
      (v_proposal.id, p_user_id, 'proposal_rejected',
       jsonb_build_object('reason', v_reason));

    return jsonb_build_object('ok', true, 'code', 'rejected');
  end if;

  -- Expiry is a committed state transition, not an exception/rollback.
  if v_proposal.expires_at <= pg_catalog.now() then
    update public.bot_proposals
       set status = 'expired', updated_at = pg_catalog.now()
     where id = v_proposal.id;

    insert into public.bot_proposal_audit
      (proposal_id, user_id, action, details)
    values
      (v_proposal.id, p_user_id, 'proposal_expired',
       jsonb_build_object('expires_at', v_proposal.expires_at));

    return jsonb_build_object('ok', false, 'code', 'expired');
  end if;

  select * into v_task
    from public.tasks
   where id = v_proposal.task_id
     and user_id = p_user_id
   for update;

  if not found then
    update public.bot_proposals
       set status = 'stale_invalidated', updated_at = pg_catalog.now()
     where id = v_proposal.id;

    insert into public.bot_proposal_audit
      (proposal_id, user_id, action, details)
    values
      (v_proposal.id, p_user_id, 'proposal_stale_invalidated',
       jsonb_build_object('reason', 'task_missing_or_not_owned'));

    return jsonb_build_object('ok', false, 'code', 'stale_invalidated');
  end if;

  v_current_snapshot := jsonb_build_object(
    'id', v_task.id,
    'user_id', v_task.user_id,
    'title', v_task.title,
    'status', v_task.status,
    'assigned_to', v_task.assigned_to,
    'approval_required', v_task.approval_required,
    'approval_status', v_task.approval_status,
    'owner_approved_by', v_task.owner_approved_by,
    'owner_approved_at', v_task.owner_approved_at
  );

  if v_current_snapshot is distinct from v_proposal.target_snapshot
     or v_task.status = 'Done'
     or v_task.assigned_to is not null then
    update public.bot_proposals
       set status = 'stale_invalidated', updated_at = pg_catalog.now()
     where id = v_proposal.id;

    insert into public.bot_proposal_audit
      (proposal_id, user_id, action, details)
    values
      (v_proposal.id, p_user_id, 'proposal_stale_invalidated',
       jsonb_build_object('reason', 'target_changed_or_no_longer_eligible'));

    return jsonb_build_object('ok', false, 'code', 'stale_invalidated');
  end if;

  if coalesce(v_task.approval_required, false)
     and (v_task.approval_status is distinct from 'approved'
       or v_task.owner_approved_by is distinct from p_user_id
       or v_task.owner_approved_at is null) then
    return jsonb_build_object('ok', false, 'code', 'task_owner_approval_required');
  end if;

  select * into v_cfg
    from public.bridge_config
   where id = true
   for share;

  if not found or v_cfg.global_safe_mode then
    insert into public.bot_proposal_audit
      (proposal_id, user_id, action, details)
    values
      (v_proposal.id, p_user_id, 'proposal_execution_blocked_safe_mode',
       jsonb_build_object('safe_mode', true));

    return jsonb_build_object('ok', false, 'code', 'safe_mode');
  end if;

  if v_proposal.action_type <> 'assign_task'
     or v_proposal.proposed_payload->>'bot_name' is distinct from v_proposal.bot_name
     or v_proposal.bot_name not in (
       'Boss Bot','Tasky','Deadline Bot','Doc Bot','Scout','Brainy','Maily',
       'Cheer Bot','Program Manager Bot','Build Secretary','Secretary Bot',
       'Security & Policy Monitor'
     ) then
    raise exception 'Proposal action or bot is not allowlisted';
  end if;

  -- Only assigned_to is changed on tasks. Existing task audit and approval
  -- triggers remain the sole task-history/approval mechanisms.
  update public.tasks
     set assigned_to = v_proposal.bot_name,
         updated_at = pg_catalog.now()
   where id = v_task.id and user_id = p_user_id
   returning * into v_task;

  insert into public.bot_jobs (
    user_id, task_id, proposal_id, bot_name, title, instructions,
    status, priority, job_kind, action_type, input_payload,
    approval_required, approval_status, max_attempts, idempotency_key
  ) values (
    p_user_id, v_task.id, v_proposal.id, v_proposal.bot_name,
    'Approved task assignment: ' || v_task.title,
    'Owner approved this exact task-assignment proposal.',
    'queued', 'medium', 'action', 'assign_task',
    jsonb_build_object('task_id', v_task.id, 'bot_name', v_proposal.bot_name,
      'proposal_id', v_proposal.id),
    true, 'approved', 1, 'proposal:' || v_proposal.id::text
  )
  returning * into v_job;

  update public.bot_proposals
     set status = 'completed',
         approved_by = p_user_id,
         approved_at = pg_catalog.now(),
         decided_by = p_user_id,
         decided_at = pg_catalog.now(),
         decision_reason = v_reason,
         updated_at = pg_catalog.now()
   where id = v_proposal.id;

  insert into public.bot_proposal_audit
    (proposal_id, user_id, action, details)
  values
    (v_proposal.id, p_user_id, 'proposal_executed',
     jsonb_build_object(
       'job_id', v_job.id,
       'task_id', v_task.id,
       'assigned_to', v_task.assigned_to
     ));

  return jsonb_build_object(
    'ok', true,
    'code', 'executed',
    'proposal_id', v_proposal.id,
    'job_id', v_job.id,
    'task_id', v_task.id,
    'assigned_to', v_task.assigned_to
  );
end;
$function$;

revoke all on function public.execute_task_assignment_proposal(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.execute_task_assignment_proposal(uuid, uuid, text, text)
  to service_role;

commit;
