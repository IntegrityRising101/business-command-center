-- Rollback-only integration smoke test for bot job lifecycle audit.
-- Run in the Supabase SQL Editor. Every test row is rolled back at the end.
begin;

do $test$
declare
  v_owner uuid;
  v_job uuid;
  v_events integer;
  v_has_sensitive_data boolean;
  v_stopped boolean;
begin
  select t.user_id into v_owner
  from public.tasks t
  order by t.created_at
  limit 1;

  if v_owner is null then
    raise exception 'Test requires an existing owner with at least one task';
  end if;

  select coalesce(c.is_stopped, false) into v_stopped
  from public.bot_execution_control c
  where c.user_id = v_owner;
  if coalesce(v_stopped, false) then
    raise exception 'Test owner has Emergency Stop enabled; do not disable it for this test';
  end if;

  insert into public.bot_jobs (
    user_id, bot_name, title, instructions, status, priority,
    job_kind, input_payload, approval_required, approval_status,
    attempt_count, max_attempts, next_attempt_at
  ) values (
    v_owner, 'Audit Test Bot', 'Rollback-only audit logging test',
    'Temporary test job; transaction must be rolled back.',
    'queued', 'low', 'workspace_review',
    '{"private_marker":"DO_NOT_COPY_TO_AUDIT"}'::jsonb,
    false, 'not_required', 0, 3, pg_catalog.now()
  ) returning id into v_job;

  update public.bot_jobs
  set status = 'working', attempt_count = 1,
      worker_id = 'audit-test-worker', claimed_at = pg_catalog.now()
  where id = v_job and user_id = v_owner;

  update public.bot_jobs
  set status = 'retry_wait', failure_code = 'TEST_RETRY',
      next_attempt_at = pg_catalog.now() + interval '1 minute'
  where id = v_job and user_id = v_owner;

  update public.bot_jobs
  set status = 'failed', failure_code = 'TEST_FAILURE',
      completed_at = pg_catalog.now()
  where id = v_job and user_id = v_owner;

  select count(*) into v_events
  from public.bot_job_audit
  where job_id = v_job and user_id = v_owner;

  if v_events <> 4 then
    raise exception 'Expected 4 lifecycle events; found %', v_events;
  end if;

  if not exists (select 1 from public.bot_job_audit where job_id = v_job and event_type = 'job_created')
     or not exists (select 1 from public.bot_job_audit where job_id = v_job and event_type = 'claim_attempted')
     or not exists (select 1 from public.bot_job_audit where job_id = v_job and event_type = 'retry_scheduled')
     or not exists (select 1 from public.bot_job_audit where job_id = v_job and event_type = 'job_failed') then
    raise exception 'One or more expected lifecycle event types are missing';
  end if;

  select exists (
    select 1 from public.bot_job_audit
    where job_id = v_job
      and (
        coalesce(before_state::text, '') like '%claim_token%'
        or coalesce(after_state::text, '') like '%claim_token%'
        or coalesce(before_state::text, '') like '%DO_NOT_COPY_TO_AUDIT%'
        or coalesce(after_state::text, '') like '%DO_NOT_COPY_TO_AUDIT%'
        or coalesce(metadata::text, '') like '%DO_NOT_COPY_TO_AUDIT%'
      )
  ) into v_has_sensitive_data;

  if v_has_sensitive_data then
    raise exception 'Audit record contains a claim-token field or test payload marker';
  end if;
end;
$test$;

rollback;
