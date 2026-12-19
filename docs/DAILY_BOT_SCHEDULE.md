# Daily Bot Schedule

The nine read-only/report bots run themselves once a day. Tasky and Maily
stay manual: both are task-scoped and owner-approval gated.

## What runs

Daily at **13:00 UTC** (7:00 AM CST / 8:00 AM CDT; pg_cron is UTC and does
not follow daylight saving), `enqueue_daily_bot_schedule()` enqueues, for
every owner whose Emergency Stop is off:

Deadline, Brainy, Secretary, Program Manager, Build Secretary, Security
Monitor, Cheer, Doc, and Scout — each with its Boss verification child job,
exactly as proven manually. The scan/report date is the America/Chicago
date. Every enqueue is idempotent per owner per day.

Then `integrity-bot-run-queue` calls the worker's `run_queue` (batch 5)
every 5 minutes from 13:05 to 13:35 UTC. Nine bots plus nine Boss
verifications is 18 jobs, so four successful batches finish the day; the
extra runs cover retries. A run with an empty queue is harmless.

## Secret handling

No secret value is in the migration, this doc, or `cron.job`.
`invoke_bot_worker_run_queue()` reads two Supabase Vault secrets at call
time, named exactly:

- `bot_worker_url` — `https://<project-ref>.supabase.co/functions/v1/bot_worker`
- `bot_worker_secret` — the same value as the `BOT_WORKER_SECRET` Edge
  Function secret

Christina creates both herself in the dashboard (Project Settings →
Vault). The value is never pasted into chat, SQL, or GitHub. If the worker
secret is ever rotated, update both the function secret and the Vault
secret to the same new value.

## Safety

- Emergency Stop on = that owner is skipped at enqueue, and the existing
  claim/completion re-checks still apply to anything already queued.
- Nothing scheduled here publishes, sends, spends, deploys, or changes
  security settings. Cheer still never posts; Maily is not scheduled.
- Manual `enqueue_*` / `run_queue` triggers keep working unchanged.

## Pause or remove

```sql
select cron.unschedule('integrity-daily-bot-enqueue');
select cron.unschedule('integrity-bot-run-queue');
```

Re-applying the migration recreates both jobs (it unschedules same-named
jobs first).

## Proof

After applying, run once by hand (idempotent — same-day jobs return
`created:false`):

```sql
select public.enqueue_daily_bot_schedule();
select public.invoke_bot_worker_run_queue();
```

Then check the day's jobs reached Boss-verified completion:

```sql
select bot_name, action_type, status, verified_by, result
from public.bot_jobs
where created_at::date = current_date
  and action_type like 'boss_verify%'
order by created_at;
```

And confirm the schedule exists:

```sql
select jobname, schedule, active from cron.job
where jobname like 'integrity-%';
```
