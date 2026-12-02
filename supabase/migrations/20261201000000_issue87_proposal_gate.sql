-- Issue #87: shared bot proposal gate and execution bridge.
-- Review-branch draft only. Do not apply to production until reset + SQL tests pass.
-- Initial executable capability: task.assign. Global safe mode defaults ON.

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

create table if not exists public.bridge_config (
  user_id uuid primary key references auth.users(id) on delete cascade,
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
  target_id uuid not null,
  input_payload jsonb not null default '{}'::jsonb,
  approval_binding_hash text not null,
  status text not null default 'pending'
    check (status in ('pending','approved','rejected','queued','completed','failed','expired','stale_invalidated')),
  expires_at timestamptz not null default (pg_catalog.now() + interval '24 hours'),
  approved_at timestamptz,
  approved_by uuid references auth.users(id),
  consumed_at timestamptz,
  bot_job_id uuid references public.bot_jobs(id) on delete set null,
  result jsonb,
  failure_code text,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  check (jsonb_typeof(input_payload) = 'object'),
  check (char_length(approval_binding_hash) = 64)
);

create index if not exists bot_proposals_owner_status_created_idx
  on public.bot_proposals(user_id, status, created_at desc);
create index if not exists bot_proposals_expiry_idx
  on public.bot_proposals(status, expires_at);

create table if not exists public.bot_proposal_audit (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  proposal_id uuid null references public.bot_proposals(id) on delete cascade,
  event_type text not null check (event_type in (
    'created','approved','rejected','queued','completed','failed','expired','stale_invalidated','safe_mode_changed'
  )),
  actor_id uuid references auth.users(id),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default pg_catalog.now()
);
create index if not exists bot_proposal_audit_owner_created_idx
  on public.bot_proposal_audit(user_id, created_at desc);
create index if not exists bot_proposal_audit_proposal_created_idx
  on public.bot_proposal_audit(proposal_id, created_at);

alter table public.bot_registry enable row level security;
alter table public.bridge_config enable row level security;
alter table public.bot_proposals enable row level security;
alter table public.bot_proposal_audit enable row level security;

drop policy if exists bot_registry_authenticated_read on public.bot_registry;
create policy bot_registry_authenticated_read on public.bot_registry
  for select to authenticated using (true);

drop policy if exists bridge_config_owner_read on public.bridge_config;
create policy bridge_config_owner_read on public.bridge_config
  for select to authenticated using (auth.uid() = user_id);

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

-- SHA-256 binds the proposal to its exact action, bot, target, and payload.
-- Support Supabase's common extensions schema and existing public-schema installs.
create extension if not exists pgcrypto with schema extensions;

create or replace function public.bot_proposal_binding(p_bot_name text, p_action_type text,
  p_target_type text, p_target_id uuid, p_input_payload jsonb)
returns text
language plpgsql immutable
set search_path = ''
as $
declare
  v_payload bytea := pg_catalog.convert_to(
    coalesce(p_bot_name,'') || '|' || coalesce(p_action_type,'') || '|' ||
    coalesce(p_target_type,'') || '|' || coalesce(p_target_id::text,'') || '|' ||
    coalesce(p_input_payload,'{}'::jsonb)::text, 'UTF8');
  v_hash text;
begin
  if pg_catalog.to_regprocedure('extensions.digest(bytea,text)') is not null then
    execute 'select pg_catalog.encode(extensions.digest($1, $2), ''hex'')' into v_hash using v_payload, 'sha256';
  elsif pg_catalog.to_regprocedure('public.digest(bytea,text)') is not null then
    execute 'select pg_catalog.encode(public.digest($1, $2), ''hex'')' into v_hash using v_payload, 'sha256';
  else
    raise exception 'pgcrypto SHA-256 function is unavailable';
  end if;
  return v_hash;
end;
$;
revoke all on function public.bot_proposal_binding(text,text,text,uuid,jsonb) from public, anon, authenticated;

create or replace function public.set_bot_bridge_safe_mode(p_enabled boolean)
returns public.bridge_config
language plpgsql
security definer
set search_path = ''
as $$
declare v_row public.bridge_config%rowtype;
begin
  if auth.uid() is null then raise exception 'Owner sign-in required'; end if;
  insert into public.bridge_config(user_id, global_safe_mode, updated_at, updated_by)
  values (auth.uid(), p_enabled, pg_catalog.now(), auth.uid())
  on conflict (user_id) do update
    set global_safe_mode = excluded.global_safe_mode,
        updated_at = excluded.updated_at, updated_by = excluded.updated_by
  returning * into v_row;
  insert into public.bot_proposal_audit(user_id, proposal_id, event_type, actor_id, details)
  values (auth.uid(), null, 'safe_mode_changed', auth.uid(),
    pg_catalog.jsonb_build_object('global_safe_mode', p_enabled));
  return v_row;
end;
$$;
revoke all on function public.set_bot_bridge_safe_mode(boolean) from public, anon;
grant execute on function public.set_bot_bridge_safe_mode(boolean) to authenticated;

