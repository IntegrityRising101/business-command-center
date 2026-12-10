-- Enforce proposal linkage for every executable task assignment.
-- This migration is source-controlled on the isolated feature branch only.
-- It does not deploy itself.

create or replace function public.request_bot_task_assignment(
  p_user_id uuid,
  p_task_id uuid,
  p_bot_name text
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
begin
  raise exception 'Legacy direct task assignment is disabled. Submit an owner-review proposal instead.';
end;
$function$;

create or replace function public.claim_bot_job_by_id(
  p_job_id uuid,
  p_user_id uuid,
  p_worker_id text
)
returns setof public.bot_jobs
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_stopped boolean;
begin
  if p_worker_id is distinct from 'integrity-bot-action-worker'
     or p_job_id is null or p_user_id is null then
    raise exception 'Invalid worker claim request';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text,0));

  select is_stopped into v_stopped
  from public.bot_execution_control
  where user_id=p_user_id;

  if coalesce(v_stopped,false) then
    return;
  end if;

  return query
  update public.bot_jobs as j
  set status='working',
      attempt_count=j.attempt_count+1,
      claimed_at=pg_catalog.now(),
      lease_expires_at=pg_catalog.now()+interval '5 minutes',
      worker_id=p_worker_id,
      claim_token=pg_catalog.gen_random_uuid(),
      started_at=coalesce(j.started_at,pg_catalog.now()),
      updated_at=pg_catalog.now()
  where j.id=p_job_id
    and j.user_id=p_user_id
    and j.job_kind='action'
    and j.action_type='assign_task'
    and j.status='queued'
    and j.approval_required=true
    and j.approval_status='approved'
    and j.attempt_count<j.max_attempts
    and j.proposal_id is not null
    and exists (
      select 1
      from public.bot_proposals p
      where p.id=j.proposal_id
        and p.user_id=j.user_id
        and p.status='approved'
        and p.job_id=j.id
        and p.action_type='assign_task'
        and p.target_task_id=j.task_id
        and p.payload=j.input_payload
        and encode(extensions.digest(convert_to(p.payload::text,'UTF8'),'sha256'),'hex')=p.binding_hash
    )
  returning j.*;
end;
$function$;

create or replace function public.claim_next_bot_job(p_worker_id text)
returns setof public.bot_jobs
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_job_id uuid;
  v_user_id uuid;
  v_stopped boolean;
begin
  if p_worker_id is null
     or pg_catalog.char_length(p_worker_id)<1
     or pg_catalog.char_length(p_worker_id)>120 then
    raise exception 'Invalid worker identifier';
  end if;

  select j.id,j.user_id
  into v_job_id,v_user_id
  from public.bot_jobs j
  where j.job_kind='action'
    and j.status in ('queued','retry_wait')
    and j.next_attempt_at<=pg_catalog.now()
    and j.attempt_count<j.max_attempts
    and (not j.approval_required or j.approval_status='approved')
    and (
      (j.action_type is distinct from 'assign_task' or p_worker_id='integrity-bot-action-worker')
      and (
        j.action_type is distinct from 'assign_task'
        or (
        j.proposal_id is not null
        and exists (
          select 1
          from public.bot_proposals p
          where p.id=j.proposal_id
            and p.user_id=j.user_id
            and p.status='approved'
            and p.job_id=j.id
            and p.action_type='assign_task'
            and p.target_task_id=j.task_id
            and p.payload=j.input_payload
            and encode(extensions.digest(convert_to(p.payload::text,'UTF8'),'sha256'),'hex')=p.binding_hash
        )
      )
      )
    )
  order by case j.priority when 'high' then 0 when 'medium' then 1 else 2 end,j.created_at
  limit 1;

  if v_job_id is null then
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user_id::text,0));

  select is_stopped into v_stopped
  from public.bot_execution_control
  where user_id=v_user_id;

  if coalesce(v_stopped,false) then
    return;
  end if;

  return query
  update public.bot_jobs j
  set status='working',
      attempt_count=j.attempt_count+1,
      claimed_at=pg_catalog.now(),
      lease_expires_at=pg_catalog.now()+interval '5 minutes',
      worker_id=p_worker_id,
      claim_token=pg_catalog.gen_random_uuid(),
      started_at=coalesce(j.started_at,pg_catalog.now()),
      updated_at=pg_catalog.now()
  where j.id=v_job_id
    and j.user_id=v_user_id
    and j.status in ('queued','retry_wait')
    and j.job_kind='action'
    and j.attempt_count<j.max_attempts
    and (not j.approval_required or j.approval_status='approved')
    and (
      (j.action_type is distinct from 'assign_task' or p_worker_id='integrity-bot-action-worker')
      and (
        j.action_type is distinct from 'assign_task'
        or (
          j.proposal_id is not null
        and exists (
          select 1
          from public.bot_proposals p
          where p.id=j.proposal_id
            and p.user_id=j.user_id
            and p.status='approved'
            and p.job_id=j.id
            and p.action_type='assign_task'
            and p.target_task_id=j.task_id
            and p.payload=j.input_payload
            and encode(extensions.digest(convert_to(p.payload::text,'UTF8'),'sha256'),'hex')=p.binding_hash
        )
        )
      )
    )
  returning j.*;
