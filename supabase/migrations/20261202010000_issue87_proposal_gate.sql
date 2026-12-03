-- Issue #87: single owner-controlled proposal gate for bot task assignment.
-- Review branch only. Do not apply until a clean local reset and acceptance tests pass.
-- Phase 1 permits Boss Bot and Tasky to propose task.assign only.
-- Safe mode is global, singleton, and ON by default.

begin;

create table if not exists public.bot_registry (
  bot_name text primary key check (bot_name in (
    'Boss Bot','Tasky','Deadline Bot','Doc Bot','Scout','Brainy','Maily','Cheer Bot'
  )),
  enabled boolean not null default false,
  permitted_actions text[] not null default '{}',
  approval_required boolean not null default true,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

insert into public.bot_registry (bot_name, enabled, permitted_actions, approval_required)
values
 ('Boss Bot', true, array['task.assign'], true),
 ('Tasky', true, array['task.assign'], true),
 ('Deadline Bot', false, '{}', true),
 ('Doc Bot', false, '{}', true),
 ('Scout', false, '{}', true),
 ('Brainy', false, '{}', true),
 ('Maily', false, '{}', true),
 ('Cheer Bot', false, '{}', true)
on conflict (bot_name) do nothing;

-- Exactly one bridge row for this BCC installation. The owner is initialized
-- by the authenticated Edge Function using BOT_BRIDGE_OWNER_ID; no JWT can
-- silently claim ownership of the singleton.
create table if not exists public.bridge_config (
  singleton boolean primary key default true check (singleton is true),
  owner_user_id uuid not null references auth.users(id) on delete restrict,
  global_safe_mode boolean not null default true,
  updated_at timestamptz not null default pg_catalog.now(),
  updated_by uuid references auth.users(id)
);

create table if not exists public.bot_proposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  bot_name text not null references public.bot_registry(bot_name),
  action_type text not null check (action_type in ('task.assign')),
  target_type text not null check (target_type in ('task')),
  target_id uuid not null references public.tasks(id) on delete cascade,
  input_payload jsonb not null,
  task_snapshot jsonb not null,
  target_version_hash text not null check (char_length(target_version_hash) = 64),
  approval_binding_hash text not null check (char_length(approval_binding_hash) = 64),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 160),
  status text not null default 'pending'
    check (status in ('pending','approved','rejected','queued','completed','failed','expired','stale_invalidated')),
  expires_at timestamptz not null default (pg_catalog.now() + interval '24 hours'),
  approved_at timestamptz,
  approved_by uuid references auth.users(id),
  rejected_at timestamptz,
  rejected_by uuid references auth.users(id),
  rejection_reason text,
  consumed_at timestamptz,
  bot_job_id uuid references public.bot_jobs(id) on delete set null,
  evidence jsonb,
  evidence_verified_at timestamptz,
  result jsonb,
  failure_code text,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint bot_proposals_payload_object_check
    check (pg_catalog.jsonb_typeof(input_payload) = 'object'),
  constraint bot_proposals_snapshot_object_check
    check (pg_catalog.jsonb_typeof(task_snapshot) = 'object'),
  constraint bot_proposals_evidence_nonempty_check
    check (evidence is null or (
      pg_catalog.jsonb_typeof(evidence) = 'object' and evidence <> '{}'::jsonb
    )),
  constraint bot_proposals_completed_evidence_check
    check (status <> 'completed' or (
      evidence is not null
      and evidence_verified_at is not null
      and pg_catalog.jsonb_typeof(evidence->'type') = 'string'
      and pg_catalog.length(pg_catalog.btrim(evidence->>'type')) > 0
      and pg_catalog.jsonb_typeof(evidence->'ref_id') = 'string'
      and pg_catalog.length(pg_catalog.btrim(evidence->>'ref_id')) > 0
    )),
  constraint chk_proposal_rejected_metadata
    check (
      (status = 'rejected'
        and rejected_by is not null
        and rejected_at is not null
        and approved_by is null
        and approved_at is null
        and consumed_at is null
        and bot_job_id is null)
      or (status <> 'rejected'
        and rejected_by is null
        and rejected_at is null
        and rejection_reason is null)
    )
);

-- Keep proposal history when its task is deleted. The immutable task_snapshot
-- and append-only audit events remain available; approval/worker paths treat
-- a NULL target_id as a missing target and permanently invalidate the proposal.
alter table public.bot_proposals
  alter column target_id drop not null;
alter table public.bot_proposals
  drop constraint if exists bot_proposals_target_id_fkey;
alter table public.bot_proposals
  add constraint bot_proposals_target_id_fkey
  foreign key (target_id) references public.tasks(id) on delete set null;

create unique index if not exists bot_proposals_owner_idempotency_uidx
  on public.bot_proposals(user_id, idempotency_key);
