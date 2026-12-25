-- Owner-controlled, server-enforced stop for all bot job execution.
-- The control row is private to the owner and writable only through service-role RPCs
-- called by the authenticated bot-execution-control Edge Function.

create table if not exists public.bot_execution_control (
  user_id uuid primary key references auth.users(id) on delete cascade,
  is_stopped boolean not null default false,
  reason text,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default pg_catalog.now()
);
alter table public.bot_execution_control enable row level security;
revoke all on public.bot_execution_control from public, anon, authenticated;
grant select, insert, update on public.bot_execution_control to service_role;

create table if not exists public.bot_execution_control_audit (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null check (action in ('stop','resume')),
  reason text,
  actor_id uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default pg_catalog.now()
);
create index if not exists bot_execution_control_audit_owner_time_idx
  on public.bot_execution_control_audit(user_id, created_at desc);
alter table public.bot_execution_control_audit enable row level security;
revoke all on public.bot_execution_control_audit from public, anon, authenticated;
grant select, insert on public.bot_execution_control_audit to service_role;

create or replace function public.get_bot_execution_stop(p_user_id uuid)
returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare v_control public.bot_execution_control%rowtype;
begin
  if p_user_id is null then raise exception 'Owner is required'; end if;
  select * into v_control from public.bot_execution_control where user_id=p_user_id;
  if not found then
    return jsonb_build_object('is_stopped',false,'reason',null,'updated_at',null);
  end if;
  return jsonb_build_object('is_stopped',v_control.is_stopped,'reason',v_control.reason,'updated_at',v_control.updated_at);
end;
$function$;

create or replace function public.set_bot_execution_stop(p_user_id uuid,p_stopped boolean,p_reason text default null)
returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare v_previous boolean; v_reason text;
begin
  if p_user_id is null or p_stopped is null then raise exception 'Owner and stop state are required'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text,0));
  v_reason := nullif(pg_catalog.left(pg_catalog.btrim(coalesce(p_reason,'')),500),'');
  insert into public.bot_execution_control(user_id,is_stopped,reason,updated_by,updated_at)
  values(p_user_id,p_stopped,v_reason,p_user_id,pg_catalog.now())
  on conflict(user_id) do update set
    is_stopped=excluded.is_stopped,
    reason=case when excluded.is_stopped then excluded.reason else null end,
    updated_by=excluded.updated_by,
    updated_at=pg_catalog.now()
  returning is_stopped into v_previous;
  insert into public.bot_execution_control_audit(user_id,action,reason,actor_id)
  values(p_user_id,case when p_stopped then 'stop' else 'resume' end,v_reason,p_user_id);
  return public.get_bot_execution_stop(p_user_id);
end;
$function$;

revoke all on function public.get_bot_execution_stop(uuid) from public,anon,authenticated;
revoke all on function public.set_bot_execution_stop(uuid,boolean,text) from public,anon,authenticated;
grant execute on function public.get_bot_execution_stop(uuid) to service_role;
grant execute on function public.set_bot_execution_stop(uuid,boolean,text) to service_role;

-- One owner-scoped advisory lock serializes stop/resume with every execution phase.
create or replace function public.enforce_bot_execution_stop()
returns trigger language plpgsql security definer set search_path to ''
as $function$
declare v_stopped boolean;
begin
  if (new.job_kind='action' and new.status in ('queued','working','completed'))
     or new.status='working' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.user_id::text,0));
    select c.is_stopped into v_stopped
      from public.bot_execution_control c where c.user_id=new.user_id;
    if coalesce(v_stopped,false) then
      raise exception 'Bot execution is stopped for this owner. Resume execution from the owner control panel.';
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function public.enforce_bot_execution_stop() from public,anon,authenticated;
drop trigger if exists bot_jobs_enforce_execution_stop on public.bot_jobs;
create trigger bot_jobs_enforce_execution_stop
before insert or update of status,job_kind on public.bot_jobs
for each row execute function public.enforce_bot_execution_stop();

