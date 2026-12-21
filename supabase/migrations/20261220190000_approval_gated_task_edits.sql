-- Approval-gated task edits: bots PROPOSE, Christina approves exact change.
-- Slice: one field per proposal (status / assigned_to / due_date only),
-- never deletes, never clears a field. Proposal lands pending in
-- bot_task_edit_proposals; Owner Office approve/reject RPCs are the only
-- decision path (authenticated owner, auth.uid() must match). Approval
-- enqueues task_edit_apply (approval_required=true, approved); worker
-- apply RPC re-checks owner decision, Emergency Stop, and that the task
-- still holds the captured current_value (stale proposals refuse rather
-- than overwrite a newer owner edit). Boss verifies by fresh re-read and
-- stamps verified_by='Boss Bot' only on exact match.
-- Allowlist 24 -> 26 in handler/claim/complete/reaper + registry.
-- Draft PR only: do not apply live without Christina approving exact SQL.
-- NOTE: pg_catalog.btrim, not trim (trim(text) does not exist; Dec 20 bug).

grant select on public.tasks to service_role;
grant select on public.bot_jobs to service_role;

create table if not exists public.bot_task_edit_proposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid not null references public.tasks(id) on delete cascade,
  proposed_by_bot text not null check (proposed_by_bot in (
    'Boss Bot','Tasky','Deadline Bot','Brainy','Secretary Bot',
    'Program Manager Bot','Build Secretary','Security & Policy Monitor',
    'Cheer Bot','Doc Bot','Maily','Scout')),
  field_name text not null check (field_name in ('status','assigned_to','due_date')),
  current_value text,
  proposed_value text not null check (char_length(pg_catalog.btrim(proposed_value)) between 1 and 200),
  reason text not null check (char_length(pg_catalog.btrim(reason)) between 1 and 1000),
  status text not null default 'pending'
    check (status in ('pending','approved','rejected','applied','failed')),
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  applied_at timestamptz,
  apply_job_id uuid references public.bot_jobs(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status in ('approved','rejected','applied','failed'))
         = (decided_by is not null and decided_at is not null)),
  check (status <> 'applied' or applied_at is not null)
);

create index if not exists bot_task_edit_proposals_owner_status_idx
  on public.bot_task_edit_proposals (user_id, status, created_at desc);
-- One live proposal per task+field+value; re-proposing returns existing.
create unique index if not exists bot_task_edit_proposals_pending_unique
  on public.bot_task_edit_proposals (user_id, task_id, field_name, proposed_value)
  where status = 'pending';

alter table public.bot_task_edit_proposals enable row level security;
drop policy if exists bot_task_edit_proposals_owner_select on public.bot_task_edit_proposals;
create policy bot_task_edit_proposals_owner_select
  on public.bot_task_edit_proposals
  for select to authenticated
  using (auth.uid() = user_id);
-- No direct insert/update/delete for authenticated: decisions go through
-- approve/reject RPCs so exact-change + audit rules cannot be bypassed.
revoke all on public.bot_task_edit_proposals from anon;
revoke insert, update, delete on public.bot_task_edit_proposals from authenticated;
grant select on public.bot_task_edit_proposals to authenticated;
grant select, insert, update on public.bot_task_edit_proposals to service_role;

-- Bot proposes one change. Service-role only (worker/Boss path); captures
-- current value so a later owner edit makes the proposal stale, not wrong.
create or replace function public.propose_task_edit(
  p_user_id uuid, p_task_id uuid, p_proposed_by_bot text,
  p_field_name text, p_proposed_value text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_task public.tasks%rowtype;
  v_current text;
  v_value text := pg_catalog.btrim(coalesce(p_proposed_value, ''));
  v_prop public.bot_task_edit_proposals%rowtype;
begin
  if p_user_id is null or p_task_id is null then
    raise exception 'Owner and task are required';
  end if;
  if p_field_name not in ('status','assigned_to','due_date') then
    raise exception 'Only status, assigned_to, or due_date may be proposed';
  end if;
  if v_value = '' then
    raise exception 'Proposed value may not clear a field';
  end if;
  if p_field_name = 'status' and v_value not in ('Planned','In Progress','Blocked','Done') then
    raise exception 'Invalid proposed status';
  end if;
  if p_field_name = 'due_date' then
    if v_value !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Invalid proposed due_date'; end if;
    perform v_value::date;
  end if;
  if pg_catalog.btrim(coalesce(p_reason,'')) = '' then
    raise exception 'A reason is required so the owner can decide';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 0));
  if exists (select 1 from public.bot_execution_control
             where user_id = p_user_id and is_stopped) then
    raise exception 'Bot execution is stopped for this owner';
  end if;
  select * into v_task from public.tasks
    where id = p_task_id and user_id = p_user_id for update;
  if not found then raise exception 'Task not found for this owner'; end if;
  v_current := case p_field_name
    when 'status' then v_task.status
    when 'assigned_to' then v_task.assigned_to
    else v_task.due_date::text end;
  if v_current is not distinct from v_value then
    raise exception 'Proposed value already matches the task; nothing to approve';
  end if;
  insert into public.bot_task_edit_proposals (
    user_id, task_id, proposed_by_bot, field_name, current_value,
    proposed_value, reason)
  values (p_user_id, p_task_id, p_proposed_by_bot, p_field_name, v_current,
          v_value, pg_catalog.left(pg_catalog.btrim(p_reason), 1000))
  on conflict (user_id, task_id, field_name, proposed_value) where status = 'pending'
  do nothing
  returning * into v_prop;
  if v_prop.id is null then
    select * into v_prop from public.bot_task_edit_proposals
      where user_id = p_user_id and task_id = p_task_id
        and field_name = p_field_name and proposed_value = v_value
        and status = 'pending';
    return pg_catalog.jsonb_build_object('proposal_id', v_prop.id,
      'status', v_prop.status, 'created', false);
  end if;
  return pg_catalog.jsonb_build_object('proposal_id', v_prop.id,
    'status', v_prop.status, 'created', true,
    'field_name', v_prop.field_name, 'current_value', v_prop.current_value,
    'proposed_value', v_prop.proposed_value);
