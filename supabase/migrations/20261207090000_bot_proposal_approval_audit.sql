-- Proposal approval and audit foundation for Integrity Rising BCC.
-- This migration is intended for a fresh environment. It mirrors the live
-- production schema changes applied on 2026-12-07.

create extension if not exists pgcrypto with schema extensions;

create table public.bot_proposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  requesting_bot text not null check (char_length(btrim(requesting_bot)) between 1 and 120),
  action_type text not null check (action_type in ('assign_task')),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  explanation text not null check (char_length(explanation) between 1 and 4000),
  risk_level text not null default 'low' check (risk_level in ('low','medium','high')),
  target_task_id uuid not null references public.tasks(id) on delete restrict,
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  binding_hash text not null check (binding_hash ~ '^[0-9a-f]{64}$'),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 160),
  status text not null default 'pending'
    check (status in ('pending','approved','rejected','cancelled','expired','executed','failed')),
  expires_at timestamptz,
  decided_at timestamptz,
  decided_by uuid references auth.users(id),
  decision_reason text check (decision_reason is null or char_length(decision_reason) <= 2000),
  job_id uuid references public.bot_jobs(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bot_proposals_owner_idempotency_uidx unique (user_id, idempotency_key),
  constraint bot_proposals_job_id_uidx unique (job_id)
);

create index bot_proposals_owner_status_created_idx
  on public.bot_proposals (user_id, status, created_at desc);