create index if not exists bot_proposals_owner_status_created_idx
  on public.bot_proposals(user_id, status, created_at desc);
create index if not exists bot_proposals_expiry_idx
  on public.bot_proposals(status, expires_at);

create table if not exists public.bot_proposal_audit (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  proposal_id uuid,
  event_type text not null check (event_type in (
    'created','approved','rejected','queued','completed','failed',
    'expired','stale_invalidated','safe_mode_changed'
  )),
  actor_id uuid references auth.users(id),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default pg_catalog.now()
);
create index if not exists bot_proposal_audit_owner_created_idx
  on public.bot_proposal_audit(user_id, created_at desc);
create index if not exists bot_proposal_audit_proposal_created_idx
  on public.bot_proposal_audit(proposal_id, created_at);

alter table public.bot_jobs
  add column if not exists proposal_id uuid
  references public.bot_proposals(id) on delete set null;
create unique index if not exists bot_jobs_proposal_uidx
  on public.bot_jobs(proposal_id) where proposal_id is not null;

alter table public.bot_registry enable row level security;
alter table public.bridge_config enable row level security;
alter table public.bot_proposals enable row level security;
alter table public.bot_proposal_audit enable row level security;

drop policy if exists bot_registry_authenticated_read on public.bot_registry;
create policy bot_registry_authenticated_read on public.bot_registry
  for select to authenticated using (true);
drop policy if exists bridge_config_owner_read on public.bridge_config;
create policy bridge_config_owner_read on public.bridge_config
  for select to authenticated using (auth.uid() = owner_user_id);
drop policy if exists bot_proposals_owner_read on public.bot_proposals;
create policy bot_proposals_owner_read on public.bot_proposals
  for select to authenticated using (auth.uid() = user_id);
drop policy if exists bot_proposal_audit_owner_read on public.bot_proposal_audit;
create policy bot_proposal_audit_owner_read on public.bot_proposal_audit
  for select to authenticated using (auth.uid() = user_id);

revoke all on public.bot_registry from anon, authenticated;
grant select on public.bot_registry to authenticated;
revoke all on public.bridge_config from anon, authenticated;
grant select on public.bridge_config to authenticated;
revoke all on public.bot_proposals from anon, authenticated;
grant select on public.bot_proposals to authenticated;
revoke all on public.bot_proposal_audit from anon, authenticated;
grant select on public.bot_proposal_audit to authenticated;
revoke insert, update, delete on public.bot_jobs from anon, authenticated;

-- Only proposal-linked jobs may enter either worker claim path. This closes
-- the legacy queue shortcut while preserving workspace-review records.
create or replace function public.claim_bot_job_by_id(
  p_job_id uuid,
  p_user_id uuid,
  p_worker_id text
)
returns setof public.bot_jobs
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_worker_id is distinct from 'integrity-bot-action-worker'
     or p_job_id is null or p_user_id is null then
    raise exception 'Invalid worker claim request';
  end if;

  -- A user-initiated resume can recover a queued job or an expired claim.
  -- Exhausted attempts are terminally failed rather than left orphaned forever.
  update public.bot_jobs
     set status = 'failed', failure_code = 'max_attempts_exceeded',
         error = 'Maximum proposal execution attempts reached',
         completed_at = pg_catalog.now(), updated_at = pg_catalog.now()
   where id = p_job_id and user_id = p_user_id
     and proposal_id is not null
     and (status = 'queued' or (status = 'working' and lease_expires_at <= pg_catalog.now()))
     and attempt_count >= max_attempts;

  if found then
    update public.bot_proposals
       set status = 'failed', failure_code = 'max_attempts_exceeded',
           updated_at = pg_catalog.now()
     where bot_job_id = p_job_id and status = 'queued';
    insert into public.bot_proposal_audit(user_id, proposal_id, event_type, actor_id, details)
    select j.user_id, j.proposal_id, 'failed', null,
           pg_catalog.jsonb_build_object('failure_code','max_attempts_exceeded','job_id',j.id)
      from public.bot_jobs j where j.id = p_job_id;
    return;
  end if;

  return query
  update public.bot_jobs as j
     set status = 'working',
         attempt_count = j.attempt_count + 1,
         claimed_at = pg_catalog.now(),
         lease_expires_at = pg_catalog.now() + interval '5 minutes',
         worker_id = p_worker_id,
         claim_token = pg_catalog.gen_random_uuid(),
         started_at = coalesce(j.started_at, pg_catalog.now()),
         updated_at = pg_catalog.now()
   where j.id = p_job_id
     and j.user_id = p_user_id
     and j.job_kind = 'action'
     and j.action_type = 'assign_task'
     and j.proposal_id is not null
     and exists (
       select 1 from public.bot_proposals p
        where p.id = j.proposal_id and p.user_id = j.user_id
          and p.status = 'queued' and p.consumed_at is not null
     )
     and (j.status = 'queued' or (j.status = 'working' and j.lease_expires_at <= pg_catalog.now()))
     and j.approval_required = true
     and j.approval_status = 'approved'
     and j.attempt_count < j.max_attempts
  returning j.*;
