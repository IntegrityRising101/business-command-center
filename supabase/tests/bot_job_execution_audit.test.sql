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
  v_other_owner uuid := '22222222-2222-4222-8222-222222222222';
begin
  if not (select relrowsecurity from pg_catalog.pg_class where oid = 'public.bot_job_audit'::regclass) then
    raise exception 'RLS is not enabled on bot_job_audit';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public'
      and tablename = 'bot_job_audit'
      and cmd = 'SELECT'
      and 'authenticated' = any(roles::text[])
      and qual ilike '%auth.uid()%'
      and qual ilike '%user_id%'
  ) then
    raise exception 'Owner-scoped SELECT policy is missing or does not reference auth.uid() and user_id';
  end if;
  if has_table_privilege('authenticated', 'public.bot_job_audit', 'INSERT')
     or has_table_privilege('authenticated', 'public.bot_job_audit', 'UPDATE')
     or has_table_privilege('authenticated', 'public.bot_job_audit', 'DELETE')
     or has_table_privilege('authenticated', 'public.bot_job_audit', 'TRUNCATE')
     or has_table_privilege('anon', 'public.bot_job_audit', 'SELECT')
     or has_table_privilege('anon', 'public.bot_job_audit', 'INSERT')
     or has_table_privilege('service_role', 'public.bot_job_audit', 'INSERT')
     or has_table_privilege('service_role', 'public.bot_job_audit', 'UPDATE')
     or has_table_privilege('service_role', 'public.bot_job_audit', 'DELETE')
     or has_table_privilege('service_role', 'public.bot_job_audit', 'TRUNCATE') then
    raise exception 'Application roles have unexpected write privileges on bot_job_audit';
  end if;
  insert into auth.users (id) values (v_other_owner) on conflict (id) do nothing;

  select t.user_id into v_owner
  from public.tasks t
  order by t.created_at
  limit 1;

  if v_owner is null then
    raise exception 'Test requires an existing owner with at least one task';
  end if;
  perform pg_catalog.set_config('test.bot_job_audit_owner', v_owner::text, true);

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
      worker_id = 'audit-test-worker', claimed_at = pg_catalog.now(),
      started_at = pg_catalog.now()
  where id = v_job and user_id = v_owner;

  update public.bot_jobs
  set status = 'retry_wait', failure_code = 'TEST_RETRY',
      next_attempt_at = pg_catalog.now() + interval '1 minute'
  where id = v_job and user_id = v_owner;

  update public.bot_jobs
  set status = 'failed', failure_code = 'TEST_FAILURE',
      completed_at = pg_catalog.now()
  where id = v_job and user_id = v_owner;

  -- A free-form value must not be copied into the audit record.
  update public.bot_jobs
  set failure_code = 'token=DO_NOT_LOG'
  where id = v_job and user_id = v_owner;

  -- Changes to execution timestamps, lease expiry, and approval state must each be audited.
  update public.bot_jobs
  set started_at = started_at + interval '1 second'
  where id = v_job and user_id = v_owner;

  update public.bot_jobs
  set lease_expires_at = pg_catalog.now() + interval '10 minutes'
  where id = v_job and user_id = v_owner;

  update public.bot_jobs
  set approval_required = true, approval_status = 'approved'
  where id = v_job and user_id = v_owner;

  select count(*) into v_events
  from public.bot_job_audit
  where job_id = v_job and user_id = v_owner;

  if v_events <> 8 then
    raise exception 'Expected 8 lifecycle events; found %', v_events;
  end if;

  if not exists (select 1 from public.bot_job_audit where job_id = v_job and event_type = 'job_created')
     or not exists (select 1 from public.bot_job_audit where job_id = v_job and event_type = 'claim_attempted')
     or not exists (select 1 from public.bot_job_audit where job_id = v_job and event_type = 'retry_scheduled')
     or not exists (select 1 from public.bot_job_audit where job_id = v_job and event_type = 'job_failed')
     or not exists (select 1 from public.bot_job_audit where job_id = v_job and event_type = 'failure_recorded')
     or not exists (select 1 from public.bot_job_audit where job_id = v_job and event_type = 'execution_timing_changed')
     or not exists (select 1 from public.bot_job_audit where job_id = v_job and event_type = 'lease_changed')
     or not exists (select 1 from public.bot_job_audit where job_id = v_job and event_type = 'approval_changed') then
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
        or coalesce(failure_code, '') like '%DO_NOT_LOG%'
      )
  ) into v_has_sensitive_data;

  if v_has_sensitive_data then
    raise exception 'Audit record contains a claim-token field or test payload marker';
  end if;

  begin
    update public.bot_job_audit set event_type = 'status_changed' where job_id = v_job;
    raise exception 'Append-only test failed: UPDATE unexpectedly succeeded';
  exception when others then
    if sqlerrm <> 'Bot job audit history is append-only' then raise; end if;
  end;

  begin
    delete from public.bot_job_audit where job_id = v_job;
    raise exception 'Append-only test failed: DELETE unexpectedly succeeded';
  exception when others then
    if sqlerrm <> 'Bot job audit history is append-only' then raise; end if;
  end;

  begin
    truncate public.bot_job_audit;
    raise exception 'Append-only test failed: TRUNCATE unexpectedly succeeded';
  exception when others then
    if sqlerrm <> 'Bot job audit history is append-only' then raise; end if;
  end;
end;
$test$;

-- Verify that authenticated users can see only their own audit rows.
set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
do $rls$
begin
  if exists (select 1 from public.bot_job_audit) then
    raise exception 'RLS exposed another owner''s bot job audit records';
  end if;
end;
$rls$;
select pg_catalog.set_config('request.jwt.claim.sub', current_setting('test.bot_job_audit_owner'), true);
do $rls$
begin
  if not exists (select 1 from public.bot_job_audit) then
    raise exception 'RLS hid the authenticated owner''s own bot job audit records';
  end if;
end;
$rls$;
reset role;

rollback;