end;
$function$;

create or replace function public.complete_bot_task_assignment(
  p_job_id uuid,
  p_claim_token uuid,
  p_worker_id text
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_job public.bot_jobs%rowtype;
  v_task public.tasks%rowtype;
  v_task_id uuid;
  v_bot_name text;
  v_stopped boolean;
begin
  if p_worker_id is distinct from 'integrity-bot-action-worker' then
    raise exception 'Unrecognized worker';
  end if;

  select user_id into v_job.user_id
  from public.bot_jobs
  where id=p_job_id;

  if v_job.user_id is null then
    raise exception 'Job not found';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_job.user_id::text,0));

  select is_stopped into v_stopped
  from public.bot_execution_control
  where user_id=v_job.user_id;

  if coalesce(v_stopped,false) then
    raise exception 'Bot execution is stopped for this owner';
  end if;

  select * into v_job
  from public.bot_jobs
  where id=p_job_id
    and status='working'
    and claim_token=p_claim_token
    and worker_id=p_worker_id
    and job_kind='action'
    and action_type='assign_task'
    and approval_required=true
    and approval_status='approved'
    and proposal_id is not null
    and exists (
      select 1
      from public.bot_proposals p
      where p.id=bot_jobs.proposal_id
        and p.user_id=bot_jobs.user_id
        and p.status='approved'
        and p.job_id=bot_jobs.id
        and p.action_type='assign_task'
        and p.target_task_id=bot_jobs.task_id
        and p.payload=bot_jobs.input_payload
        and encode(extensions.digest(convert_to(p.payload::text,'UTF8'),'sha256'),'hex')=p.binding_hash
    )
  for update;

  if not found then
    raise exception 'Job is not linked to a valid, approved proposal or its claim is stale';
  end if;

  v_task_id := (v_job.input_payload->>'task_id')::uuid;
  v_bot_name := v_job.input_payload->>'bot_name';

  if v_bot_name is null or v_bot_name not in (
    'Boss Bot','Tasky','Deadline Bot','Doc Bot','Scout','Brainy','Maily',
    'Cheer Bot','Program Manager Bot','Build Secretary','Secretary Bot',
    'Security & Policy Monitor'
  ) then
    raise exception 'Unregistered bot in action payload';
  end if;

  if v_job.task_id is distinct from v_task_id then
    raise exception 'Job task binding does not match its approved proposal';
  end if;

  select * into v_task
  from public.tasks
  where id=v_task_id and user_id=v_job.user_id
  for update;

  if not found then
    raise exception 'Task not found for job owner';
  end if;

  if v_task.status='Done' or v_task.assigned_to is not null then
    raise exception 'Task is no longer eligible for assignment';
  end if;

  if coalesce(v_task.approval_required,false)
     and (
       v_task.approval_status is distinct from 'approved'
       or v_task.owner_approved_by is distinct from v_job.user_id
       or v_task.owner_approved_at is null
     ) then
    raise exception 'Task requires its own owner approval before assignment';
  end if;

  update public.tasks
  set assigned_to=v_bot_name,updated_at=pg_catalog.now()
  where id=v_task.id and user_id=v_job.user_id
  returning * into v_task;

  update public.bot_jobs
  set status='completed',
      output_payload=jsonb_build_object(
        'action','assign_task',
        'task',jsonb_build_object(
          'id',v_task.id,
          'title',v_task.title,
          'status',v_task.status,
          'assigned_to',v_task.assigned_to
        )
      ),
      result='Task assigned to '||v_bot_name||'.',
      completed_at=pg_catalog.now(),
      updated_at=pg_catalog.now()
  where id=v_job.id
    and claim_token=p_claim_token
    and worker_id=p_worker_id
  returning * into v_job;

  if not found then
    raise exception 'Job completion claim was lost';
  end if;

  return jsonb_build_object(
    'job_id',v_job.id,
    'job_status',v_job.status,
    'task_id',v_task.id,
    'assigned_to',v_task.assigned_to
  );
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
