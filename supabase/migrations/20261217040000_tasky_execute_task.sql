-- Bot Execution Engine, Tasky slice: `tasky_execute_task`
-- + Boss verification `boss_verify_tasky_task`.
--
-- Approved by Christina 2026-12-16 (plan: docs/BOT_EXECUTION_ENGINE.md,
-- Tasky section). Tasky executes ONE already-assigned, owner-approved task
-- end-to-end on the proven Deadline Bot engine: structured task check +
-- guarded status lifecycle Planned -> In Progress -> Done/Blocked, with
-- structured evidence and Boss re-read verification. Assignment itself
-- stays on the existing assign_task path. No publish/send/spend/deploy/
-- security action types are added; the worker allowlist grows from two
-- types to four, in all four places (handler.ts, claim, complete, reaper).
--
-- Approval policy (stated deliberately, per engine extension rule):
-- Tasky writes task status, so enqueue is owner-approved — the secret
-- holder's enqueue_tasky_task call is the approval, same model as
-- assign_task. Jobs are inserted approval_required=true,
-- approval_status='approved'; claim re-enforces approval gating. If the
-- task itself is approval-flagged (tasks.approval_required), enqueue is
-- refused unless the task shows owner approval. Emergency Stop blocks
-- enqueue, claim, status update, and completion.
--
-- Reconciled to Christina's live schema checks, 2026-12-16 evening:
-- tasks approval columns + updated_at/completed_at exist (approval_status
-- in not_required/pending/approved/rejected; status Planned/In Progress/
-- Blocked/Done); claim/complete/reaper signatures replaced here match the
-- live ones exactly; triggers tasks_require_owner_approval,
-- tasks_prevent_completion_with_open_steps, bot_jobs_execution_audit are
-- live, so the approval gate below mirrors the app (approval_status=
-- 'approved' AND owner_approved_by=owner AND owner_approved_at set) and is
-- re-checked at status-update time, not only enqueue. bot_job_audit is the
-- legacy snapshot shape; this migration writes no audit rows directly (the
-- trigger does). Done sets completed_at and non-Done clears it, matching
-- the app. task_steps is read only through the SECURITY DEFINER check RPC.
-- Grants to service_role are included up front (the 2026-12-16
-- tasks/bot_jobs lesson), not discovered during the proof.
--
-- Nothing here enables scheduling. pg_cron stays commented out in the
-- Deadline migration.

-- ---------------------------------------------------------------------------
-- Grants the worker needs (idempotent; tasks/bot_jobs already live)
-- ---------------------------------------------------------------------------
grant select on public.tasks to service_role;
grant select on public.bot_jobs to service_role;
grant select on public.task_steps to service_role;