create table public.bot_proposal_audit (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references public.bot_proposals(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  event_type text not null check (event_type in
    ('submitted','approved','rejected','cancelled','expired','job_created','executed','failed')),
  actor_type text not null check (actor_type in ('owner','bot','system')),
  actor_id uuid references auth.users(id),
  before_snapshot jsonb,
  after_snapshot jsonb,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);

create index bot_proposal_audit_owner_time_idx
  on public.bot_proposal_audit (user_id, created_at desc);
create index bot_proposal_audit_proposal_time_idx
  on public.bot_proposal_audit (proposal_id, created_at desc);

alter table public.bot_jobs
  add column proposal_id uuid references public.bot_proposals(id) on delete restrict;

create unique index bot_jobs_proposal_id_uidx
  on public.bot_jobs(proposal_id) where proposal_id is not null;

alter table public.bot_proposals enable row level security;
alter table public.bot_proposal_audit enable row level security;

revoke all on public.bot_proposals from anon, authenticated;
revoke all on public.bot_proposal_audit from anon, authenticated;
grant select, insert on public.bot_proposals to authenticated;
grant update (status, decided_at, decided_by, decision_reason)
  on public.bot_proposals to authenticated;
grant select on public.bot_proposal_audit to authenticated;
grant select, insert on public.bot_proposals to service_role;
grant select, insert on public.bot_proposal_audit to service_role;
revoke update, delete, truncate on public.bot_proposals from service_role;
revoke update, delete, truncate on public.bot_proposal_audit from service_role;

create policy "Owners can view their bot proposals"
  on public.bot_proposals for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Owners can submit their own bot proposals"
  on public.bot_proposals for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Owners can decide pending bot proposals"
  on public.bot_proposals for update to authenticated
  using ((select auth.uid()) = user_id and status = 'pending')
  with check (
    (select auth.uid()) = user_id
    and status in ('approved','rejected')
    and decided_by = (select auth.uid())
    and decided_at is not null
    and (status = 'rejected' or expires_at is null or expires_at > now())
    and exists (
      select 1 from public.tasks t
      where t.id = target_task_id
        and t.user_id = (select auth.uid())
        and t.status <> 'Done'
    )
  );
create policy "Owners can view their proposal audit"
  on public.bot_proposal_audit for select to authenticated
  using ((select auth.uid()) = user_id);

create or replace function public.prevent_bot_proposal_audit_mutation()
returns trigger language plpgsql set search_path = ''
as $$
begin
  raise exception 'bot_proposal_audit is append-only';
end;
$$;
revoke all on function public.prevent_bot_proposal_audit_mutation() from public,anon,authenticated;
create trigger bot_proposal_audit_no_update_delete
  before update or delete on public.bot_proposal_audit
  for each row execute function public.prevent_bot_proposal_audit_mutation();
create trigger bot_proposal_audit_no_truncate
  before truncate on public.bot_proposal_audit
  for each statement execute function public.prevent_bot_proposal_audit_mutation();

create or replace function public.audit_bot_proposal_submission()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is distinct from new.user_id then
    raise exception 'Proposal owner does not match authenticated user';
  end if;
  insert into public.bot_proposal_audit
    (proposal_id,user_id,event_type,actor_type,actor_id,after_snapshot,metadata)
  values
    (new.id,new.user_id,'submitted','bot',null,to_jsonb(new),
     jsonb_build_object('requesting_bot',new.requesting_bot,'action_type',new.action_type));
  return new;
end;
$$;
revoke all on function public.audit_bot_proposal_submission() from public,anon,authenticated,service_role;
create trigger bot_proposals_audit_submission
  after insert on public.bot_proposals
  for each row execute function public.audit_bot_proposal_submission();

create or replace function public.audit_bot_proposal_decision()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.status not in ('approved','rejected') then
    return new;
  end if;
  insert into public.bot_proposal_audit
    (proposal_id,user_id,event_type,actor_type,actor_id,before_snapshot,after_snapshot,metadata)
  values
    (new.id,new.user_id,new.status,'owner',new.decided_by,to_jsonb(old),to_jsonb(new),
     jsonb_build_object('decision_reason',new.decision_reason));
  return new;
end;
$$;
revoke all on function public.audit_bot_proposal_decision() from public,anon,authenticated,service_role;
create trigger bot_proposals_audit_decision
  after update of status on public.bot_proposals
  for each row when (old.status is distinct from new.status)
  execute function public.audit_bot_proposal_decision();

create or replace function public.create_bot_job_from_approved_proposal()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_task public.tasks%rowtype;
  v_bot_name text;
  v_payload jsonb;
  v_job public.bot_jobs%rowtype;
begin
  if old.status is distinct from 'approved' and new.status = 'approved' then
    v_payload := new.payload;
    if new.action_type <> 'assign_task'
       or v_payload->>'task_id' is distinct from new.target_task_id::text
       or coalesce(v_payload->>'bot_name','') not in
         ('Boss Bot','Tasky','Deadline Bot','Doc Bot','Scout','Brainy','Maily',
          'Cheer Bot','Program Manager Bot','Build Secretary','Secretary Bot',
          'Security & Policy Monitor')
       or encode(extensions.digest(convert_to(v_payload::text,'UTF8'),'sha256'),'hex') <> new.binding_hash
    then raise exception 'Proposal binding or allowed action validation failed'; end if;

    v_bot_name := v_payload->>'bot_name';
    select * into v_task from public.tasks
    where id = new.target_task_id and user_id = new.user_id for update;
    if not found or v_task.status = 'Done' or v_task.assigned_to is not null then
      raise exception 'Target task is no longer available for assignment';
    end if;
    if coalesce(v_task.approval_required,false)
       and (v_task.approval_status is distinct from 'approved'
         or v_task.owner_approved_by is distinct from new.user_id
         or v_task.owner_approved_at is null)
    then raise exception 'Target task requires its own owner approval'; end if;

    insert into public.bot_jobs
      (user_id,task_id,bot_name,title,instructions,status,priority,job_kind,action_type,
       input_payload,approval_required,approval_status,max_attempts,idempotency_key,proposal_id)
    values
      (new.user_id,new.target_task_id,v_bot_name,'Owner-approved proposal: ' || new.title,
       new.explanation,'queued','medium','action','assign_task',v_payload,true,'approved',1,
       'proposal:' || new.id::text,new.id)
    returning * into v_job;

    update public.bot_proposals set job_id = v_job.id, updated_at = now()
    where id = new.id and user_id = new.user_id;

    insert into public.bot_proposal_audit
      (proposal_id,user_id,event_type,actor_type,actor_id,after_snapshot,metadata)
    values
      (new.id,new.user_id,'job_created','system',null,to_jsonb(v_job),
       jsonb_build_object('job_id',v_job.id,'binding_hash_verified',true));
  end if;
  return new;
end;
$$;
revoke all on function public.create_bot_job_from_approved_proposal() from public,anon,authenticated,service_role;
create trigger bot_proposals_create_job_after_approval
  after update of status on public.bot_proposals
  for each row
  when (old.status is distinct from new.status and new.status = 'approved')
  execute function public.create_bot_job_from_approved_proposal();

create or replace function public.sync_bot_proposal_execution_result()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_status text; v_event text;
begin
  if new.proposal_id is null or old.status is not distinct from new.status then return new; end if;
  if new.status = 'completed' then v_status := 'executed'; v_event := 'executed';
  elsif new.status = 'failed' then v_status := 'failed'; v_event := 'failed';
  else return new; end if;

  update public.bot_proposals set status = v_status, updated_at = now()
  where id = new.proposal_id and user_id = new.user_id and status = 'approved';

  insert into public.bot_proposal_audit
    (proposal_id,user_id,event_type,actor_type,actor_id,after_snapshot,metadata)
  values
    (new.proposal_id,new.user_id,v_event,'system',null,to_jsonb(new),
     jsonb_build_object('job_id',new.id,'job_status',new.status,'failure_code',new.failure_code));
  return new;
end;
$$;
revoke all on function public.sync_bot_proposal_execution_result() from public,anon,authenticated,service_role;
create trigger bot_jobs_sync_proposal_result
  after update of status on public.bot_jobs
  for each row
  when (old.status is distinct from new.status and new.proposal_id is not null)
  execute function public.sync_bot_proposal_execution_result();

create or replace function public.submit_bot_proposal(
  p_task_id uuid,p_bot_name text,p_title text,p_explanation text,
  p_risk_level text,p_idempotency_key text
)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_task public.tasks%rowtype;
  v_payload jsonb;
  v_hash text;
  v_proposal public.bot_proposals%rowtype;
begin
  if v_owner is null then raise exception 'Authentication required'; end if;
  if p_task_id is null or p_bot_name not in
      ('Boss Bot','Tasky','Deadline Bot','Doc Bot','Scout','Brainy','Maily','Cheer Bot',
       'Program Manager Bot','Build Secretary','Secretary Bot','Security & Policy Monitor')
     or p_title is null or char_length(btrim(p_title)) not between 1 and 200
     or p_explanation is null or char_length(p_explanation) not between 1 and 4000
     or p_risk_level not in ('low','medium','high')
     or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 160
  then raise exception 'Invalid proposal details'; end if;

  select * into v_task from public.tasks
  where id=p_task_id and user_id=v_owner for update;
  if not found or v_task.status='Done' or v_task.assigned_to is not null then
    raise exception 'Target task is missing, completed, or already assigned'; end if;
  if coalesce(v_task.approval_required,false)
     and (v_task.approval_status is distinct from 'approved'
       or v_task.owner_approved_by is distinct from v_owner or v_task.owner_approved_at is null)
  then raise exception 'Target task requires its own owner approval'; end if;

  v_payload := jsonb_build_object('bot_name',p_bot_name,'task_id',p_task_id::text);
  v_hash := encode(extensions.digest(convert_to(v_payload::text,'UTF8'),'sha256'),'hex');

  insert into public.bot_proposals
    (user_id,requesting_bot,action_type,title,explanation,risk_level,target_task_id,
     payload,binding_hash,idempotency_key,expires_at)
  values
    (v_owner,p_bot_name,'assign_task',btrim(p_title),p_explanation,p_risk_level,p_task_id,
     v_payload,v_hash,p_idempotency_key,now()+interval '24 hours')
  on conflict (user_id,idempotency_key) do nothing
  returning * into v_proposal;

  if v_proposal.id is null then
    select * into v_proposal from public.bot_proposals
    where user_id=v_owner and idempotency_key=p_idempotency_key;
  end if;

  return jsonb_build_object('proposal_id',v_proposal.id,'status',v_proposal.status,
    'action_type',v_proposal.action_type,'expires_at',v_proposal.expires_at,'job_id',v_proposal.job_id);
end;
$$;
revoke all on function public.submit_bot_proposal(uuid,text,text,text,text,text) from public,anon;
grant execute on function public.submit_bot_proposal(uuid,text,text,text,text,text) to authenticated;
