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

## Live schema checks — done 2026-12-15 ✅

Christina ran all six read-only checks against the live Business Command
Center Supabase project on 2026-12-15, and this slice was reconciled
against the results before merge:

- **bot_jobs columns:** every column the engine reads/writes exists live
  (`claim_token`, `lease_expires_at`, `worker_id`, `idempotency_key`,
  `input_payload`/`output_payload`, attempt counters). `input_payload` and
  `next_attempt_at` are NOT NULL and are set on every insert;
  `attempt_count`/`created_at`/`updated_at` are also set explicitly so
  nothing relies on unverified defaults.
- **Constraints:** `job_kind` allows only `workspace_review`/`action` — both
  new job types use `action`. Statuses used (`queued`, `working`,
  `retry_wait`, `completed`, `failed`) are all allowed.
  `approval_required=false` pairs with `approval_status='not_required'`.
  `max_attempts=3` is inside the live 1–5 check. Idempotency keys
  (`deadline-scan:<uuid>:<date>`, `boss-verify:<uuid>`) satisfy the live
  8–160 length check. Title/instructions/result/error stay within live
  length limits.
- **Duplicate idempotency keys:** none — the unique index can be created.
- **Existing function ACLs:** claim/stop/assignment RPCs are
  `postgres` + `service_role` only; the five new RPCs match that.
  ⚠️ One pre-existing flag for later cleanup (not changed by this PR):
  `prevent_bot_execution_control_audit_mutation` is executable by
  `public`/`anon`/`authenticated`. It is a trigger guard, so risk is low,
  but it should be revoked to `postgres`-only like its sibling audit
  functions in a separate reviewed change.
- **Triggers on bot_jobs:** `bot_jobs_enforce_execution_stop`,
  `bot_jobs_execution_audit`, and `bot_jobs_sync_proposal_result` are all
  present and enabled.
- **tasks columns:** `id`, `user_id`, `title`, `status`, `priority`,
  `due_date` (**date**, not timestamptz — the handler compares
  `YYYY-MM-DD` strings, exact for that type), `assigned_to` (text).

Remaining assumptions the six checks did not cover:
`bot_execution_control` has `user_id`/`is_stopped` (corroborated by the
archived emergency-stop migration and repo SQL tests), `bot_jobs.id` has a
default (every existing insert path relies on it), and completed tasks
carry status `Done` (the scan excludes exactly that value). The scan reads
at most 1,000 open tasks; counts would silently cap beyond that.

The original check queries are kept in the PR history if they ever need
re-running.

## Apply / deploy steps (only after owner approval)

1. ~~Run the schema checks~~ — done 2026-12-15, reconciled (above).
2. Merge the PR, then apply the migration via Supabase CLI / GitHub
   integration (repo-first rule in `supabase/README.md`). If the
   integration does not apply it, paste the migration file into the
   Supabase SQL Editor once, exactly as merged — do not edit it there.
3. Set the `BOT_WORKER_SECRET` function secret (a long random value; never
   commit it, never paste it in chat).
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
