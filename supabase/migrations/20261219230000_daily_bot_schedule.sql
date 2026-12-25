-- Daily bot schedule: enqueue the nine read-only/report bots once a day and
-- run the queue via pg_cron + pg_net. Tasky and Maily are deliberately NOT
-- scheduled: both are task-scoped and owner-approval gated, so they stay
-- manual. Every scheduled bot keeps its Boss verification child job.
--
-- Safety:
-- * Emergency Stop is checked before enqueueing and again inside every
--   enqueue_* RPC, at claim, and at completion (existing engine rules).
-- * Each enqueue is idempotent per owner per day, so a repeated cron fire
--   returns the existing jobs instead of duplicating work.
-- * No secret value lives in this file. The worker URL and the
--   BOT_WORKER_SECRET value are read from Supabase Vault secrets named
--   exactly `bot_worker_url` and `bot_worker_secret`, which Christina
--   creates herself in the dashboard. Never paste secret values into SQL,
--   chat, or this repository.
-- * pg_cron runs in UTC: 13:00 UTC is 7:00 AM CST / 8:00 AM CDT.
--   The scan/report date is computed in America/Chicago.
--
-- Prerequisites (checked manually before applying): pg_cron and pg_net
-- extensions available, Vault enabled, both Vault secrets created, and
-- the Edge Function deployed as `bot_worker` with Verify JWT off and the
-- BOT_WORKER_SECRET function secret set.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Enqueue today's nine read-only bots for every owner who has an
-- execution-control row and has not pulled Emergency Stop.
create or replace function public.enqueue_daily_bot_schedule(
  p_scan_date date default null
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_date date := coalesce(
    p_scan_date,
    (pg_catalog.now() at time zone 'America/Chicago')::date
  );
  v_owner record;
  v_results jsonb := '[]'::jsonb;
begin
  for v_owner in
    select user_id
    from public.bot_execution_control
    where coalesce(is_stopped, false) = false
  loop
    v_results := v_results || pg_catalog.jsonb_build_object(
      'user_id', v_owner.user_id,
      'scan_date', v_date,
      'deadline', public.enqueue_deadline_scan(v_owner.user_id, v_date, 'Daily Schedule'),
      'brainy', public.enqueue_brainy_scan(v_owner.user_id, v_date, 'Daily Schedule'),
      'secretary', public.enqueue_secretary_report(v_owner.user_id, v_date, 'Daily Schedule'),
      'program_manager', public.enqueue_pm_scan(v_owner.user_id, v_date, 'Daily Schedule'),
      'build_secretary', public.enqueue_build_scan(v_owner.user_id, v_date, 'Daily Schedule'),
      'security', public.enqueue_security_scan(v_owner.user_id, v_date, 'Daily Schedule'),
      'cheer', public.enqueue_cheer_verify(v_owner.user_id, v_date, 'Daily Schedule'),
      'doc', public.enqueue_doc_scan(v_owner.user_id, v_date, 'Daily Schedule'),
      'scout', public.enqueue_scout_scan(v_owner.user_id, v_date, 'Daily Schedule')
    );
  end loop;

  return pg_catalog.jsonb_build_object(
    'scan_date', v_date,
    'owners_enqueued', pg_catalog.jsonb_array_length(v_results),
    'results', v_results
  );
end;
$function$;

-- Ask the deployed worker to run one batch (max 5 jobs per call).
-- URL and secret come from Vault at call time; nothing sensitive is
-- stored in this function body or in cron.job.
create or replace function public.invoke_bot_worker_run_queue()
returns bigint
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_url text;
  v_secret text;
  v_request_id bigint;
begin
  select decrypted_secret into v_url
  from vault.decrypted_secrets
  where name = 'bot_worker_url';

  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'bot_worker_secret';

  if v_url is null or v_secret is null then
    raise exception 'Vault secrets bot_worker_url and bot_worker_secret must both exist';
  end if;

  select net.http_post(
    url := v_url,
    headers := pg_catalog.jsonb_build_object(
      'Content-Type', 'application/json',
      'x-bot-worker-secret', v_secret
    ),
    body := '{"action":"run_queue","batch":5}'::pg_catalog.jsonb
  ) into v_request_id;

  return v_request_id;
end;
$function$;

revoke all on function public.enqueue_daily_bot_schedule(date)
  from public, anon, authenticated;
revoke all on function public.invoke_bot_worker_run_queue()
  from public, anon, authenticated;
grant execute on function public.enqueue_daily_bot_schedule(date)
  to service_role;
grant execute on function public.invoke_bot_worker_run_queue()
  to service_role;

-- Replace any earlier schedule with the same names (safe re-apply).
do $do$
begin
  if exists (select 1 from cron.job where jobname = 'integrity-daily-bot-enqueue') then
    perform cron.unschedule('integrity-daily-bot-enqueue');
  end if;
  if exists (select 1 from cron.job where jobname = 'integrity-bot-run-queue') then
    perform cron.unschedule('integrity-bot-run-queue');
  end if;
end;
$do$;

-- 13:00 UTC daily: enqueue. Then run_queue every 5 minutes for 35
-- minutes: 9 bots + 9 Boss verifications = 18 jobs, 5 per batch,
-- so 4 successful runs finish the day; the extra runs cover retries.
select cron.schedule(
  'integrity-daily-bot-enqueue',
  '0 13 * * *',
  $$select public.enqueue_daily_bot_schedule()$$
);

select cron.schedule(
  'integrity-bot-run-queue',
  '5,10,15,20,25,30,35 13 * * *',
  $$select public.invoke_bot_worker_run_queue()$$
);
