-- Provenance: recovered verbatim from the applied production migration ledger.
-- Original migration version: 20261130193645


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
declare
  v_task public.tasks%rowtype;
  v_job public.bot_jobs%rowtype;
begin
  if p_user_id is null or p_task_id is null or p_bot_name is null or p_bot_name not in (
    'Boss Bot','Tasky','Deadline Bot','Doc Bot','Scout','Brainy','Maily',
    'Cheer Bot','Program Manager Bot','Build Secretary','Secretary Bot',
    'Security & Policy Monitor'
  ) then
    raise exception 'Invalid owner, task, or registered bot';
  end if;

  select * into v_task
    from public.tasks
   where id = p_task_id and user_id = p_user_id
   for update;

  if not found then raise exception 'Task not found in owner account'; end if;
  if v_task.status = 'Done' or v_task.assigned_to is not null then
    raise exception 'Only unassigned, open tasks can be assigned';
  end if;
  if coalesce(v_task.approval_required, false)
     and (v_task.approval_status is distinct from 'approved'
       or v_task.owner_approved_by is distinct from p_user_id
       or v_task.owner_approved_at is null) then
    raise exception 'Task requires owner approval before assignment';
  end if;

  insert into public.bot_jobs (
    user_id, task_id, bot_name, title, instructions, status, priority, job_kind,
    action_type, input_payload, approval_required, approval_status,
    max_attempts, idempotency_key
  ) values (
    p_user_id, p_task_id, p_bot_name,
    'Owner-approved task assignment: ' || v_task.title,
    'Owner explicitly approved assigning this open task to ' || p_bot_name || '.',
    'queued', 'medium', 'action', 'assign_task',
    jsonb_build_object('task_id', v_task.id, 'bot_name', p_bot_name),
    true, 'approved', 1,
    'assign-task:' || v_task.id::text || ':' || p_bot_name
  )
  returning * into v_job;

  return jsonb_build_object(
    'job_id', v_job.id,
    'job_status', v_job.status,
    'task_id', v_task.id,
    'task_title', v_task.title,
    'assigned_to', v_task.assigned_to
  );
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
begin
  if p_worker_id is distinct from 'integrity-bot-action-worker'
     or p_job_id is null or p_user_id is null then
    raise exception 'Invalid worker claim request';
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
     and j.status = 'queued'
     and j.approval_required = true
     and j.approval_status = 'approved'
     and j.attempt_count < j.max_attempts
  returning j.*;
end;
$function$;

revoke all on function public.claim_bot_job_by_id(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.claim_bot_job_by_id(uuid, uuid, text) to service_role;

