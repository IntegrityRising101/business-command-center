-- Bot Execution Engine, first slice: Deadline Bot `deadline_scan`
-- + Boss verification job. Read-only handlers only.
--
-- RECONCILED WITH LIVE SCHEMA 2026-12-15: Christina ran the six read-only
-- checks in docs/BOT_EXECUTION_ENGINE.md against the live Business Command
-- Center Supabase project. Confirmed: bot_jobs has every column this
-- migration reads/writes (claim_token, lease_expires_at, worker_id,
-- idempotency_key, input/output payloads, attempt counters); job_kind
-- allows 'action' (both new job types use it); status allows queued /
-- working / retry_wait / completed / failed; approval_status allows
-- 'not_required' (used here, approval_required=false); priority 'medium';
-- max_attempts 3 is within the live 1-5 check; idempotency keys
-- ('deadline-scan:<uuid>:<date>' = 61 chars, 'boss-verify:<uuid>' = 48)
-- satisfy the live 8-160 length check and no duplicate keys exist, so the
-- unique index below can be created; titles/instructions/result/error stay
-- within live length limits; input_payload and next_attempt_at (both
-- NOT NULL live) are set on every insert, as are attempt_count/created_at/
-- updated_at so nothing relies on unverified column defaults. Existing
-- claim/stop RPCs are service_role-only, matching the grants below, and
-- the emergency-stop + audit triggers on bot_jobs are present and enabled.
-- tasks.due_date is a date; the handler compares YYYY-MM-DD strings, which
-- is exact for that type. tasks.assigned_to is text, as the handler expects.
--
-- Remaining assumptions (not covered by the six checks): bot_execution_control
-- has user_id/is_stopped (corroborated by the archived emergency-stop
-- migration and repo SQL tests), bot_jobs.id has a default (every existing
-- insert path relies on it), and completed tasks carry status 'Done'.
--
-- Nothing in this migration enables scheduling. The pg_cron block at the
-- bottom is commented out on purpose.

-- ---------------------------------------------------------------------------
-- Columns the engine needs (no-ops if live already has them)
-- ---------------------------------------------------------------------------
alter table public.bot_jobs add column if not exists parent_job_id uuid;
alter table public.bot_jobs add column if not exists requested_by_bot text;
alter table public.bot_jobs add column if not exists verified_by text;
alter table public.bot_jobs add column if not exists verified_at timestamptz;
alter table public.bot_jobs add column if not exists verification_payload jsonb;

-- Idempotency: one job per key. Christina's 2026-12-15 duplicate scan
-- returned 0 rows, so this unique index can be created on live data.
create unique index if not exists bot_jobs_idempotency_key_unique
  on public.bot_jobs (idempotency_key)
  where idempotency_key is not null;

create index if not exists bot_jobs_worker_queue_idx
  on public.bot_jobs (status, next_attempt_at, created_at)
  where job_kind = 'action';