-- ---------------------------------------------------------------------------
-- Enqueue a Tasky execution (idempotent per task: one execution per task)
-- ---------------------------------------------------------------------------
create or replace function public.enqueue_tasky_task(
  p_user_id uuid,
  p_task_id uuid,
  p_requested_by text default 'Boss Bot'
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_key text := 'tasky-task:' || p_task_id::text;
  v_job public.bot_jobs%rowtype;
  v_task jsonb;
  v_stopped boolean;
begin
  if p_user_id is null or p_task_id is null then
    raise exception 'Owner and task are required';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 0));
  select is_stopped into v_stopped from public.bot_execution_control where user_id = p_user_id;
  if coalesce(v_stopped, false) then
    raise exception 'Bot execution is stopped for this owner';
  end if;

  select pg_catalog.to_jsonb(t) into v_task
    from public.tasks t where t.id = p_task_id and t.user_id = p_user_id;
  if v_task is null then raise exception 'Task not found for this owner'; end if;
  if v_task ->> 'assigned_to' is distinct from 'Tasky' then
    raise exception 'Task is not assigned to Tasky';
  end if;
  if coalesce(v_task ->> 'status', '') = 'Done' then
    raise exception 'Task is already Done';
  end if;
  if coalesce((v_task ->> 'approval_required')::boolean, false)
     and not (coalesce(v_task ->> 'approval_status', '') = 'approved'
              and (v_task ->> 'owner_approved_by') = p_user_id::text
              and (v_task ->> 'owner_approved_at') is not null) then
    raise exception 'Task requires owner approval before Tasky can execute it';
  end if;

  insert into public.bot_jobs (
    user_id, bot_name, title, instructions, status, priority, job_kind,
    action_type, input_payload, approval_required, approval_status,
    max_attempts, idempotency_key, requested_by_bot, next_attempt_at,
    attempt_count, created_at, updated_at
  ) values (
    p_user_id, 'Tasky',
    pg_catalog.left('Execute task: ' || coalesce(v_task ->> 'title', p_task_id::text), 200),
    'Execute the assigned task: structured task check, guarded status ' ||
    'lifecycle Planned -> In Progress -> Done/Blocked, structured evidence. ' ||
    'Change nothing else; publish/send/spend/deploy nothing.',
    'queued', 'medium', 'action',
    'tasky_execute_task',
    pg_catalog.jsonb_build_object('task_id', p_task_id, 'task_title', v_task ->> 'title'),
    true, 'approved',  -- owner-approved enqueue is the approval; claim re-enforces
    3, v_key, coalesce(p_requested_by, 'Boss Bot'), pg_catalog.now(),
    0, pg_catalog.now(), pg_catalog.now()
  )
  on conflict (idempotency_key) where idempotency_key is not null do nothing
  returning * into v_job;

  if v_job.id is null then
    select * into v_job from public.bot_jobs where idempotency_key = v_key;
    return pg_catalog.jsonb_build_object(
      'job_id', v_job.id, 'job_status', v_job.status, 'created', false,
      'idempotency_key', v_key);
  end if;
  return pg_catalog.jsonb_build_object(
    'job_id', v_job.id, 'job_status', v_job.status, 'created', true,
    'idempotency_key', v_key);
end;
$function$;

