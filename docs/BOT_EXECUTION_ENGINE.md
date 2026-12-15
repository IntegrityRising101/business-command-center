# Bot Execution Engine — first slice: Deadline Bot

**Heal. Reflect. Rise.** A bot saying it did something is not proof. This
engine makes a bot *prove* it: every job is claimed with a lease, completed
with structured evidence, and verified by Boss before it counts as done.

## What this slice does

- **Deadline Bot `deadline_scan`** — read-only scan of open tasks: overdue,
  due today, due within 7 days, undated. Evidence (counts, task ids, due
  dates, `scanned_at`) is saved in the job's `output_payload`. Nothing is
  changed, published, sent, or spent.
- **Boss verification `boss_verify_deadline_scan`** — completing a scan
  enqueues a child job for Boss Bot. Boss re-scans and compares counts.
  Exact match → parent job gets `verified_by='Boss Bot'`, `verified_at`, and
  the verification evidence. Mismatch → recorded honestly with
  `verified=false` and the differing counts; the parent is **not** marked
  verified.

## Lifecycle

```
queued → working → completed → (Boss child job) → verified
              ↘ retry_wait (backoff) → working …
              ↘ failed (dead_letter after max_attempts)
```

- **Claim:** `claim_next_bot_worker_job` uses `FOR UPDATE SKIP LOCKED`, a
  5-minute lease, and a random claim token. Only allowlisted action types
  (`deadline_scan`, `boss_verify_deadline_scan`) can be claimed by the
  worker. Owners with Emergency Stop on are skipped at claim, and completion
  re-checks the stop — a stopped owner's job cannot complete.
- **Idempotency:** one scan per owner per day
  (`deadline-scan:<user_id>:<date>`); one verification per scan
  (`boss-verify:<job_id>`). Re-enqueueing returns the existing job.
- **Retry:** failure → `retry_wait` with exponential backoff
  (2, 4, 8… minutes), `max_attempts=3`, then `failed` with
  `failure_code='dead_letter'`.
- **Reaper:** `reap_expired_bot_jobs` runs at the start of every worker run;
  a job whose worker died mid-run returns to `retry_wait` when its lease
  expires instead of stranding in `working` forever.

## Pieces

| Piece | Where |
|---|---|
| Migration (columns, indexes, 5 RPCs) | `supabase/migrations/20261215130000_bot_execution_engine_deadline_scan.sql` |
| Worker Edge Function | `supabase/functions/bot-worker/index.ts` |
| Pure handler logic + tests | `supabase/functions/bot-worker/handler.ts`, `handler.test.ts` |

The worker endpoint requires header `x-bot-worker-secret` matching the
`BOT_WORKER_SECRET` function secret. Manual triggers (secret holder only):

```sh
# Enqueue today's scan
curl -X POST "$SUPABASE_URL/functions/v1/bot-worker" \
  -H "x-bot-worker-secret: $BOT_WORKER_SECRET" -H "Content-Type: application/json" \
  -d '{"action":"enqueue_deadline_scan","user_id":"<owner uuid>"}'

# Run the queue (claims up to 5 jobs; scan + verification usually finish in one run)
curl -X POST "$SUPABASE_URL/functions/v1/bot-worker" \
  -H "x-bot-worker-secret: $BOT_WORKER_SECRET" -H "Content-Type: application/json" \
  -d '{"action":"run_queue","batch":5}'
```

Scheduling (pg_cron + pg_net every 5 minutes) is written in the migration
but **commented out**. Enable it only after the manual loop is proven.

## What this does NOT do

No publish, send, spend, deploy, or security-change handlers exist in the
worker. The allowlist is two read-only types. Adding a handler later means
adding it to the allowlist in `handler.ts`, the claim/complete RPCs, and
this doc — deliberately, one type at a time, with its approval policy stated.

## Before applying: live schema checks (read-only)

`public.bot_jobs` DDL is not fully in this repo, so run these in the Supabase
SQL Editor first and reconcile any surprise before applying the migration:

```sql
-- 1. bot_jobs columns and types
select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'bot_jobs'
order by ordinal_position;

-- 2. Constraints that could reject new values (status, approval_status, job_kind)
select conname, pg_get_constraintdef(oid)
from pg_constraint
where conrelid = 'public.bot_jobs'::regclass;

-- 3. Duplicate idempotency keys (must return 0 rows for the unique index)
select idempotency_key, count(*)
from public.bot_jobs
where idempotency_key is not null
group by idempotency_key
having count(*) > 1;

-- 4. Existing execution functions and who may execute them
select p.proname, pg_get_function_identity_arguments(p.oid) as args, p.proacl
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('claim_next_bot_job','claim_bot_job_by_id',
                    'get_bot_execution_stop','set_bot_execution_stop',
                    'enqueue_deadline_scan','claim_next_bot_worker_job');

-- 5. Emergency-stop trigger present?
select tgname from pg_trigger
where tgrelid = 'public.bot_jobs'::regclass and not tgisinternal;

-- 6. tasks columns the scan reads
select column_name from information_schema.columns
where table_schema = 'public' and table_name = 'tasks'
  and column_name in ('id','title','status','priority','due_date','assigned_to','user_id');
```

## Apply / deploy steps (only after owner approval)

1. Run the checks above; reconcile differences in the migration first.
2. Merge the PR, then apply the migration via Supabase CLI / GitHub
   integration (repo-first rule in `supabase/README.md`).
3. Set the `BOT_WORKER_SECRET` function secret (a long random value; never
   commit it).
4. Deploy the function: `supabase functions deploy bot-worker`.
5. Enqueue a scan and run the queue with the curl commands above; watch the
   job go queued → working → completed → verified in `bot_jobs`.

## Tests Christina can run

- **Emergency stop:** turn Emergency Stop on, enqueue + run queue → job stays
  `queued`, nothing claims. Resume, run again → completes and verifies.
- **Idempotency:** enqueue twice for the same day → same `job_id`,
  `created:false` the second time; only one scan row exists.
- **Lease expiry:** claim a job, let the 5-minute lease lapse without
  completing (or set `lease_expires_at` to the past in a test), run queue →
  reaper returns it to `retry_wait` and it completes on retry, with no
  duplicate verification job.
- **Verification honesty:** change a task's due date between scan completion
  and verification → Boss records `verified=false` with the mismatch, and the
  parent is not marked verified.

## Rollback

The migration only adds columns, indexes, and new functions; it does not
alter existing RPCs or data. To roll back: undeploy `bot-worker`, drop the
five new functions and the two indexes, and (optionally) drop the five added
columns. Existing assign-task and workspace-review paths are untouched.