-- ---------------------------------------------------------------------------
-- Enqueue a Deadline Bot scan (idempotent per owner per day)
-- ---------------------------------------------------------------------------
create or replace function public.enqueue_deadline_scan(
  p_user_id uuid,
  p_scan_date date default null,
  p_requested_by text default 'Boss Bot'
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_date date := coalesce(p_scan_date, pg_catalog.current_date);
  v_key text := 'deadline-scan:' || p_user_id::text || ':' || v_date::text;
  v_job public.bot_jobs%rowtype;
  v_stopped boolean;
begin
  if p_user_id is null then raise exception 'Owner is required'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 0));
  select is_stopped into v_stopped from public.bot_execution_control where user_id = p_user_id;
  if coalesce(v_stopped, false) then
    raise exception 'Bot execution is stopped for this owner';
  end if;

  insert into public.bot_jobs (
    user_id, bot_name, title, instructions, status, priority, job_kind,
    action_type, input_payload, approval_required, approval_status,
    max_attempts, idempotency_key, requested_by_bot, next_attempt_at,
    attempt_count, created_at, updated_at
  ) values (
    p_user_id, 'Deadline Bot',
    'Deadline scan for ' || v_date::text,
    'Read-only scan of open tasks: overdue, due today, due within 7 days, undated. ' ||
    'Produce structured evidence; change nothing.',
    'queued', 'medium', 'action',
    'deadline_scan',
    pg_catalog.jsonb_build_object('scan_date', v_date, 'due_soon_days', 7),
    false, 'not_required',  -- read-only type; no per-job approval by design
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
-- Claim the next worker job: SKIP LOCKED, lease + claim token, Emergency Stop
-- checked (stopped owners' jobs are skipped, not claimed), allowlist only.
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
      and j.action_type in ('deadline_scan', 'boss_verify_deadline_scan')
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

-- ---------------------------------------------------------------------------
-- Complete a worker job with evidence. Emergency Stop re-checked. Completing
-- a deadline_scan enqueues its Boss verification child job (idempotent).
-- Completing a verification with verified=true marks the parent verified.
-- ---------------------------------------------------------------------------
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
      and action_type in ('deadline_scan', 'boss_verify_deadline_scan')
    for update;
  if not found then raise exception 'Job claim is stale or not allowlisted'; end if;

  if v_job.action_type = 'deadline_scan' then
    if p_output ->> 'action' is distinct from 'deadline_scan'
       or p_output -> 'scanned_at' is null
       or p_output -> 'counts' is null then
      raise exception 'deadline_scan evidence must include action, scanned_at, counts';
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

  if v_job.action_type = 'boss_verify_deadline_scan'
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

-- ---------------------------------------------------------------------------
-- Fail a worker job: retry with exponential backoff, dead-letter at max.
-- ---------------------------------------------------------------------------
create or replace function public.fail_bot_worker_job(
  p_job_id uuid,
  p_claim_token uuid,
  p_worker_id text,
  p_error text
)
returns jsonb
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
  select * into v_job from public.bot_jobs
    where id = p_job_id and status = 'working'
      and claim_token = p_claim_token and worker_id = p_worker_id
    for update;
  if not found then raise exception 'Job claim is stale'; end if;

  if v_job.attempt_count >= v_job.max_attempts then
    update public.bot_jobs
      set status = 'failed', failure_code = 'dead_letter',
          error = pg_catalog.left(coalesce(p_error, ''), 4000),
          completed_at = pg_catalog.now(), updated_at = pg_catalog.now()
      where id = v_job.id returning * into v_job;
  else
    update public.bot_jobs
      set status = 'retry_wait', failure_code = 'execution_failed',
          error = pg_catalog.left(coalesce(p_error, ''), 4000),
          next_attempt_at = pg_catalog.now()
            + (interval '1 minute' * pg_catalog.power(2, v_job.attempt_count)),
          claim_token = null, lease_expires_at = null,
          updated_at = pg_catalog.now()
      where id = v_job.id returning * into v_job;
  end if;
  return pg_catalog.jsonb_build_object(
    'job_id', v_job.id, 'job_status', v_job.status,
    'attempt_count', v_job.attempt_count, 'next_attempt_at', v_job.next_attempt_at);
end;
$function$;

-- ---------------------------------------------------------------------------
-- Reaper: expired leases return to retry_wait, or dead-letter at max attempts.
-- ---------------------------------------------------------------------------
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
      and action_type in ('deadline_scan', 'boss_verify_deadline_scan')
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
revoke all on function public.enqueue_deadline_scan(uuid, date, text) from public, anon, authenticated;
revoke all on function public.claim_next_bot_worker_job(text) from public, anon, authenticated;
revoke all on function public.complete_bot_worker_job(uuid, uuid, text, jsonb, text) from public, anon, authenticated;
revoke all on function public.fail_bot_worker_job(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.reap_expired_bot_jobs() from public, anon, authenticated;
grant execute on function public.enqueue_deadline_scan(uuid, date, text) to service_role;
grant execute on function public.claim_next_bot_worker_job(text) to service_role;
grant execute on function public.complete_bot_worker_job(uuid, uuid, text, jsonb, text) to service_role;
grant execute on function public.fail_bot_worker_job(uuid, uuid, text, text) to service_role;
grant execute on function public.reap_expired_bot_jobs() to service_role;

-- ---------------------------------------------------------------------------
-- OPTIONAL SCHEDULING — intentionally commented out. Enable only after the
-- manual loop is proven, pg_cron + pg_net are confirmed enabled, and
-- BOT_WORKER_SECRET is set as a function secret. The secret itself must be
-- read from Vault, never pasted here.
--
-- select cron.schedule(
--   'bot-worker-run-queue', '*/5 * * * *',
--   $$ select net.http_post(
--        url := '<SUPABASE_URL>/functions/v1/bot-worker',
--        headers := jsonb_build_object(
--          'Content-Type', 'application/json',
--          'x-bot-worker-secret', '<from Vault>'),
--        body := '{"action":"run_queue","batch":5}'::jsonb) $$);
-- ---------------------------------------------------------------------------