create or replace function public.submit_bot_proposal(
  p_bot_name text, p_action_type text, p_target_id uuid, p_input_payload jsonb
)
returns public.bot_proposals
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_registry public.bot_registry%rowtype;
  v_task public.tasks%rowtype;
  v_proposal public.bot_proposals%rowtype;
  v_payload jsonb := coalesce(p_input_payload, '{}'::jsonb);
begin
  if v_user is null then raise exception 'Owner sign-in required'; end if;
  if p_action_type <> 'task.assign' then raise exception 'Action is not enabled'; end if;
  select * into v_registry from public.bot_registry where bot_name = p_bot_name for share;
  if not found or not v_registry.enabled or not ('task.assign' = any(v_registry.permitted_actions)) then
    raise exception 'Bot is not permitted to propose this action';
  end if;
  if jsonb_typeof(v_payload) <> 'object' or
     (select count(*) from jsonb_object_keys(v_payload)) <> 1 or
     not (v_payload ? 'assignee') or
     not exists (select 1 from public.bot_registry a where a.bot_name = v_payload->>'assignee') then
    raise exception 'Assignment payload must name a registered assignee bot';
  end if;
  select * into v_task from public.tasks
   where id = p_target_id and user_id = v_user for share;
  if not found or v_task.status = 'Done' or v_task.assigned_to is not null then
    raise exception 'Target task is missing, completed, or already assigned';
  end if;
  insert into public.bot_proposals(
    user_id, bot_name, action_type, target_type, target_id, input_payload,
    approval_binding_hash, status, expires_at
  ) values (
    v_user, p_bot_name, p_action_type, 'task', p_target_id, v_payload,
    public.bot_proposal_binding(p_bot_name,p_action_type,'task',p_target_id,v_payload),
    'pending', pg_catalog.now() + interval '24 hours'
  ) returning * into v_proposal;
  insert into public.bot_proposal_audit(user_id, proposal_id, event_type, actor_id, details)
  values (v_user, v_proposal.id, 'created', v_user,
    pg_catalog.jsonb_build_object('bot_name',p_bot_name,'action_type',p_action_type,'target_id',p_target_id));
  return v_proposal;
end;
$$;
revoke all on function public.submit_bot_proposal(text,text,uuid,jsonb) from public, anon;
grant execute on function public.submit_bot_proposal(text,text,uuid,jsonb) to authenticated;

create or replace function public.review_bot_proposal(p_proposal_id uuid, p_approve boolean)
returns public.bot_proposals
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_p public.bot_proposals%rowtype;
  v_expected text;
begin
  if v_user is null then raise exception 'Owner sign-in required'; end if;
  select * into v_p from public.bot_proposals
   where id = p_proposal_id and user_id = v_user for update;
  if not found or v_p.status <> 'pending' then raise exception 'Proposal is not awaiting review'; end if;
  if v_p.expires_at <= pg_catalog.now() then
    update public.bot_proposals set status='expired', updated_at=pg_catalog.now()
     where id=v_p.id returning * into v_p;
    insert into public.bot_proposal_audit(user_id,proposal_id,event_type,actor_id)
    values(v_user,v_p.id,'expired',v_user);
    return v_p;
  end if;
  v_expected := public.bot_proposal_binding(v_p.bot_name,v_p.action_type,v_p.target_type,v_p.target_id,v_p.input_payload);
  if v_expected is distinct from v_p.approval_binding_hash then
    update public.bot_proposals set status='stale_invalidated', updated_at=pg_catalog.now()
     where id=v_p.id returning * into v_p;
    insert into public.bot_proposal_audit(user_id,proposal_id,event_type,actor_id)
    values(v_user,v_p.id,'stale_invalidated',v_user);
    return v_p;
  end if;
  if p_approve then
    update public.bot_proposals set status='approved', approved_at=pg_catalog.now(),
      approved_by=v_user, updated_at=pg_catalog.now()
     where id=v_p.id returning * into v_p;
    insert into public.bot_proposal_audit(user_id,proposal_id,event_type,actor_id)
    values(v_user,v_p.id,'approved',v_user);
  else
    update public.bot_proposals set status='rejected', approved_at=pg_catalog.now(),
      approved_by=v_user, updated_at=pg_catalog.now()
     where id=v_p.id returning * into v_p;
    insert into public.bot_proposal_audit(user_id,proposal_id,event_type,actor_id)
    values(v_user,v_p.id,'rejected',v_user);
  end if;
  return v_p;
end;
$$;
revoke all on function public.review_bot_proposal(uuid,boolean) from public, anon;
grant execute on function public.review_bot_proposal(uuid,boolean) to authenticated;