end;
$function$;

create or replace function public.task_edit_proposal_check(
  p_user_id uuid, p_proposal_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare v jsonb;
begin
  select pg_catalog.jsonb_build_object(
    'id', pr.id, 'task_id', pr.task_id, 'task_title', t.title,
    'proposed_by_bot', pr.proposed_by_bot, 'field_name', pr.field_name,
    'current_value', pr.current_value, 'proposed_value', pr.proposed_value,
    'reason', pr.reason, 'status', pr.status,
    'decided_by', pr.decided_by, 'decided_at', pr.decided_at,
    'applied_at', pr.applied_at,
    'task_status', t.status, 'task_assigned_to', t.assigned_to,
    'task_due_date', t.due_date::text)
  into v
  from public.bot_task_edit_proposals pr
  join public.tasks t on t.id = pr.task_id and t.user_id = pr.user_id
  where pr.id = p_proposal_id and pr.user_id = p_user_id;
  if v is null then raise exception 'Proposal not found for this owner'; end if;
  return v;
end;
$function$;

-- Owner approves the EXACT proposal. Enqueues apply job; applies nothing
-- itself, so Boss verification still gates "proven".
create or replace function public.approve_task_edit_proposal(p_proposal_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_prop public.bot_task_edit_proposals%rowtype;
  v_job public.bot_jobs%rowtype;
  v_key text;
begin
  if v_uid is null then raise exception 'Owner sign-in required'; end if;
  select * into v_prop from public.bot_task_edit_proposals
    where id = p_proposal_id and user_id = v_uid for update;
  if not found then raise exception 'Proposal not found for this owner'; end if;
  if v_prop.status <> 'pending' then
    raise exception 'Proposal is %, not pending', v_prop.status;
  end if;
  if exists (select 1 from public.bot_execution_control
             where user_id = v_uid and is_stopped) then
    raise exception 'Bot execution is stopped; proposal stays pending';
  end if;
  update public.bot_task_edit_proposals
    set status = 'approved', decided_by = v_uid,
        decided_at = pg_catalog.now(), updated_at = pg_catalog.now()
    where id = v_prop.id
    returning * into v_prop;
  v_key := 'task-edit-apply:' || v_prop.id::text;
  insert into public.bot_jobs (
    user_id, bot_name, title, instructions, status, priority, job_kind,
    action_type, input_payload, approval_required, approval_status,
    max_attempts, idempotency_key, requested_by_bot, next_attempt_at,
    attempt_count, created_at, updated_at, task_id
  ) values (
    v_uid, 'Tasky',
    'Apply approved task edit: ' || v_prop.field_name || ' -> ' || v_prop.proposed_value,
    'Apply ONLY the owner-approved proposal ' || v_prop.id::text ||
    '. Re-check approval and current value in apply_approved_task_edit. ' ||
    'Never delete or clear a field.',
    'queued', 'medium', 'action', 'task_edit_apply',
    pg_catalog.jsonb_build_object('proposal_id', v_prop.id, 'task_id', v_prop.task_id),
    true, 'approved', 3, v_key,
    v_prop.proposed_by_bot, pg_catalog.now(),
    0, pg_catalog.now(), pg_catalog.now(), v_prop.task_id
  )
  on conflict (idempotency_key) where idempotency_key is not null do nothing
  returning * into v_job;
  if v_job.id is null then
    select * into v_job from public.bot_jobs where idempotency_key = v_key;
  end if;
  update public.bot_task_edit_proposals
    set apply_job_id = v_job.id, updated_at = pg_catalog.now()
    where id = v_prop.id;
  return pg_catalog.jsonb_build_object('proposal_id', v_prop.id,
    'status', 'approved', 'job_id', v_job.id, 'job_status', v_job.status);
end;
$function$;

create or replace function public.reject_task_edit_proposal(p_proposal_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_prop public.bot_task_edit_proposals%rowtype;
begin
  if v_uid is null then raise exception 'Owner sign-in required'; end if;
  update public.bot_task_edit_proposals
    set status = 'rejected', decided_by = v_uid,
        decided_at = pg_catalog.now(), updated_at = pg_catalog.now()
    where id = p_proposal_id and user_id = v_uid and status = 'pending'
    returning * into v_prop;
  if not found then raise exception 'Pending proposal not found for this owner'; end if;
  return pg_catalog.jsonb_build_object('proposal_id', v_prop.id, 'status', 'rejected');
end;
$function$;

-- Worker apply: atomic re-checks. Stale current value refuses; Done with
-- open steps refuses (same guard as the task board).
create or replace function public.apply_approved_task_edit(
  p_user_id uuid, p_proposal_id uuid, p_job_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_prop public.bot_task_edit_proposals%rowtype;
  v_task public.tasks%rowtype;
  v_current text;
begin
  if exists (select 1 from public.bot_execution_control
             where user_id = p_user_id and is_stopped) then
    raise exception 'Bot execution is stopped for this owner';
  end if;
  select * into v_prop from public.bot_task_edit_proposals
    where id = p_proposal_id and user_id = p_user_id for update;
  if not found then raise exception 'Proposal not found for this owner'; end if;
  if v_prop.status = 'applied' then
    return pg_catalog.jsonb_build_object('proposal_id', v_prop.id,
      'status', 'applied', 'applied_at', v_prop.applied_at, 'created', false);
  end if;
  if v_prop.status <> 'approved' or v_prop.decided_by is distinct from p_user_id
     or v_prop.decided_at is null then
    raise exception 'Proposal is not owner-approved; refusing to apply';
  end if;
  select * into v_task from public.tasks
    where id = v_prop.task_id and user_id = p_user_id for update;
  if not found then raise exception 'Task not found for this owner'; end if;
  v_current := case v_prop.field_name
    when 'status' then v_task.status
    when 'assigned_to' then v_task.assigned_to
    else v_task.due_date::text end;
  if v_current is distinct from v_prop.current_value then
    update public.bot_task_edit_proposals
      set status = 'failed', updated_at = pg_catalog.now() where id = v_prop.id;
    raise exception 'Task changed since proposal (% is now %); stale proposal refused',
      v_prop.field_name, coalesce(v_current, '(empty)');
  end if;
  if v_prop.field_name = 'status' and v_prop.proposed_value = 'Done'
     and exists (select 1 from public.task_steps
                 where task_id = v_task.id and status <> 'Done') then
    raise exception 'Complete every task step before marking this task Done';
  end if;
  update public.tasks set
    status = case when v_prop.field_name = 'status'
                  then v_prop.proposed_value else status end,
    assigned_to = case when v_prop.field_name = 'assigned_to'
                       then v_prop.proposed_value else assigned_to end,
    due_date = case when v_prop.field_name = 'due_date'
                    then v_prop.proposed_value::date else due_date end,
    completed_at = case
      when v_prop.field_name = 'status' and v_prop.proposed_value = 'Done'
        then coalesce(completed_at, pg_catalog.now())
      when v_prop.field_name = 'status' and v_prop.proposed_value <> 'Done'
        then null
      else completed_at end,
    updated_at = pg_catalog.now()
  where id = v_task.id and user_id = p_user_id;
  update public.bot_task_edit_proposals
    set status = 'applied', applied_at = pg_catalog.now(),
        apply_job_id = coalesce(p_job_id, apply_job_id),
        updated_at = pg_catalog.now()
    where id = v_prop.id
    returning * into v_prop;
  return pg_catalog.jsonb_build_object('proposal_id', v_prop.id,
    'status', 'applied', 'applied_at', v_prop.applied_at, 'created', true);
end;
$function$;

-- Allowlist updates: claim / complete / reaper include task-edit types.
create or replace function public.claim_next_bot_worker_job(p_worker_id text)
returns setof public.bot_jobs
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_job public.bot_jobs%rowtype;
begin
  if p_worker_id is distinct from 'integrity-bot-worker' then
    raise exception 'Unrecognized worker';
  end if;

  select j.* into v_job
    from public.bot_jobs j
    where j.job_kind = 'action'
      and j.action_type in ('deadline_scan', 'boss_verify_deadline_scan', 'tasky_execute_task', 'boss_verify_tasky_task', 'brainy_analysis_scan', 'boss_verify_brainy_scan', 'secretary_daily_report', 'boss_verify_secretary_report', 'pm_delivery_scan', 'boss_verify_pm_scan', 'build_records_scan', 'boss_verify_build_scan', 'security_board_scan', 'boss_verify_security_scan', 'cheer_wins_verify', 'boss_verify_cheer_wins', 'doc_metadata_scan', 'boss_verify_doc_scan', 'maily_draft', 'boss_verify_maily_draft', 'scout_research_queue_scan', 'boss_verify_scout_scan', 'scout_web_research', 'boss_verify_scout_research', 'task_edit_apply', 'boss_verify_task_edit')
      and j.status in ('queued', 'retry_wait')
      and j.next_attempt_at <= pg_catalog.now()
      and j.attempt_count < j.max_attempts
      and (not j.approval_required or j.approval_status = 'approved')
      and not exists (
        select 1 from public.bot_execution_control c
        where c.user_id = j.user_id and c.is_stopped
      )
    order by case j.priority when 'high' then 0 when 'medium' then 1 else 2 end,
             j.created_at
    limit 1
    for update of j skip locked;

  if v_job.id is null then return; end if;

  -- Serialize with stop/resume for this owner, then re-check the stop.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_job.user_id::text, 0));
  if exists (select 1 from public.bot_execution_control c
             where c.user_id = v_job.user_id and c.is_stopped) then
    return;
  end if;

  return query update public.bot_jobs j
    set status = 'working',
        attempt_count = j.attempt_count + 1,
        claimed_at = pg_catalog.now(),
        lease_expires_at = pg_catalog.now() + interval '5 minutes',
        worker_id = p_worker_id,
        claim_token = pg_catalog.gen_random_uuid(),
        started_at = coalesce(j.started_at, pg_catalog.now()),
        updated_at = pg_catalog.now()
    where j.id = v_job.id
      and j.status in ('queued', 'retry_wait')
    returning j.*;
end;
$function$;

create or replace function public.complete_bot_worker_job(
  p_job_id uuid,
  p_claim_token uuid,
  p_worker_id text,
  p_output jsonb,
  p_result text
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_job public.bot_jobs%rowtype;
  v_child_id uuid;
begin
  if p_worker_id is distinct from 'integrity-bot-worker' then
    raise exception 'Unrecognized worker';
  end if;
  if p_output is null or pg_catalog.jsonb_typeof(p_output) <> 'object' then
    raise exception 'Evidence output_payload object is required';
  end if;
  select user_id into v_job.user_id from public.bot_jobs where id = p_job_id;
  if v_job.user_id is null then raise exception 'Job not found'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_job.user_id::text, 0));
  if exists (select 1 from public.bot_execution_control c
             where c.user_id = v_job.user_id and c.is_stopped) then
    raise exception 'Bot execution is stopped for this owner';
  end if;

  select * into v_job from public.bot_jobs
    where id = p_job_id and status = 'working'
      and claim_token = p_claim_token and worker_id = p_worker_id
      and action_type in ('deadline_scan', 'boss_verify_deadline_scan', 'tasky_execute_task', 'boss_verify_tasky_task', 'brainy_analysis_scan', 'boss_verify_brainy_scan', 'secretary_daily_report', 'boss_verify_secretary_report', 'pm_delivery_scan', 'boss_verify_pm_scan', 'build_records_scan', 'boss_verify_build_scan', 'security_board_scan', 'boss_verify_security_scan', 'cheer_wins_verify', 'boss_verify_cheer_wins', 'doc_metadata_scan', 'boss_verify_doc_scan', 'maily_draft', 'boss_verify_maily_draft', 'scout_research_queue_scan', 'boss_verify_scout_scan', 'scout_web_research', 'boss_verify_scout_research', 'task_edit_apply', 'boss_verify_task_edit')
    for update;
  if not found then raise exception 'Job claim is stale or not allowlisted'; end if;

  if v_job.action_type = 'deadline_scan' then
    if p_output ->> 'action' is distinct from 'deadline_scan'
       or p_output -> 'scanned_at' is null
       or p_output -> 'counts' is null then
      raise exception 'deadline_scan evidence must include action, scanned_at, counts';
    end if;
  end if;

  if v_job.action_type = 'tasky_execute_task' then
    if p_output ->> 'action' is distinct from 'tasky_execute_task'
       or p_output ->> 'task_id' is null
       or p_output ->> 'before_status' is null
       or p_output ->> 'after_status' not in ('In Progress', 'Blocked', 'Done')
       or p_output -> 'steps' is null
       or p_output -> 'executed_at' is null then
      raise exception 'tasky_execute_task evidence must include action, task_id, before_status, after_status, steps, executed_at';
    end if;
  end if;

  if v_job.action_type = 'brainy_analysis_scan' then
    if p_output ->> 'action' is distinct from 'brainy_analysis_scan'
       or p_output -> 'scanned_at' is null
       or p_output -> 'counts' is null
       or p_output -> 'by_status' is null
       or p_output -> 'open_by_assignee' is null
       or p_output -> 'recommendations' is null then
      raise exception 'brainy_analysis_scan evidence must include action, scanned_at, counts, by_status, open_by_assignee, recommendations';
    end if;
  end if;

  if v_job.action_type = 'secretary_daily_report' then
    if p_output ->> 'action' is distinct from 'secretary_daily_report'
       or p_output -> 'scanned_at' is null
       or p_output ->> 'report_date' is distinct from (v_job.input_payload ->> 'report_date')
       or p_output -> 'counts' is null
       or pg_catalog.jsonb_typeof(p_output -> 'counts') <> 'object'
       or exists (
         select 1 from pg_catalog.jsonb_each_text(p_output -> 'counts') e
         where e.value !~ '^[0-9]+$'
       ) then
      raise exception 'secretary_daily_report evidence must include action, scanned_at, matching report_date, non-negative integer counts';
    end if;
  end if;

  if v_job.action_type = 'pm_delivery_scan' then
    if p_output ->> 'action' is distinct from 'pm_delivery_scan'
       or p_output -> 'scanned_at' is null
       or p_output ->> 'scan_date' is distinct from (v_job.input_payload ->> 'scan_date')
       or p_output -> 'lanes' is null
       or pg_catalog.jsonb_typeof(p_output -> 'lanes') <> 'object'
       or coalesce(p_output ->> 'total_open', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'risk_count', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'multi_assignee_count', '') !~ '^[0-9]+$' then
      raise exception 'pm_delivery_scan evidence must include action, scanned_at, matching scan_date, lanes object, non-negative integer counts';
    end if;
  end if;

  if v_job.action_type = 'build_records_scan' then
    if p_output ->> 'action' is distinct from 'build_records_scan'
       or p_output -> 'scanned_at' is null
       or p_output ->> 'scan_date' is distinct from (v_job.input_payload ->> 'scan_date')
       or p_output -> 'by_category' is null
       or pg_catalog.jsonb_typeof(p_output -> 'by_category') <> 'object'
       or coalesce(p_output ->> 'total_open', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'stale_count', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'missing_outcome_count', '') !~ '^[0-9]+$' then
      raise exception 'build_records_scan evidence must include action, scanned_at, matching scan_date, by_category object, non-negative integer counts';
    end if;
  end if;

  if v_job.action_type = 'security_board_scan' then
    if p_output ->> 'action' is distinct from 'security_board_scan'
       or p_output -> 'scanned_at' is null
       or p_output ->> 'scan_date' is distinct from (v_job.input_payload ->> 'scan_date')
       or p_output -> 'jobs_by_status' is null
       or pg_catalog.jsonb_typeof(p_output -> 'jobs_by_status') <> 'object'
       or p_output -> 'jobs_by_action_type' is null
       or pg_catalog.jsonb_typeof(p_output -> 'jobs_by_action_type') <> 'object'
       or coalesce(p_output ->> 'non_allowlisted_count', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'awaiting_approval_count', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'unverified_old_count', '') !~ '^[0-9]+$' then
      raise exception 'security_board_scan evidence must include action, scanned_at, matching scan_date, jobs_by_status/jobs_by_action_type objects, non-negative integer counts';
    end if;
  end if;

  if v_job.action_type = 'cheer_wins_verify' then
    if p_output ->> 'action' is distinct from 'cheer_wins_verify'
       or p_output -> 'scanned_at' is null
       or p_output ->> 'scan_date' is distinct from (v_job.input_payload ->> 'scan_date')
       or p_output ->> 'match_method' is distinct from 'normalized-title-containment'
       or coalesce((p_output ->> 'posted')::boolean, true)
       or coalesce(p_output ->> 'done_count', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'wins_count', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'missing_win_count', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'orphan_win_count', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'ambiguous_count', '') !~ '^[0-9]+$' then
      raise exception 'cheer_wins_verify evidence must include action, scanned_at, matching scan_date, match_method, posted=false, non-negative integer counts';
    end if;
  end if;

  if v_job.action_type = 'doc_metadata_scan' then
    if p_output ->> 'action' is distinct from 'doc_metadata_scan'
       or p_output -> 'scanned_at' is null
       or p_output ->> 'scan_date' is distinct from (v_job.input_payload ->> 'scan_date')
       or p_output ->> 'bucket' is distinct from 'private-documents'
       or coalesce((p_output ->> 'contents_read')::boolean, true)
       or coalesce((p_output ->> 'modified')::boolean, true)
       or p_output -> 'folders' is null
       or pg_catalog.jsonb_typeof(p_output -> 'folders') <> 'object'
       or coalesce(p_output ->> 'total_objects', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'total_bytes', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'needs_review_count', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'unfiled_count', '') !~ '^[0-9]+$' then
      raise exception 'doc_metadata_scan evidence must include action, scanned_at, matching scan_date, bucket, contents_read=false, modified=false, folders object, non-negative integer counts';
    end if;
  end if;

  if v_job.action_type = 'maily_draft' then
    -- Structural draft-only enforcement: completion is REFUSED unless the
    -- evidence is a pending draft with sent=false. There is no send
    -- action type to complete instead.
    if p_output ->> 'action' is distinct from 'maily_draft'
       or p_output ->> 'task_id' is distinct from (v_job.input_payload ->> 'task_id')
       or coalesce(p_output ->> 'draft_subject', '') = ''
       or coalesce(p_output ->> 'draft_body', '') = ''
       or p_output ->> 'draft_status' is distinct from 'pending_owner_approval'
       or coalesce((p_output ->> 'sent')::boolean, true)
       or p_output ->> 'template_version' is distinct from 'maily-template-v1'
       or p_output -> 'created_at' is null then
      raise exception 'maily_draft evidence must include action, matching task_id, draft_subject, draft_body, draft_status=pending_owner_approval, sent=false, template_version, created_at';
    end if;
  end if;

  if v_job.action_type = 'scout_research_queue_scan' then
    -- Structural honesty enforcement: completion is REFUSED unless the
    -- evidence is a queue report with web_accessed=false and
    -- findings_count=0. There is no web-research action to complete.
    if p_output ->> 'action' is distinct from 'scout_research_queue_scan'
       or p_output -> 'scanned_at' is null
       or p_output ->> 'scan_date' is distinct from (v_job.input_payload ->> 'scan_date')
       or coalesce(p_output ->> 'identification_rule', '') = ''
       or coalesce((p_output ->> 'web_accessed')::boolean, true)
       or coalesce(p_output ->> 'findings_count', '') <> '0'
       or coalesce(p_output ->> 'research_total', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'research_open', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'missing_evidence_count', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'overdue_count', '') !~ '^[0-9]+$' then
      raise exception 'scout_research_queue_scan evidence must include action, scanned_at, matching scan_date, identification_rule, web_accessed=false, findings_count=0, non-negative integer counts';
    end if;
  end if;


  if v_job.action_type = 'scout_web_research' then
    -- Structural caps/citation enforcement: completion REFUSED unless
    -- cited findings, basic-search credits within cap, published=false.
    if p_output ->> 'action' is distinct from 'scout_web_research'
       or p_output ->> 'task_id' is distinct from (v_job.input_payload ->> 'task_id')
       or p_output ->> 'provider' is distinct from 'tavily'
       or coalesce((p_output ->> 'web_accessed')::boolean, false) is not true
       or coalesce((p_output ->> 'published')::boolean, true)
       or coalesce(p_output ->> 'searches_used', '') !~ '^[1-3]$'
       or coalesce(p_output ->> 'credits_used', '') is distinct from (p_output ->> 'searches_used')
       or coalesce(p_output ->> 'findings_count', '') !~ '^[1-9][0-9]*$'
       or (p_output ->> 'findings_count')::int > 10
       or pg_catalog.jsonb_typeof(p_output -> 'findings') <> 'array'
       or pg_catalog.jsonb_array_length(p_output -> 'findings') <> (p_output ->> 'findings_count')::int
       or exists (
         select 1 from pg_catalog.jsonb_array_elements(p_output -> 'findings') f
         where coalesce(f ->> 'url', '') !~ '^https?://'
            or coalesce(f ->> 'snippet', '') = ''
            or coalesce(f ->> 'domain', '') = ''
            or coalesce(f ->> 'accessed_at', '') = ''
       )
       or p_output -> 'researched_at' is null then
      raise exception 'scout_web_research evidence must include action, matching task_id, provider=tavily, web_accessed=true, published=false, 1-3 searches/credits, 1-10 cited findings with url/snippet/domain/accessed_at, researched_at';
    end if;
  end if;


  if v_job.action_type = 'task_edit_apply' then
    -- Structural approval enforcement: completion REFUSED unless evidence
    -- is an owner-approved exact edit with deleted=false.
    if p_output ->> 'action' is distinct from 'task_edit_apply'
       or p_output ->> 'proposal_id' is distinct from (v_job.input_payload ->> 'proposal_id')
       or p_output ->> 'task_id' is distinct from (v_job.input_payload ->> 'task_id')
       or p_output ->> 'field_name' not in ('status', 'assigned_to', 'due_date')
       or coalesce(p_output ->> 'after_value', '') = ''
       or coalesce((p_output ->> 'owner_approved')::boolean, false) is not true
       or coalesce((p_output ->> 'deleted')::boolean, true)
       or p_output -> 'applied_at' is null then
      raise exception 'task_edit_apply evidence must include action, matching proposal_id/task_id, allowed field_name, after_value, owner_approved=true, deleted=false, applied_at';
    end if;
  end if;

  update public.bot_jobs
    set status = 'completed',
        output_payload = p_output,
        result = pg_catalog.left(coalesce(p_result, ''), 4000),
        completed_at = pg_catalog.now(),
        updated_at = pg_catalog.now()
    where id = v_job.id and claim_token = p_claim_token and worker_id = p_worker_id
    returning * into v_job;
  if not found then raise exception 'Job completion claim was lost'; end if;

  if v_job.action_type = 'deadline_scan' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify deadline scan ' || v_job.id::text,
      'Re-scan open tasks and check the Deadline Bot evidence counts match. ' ||
      'Record verified=true only on an exact match.',
      'queued', 'medium', 'action',
      'boss_verify_deadline_scan',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'scan_date', v_job.input_payload -> 'scan_date'),
      false, 'not_required', 3,
      'boss-verify:' || v_job.id::text,
      v_job.id, 'Deadline Bot', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type = 'tasky_execute_task' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify Tasky task ' || v_job.id::text,
      'Re-read the task and check Tasky evidence (assignment, after_status, ' ||
      'step counts) matches. Record verified=true only on an exact match.',
      'queued', 'medium', 'action',
      'boss_verify_tasky_task',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'task_id', p_output -> 'task_id'),
      false, 'not_required', 3,
      'boss-verify-tasky:' || v_job.id::text,
      v_job.id, 'Tasky', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-tasky:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type = 'brainy_analysis_scan' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify Brainy analysis ' || v_job.id::text,
      'Re-scan tasks and check the Brainy evidence counts and breakdowns match. ' ||
      'Record verified=true only on an exact match.',
      'queued', 'medium', 'action',
      'boss_verify_brainy_scan',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'scan_date', v_job.input_payload -> 'scan_date'),
      false, 'not_required', 3,
      'boss-verify-brainy:' || v_job.id::text,
      v_job.id, 'Brainy', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-brainy:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type = 'secretary_daily_report' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify Secretary report ' || v_job.id::text,
      'Recount the report windows and check the Secretary evidence counts ' ||
      'and title lists match. Record verified=true only on an exact match.',
      'queued', 'medium', 'action',
      'boss_verify_secretary_report',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'report_date', v_job.input_payload -> 'report_date'),
      false, 'not_required', 3,
      'boss-verify-secretary:' || v_job.id::text,
      v_job.id, 'Secretary', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-secretary:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type = 'pm_delivery_scan' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify Program Manager scan ' || v_job.id::text,
      'Recount lanes, risks, and multi-assignee flags and check the ' ||
      'Program Manager evidence matches. Record verified=true only on ' ||
      'an exact match.',
      'queued', 'medium', 'action',
      'boss_verify_pm_scan',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'scan_date', v_job.input_payload -> 'scan_date'),
      false, 'not_required', 3,
      'boss-verify-pm:' || v_job.id::text,
      v_job.id, 'Program Manager Bot', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-pm:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type = 'build_records_scan' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify Build Secretary scan ' || v_job.id::text,
      'Recount build records and check the Build Secretary evidence ' ||
      'counts and lists match. Record verified=true only on an exact match.',
      'queued', 'medium', 'action',
      'boss_verify_build_scan',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'scan_date', v_job.input_payload -> 'scan_date'),
      false, 'not_required', 3,
      'boss-verify-build:' || v_job.id::text,
      v_job.id, 'Build Secretary Bot', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-build:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type = 'security_board_scan' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify Security board scan ' || v_job.id::text,
      'Recount board and job log and check the Security Monitor ' ||
      'evidence counts and lists match. Record verified=true only on ' ||
      'an exact match.',
      'queued', 'medium', 'action',
      'boss_verify_security_scan',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'scan_date', v_job.input_payload -> 'scan_date'),
      false, 'not_required', 3,
      'boss-verify-security:' || v_job.id::text,
      v_job.id, 'Security & Policy Monitor', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-security:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type = 'cheer_wins_verify' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify Cheer wins ' || v_job.id::text,
      'Recount Done tasks and wins, rematch by normalized title, and ' ||
      'check the Cheer evidence counts and lists match. Record ' ||
      'verified=true only on an exact match. Never post anything.',
      'queued', 'medium', 'action',
      'boss_verify_cheer_wins',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'scan_date', v_job.input_payload -> 'scan_date'),
      false, 'not_required', 3,
      'boss-verify-cheer:' || v_job.id::text,
      v_job.id, 'Cheer Bot', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-cheer:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type = 'doc_metadata_scan' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify Doc metadata scan ' || v_job.id::text,
      'Re-list storage metadata and check the Doc evidence counts ' ||
      'and folders match. Record verified=true only on an exact ' ||
      'match. Never read contents or modify anything.',
      'queued', 'medium', 'action',
      'boss_verify_doc_scan',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'scan_date', v_job.input_payload -> 'scan_date'),
      false, 'not_required', 3,
      'boss-verify-doc:' || v_job.id::text,
      v_job.id, 'Doc Bot', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-doc:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type = 'maily_draft' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify Maily draft ' || v_job.id::text,
      'Re-read the task, rebuild the template draft, and check the ' ||
      'Maily evidence matches, is pending owner approval, sent=false, ' ||
      'and no send-type job exists. Record verified=true only on an ' ||
      'exact match. Never send anything.',
      'queued', 'medium', 'action',
      'boss_verify_maily_draft',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'task_id', p_output -> 'task_id'),
      false, 'not_required', 3,
      'boss-verify-maily:' || v_job.id::text,
      v_job.id, 'Maily', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-maily:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type = 'scout_research_queue_scan' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify Scout research queue scan ' || v_job.id::text,
      'Re-scan tasks with the same Scout identification rule and check ' ||
      'the queue counts and lists match, web_accessed=false, ' ||
      'findings_count=0. Record verified=true only on an exact match. ' ||
      'Never access the web or invent findings.',
      'queued', 'medium', 'action',
      'boss_verify_scout_scan',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'scan_date', v_job.input_payload -> 'scan_date'),
      false, 'not_required', 3,
      'boss-verify-scout:' || v_job.id::text,
      v_job.id, 'Scout', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-scout:' || v_job.id::text;
    end if;
  end if;


  if v_job.action_type = 'scout_web_research' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify Scout research ' || v_job.id::text,
      'Check Scout findings are cited, domains/flags correct, caps and ' ||
      'owner-approval gate respected, published=false. Do not re-search. ' ||
      'Record verified=true only on an exact match.',
      'queued', 'medium', 'action',
      'boss_verify_scout_research',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'task_id', p_output -> 'task_id'),
      false, 'not_required', 3,
      'boss-verify-scout-research:' || v_job.id::text,
      v_job.id, 'Scout', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-scout-research:' || v_job.id::text;
    end if;
  end if;


  if v_job.action_type = 'task_edit_apply' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify approved task edit ' || v_job.id::text,
      'Re-read the proposal and task; check the approved exact value is ' ||
      'applied, owner decision recorded, deleted=false. ' ||
      'Record verified=true only on an exact match.',
      'queued', 'medium', 'action',
      'boss_verify_task_edit',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'proposal_id', p_output -> 'proposal_id',
                                    'task_id', p_output -> 'task_id'),
      false, 'not_required', 3,
      'boss-verify-task-edit:' || v_job.id::text,
      v_job.id, 'Tasky', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-task-edit:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type in ('boss_verify_deadline_scan', 'boss_verify_tasky_task', 'boss_verify_brainy_scan', 'boss_verify_secretary_report', 'boss_verify_pm_scan', 'boss_verify_build_scan', 'boss_verify_security_scan', 'boss_verify_cheer_wins', 'boss_verify_doc_scan', 'boss_verify_maily_draft', 'boss_verify_scout_scan', 'scout_web_research', 'boss_verify_scout_research', 'boss_verify_task_edit')
     and coalesce((p_output ->> 'verified')::boolean, false)
     and v_job.parent_job_id is not null then
    update public.bot_jobs
      set verified_by = 'Boss Bot',
          verified_at = pg_catalog.now(),
          verification_payload = p_output,
          updated_at = pg_catalog.now()
      where id = v_job.parent_job_id and user_id = v_job.user_id;
  end if;

  return pg_catalog.jsonb_build_object(
    'job_id', v_job.id, 'job_status', v_job.status,
    'action_type', v_job.action_type, 'verification_job_id', v_child_id);