end;
$$;
revoke all on function public.claim_bot_job_by_id(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.claim_bot_job_by_id(uuid,uuid,text) to service_role;

create or replace function public.claim_next_bot_job(p_worker_id text)
returns setof public.bot_jobs
language plpgsql
security definer
set search_path = ''
as $$
declare v_job_id uuid;
begin
  if p_worker_id is null or char_length(p_worker_id) < 1 or char_length(p_worker_id) > 120 then
    raise exception 'Invalid worker identifier';
  end if;

  select j.id into v_job_id
    from public.bot_jobs j
   where j.job_kind = 'action'
     and j.proposal_id is not null
     and exists (
       select 1 from public.bot_proposals p
        where p.id = j.proposal_id and p.user_id = j.user_id
          and p.status = 'queued' and p.consumed_at is not null
     )
     and j.status in ('queued','retry_wait')
     and j.next_attempt_at <= pg_catalog.now()
     and j.attempt_count < j.max_attempts
     and (not j.approval_required or j.approval_status = 'approved')
   order by case j.priority when 'high' then 0 when 'medium' then 1 else 2 end, j.created_at
   limit 1
   for update skip locked;

  if v_job_id is null then return; end if;

  return query
  update public.bot_jobs j
     set status='working', attempt_count=j.attempt_count + 1,
         claimed_at=pg_catalog.now(), lease_expires_at=pg_catalog.now() + interval '5 minutes',
         worker_id=p_worker_id, claim_token=pg_catalog.gen_random_uuid(),
         started_at=coalesce(j.started_at,pg_catalog.now()), updated_at=pg_catalog.now()
   where j.id=v_job_id
  returning j.*;
end;
$$;
revoke all on function public.claim_next_bot_job(text) from public, anon, authenticated;
grant execute on function public.claim_next_bot_job(text) to service_role;

-- Remove the pre-proposal assignment RPCs. All Phase 1 assignments must now
-- originate from a proposal, explicit owner approval, and proposal-linked job.
drop function if exists public.request_bot_task_assignment(uuid,uuid,text);
drop function if exists public.complete_bot_task_assignment(uuid,uuid,text);

-- Enforce append-only audit history even for privileged SQL paths.
create or replace function public.prevent_bot_proposal_audit_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'bot_proposal_audit is append-only';
end;
$$;
revoke all on function public.prevent_bot_proposal_audit_mutation() from public, anon, authenticated;
drop trigger if exists bot_proposal_audit_append_only on public.bot_proposal_audit;
create trigger bot_proposal_audit_append_only
before update or delete on public.bot_proposal_audit
for each row execute function public.prevent_bot_proposal_audit_mutation();

-- Row-level triggers do not fire for TRUNCATE; block it separately.
revoke truncate on public.bot_proposal_audit from public, anon, authenticated, service_role;
drop trigger if exists trg_bot_proposal_audit_no_truncate on public.bot_proposal_audit;
create trigger trg_bot_proposal_audit_no_truncate
  before truncate on public.bot_proposal_audit
  for each statement
  execute function public.prevent_bot_proposal_audit_mutation();

-- Owner initialization is service-role only. The Edge Function must first
-- compare the caller JWT subject with BOT_BRIDGE_OWNER_ID.
create or replace function public.initialize_bot_bridge_owner(p_owner_user_id uuid)
returns public.bridge_config
language plpgsql
security definer
set search_path = ''
as $$
declare v_config public.bridge_config%rowtype;
begin
  if p_owner_user_id is null then raise exception 'Configured owner ID is required'; end if;
  insert into public.bridge_config(singleton, owner_user_id, global_safe_mode, updated_by)
  values (true, p_owner_user_id, true, p_owner_user_id)
  on conflict (singleton) do nothing;
  select * into v_config from public.bridge_config where singleton = true for update;
  if v_config.owner_user_id is distinct from p_owner_user_id then
    raise exception 'Configured owner does not match bridge owner';
  end if;
  return v_config;
end;
$$;
revoke all on function public.initialize_bot_bridge_owner(uuid) from public, anon, authenticated;
grant execute on function public.initialize_bot_bridge_owner(uuid) to service_role;

-- Safe Mode changes are not exposed to authenticated clients. The Edge
-- Function verifies the configured owner ID before invoking this service RPC.
create or replace function public.set_bot_bridge_safe_mode(p_owner_user_id uuid, p_enabled boolean)
returns public.bridge_config
language plpgsql
security definer
set search_path = ''
as $$
declare v_config public.bridge_config%rowtype;
begin
  select * into v_config from public.bridge_config where singleton = true for update;
  if not found or v_config.owner_user_id is distinct from p_owner_user_id then
    raise exception 'Explicit bridge owner verification failed';
  end if;
  update public.bridge_config
     set global_safe_mode = p_enabled, updated_at = pg_catalog.now(), updated_by = p_owner_user_id
   where singleton = true returning * into v_config;
  insert into public.bot_proposal_audit(user_id, proposal_id, event_type, actor_id, details)
  values (p_owner_user_id, null, 'safe_mode_changed', p_owner_user_id,
    pg_catalog.jsonb_build_object('global_safe_mode', p_enabled));
  return v_config;
end;
$$;
revoke all on function public.set_bot_bridge_safe_mode(uuid,boolean) from public, anon, authenticated;
grant execute on function public.set_bot_bridge_safe_mode(uuid,boolean) to service_role;

-- Proposal creation is permitted while Safe Mode is ON. It never queues a job
-- and never changes tasks.assigned_to.
create or replace function public.create_task_assignment_proposal(
  p_user_id uuid,
  p_bot_name text,
  p_target_id uuid,
  p_assignee text,
  p_task_snapshot jsonb,
  p_target_version_hash text,
  p_approval_binding_hash text,
  p_idempotency_key text
)
returns public.bot_proposals
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_config public.bridge_config%rowtype;
  v_registry public.bot_registry%rowtype;
  v_task public.tasks%rowtype;
  v_snapshot jsonb;
  v_proposal public.bot_proposals%rowtype;
begin
  select * into v_config from public.bridge_config where singleton = true for share;
  if not found or v_config.owner_user_id is distinct from p_user_id then
    raise exception 'Explicit bridge owner verification failed';
  end if;
  if p_bot_name is null or p_assignee is null or p_target_id is null
     or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 160
     or p_target_version_hash is null or char_length(p_target_version_hash) <> 64
     or p_approval_binding_hash is null or char_length(p_approval_binding_hash) <> 64 then
    raise exception 'Invalid proposal input';
  end if;
  select * into v_registry from public.bot_registry
   where bot_name = p_bot_name for share;
  if not found or not v_registry.enabled or not ('task.assign' = any(v_registry.permitted_actions)) then
    raise exception 'Proposing bot is not enabled for task.assign';
  end if;
  select * into v_registry from public.bot_registry
   where bot_name = p_assignee for share;
  if not found or not v_registry.enabled then
    raise exception 'Assignee bot is not enabled';
  end if;

  select * into v_task from public.tasks
   where id = p_target_id and user_id = p_user_id for share;
  if not found or v_task.status = 'Done' or v_task.assigned_to is not null then
    raise exception 'Task is missing, completed, or already assigned';
  end if;
  v_snapshot := pg_catalog.jsonb_build_object(
    'id',v_task.id,'title',v_task.title,'status',v_task.status,
    'assigned_to',v_task.assigned_to,'approval_required',v_task.approval_required,
    'approval_status',v_task.approval_status,'owner_approved_by',v_task.owner_approved_by
  );
  if p_task_snapshot is distinct from v_snapshot then
    raise exception 'Task changed while proposal was being prepared';
  end if;

  insert into public.bot_proposals(
    user_id,bot_name,action_type,target_type,target_id,input_payload,
    task_snapshot,target_version_hash,approval_binding_hash,idempotency_key,
    status,expires_at
  ) values (
    p_user_id,p_bot_name,'task.assign','task',p_target_id,
    pg_catalog.jsonb_build_object('assignee',p_assignee),
    v_snapshot,p_target_version_hash,p_approval_binding_hash,p_idempotency_key,
    'pending',pg_catalog.now() + interval '24 hours'
  )
  on conflict (user_id,idempotency_key) do nothing
  returning * into v_proposal;

  if not found then
    select * into v_proposal from public.bot_proposals
     where user_id=p_user_id and idempotency_key=p_idempotency_key;
    if v_proposal.bot_name is distinct from p_bot_name
       or v_proposal.target_id is distinct from p_target_id
       or v_proposal.input_payload is distinct from pg_catalog.jsonb_build_object('assignee',p_assignee)
       or v_proposal.approval_binding_hash is distinct from p_approval_binding_hash then
      raise exception 'Idempotency key was already used for a different proposal';
    end if;
    return v_proposal;
  end if;

  insert into public.bot_proposal_audit(user_id,proposal_id,event_type,actor_id,details)
  values (p_user_id,v_proposal.id,'created',p_user_id,
    pg_catalog.jsonb_build_object('bot_name',p_bot_name,'assignee',p_assignee,'target_id',p_target_id));
  return v_proposal;
end;
$$;
revoke all on function public.create_task_assignment_proposal(uuid,text,uuid,text,jsonb,text,text,text)
  from public, anon, authenticated;
grant execute on function public.create_task_assignment_proposal(uuid,text,uuid,text,jsonb,text,text,text)
  to service_role;

-- Approval and queue insertion are one transaction. Safe Mode blocks this
-- transition. Hashes are recomputed by the shared Edge Function helper.
create or replace function public.approve_and_queue_task_assignment_proposal(
  p_user_id uuid,
  p_proposal_id uuid,
  p_recomputed_target_hash text,
  p_recomputed_binding_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_config public.bridge_config%rowtype;
  v_proposal public.bot_proposals%rowtype;
  v_task public.tasks%rowtype;
  v_snapshot jsonb;
  v_job public.bot_jobs%rowtype;
  v_assignee text;
begin
  select * into v_config from public.bridge_config where singleton = true for share;
  if not found or v_config.owner_user_id is distinct from p_user_id then
    raise exception 'Explicit bridge owner verification failed';
  end if;
  select * into v_proposal from public.bot_proposals
   where id=p_proposal_id and user_id=p_user_id for update;
  if not found or v_proposal.status <> 'pending' or v_proposal.consumed_at is not null then
    raise exception 'Proposal is not pending or has already been used';
  end if;
  if v_proposal.expires_at <= pg_catalog.now() then
    update public.bot_proposals set status='expired', failure_code='proposal_expired',
      updated_at=pg_catalog.now() where id=v_proposal.id;
    insert into public.bot_proposal_audit(user_id,proposal_id,event_type,actor_id,details)
    values(p_user_id,v_proposal.id,'expired',p_user_id,'{"reason":"expired_before_approval"}'::jsonb);
    return pg_catalog.jsonb_build_object('ok',false,'code','expired','proposal_id',v_proposal.id);
  end if;
  if v_config.global_safe_mode then raise exception 'Global Safe Mode is enabled'; end if;
  select * into v_task from public.tasks
   where id=v_proposal.target_id and user_id=p_user_id for update;
  if not found then
    update public.bot_proposals set status='stale_invalidated', failure_code='target_missing',
      updated_at=pg_catalog.now() where id=v_proposal.id;
    insert into public.bot_proposal_audit(user_id,proposal_id,event_type,actor_id,details)
    values(p_user_id,v_proposal.id,'stale_invalidated',p_user_id,'{"reason":"target_missing"}'::jsonb);
    return pg_catalog.jsonb_build_object('ok',false,'code','stale_invalidated','proposal_id',v_proposal.id);
  end if;

  if p_recomputed_target_hash is distinct from v_proposal.target_version_hash
     or p_recomputed_binding_hash is distinct from v_proposal.approval_binding_hash then
    update public.bot_proposals set status='stale_invalidated', failure_code='binding_changed',
      updated_at=pg_catalog.now() where id=v_proposal.id;
    insert into public.bot_proposal_audit(user_id,proposal_id,event_type,actor_id,details)
    values(p_user_id,v_proposal.id,'stale_invalidated',p_user_id,
      '{"reason":"recomputed_hash_mismatch"}'::jsonb);
    return pg_catalog.jsonb_build_object('ok',false,'code','stale_invalidated','proposal_id',v_proposal.id);
  end if;
  v_snapshot := pg_catalog.jsonb_build_object(
    'id',v_task.id,'title',v_task.title,'status',v_task.status,
    'assigned_to',v_task.assigned_to,'approval_required',v_task.approval_required,
    'approval_status',v_task.approval_status,'owner_approved_by',v_task.owner_approved_by
  );
  if v_snapshot is distinct from v_proposal.task_snapshot
     or v_task.status = 'Done' or v_task.assigned_to is not null then
    update public.bot_proposals set status='stale_invalidated', failure_code='target_changed',
      updated_at=pg_catalog.now() where id=v_proposal.id;
    insert into public.bot_proposal_audit(user_id,proposal_id,event_type,actor_id,details)
    values(p_user_id,v_proposal.id,'stale_invalidated',p_user_id,'{"reason":"target_changed_before_queue"}'::jsonb);
    return pg_catalog.jsonb_build_object('ok',false,'code','stale_invalidated','proposal_id',v_proposal.id);
  end if;
  if coalesce(v_task.approval_required,false)
     and (v_task.approval_status is distinct from 'approved'
       or v_task.owner_approved_by is distinct from p_user_id
       or v_task.owner_approved_at is null) then
    raise exception 'Task-level owner approval is also required';
  end if;
  if not exists(select 1 from public.bot_registry r
    where r.bot_name=v_proposal.bot_name and r.enabled
      and 'task.assign'=any(r.permitted_actions)) then
    raise exception 'Proposing bot capability is disabled';
  end if;

  v_assignee := v_proposal.input_payload->>'assignee';
  if v_assignee is null or not exists(
    select 1 from public.bot_registry
     where bot_name=v_assignee and enabled
  ) then
    raise exception 'Proposal assignee is not enabled';
  end if;

  update public.bot_proposals set status='approved', approved_at=pg_catalog.now(),
    approved_by=p_user_id, updated_at=pg_catalog.now()
   where id=v_proposal.id;
  insert into public.bot_proposal_audit(user_id,proposal_id,event_type,actor_id,details)
  values(p_user_id,v_proposal.id,'approved',p_user_id,
    pg_catalog.jsonb_build_object(
      'target_version_hash',v_proposal.target_version_hash,
      'approval_binding_hash',v_proposal.approval_binding_hash
    ));

  insert into public.bot_jobs(
    user_id,task_id,bot_name,title,instructions,status,priority,
    approval_required,approval_status,job_kind,action_type,input_payload,
    max_attempts,idempotency_key,proposal_id
  ) values (
    p_user_id,v_task.id,v_assignee,
    pg_catalog.left('Approved task assignment: ' || v_task.title, 200),
    'Execute proposal ' || v_proposal.id::text || ' created by ' || v_proposal.bot_name || '.',
    'queued','medium',true,'approved','action','assign_task',
    pg_catalog.jsonb_build_object('task_id',v_task.id,'bot_name',v_assignee,'proposal_id',v_proposal.id),
    3,'proposal:' || v_proposal.id::text,v_proposal.id
  ) returning * into v_job;

  update public.bot_proposals set status='queued',
    consumed_at=pg_catalog.now(), bot_job_id=v_job.id,
    updated_at=pg_catalog.now()
   where id=v_proposal.id;
  insert into public.bot_proposal_audit(user_id,proposal_id,event_type,actor_id,details)
  values(p_user_id,v_proposal.id,'queued',p_user_id,
    pg_catalog.jsonb_build_object('bot_job_id',v_job.id,'assignee',v_assignee));
  return pg_catalog.jsonb_build_object(
    'ok',true,'proposal_id',v_proposal.id,'job_id',v_job.id,'job_status',v_job.status
  );
end;
$$;
revoke all on function public.approve_and_queue_task_assignment_proposal(uuid,uuid,text,text)
  from public, anon, authenticated;
grant execute on function public.approve_and_queue_task_assignment_proposal(uuid,uuid,text,text)
  to service_role;

create or replace function public.reject_task_assignment_proposal(
  p_user_id uuid,
  p_proposal_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_config public.bridge_config%rowtype; v_proposal public.bot_proposals%rowtype;
begin
  select * into v_config from public.bridge_config where singleton=true for share;
  if not found or v_config.owner_user_id is distinct from p_user_id then
    raise exception 'Explicit bridge owner verification failed';
  end if;
  select * into v_proposal from public.bot_proposals
   where id=p_proposal_id and user_id=p_user_id for update;
  if not found or v_proposal.status <> 'pending' then
    raise exception 'Proposal is not awaiting a decision';
  end if;
  if v_proposal.expires_at <= pg_catalog.now() then
    update public.bot_proposals set status='expired', failure_code='proposal_expired',
      updated_at=pg_catalog.now() where id=v_proposal.id;
    insert into public.bot_proposal_audit(user_id,proposal_id,event_type,actor_id,details)
    values(p_user_id,v_proposal.id,'expired',p_user_id,'{"reason":"expired_before_rejection"}'::jsonb);
    return pg_catalog.jsonb_build_object('ok',false,'code','expired','proposal_id',v_proposal.id);
  end if;
  update public.bot_proposals set status='rejected',
    rejected_at=pg_catalog.now(), rejected_by=p_user_id,
    rejection_reason='Rejected by owner', updated_at=pg_catalog.now()
   where id=v_proposal.id returning * into v_proposal;
  insert into public.bot_proposal_audit(user_id,proposal_id,event_type,actor_id)
  values(p_user_id,v_proposal.id,'rejected',p_user_id);
  return pg_catalog.jsonb_build_object('ok',true,'proposal_id',v_proposal.id,'status','rejected');
end;
$$;
revoke all on function public.reject_task_assignment_proposal(uuid,uuid)
  from public, anon, authenticated;
grant execute on function public.reject_task_assignment_proposal(uuid,uuid) to service_role;

-- The completion RPC fences stale workers before checking any other state.
-- claim_token mismatch is a pure read result: it changes neither row.
create or replace function public.complete_proposal_task_assignment(
  p_job_id uuid,
  p_claim_token uuid,
  p_worker_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.bot_jobs%rowtype;
  v_proposal public.bot_proposals%rowtype;
  v_task public.tasks%rowtype;
  v_task_id uuid;
  v_assignee text;
  v_evidence jsonb;
begin
  select * into v_job from public.bot_jobs where id=p_job_id for update;
  if not found then
    return pg_catalog.jsonb_build_object('ok',false,'code','job_not_found');
  end if;

  -- Required first check after acquiring the row lock. Never mutate a newer claim.
  if v_job.claim_token is distinct from p_claim_token then
    return pg_catalog.jsonb_build_object('ok',false,'code','claim_mismatch');
  end if;

  -- A completed/failed job is never reclassified as lease-expired by a replay.
  if v_job.status is distinct from 'working' then
    return pg_catalog.jsonb_build_object('ok',false,'code','job_not_working');
  end if;

  -- Matching token owns this active row. An expired matching lease is now safe to fail.
  -- Do this before any other state checks so the required lease branch is deterministic.
  if v_job.lease_expires_at is null or v_job.lease_expires_at <= pg_catalog.now() then
    update public.bot_jobs set status='failed', failure_code='lease_expired',
      error='Worker lease expired before completion', completed_at=pg_catalog.now(), updated_at=pg_catalog.now()
     where id=v_job.id and claim_token=p_claim_token;
    update public.bot_proposals set status='failed', failure_code='lease_expired',
      updated_at=pg_catalog.now() where id=v_job.proposal_id and status='queued';
    insert into public.bot_proposal_audit(user_id,proposal_id,event_type,actor_id,details)
    values(v_job.user_id,v_job.proposal_id,'failed',null,'{"failure_code":"lease_expired"}'::jsonb);
    return pg_catalog.jsonb_build_object('ok',false,'code','lease_expired');
  end if;

  if p_worker_id is distinct from 'integrity-bot-action-worker' then
    return pg_catalog.jsonb_build_object('ok',false,'code','worker_unrecognized');
  end if;
  if v_job.worker_id is distinct from p_worker_id
     or v_job.job_kind is distinct from 'action'
     or v_job.action_type is distinct from 'assign_task'
     or v_job.proposal_id is null then
    return pg_catalog.jsonb_build_object('ok',false,'code','job_state_invalid');
  end if;

  select * into v_proposal from public.bot_proposals
   where id=v_job.proposal_id and user_id=v_job.user_id for update;
  if not found then
    update public.bot_jobs set status='failed', failure_code='proposal_missing',
      error='Linked proposal was not found', completed_at=pg_catalog.now(), updated_at=pg_catalog.now()
     where id=v_job.id and claim_token=p_claim_token;
    return pg_catalog.jsonb_build_object('ok',false,'code','proposal_missing');
  end if;

  v_task_id := (v_job.input_payload->>'task_id')::uuid;
  v_assignee := v_job.input_payload->>'bot_name';
  select * into v_task from public.tasks
   where id=v_task_id and user_id=v_job.user_id for update;
  if not found then
    update public.bot_jobs set status='failed', failure_code='stale_target',
      error='Task target no longer exists', completed_at=pg_catalog.now(), updated_at=pg_catalog.now()
     where id=v_job.id and claim_token=p_claim_token;
    update public.bot_proposals set status='stale_invalidated', failure_code='stale_target',
      updated_at=pg_catalog.now() where id=v_proposal.id and status='queued';
    insert into public.bot_proposal_audit(user_id,proposal_id,event_type,actor_id,details)
    values(v_job.user_id,v_proposal.id,'stale_invalidated',null,'{"failure_code":"stale_target","reason":"task_missing"}'::jsonb);
    return pg_catalog.jsonb_build_object('ok',false,'code','stale_invalidated');
  end if;
  if v_task.assigned_to is not null or v_task.status='Done'
     or (coalesce(v_task.approval_required,false)
       and (v_task.approval_status is distinct from 'approved'
         or v_task.owner_approved_by is distinct from v_job.user_id
         or v_task.owner_approved_at is null)) then
    update public.bot_jobs set status='failed', failure_code='stale_target',
      error='Task target changed or is no longer eligible', completed_at=pg_catalog.now(), updated_at=pg_catalog.now()
     where id=v_job.id and claim_token=p_claim_token;
    update public.bot_proposals set status='stale_invalidated', failure_code='stale_target',
      updated_at=pg_catalog.now() where id=v_proposal.id and status='queued';
    insert into public.bot_proposal_audit(user_id,proposal_id,event_type,actor_id,details)
    values(v_job.user_id,v_proposal.id,'stale_invalidated',null,'{"failure_code":"stale_target"}'::jsonb);
    insert into public.bot_proposal_audit(user_id,proposal_id,event_type,actor_id,details)
    values(v_job.user_id,v_proposal.id,'failed',null,'{"failure_code":"stale_target","job_id":"' || v_job.id::text || '"}'::jsonb);
    return pg_catalog.jsonb_build_object('ok',false,'code','stale_invalidated');
  end if;

  if v_assignee is null or not exists(
    select 1 from public.bot_registry
     where bot_name=v_assignee and enabled
  ) then
    update public.bot_jobs set status='failed', failure_code='invalid_assignee',
      error='Assignment target is not an enabled bot', completed_at=pg_catalog.now(), updated_at=pg_catalog.now()
     where id=v_job.id and claim_token=p_claim_token;
    update public.bot_proposals set status='failed', failure_code='invalid_assignee',
      updated_at=pg_catalog.now() where id=v_proposal.id;
    insert into public.bot_proposal_audit(user_id,proposal_id,event_type,actor_id,details)
    values(v_job.user_id,v_proposal.id,'failed',null,'{"failure_code":"invalid_assignee"}'::jsonb);
    return pg_catalog.jsonb_build_object('ok',false,'code','invalid_assignee');
  end if;

  update public.tasks set assigned_to=v_assignee, updated_at=pg_catalog.now()
   where id=v_task.id and user_id=v_job.user_id and assigned_to is null
   returning * into v_task;
  if not found or v_task.assigned_to is distinct from v_assignee then
    -- This branch is defensive; with the task row locked, a concurrent writer
    -- cannot win between the eligibility check and this update.
    update public.bot_jobs set status='failed', failure_code='stale_target',
      error='Assignment persistence could not be verified', completed_at=pg_catalog.now(), updated_at=pg_catalog.now()
     where id=v_job.id and claim_token=p_claim_token;
    update public.bot_proposals set status='stale_invalidated', failure_code='stale_target',
      updated_at=pg_catalog.now() where id=v_proposal.id;
    insert into public.bot_proposal_audit(user_id,proposal_id,event_type,actor_id,details)
    values(v_job.user_id,v_proposal.id,'stale_invalidated',null,'{"failure_code":"assignment_not_verified"}'::jsonb);
    return pg_catalog.jsonb_build_object('ok',false,'code','stale_invalidated');
  end if;

  -- Read the persisted row again before recording verified evidence.
  select * into v_task from public.tasks where id=v_task.id and user_id=v_job.user_id;
  if not found or v_task.assigned_to is distinct from v_assignee then
    raise exception 'Persisted task assignment verification failed';
  end if;

  v_evidence := pg_catalog.jsonb_build_object(
    'type','task_assignment_verification','ref_id',v_job.id::text,
    'action','task.assign','task_id',v_task.id,'task_title',v_task.title,
    'assigned_to',v_task.assigned_to,'verified',true,
    'verified_at',pg_catalog.now(),'worker_id',p_worker_id,'job_id',v_job.id
  );

  update public.bot_jobs set status='completed', result='Task assignment verified: ' || v_task.title,
    output_payload=v_evidence, completed_at=pg_catalog.now(), updated_at=pg_catalog.now(),
    error=null, failure_code=null
   where id=v_job.id and claim_token=p_claim_token and worker_id=p_worker_id
   returning * into v_job;
  if not found then raise exception 'Worker claim changed during completion'; end if;

  update public.bot_proposals set status='completed', evidence=v_evidence,
    evidence_verified_at=pg_catalog.now(), result=v_evidence, updated_at=pg_catalog.now()
   where id=v_proposal.id and status='queued';
  insert into public.bot_proposal_audit(user_id,proposal_id,event_type,actor_id,details)
  values(v_job.user_id,v_proposal.id,'completed',null,v_evidence);

  return pg_catalog.jsonb_build_object(
    'ok',true,'job_id',v_job.id,'job_status',v_job.status,
    'proposal_id',v_proposal.id,'proposal_status','completed',
    'task_id',v_task.id,'assigned_to',v_task.assigned_to,'evidence',v_evidence
  );
end;
$$;
revoke all on function public.complete_proposal_task_assignment(uuid,uuid,text)
  from public, anon, authenticated;
grant execute on function public.complete_proposal_task_assignment(uuid,uuid,text) to service_role;

comment on table public.bot_registry is 'Server-managed capability registry for the eight core bots.';
comment on table public.bridge_config is 'Singleton owner-controlled execution bridge; global_safe_mode defaults true.';
comment on table public.bot_proposals is 'Owner-bound, expiring, idempotent proposals with target snapshot and verified evidence.';
comment on table public.bot_proposal_audit is 'Append-only owner-readable history for proposal lifecycle and Safe Mode changes.';
comment on function public.complete_proposal_task_assignment(uuid,uuid,text) is
  'Service-role-only completion. Locks job, fences claim-token mismatch first, verifies lease, target, persisted assignment, and evidence.';

commit;