-- Atomically revalidates owner approval, safe mode, exact binding and target,
-- then creates one queued action job and consumes the proposal.
create or replace function public.queue_approved_bot_proposal(p_proposal_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p public.bot_proposals%rowtype;
  v_task public.tasks%rowtype;
  v_config public.bridge_config%rowtype;
  v_job public.bot_jobs%rowtype;
  v_hash text;
  v_key text;
begin
  if p_user_id is null then raise exception 'Owner ID required'; end if;
  select * into v_p from public.bot_proposals
   where id=p_proposal_id and user_id=p_user_id for update;
  if not found or v_p.status <> 'approved' or v_p.consumed_at is not null then
    raise exception 'Proposal is not approved or has already been consumed';
  end if;
  if v_p.expires_at <= pg_catalog.now() then
    update public.bot_proposals set status='expired', updated_at=pg_catalog.now() where id=v_p.id;
    insert into public.bot_proposal_audit(user_id,proposal_id,event_type,details)
    values(p_user_id,v_p.id,'expired','{}'::jsonb);
    return pg_catalog.jsonb_build_object('queued',false,'status','expired','proposal_id',v_p.id);
  end if;
  select * into v_config from public.bridge_config where user_id=p_user_id;
  if not found or v_config.global_safe_mode then raise exception 'Global safe mode is enabled'; end if;
  if v_p.action_type <> 'task.assign' or v_p.target_type <> 'task' then
    raise exception 'Action is not enabled in this release';
  end if;
  if not exists(select 1 from public.bot_registry r
    where r.bot_name=v_p.bot_name and r.enabled and v_p.action_type=any(r.permitted_actions)) then
    raise exception 'Bot capability is disabled';
  end if;
  v_hash := public.bot_proposal_binding(v_p.bot_name,v_p.action_type,v_p.target_type,v_p.target_id,v_p.input_payload);
  if v_hash is distinct from v_p.approval_binding_hash then
    update public.bot_proposals set status='stale_invalidated', updated_at=pg_catalog.now() where id=v_p.id;
    insert into public.bot_proposal_audit(user_id,proposal_id,event_type)
    values(p_user_id,v_p.id,'stale_invalidated');
    return pg_catalog.jsonb_build_object('queued',false,'status','stale_invalidated','proposal_id',v_p.id,'reason','binding_changed');
  end if;
  select * into v_task from public.tasks
   where id=v_p.target_id and user_id=p_user_id for update;
  if not found or v_task.status='Done' or v_task.assigned_to is not null then
    update public.bot_proposals set status='stale_invalidated', updated_at=pg_catalog.now() where id=v_p.id;
    insert into public.bot_proposal_audit(user_id,proposal_id,event_type)
    values(p_user_id,v_p.id,'stale_invalidated');
    return pg_catalog.jsonb_build_object('queued',false,'status','stale_invalidated','proposal_id',v_p.id,'reason','task_changed');
  end if;
  if coalesce(v_task.approval_required,false) and
     (v_task.approval_status is distinct from 'approved'
       or v_task.owner_approved_by is distinct from p_user_id
       or v_task.owner_approved_at is null) then
    raise exception 'Task-level owner approval is also required';
  end if;
  v_key := 'proposal:' || v_p.id::text;
  insert into public.bot_jobs(
    user_id,task_id,bot_name,title,instructions,status,priority,
    approval_required,approval_status,job_kind,action_type,input_payload,
    max_attempts,idempotency_key
  ) values (
    p_user_id,v_task.id,v_p.bot_name,'Approved assignment: ' || v_task.title,
    'Execute the owner-approved task assignment proposal ' || v_p.id::text,
    'queued','medium',true,'approved','action','assign_task',
    pg_catalog.jsonb_build_object('task_id',v_task.id,'bot_name',v_p.input_payload->>'assignee','proposal_id',v_p.id),
    1,v_key
  ) returning * into v_job;
  update public.bot_proposals set status='queued', consumed_at=pg_catalog.now(),
    bot_job_id=v_job.id, updated_at=pg_catalog.now()
   where id=v_p.id;
  insert into public.bot_proposal_audit(user_id,proposal_id,event_type,details)
  values(p_user_id,v_p.id,'queued',pg_catalog.jsonb_build_object('bot_job_id',v_job.id));
  return pg_catalog.jsonb_build_object('proposal_id',v_p.id,'job_id',v_job.id,'job_status',v_job.status);
end;
$$;
revoke all on function public.queue_approved_bot_proposal(uuid,uuid) from public, anon, authenticated;
grant execute on function public.queue_approved_bot_proposal(uuid,uuid) to service_role;

comment on table public.bot_registry is 'Server-managed bot allowlist and per-bot action capabilities.';
comment on table public.bot_proposals is 'Owner-scoped proposals; approval binds one immutable action and target.';
comment on table public.bot_proposal_audit is 'Append-only history of proposal and safe-mode decisions.';
comment on table public.bridge_config is 'Owner-specific execution bridge controls; global safe mode defaults on.';
comment on function public.queue_approved_bot_proposal(uuid,uuid) is
  'Service-role-only atomic proposal-to-job queue transition. Does not itself execute the task mutation.';

commit;