end;
$function$;

create or replace function public.reap_expired_bot_jobs()
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_count integer;
begin
  with expired as (
    select id from public.bot_jobs
    where status = 'working'
      and action_type in ('deadline_scan', 'boss_verify_deadline_scan', 'tasky_execute_task', 'boss_verify_tasky_task', 'brainy_analysis_scan', 'boss_verify_brainy_scan', 'secretary_daily_report', 'boss_verify_secretary_report', 'pm_delivery_scan', 'boss_verify_pm_scan', 'build_records_scan', 'boss_verify_build_scan', 'security_board_scan', 'boss_verify_security_scan', 'cheer_wins_verify', 'boss_verify_cheer_wins', 'doc_metadata_scan', 'boss_verify_doc_scan', 'maily_draft', 'boss_verify_maily_draft', 'scout_research_queue_scan', 'boss_verify_scout_scan', 'scout_web_research', 'boss_verify_scout_research', 'task_edit_apply', 'boss_verify_task_edit')
      and lease_expires_at is not null
      and lease_expires_at < pg_catalog.now()
    for update skip locked
  )
  update public.bot_jobs j
    set status = case when j.attempt_count >= j.max_attempts then 'failed' else 'retry_wait' end,
        failure_code = case when j.attempt_count >= j.max_attempts
                            then 'dead_letter' else 'lease_expired' end,
        error = coalesce(j.error, 'Worker lease expired before completion.'),
        next_attempt_at = pg_catalog.now(),
        claim_token = null, lease_expires_at = null,
        completed_at = case when j.attempt_count >= j.max_attempts
                            then pg_catalog.now() else j.completed_at end,
        updated_at = pg_catalog.now()
    from expired e
    where j.id = e.id;
  get diagnostics v_count = row_count;
  return v_count;
