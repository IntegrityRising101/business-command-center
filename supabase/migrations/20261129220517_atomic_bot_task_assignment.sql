-- Provenance: recovered verbatim from the applied production migration ledger.
-- Original migration version: 20261129220517

-- Atomic bot task assignment and completion.
-- Service-role-only RPCs; callers must authenticate/authorize before invocation.
create or replace function public.request_bot_task_assignment(
  p_user_id uuid,
  p_task_id uuid,
  p_bot_name text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
    'working', 'medium', 'action', 'assign_task',
    jsonb_build_object('task_id', v_task.id, 'bot_name', p_bot_name),
    true, 'approved', 1,
    'assign-task:' || v_task.id::text || ':' || p_bot_name
  )
  returning * into v_job;

  update public.tasks
     set assigned_to = p_bot_name, updated_at = pg_catalog.now()
   where id = v_task.id and user_id = p_user_id
   returning * into v_task;

  update public.bot_jobs
     set status = 'completed',
         result = 'Owner-approved task assignment completed: ' || v_task.title || ' → ' || p_bot_name || '.',
         output_payload = jsonb_build_object(
           'action', 'assign_task',
           'task', jsonb_build_object('id', v_task.id, 'title', v_task.title,
             'status', v_task.status, 'assigned_to', v_task.assigned_to)
         ),
         completed_at = pg_catalog.now(), updated_at = pg_catalog.now()
   where id = v_job.id
   returning * into v_job;

  return jsonb_build_object('job_id', v_job.id, 'job_status', v_job.status,
    'task_id', v_task.id, 'task_title', v_task.title, 'assigned_to', v_task.assigned_to);
end;
$$;

create or replace function public.complete_bot_task_assignment(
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
  v_task public.tasks%rowtype;
  v_task_id uuid;
  v_bot_name text;
begin
  if p_worker_id is distinct from 'integrity-bot-action-worker' then
    raise exception 'Unrecognized worker';
  end if;

  select * into v_job
    from public.bot_jobs
   where id = p_job_id and status = 'working'
     and claim_token = p_claim_token and worker_id = p_worker_id
     and job_kind = 'action' and action_type = 'assign_task'
     and approval_status = 'approved'
   for update;

  if not found then raise exception 'Job claim is stale or not approved'; end if;

  v_task_id := (v_job.input_payload->>'task_id')::uuid;
  v_bot_name := v_job.input_payload->>'bot_name';

  if v_bot_name is null or v_bot_name not in (
    'Boss Bot','Tasky','Deadline Bot','Doc Bot','Scout','Brainy','Maily',
    'Cheer Bot','Program Manager Bot','Build Secretary','Secretary Bot',
    'Security & Policy Monitor'
  ) then
    raise exception 'Unregistered bot in action payload';
  end if;

  select * into v_task
    from public.tasks
   where id = v_task_id and user_id = v_job.user_id
   for update;

  if not found then raise exception 'Task not found for job owner'; end if;
  if v_task.status = 'Done' or v_task.assigned_to is not null then
    raise exception 'Task is no longer eligible for assignment';
  end if;
  if coalesce(v_task.approval_required, false)
     and (v_task.approval_status is distinct from 'approved'
       or v_task.owner_approved_by is distinct from v_job.user_id
       or v_task.owner_approved_at is null) then
    raise exception 'Task requires owner approval before assignment';
  end if;

  update public.tasks
     set assigned_to = v_bot_name, updated_at = pg_catalog.now()
   where id = v_task.id and user_id = v_job.user_id
   returning * into v_task;

  update public.bot_jobs
     set status = 'completed',
         output_payload = jsonb_build_object(
           'action', 'assign_task',
           'task', jsonb_build_object('id', v_task.id, 'title', v_task.title,
             'status', v_task.status, 'assigned_to', v_task.assigned_to)
         ),
         result = 'Task assigned to ' || v_bot_name || '.',
         completed_at = pg_catalog.now(), updated_at = pg_catalog.now()
   where id = v_job.id and claim_token = p_claim_token
     and worker_id = p_worker_id
   returning * into v_job;

  if not found then raise exception 'Job completion claim was lost'; end if;

  return jsonb_build_object('job_id', v_job.id, 'job_status', v_job.status,
    'task_id', v_task.id, 'assigned_to', v_task.assigned_to);
end;
$$;

revoke all on function public.request_bot_task_assignment(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.complete_bot_task_assignment(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.request_bot_task_assignment(uuid, uuid, text) to service_role;
grant execute on function public.complete_bot_task_assignment(uuid, uuid, text) to service_role;

comment on function public.request_bot_task_assignment(uuid, uuid, text) is
  'Atomically validates, records, assigns, and completes an owner-approved task assignment.';
comment on function public.complete_bot_task_assignment(uuid, uuid, text) is
  'Atomically applies an approved claimed task assignment and completes its job record.';