create or replace function public.request_bot_task_assignment(p_user_id uuid,p_task_id uuid,p_bot_name text)
returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare v_task public.tasks%rowtype; v_job public.bot_jobs%rowtype; v_stopped boolean;
begin
  if p_user_id is null or p_task_id is null or p_bot_name is null or p_bot_name not in
    ('Boss Bot','Tasky','Deadline Bot','Doc Bot','Scout','Brainy','Maily','Cheer Bot','Program Manager Bot','Build Secretary','Secretary Bot','Security & Policy Monitor')
  then raise exception 'Invalid owner, task, or registered bot'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text,0));
  select is_stopped into v_stopped from public.bot_execution_control where user_id=p_user_id;
  if coalesce(v_stopped,false) then raise exception 'Bot execution is stopped for this owner'; end if;
  select * into v_task from public.tasks where id=p_task_id and user_id=p_user_id for update;
  if not found then raise exception 'Task not found in owner account'; end if;
  if v_task.status='Done' or v_task.assigned_to is not null then raise exception 'Only unassigned, open tasks can be assigned'; end if;
  if coalesce(v_task.approval_required,false) and
     (v_task.approval_status is distinct from 'approved' or v_task.owner_approved_by is distinct from p_user_id or v_task.owner_approved_at is null)
  then raise exception 'Task requires owner approval before assignment'; end if;
  insert into public.bot_jobs(user_id,task_id,bot_name,title,instructions,status,priority,job_kind,action_type,input_payload,approval_required,approval_status,max_attempts,idempotency_key)
  values(p_user_id,p_task_id,p_bot_name,'Owner-approved task assignment: '||v_task.title,
    'Owner explicitly approved assigning this open task to '||p_bot_name||'.','queued','medium','action','assign_task',
    jsonb_build_object('task_id',v_task.id,'bot_name',p_bot_name),true,'approved',1,
    'assign-task:'||v_task.id::text||':'||p_bot_name)
  returning * into v_job;
  return jsonb_build_object('job_id',v_job.id,'job_status',v_job.status,'task_id',v_task.id,'task_title',v_task.title,'assigned_to',v_task.assigned_to);
end;
$function$;

create or replace function public.claim_bot_job_by_id(p_job_id uuid,p_user_id uuid,p_worker_id text)
returns setof public.bot_jobs language plpgsql security definer set search_path to ''
as $function$
declare v_stopped boolean;
begin
  if p_worker_id is distinct from 'integrity-bot-action-worker' or p_job_id is null or p_user_id is null
  then raise exception 'Invalid worker claim request'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text,0));
  select is_stopped into v_stopped from public.bot_execution_control where user_id=p_user_id;
  if coalesce(v_stopped,false) then return; end if;
  return query update public.bot_jobs as j
    set status='working',attempt_count=j.attempt_count+1,claimed_at=pg_catalog.now(),
      lease_expires_at=pg_catalog.now()+interval '5 minutes',worker_id=p_worker_id,
      claim_token=pg_catalog.gen_random_uuid(),started_at=coalesce(j.started_at,pg_catalog.now()),updated_at=pg_catalog.now()
    where j.id=p_job_id and j.user_id=p_user_id and j.job_kind='action' and j.action_type='assign_task'
      and j.status='queued' and j.approval_required=true and j.approval_status='approved'
      and j.attempt_count<j.max_attempts
    returning j.*;
end;
$function$;

create or replace function public.claim_next_bot_job(p_worker_id text)
returns setof public.bot_jobs language plpgsql security definer set search_path to ''
as $function$
declare v_job_id uuid; v_user_id uuid; v_stopped boolean;
begin
  if p_worker_id is null or pg_catalog.char_length(p_worker_id)<1 or pg_catalog.char_length(p_worker_id)>120
  then raise exception 'Invalid worker identifier'; end if;
  select j.id,j.user_id into v_job_id,v_user_id
    from public.bot_jobs j
    where j.job_kind='action' and j.status in ('queued','retry_wait')
      and j.next_attempt_at<=pg_catalog.now() and j.attempt_count<j.max_attempts
      and (not j.approval_required or j.approval_status='approved')
    order by case j.priority when 'high' then 0 when 'medium' then 1 else 2 end,j.created_at
    limit 1;
  if v_job_id is null then return; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user_id::text,0));
  select is_stopped into v_stopped from public.bot_execution_control where user_id=v_user_id;
  if coalesce(v_stopped,false) then return; end if;
  return query update public.bot_jobs j
    set status='working',attempt_count=j.attempt_count+1,claimed_at=pg_catalog.now(),
      lease_expires_at=pg_catalog.now()+interval '5 minutes',worker_id=p_worker_id,
      claim_token=pg_catalog.gen_random_uuid(),started_at=coalesce(j.started_at,pg_catalog.now()),updated_at=pg_catalog.now()
    where j.id=v_job_id and j.user_id=v_user_id and j.status in ('queued','retry_wait')
      and j.job_kind='action' and j.attempt_count<j.max_attempts
      and (not j.approval_required or j.approval_status='approved')
    returning j.*;
