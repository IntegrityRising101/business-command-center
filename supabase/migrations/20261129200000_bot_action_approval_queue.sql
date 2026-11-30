-- Bot action approval queue: requests are pending until the owner approves the exact job.
-- Version 20261129200000 is intentionally later than the bot execution-control migration in PR #78.
-- This migration is staged for review only; it has NOT been applied to the live database.

create or replace function public.request_bot_task_assignment_approval(
  p_user_id uuid,
  p_task_id uuid,
  p_bot_name text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_task public.tasks%rowtype;
  v_job public.bot_jobs%rowtype;
  v_existing_bot text;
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
    raise exception 'Only unassigned, open tasks can be requested'; 
  end if;
  if coalesce(v_task.approval_required, false)
     and (v_task.approval_status is distinct from 'approved'
       or v_task.owner_approved_by is distinct from p_user_id
       or v_task.owner_approved_at is null) then
    raise exception 'Task requires its existing owner approval before assignment can be requested';
  end if;

  -- The task row lock serializes concurrent requests. Reuse an existing pending
  -- request on retries rather than creating duplicate approval cards.
  select * into v_job
    from public.bot_jobs
   where user_id = p_user_id
     and task_id = p_task_id
     and job_kind = 'action'
     and action_type = 'assign_task'
     and approval_status = 'pending'
     and status = 'needs_approval'
   order by created_at desc
   limit 1
   for update;

  if found then
    v_existing_bot := v_job.input_payload->>'bot_name';
    if v_existing_bot is distinct from p_bot_name then
      raise exception 'This task already has a pending assignment request for another bot';
    end if;

    return jsonb_build_object(
      'job_id', v_job.id,
      'job_status', v_job.status,
      'approval_status', v_job.approval_status,
      'task_id', v_task.id,
      'task_title', v_task.title,
      'assigned_to', v_task.assigned_to,
      'requested_bot', p_bot_name,
      'reused_pending_request', true
    );
  end if;

  insert into public.bot_jobs (
    user_id, task_id, bot_name, title, instructions, status, priority, job_kind,
    action_type, input_payload, approval_required, approval_status,
    max_attempts, idempotency_key
  ) values (
    p_user_id, p_task_id, p_bot_name,
    'Approval requested: assign task to ' || p_bot_name,
    'Review this exact task assignment request. Do not execute until the owner approves it.',
    'needs_approval', 'medium', 'action', 'assign_task',
    jsonb_build_object('task_id', v_task.id, 'bot_name', p_bot_name),
    true, 'pending', 1,
    'assign-task-request:' || v_task.id::text || ':' || p_bot_name || ':' || gen_random_uuid()::text
  )
  returning * into v_job;

  return jsonb_build_object(
    'job_id', v_job.id,
    'job_status', v_job.status,
    'approval_status', v_job.approval_status,
    'task_id', v_task.id,
    'task_title', v_task.title,
    'assigned_to', v_task.assigned_to,
    'requested_bot', p_bot_name,
    'reused_pending_request', false
  );
end;
$function$;

create or replace function public.resolve_bot_task_assignment_approval(
  p_user_id uuid,
  p_job_id uuid,
  p_decision text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_job public.bot_jobs%rowtype;
  v_task public.tasks%rowtype;
  v_task_id uuid;
  v_bot_name text;
begin
  if p_user_id is null or p_job_id is null or p_decision is null or p_decision not in ('approve','reject') then
    raise exception 'Invalid owner, job, or decision';
  end if;

  select * into v_job
    from public.bot_jobs
   where id = p_job_id
     and user_id = p_user_id
     and job_kind = 'action'
     and action_type = 'assign_task'
     and approval_required = true
     and approval_status = 'pending'
     and status = 'needs_approval'
   for update;

  if not found then raise exception 'Pending owner approval request not found'; end if;

  if p_decision = 'reject' then
    update public.bot_jobs
       set approval_status = 'rejected',
           status = 'cancelled',
           result = 'Owner rejected this assignment request.',
           updated_at = pg_catalog.now()
     where id = v_job.id
     returning * into v_job;

    return jsonb_build_object('job_id',v_job.id,'job_status',v_job.status,
      'approval_status',v_job.approval_status,'decision','rejected');
  end if;

  if coalesce(v_job.input_payload->>'task_id','') !~* '^[0-9a-f-]{36}$'
     or coalesce(v_job.input_payload->>'bot_name','') not in (
       'Boss Bot','Tasky','Deadline Bot','Doc Bot','Scout','Brainy','Maily',
       'Cheer Bot','Program Manager Bot','Build Secretary','Secretary Bot',
       'Security & Policy Monitor'
     ) then
    raise exception 'Approval request payload is invalid';
  end if;

  v_task_id := (v_job.input_payload->>'task_id')::uuid;
  v_bot_name := v_job.input_payload->>'bot_name';
  if v_job.task_id is distinct from v_task_id then
    raise exception 'Approval request task reference does not match its payload';
  end if;

  select * into v_task
    from public.tasks
   where id = v_task_id and user_id = p_user_id
   for update;

  if not found then raise exception 'Task no longer exists in owner account'; end if;
  if v_task.status = 'Done' or v_task.assigned_to is not null then
    raise exception 'Task changed since the request; no assignment was made';
  end if;
  if coalesce(v_task.approval_required, false)
     and (v_task.approval_status is distinct from 'approved'
       or v_task.owner_approved_by is distinct from p_user_id
       or v_task.owner_approved_at is null) then
    raise exception 'Task-level owner approval is still required';
  end if;

  update public.tasks
     set assigned_to = v_bot_name, updated_at = pg_catalog.now()
   where id = v_task.id and user_id = p_user_id
   returning * into v_task;

  update public.bot_jobs
     set status = 'completed',
         approval_status = 'approved',
         result = 'Owner approved and assignment completed: ' || v_task.title || ' → ' || v_bot_name || '.',
         output_payload = jsonb_build_object('action','assign_task',
           'task',jsonb_build_object('id',v_task.id,'title',v_task.title,
             'status',v_task.status,'assigned_to',v_task.assigned_to)),
         completed_at = pg_catalog.now(),
         updated_at = pg_catalog.now()
   where id = v_job.id
   returning * into v_job;

  return jsonb_build_object('job_id',v_job.id,'job_status',v_job.status,
    'approval_status',v_job.approval_status,'decision','approved',
    'task_id',v_task.id,'task_title',v_task.title,'assigned_to',v_task.assigned_to);
end;
$function$;

revoke all on function public.request_bot_task_assignment_approval(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.request_bot_task_assignment_approval(uuid,uuid,text) to service_role;
revoke all on function public.resolve_bot_task_assignment_approval(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.resolve_bot_task_assignment_approval(uuid,uuid,text) to service_role;