end;
$function$;


revoke all on function public.propose_task_edit(uuid, uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function public.task_edit_proposal_check(uuid, uuid) from public, anon, authenticated;
revoke all on function public.apply_approved_task_edit(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.approve_task_edit_proposal(uuid) from public, anon;
revoke all on function public.reject_task_edit_proposal(uuid) from public, anon;
revoke all on function public.claim_next_bot_worker_job(text) from public, anon, authenticated;
revoke all on function public.complete_bot_worker_job(uuid, uuid, text, jsonb, text) from public, anon, authenticated;
revoke all on function public.reap_expired_bot_jobs() from public, anon, authenticated;
grant execute on function public.propose_task_edit(uuid, uuid, text, text, text, text) to service_role;
grant execute on function public.task_edit_proposal_check(uuid, uuid) to service_role;
grant execute on function public.apply_approved_task_edit(uuid, uuid, uuid) to service_role;
grant execute on function public.approve_task_edit_proposal(uuid) to authenticated;
grant execute on function public.reject_task_edit_proposal(uuid) to authenticated;
grant execute on function public.claim_next_bot_worker_job(text) to service_role;
grant execute on function public.complete_bot_worker_job(uuid, uuid, text, jsonb, text) to service_role;
grant execute on function public.reap_expired_bot_jobs() to service_role;