end;
$function$;

create or replace function public.complete_bot_task_assignment(p_job_id uuid,p_claim_token uuid,p_worker_id text)
returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare v_job public.bot_jobs%rowtype; v_task public.tasks%rowtype; v_task_id uuid; v_bot_name text; v_stopped boolean;
begin
  if p_worker_id is distinct from 'integrity-bot-action-worker' then raise exception 'Unrecognized worker'; end if;
  select user_id into v_job.user_id from public.bot_jobs where id=p_job_id;
  if v_job.user_id is null then raise exception 'Job not found'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_job.user_id::text,0));
  select is_stopped into v_stopped from public.bot_execution_control where user_id=v_job.user_id;
  if coalesce(v_stopped,false) then raise exception 'Bot execution is stopped for this owner'; end if;
  select * into v_job from public.bot_jobs
    where id=p_job_id and status='working' and claim_token=p_claim_token and worker_id=p_worker_id
      and job_kind='action' and action_type='assign_task' and approval_status='approved'
    for update;
  if not found then raise exception 'Job claim is stale or not approved'; end if;
  v_task_id := (v_job.input_payload->>'task_id')::uuid;
  v_bot_name := v_job.input_payload->>'bot_name';
  if v_bot_name is null or v_bot_name not in
    ('Boss Bot','Tasky','Deadline Bot','Doc Bot','Scout','Brainy','Maily','Cheer Bot','Program Manager Bot','Build Secretary','Secretary Bot','Security & Policy Monitor')
  then raise exception 'Unregistered bot in action payload'; end if;
  select * into v_task from public.tasks where id=v_task_id and user_id=v_job.user_id for update;
  if not found then raise exception 'Task not found for job owner'; end if;
  if v_task.status='Done' or v_task.assigned_to is not null then raise exception 'Task is no longer eligible for assignment'; end if;
  if coalesce(v_task.approval_required,false) and
    (v_task.approval_status is distinct from 'approved' or v_task.owner_approved_by is distinct from v_job.user_id or v_task.owner_approved_at is null)
  then raise exception 'Task requires owner approval before assignment'; end if;
  update public.tasks set assigned_to=v_bot_name,updated_at=pg_catalog.now()
    where id=v_task.id and user_id=v_job.user_id returning * into v_task;
  update public.bot_jobs set status='completed',
    output_payload=jsonb_build_object('action','assign_task','task',jsonb_build_object('id',v_task.id,'title',v_task.title,'status',v_task.status,'assigned_to',v_task.assigned_to)),
    result='Task assigned to '||v_bot_name||'.',completed_at=pg_catalog.now(),updated_at=pg_catalog.now()
    where id=v_job.id and claim_token=p_claim_token and worker_id=p_worker_id returning * into v_job;
  if not found then raise exception 'Job completion claim was lost'; end if;
  return jsonb_build_object('job_id',v_job.id,'job_status',v_job.status,'task_id',v_task.id,'assigned_to',v_task.assigned_to);
end;
$function$;

revoke all on function public.request_bot_task_assignment(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.claim_bot_job_by_id(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.claim_next_bot_job(text) from public,anon,authenticated;
revoke all on function public.complete_bot_task_assignment(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.request_bot_task_assignment(uuid,uuid,text) to service_role;
grant execute on function public.claim_bot_job_by_id(uuid,uuid,text) to service_role;
grant execute on function public.claim_next_bot_job(text) to service_role;
grant execute on function public.complete_bot_task_assignment(uuid,uuid,text) to service_role;
