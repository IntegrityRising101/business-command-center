-- Fix enqueue_deadline_scan: CURRENT_DATE is a SQL keyword and cannot be
-- schema-qualified. The original 20261215130000 migration used
-- pg_catalog.current_date, which fails at runtime with
-- 42P01 missing FROM-clause entry for table "pg_catalog"
-- (hit live by Christina on 2026-12-15). This follow-up replaces the
-- function with CURRENT_DATE; everything else is identical.
-- Idempotent: safe to run once in the SQL Editor or via integration.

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
  v_date date := coalesce(p_scan_date, CURRENT_DATE);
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

revoke all on function public.enqueue_deadline_scan(uuid, date, text) from public, anon, authenticated;
grant execute on function public.enqueue_deadline_scan(uuid, date, text) to service_role;