-- ---------------------------------------------------------------------------
-- Structured task check (read-only): task row + step counts. Used by Tasky
-- for evidence and by Boss for fresh re-read verification. Steps are never
-- modified by this slice (avoids the task_step_activity attribution gap).
-- ---------------------------------------------------------------------------
create or replace function public.tasky_task_check(
  p_user_id uuid,
  p_task_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_task public.tasks%rowtype;
  v_steps jsonb;
begin
  select * into v_task from public.tasks
    where id = p_task_id and user_id = p_user_id;
  if not found then raise exception 'Task not found for this owner'; end if;

  select pg_catalog.jsonb_build_object(
           'total', pg_catalog.count(*),
           'done', pg_catalog.count(*) filter (where s.status = 'Done'),
           'open', pg_catalog.count(*) filter (where s.status <> 'Done'),
           'blocked', pg_catalog.count(*) filter (where s.status = 'Blocked'),
           'overdue', pg_catalog.count(*) filter (
             where s.status <> 'Done' and s.due_date is not null
               and s.due_date < CURRENT_DATE))
    into v_steps
    from public.task_steps s where s.task_id = p_task_id;

  return pg_catalog.jsonb_build_object(
    'task_id', v_task.id,
    'title', v_task.title,
    'status', v_task.status,
    'assigned_to', v_task.assigned_to,
    'due_date', v_task.due_date,
    'steps', v_steps);
end;
$function$;

-- ---------------------------------------------------------------------------
-- Guarded status update: the ONLY write Tasky can make. Only tasks
-- assigned to Tasky, only Planned/Blocked -> In Progress and
-- In Progress -> Done/Blocked, Done refused while steps are open,
-- Emergency Stop re-checked under the per-owner advisory lock.
-- ---------------------------------------------------------------------------
create or replace function public.tasky_update_task_status(
  p_user_id uuid,
  p_task_id uuid,
  p_new_status text
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_task public.tasks%rowtype;
  v_open_steps integer;
begin
  if p_new_status not in ('In Progress', 'Blocked', 'Done') then
    raise exception 'Tasky may only set In Progress, Blocked, or Done';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 0));
  if exists (select 1 from public.bot_execution_control c
             where c.user_id = p_user_id and c.is_stopped) then
    raise exception 'Bot execution is stopped for this owner';
  end if;

  select * into v_task from public.tasks
    where id = p_task_id and user_id = p_user_id for update;
  if not found then raise exception 'Task not found for this owner'; end if;
  if v_task.assigned_to is distinct from 'Tasky' then
    raise exception 'Task is not assigned to Tasky';
  end if;
  -- Re-check owner approval at write time (live tasks_require_owner_approval
  -- trigger is the backstop; this gives the honest, specific failure if
  -- approval was revoked between enqueue and execution).
  if v_task.approval_required
     and not (v_task.approval_status = 'approved'
              and v_task.owner_approved_by = p_user_id
              and v_task.owner_approved_at is not null) then
    raise exception 'Task requires owner approval before Tasky can execute it';
  end if;
  if not ((v_task.status in ('Planned', 'Blocked') and p_new_status = 'In Progress')
       or (v_task.status = 'In Progress' and p_new_status in ('Blocked', 'Done'))) then
    raise exception 'Transition % -> % is not allowed for Tasky', v_task.status, p_new_status;
  end if;
  if p_new_status = 'Done' then
    select pg_catalog.count(*) into v_open_steps from public.task_steps s
      where s.task_id = p_task_id and s.status <> 'Done';
    if v_open_steps > 0 then
      raise exception 'Task cannot go Done with % open step(s)', v_open_steps;
    end if;
  end if;

  -- completed_at mirrors the app: set on Done, cleared otherwise, so
  -- Completed Tasks / Boss Briefing wins include Tasky completions.
  update public.tasks
    set status = p_new_status,
        updated_at = pg_catalog.now(),
        completed_at = case when p_new_status = 'Done'
                            then pg_catalog.now() else null end
    where id = p_task_id;

  return pg_catalog.jsonb_build_object(
    'task_id', p_task_id, 'before_status', v_task.status,
    'after_status', p_new_status);
end;
$function$;

-- ---------------------------------------------------------------------------
-- Allowlist updates: claim / complete / reaper now include the Tasky types.
-- (Fail RPC has no allowlist by design. handler.ts is the fourth place.)
-- ---------------------------------------------------------------------------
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
      and j.action_type in ('deadline_scan', 'boss_verify_deadline_scan', 'tasky_execute_task', 'boss_verify_tasky_task')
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
      and action_type in ('deadline_scan', 'boss_verify_deadline_scan', 'tasky_execute_task', 'boss_verify_tasky_task')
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

  if v_job.action_type in ('boss_verify_deadline_scan', 'boss_verify_tasky_task')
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
      and action_type in ('deadline_scan', 'boss_verify_deadline_scan', 'tasky_execute_task', 'boss_verify_tasky_task')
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
-- ---------------------------------------------------------------------------
-- Permissions: service_role only, like the existing execution RPCs.
-- ---------------------------------------------------------------------------
revoke all on function public.enqueue_tasky_task(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.tasky_task_check(uuid, uuid) from public, anon, authenticated;
revoke all on function public.tasky_update_task_status(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.claim_next_bot_worker_job(text) from public, anon, authenticated;
revoke all on function public.complete_bot_worker_job(uuid, uuid, text, jsonb, text) from public, anon, authenticated;
revoke all on function public.reap_expired_bot_jobs() from public, anon, authenticated;
grant execute on function public.enqueue_tasky_task(uuid, uuid, text) to service_role;
grant execute on function public.tasky_task_check(uuid, uuid) to service_role;
grant execute on function public.tasky_update_task_status(uuid, uuid, text) to service_role;
grant execute on function public.claim_next_bot_worker_job(text) to service_role;
grant execute on function public.complete_bot_worker_job(uuid, uuid, text, jsonb, text) to service_role;
grant execute on function public.reap_expired_bot_jobs() to service_role;
