# Bot Execution Engine — Deadline Bot + Tasky + Brainy + Secretary slices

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
worker. The Deadline slice allowlist was two read-only types; the Tasky
slice (below) adds two more with its approval policy stated. Adding a
handler later means adding it to the allowlist in `handler.ts`, the
claim/complete/reaper RPCs, and this doc — deliberately, one type at a
time, with its approval policy stated.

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

## Tasky slice (approved 2026-12-16; proven live 2026-12-18)

Second slice on the same engine, following Christina's repair order and
test: one test task assigned to Tasky → receipt → correct status moves →
Boss report → audit log evidence.

- **`tasky_execute_task`** — Tasky executes one already-assigned task:
  structured task check (step counts total/done/open/blocked/overdue,
  due-date state, blockers) plus guarded status lifecycle
  `Planned → In Progress → Done` (Done only when all steps are Done or
  there are no steps) or honestly `Blocked`/`In Progress` with named
  blockers. Evidence lands in `output_payload`; result text summarizes
  before/after status. Steps, notes, and due dates are never edited.
- **`boss_verify_tasky_task`** — completing a Tasky job enqueues a Boss
  child job. Boss re-reads the task fresh and checks `assigned_to='Tasky'`,
  status equals evidence `after_status`, and step counts match. Exact
  match → parent stamped `verified_by='Boss Bot'`. Drift → `verified=false`
  with mismatches, parent not marked verified.
- **Approval policy:** Tasky writes task status, so enqueue is
  owner-approved — the secret holder's `enqueue_tasky_task` call is the
  approval (same model as `assign_task`). Jobs insert
  `approval_required=true, approval_status='approved'`; claim re-enforces
  approval gating. Approval-flagged tasks are refused at enqueue unless
  owner-approved. Emergency Stop blocks enqueue, claim, status update,
  and completion. Audit via the existing `bot_jobs_execution_audit`
  trigger; retry/dead-letter via the existing fail RPC.
- **Idempotency:** one execution per task (`tasky-task:<task_id>`);
  re-enqueue returns the existing job with `created:false`. One
  verification per execution (`boss-verify-tasky:<job_id>`).
- **Writes go through RPCs, not tables:** `tasky_update_task_status` is
  the only write Tasky can make (assigned-to-Tasky only, allowed
  transitions only, Done refused with open steps, stop re-checked).
  `tasky_task_check` is the read path for Tasky and Boss. Service-role
  SELECT grants for `tasks`/`bot_jobs`/`task_steps` are in the migration
  up front.
- **Allowlist:** four types now — `deadline_scan`,
  `boss_verify_deadline_scan`, `tasky_execute_task`,
  `boss_verify_tasky_task` — updated in all four places (`handler.ts`,
  claim RPC, complete RPC + evidence branches, reaper RPC). Still no
  publish/send/spend/deploy/security handlers.

Pieces: migration
`supabase/migrations/20261217040000_tasky_execute_task.sql`, worker
dispatch + `enqueue_tasky_task` action in
`supabase/functions/bot-worker/index.ts`, pure logic + tests in
`handler.ts`/`handler.test.ts`.

Manual trigger (secret holder only, after merge + deploy approval):

```sh
curl -X POST "$SUPABASE_URL/functions/v1/bot-worker" \
  -H "x-bot-worker-secret: $BOT_WORKER_SECRET" -H "Content-Type: application/json" \
  -d '{"action":"enqueue_tasky_task","user_id":"<owner uuid>","task_id":"<task uuid>"}'
# then run_queue as above; scan/verify and tasky/verify finish in one run
```

### Schema checks — run live 2026-12-16, reconciled

Christina ran all five checks against the live database on 2026-12-16
evening. Results: all nine assignment/engine RPCs present, and the
claim/complete/reaper signatures this migration replaces match live
exactly; `tasks` has the approval columns (`approval_required`,
`approval_status` in not_required/pending/approved/rejected,
`owner_approved_by/at`), `updated_at`, and `completed_at`, with status
constrained to Planned/In Progress/Blocked/Done; 78 tasks (Done 6,
In Progress 40, Planned 32; 5 assigned to Tasky); live triggers include
`tasks_require_owner_approval`,
`tasks_prevent_completion_with_open_steps`, and
`bot_jobs_execution_audit`; `bot_job_audit` is the legacy snapshot shape
(no direct audit writes in this migration — the trigger records them).

Reconciliation changes from those results: the approval gate mirrors the
app exactly (`approval_status='approved'` AND
`owner_approved_by`=owner AND `owner_approved_at` set) and is re-checked
in `tasky_update_task_status`, not only at enqueue, so a revoked approval
fails honestly instead of relying on the trigger; Done sets
`completed_at` (cleared on non-Done) matching the app, so Completed Tasks
and Boss Briefing count Tasky completions. Residual unknown:
`task_steps` columns were not individually checked; the check RPC assumes
`task_id/status/due_date`, which the app uses.

### Schema checks to run before merging/applying this slice (read-only)

1. Live assignment/engine RPCs exist + signatures:
   `request_bot_task_assignment`, `claim_bot_job_by_id`,
   `complete_bot_task_assignment`, `claim_next_bot_job`,
   `claim_next_bot_worker_job`, `complete_bot_worker_job`,
   `fail_bot_worker_job`, `reap_expired_bot_jobs` (proname + identity
   arguments from `pg_proc`).
2. `tasks` columns + check constraints (`information_schema.columns`,
   `pg_constraint`) — confirm approval columns and status constraint.
3. Task status values in use + count assigned to Tasky.
4. Triggers on `tasks`/`bot_jobs`/`task_steps` (completion-with-open-steps
   guard + audit triggers).
5. `bot_job_audit` column shape (legacy snapshot columns).

### Test-task proof (after merge/deploy approvals)

Create a uniquely titled Planned test task → assign to Tasky in the app →
enqueue twice (second returns same job, `created:false`) → `run_queue` →
both jobs completed, Tasky job `verified_by='Boss Bot'`, task `Done` (or
honestly In Progress/Blocked with blockers), audit rows for both jobs.
Negative tests: Emergency Stop on → enqueue/run refused; task not assigned
to Tasky → enqueue refused; open steps → not marked Done.

Rollback: undeploy the updated worker, drop `enqueue_tasky_task`,
`tasky_task_check`, `tasky_update_task_status`, and restore the
claim/complete/reaper RPCs from the Deadline migration. No data is
altered by the migration itself.

## Brainy slice (approved 2026-12-18, proven live Dec 18)

Third slice, after Deadline and Tasky proofs. Brainy spots patterns;
Boss verifies; Christina decides. Brainy never acts on its own findings.

- **`brainy_analysis_scan`** — read-only scan of all the owner's tasks
  (cap 1,000): counts total/open/done/blocked, unassigned, undated,
  overdue, stale (open and untouched >14 days), completions in the last
  7 days; breakdowns by status, and open tasks by priority, assignee,
  and category; oldest open tasks; blocked list; deterministic
  recommendations (review blocked, re-date overdue, assign owners, date
  the undated, revive/shrink/close stale, flag assignees carrying 20+
  open tasks). Evidence in `output_payload`; nothing is changed.
- **`boss_verify_brainy_scan`** — completing a scan enqueues a Boss child
  job. Boss re-scans and compares counts and all four breakdowns. Exact
  match → parent stamped `verified_by='Boss Bot'`. Drift →
  `verified=false` with mismatches, parent not marked verified.
- **Approval policy:** read-only, `approval_required=false` /
  `not_required` like `deadline_scan`. Enqueue is the secret holder's /
  Boss's call. Emergency Stop blocks enqueue, claim, and completion.
  Audit via `bot_jobs_execution_audit`; retry/dead-letter inherited.
- **Idempotency:** one scan per owner per day
  (`brainy-scan:<user_id>:<date>`); one verification per scan
  (`boss-verify-brainy:<job_id>`).
- **Allowlist:** six types now — `deadline_scan`,
  `boss_verify_deadline_scan`, `tasky_execute_task`,
  `boss_verify_tasky_task`, `brainy_analysis_scan`,
  `boss_verify_brainy_scan` — in all four places (`handler.ts`, claim
  RPC, complete RPC + evidence branches, reaper RPC). Still no
  publish/send/spend/deploy/security handlers. Brainy recommends; it
  never reassigns or reschedules.

Pieces: migration
`supabase/migrations/20261218170000_brainy_analysis_scan.sql`, worker
dispatch + `enqueue_brainy_scan` action in
`supabase/functions/bot-worker/index.ts`, pure logic + tests in
`handler.ts`/`handler.test.ts`. No new tables; `tasks` columns used
(category/created_at/updated_at/completed_at) were confirmed in the
2026-12-16 live checks, so no new schema check is needed before merge.

Manual trigger (secret holder only, after merge + deploy approvals):

```sh
curl -X POST "$SUPABASE_URL/functions/v1/bot-worker" \
  -H "x-bot-worker-secret: $BOT_WORKER_SECRET" -H "Content-Type: application/json" \
  -d '{"action":"enqueue_brainy_scan","user_id":"<owner uuid>"}'
# then run_queue as above; scan + Boss verification finish in one run
```

Proof: enqueue twice (second `created:false`), `run_queue`, both jobs
completed, Brainy job `verified_by='Boss Bot'`, result text carries the
counts, audit rows for both jobs. Negative tests: Emergency Stop on →
enqueue/run refused; change a task between scan and verification →
honest mismatch.

Rollback: undeploy the updated worker, drop `enqueue_brainy_scan`, and
restore claim/complete/reaper RPCs from the Tasky migration. The
migration alters no data.


## Secretary slice (approved 2026-12-18, draft — not merged/deployed yet)

Fourth slice, after Deadline, Tasky, and Brainy proofs. Secretary records
the day; Boss recounts; Christina reads. The report is job output only.

- **`secretary_daily_report`** — deterministic read-only report for a
  report date, America/Chicago day windows: tasks completed that day,
  tasks created, open tasks, overdue open tasks; bot jobs completed,
  failed, and Boss-verified that day; jobs awaiting approval now. Title
  lists (completed / overdue / awaiting approval) capped at 10, sorted.
  The report chain excludes itself from bot-job counts so Boss recounting
  after the Secretary job completes sees the same numbers. One-paragraph
  summary built from counts — no Gemini in slice 1. **Never written to
  `daily_logs`, never sent or published anywhere.** Saving report history
  is a later decision for Christina.
- **`boss_verify_secretary_report`** — completing a report enqueues a Boss
  child job. Boss recounts the same windows and compares counts and title
  lists canonically (sorted-key deep-equal; JSON key order and title order
  never cause false mismatches — the Brainy lesson). Exact match → parent
  stamped `verified_by='Boss Bot'`. Drift → `verified=false` with
  mismatches, parent not marked verified.
- **Approval policy:** read-only, `approval_required=false` /
  `not_required` like `deadline_scan`. Enqueue is the secret holder's /
  Boss's call. Emergency Stop blocks enqueue, claim, and completion.
  Audit via `bot_jobs_execution_audit`; retry/dead-letter inherited.
- **Idempotency:** one report per owner per day
  (`secretary-report:<user_id>:<date>`); one verification per report
  (`boss-verify-secretary:<job_id>`).
- **Allowlist:** eight types now — the six above plus
  `secretary_daily_report`, `boss_verify_secretary_report` — in all four
  places (`handler.ts`, claim RPC, complete RPC + evidence branches,
  reaper RPC). Still no publish/send/spend/deploy/security handlers.
  Complete RPC validates Secretary evidence: action, scanned_at,
  report_date matching the job payload, counts all non-negative integers.

Pieces: migration
`supabase/migrations/20261218190000_secretary_daily_report.sql`, worker
dispatch + `enqueue_secretary_report` action in
`supabase/functions/bot-worker/index.ts`, pure logic + tests in
`handler.ts`/`handler.test.ts`. No new tables and no `daily_logs` access:
`tasks` columns (created_at/completed_at/due_date/status/title) and
`bot_jobs` columns (status/action_type/approval_status/completed_at/
verified_at/title) were confirmed in the 2026-12-15/16 live checks.
Schema checks Christina should still run before the migration paste
(read-only): confirm `bot_jobs.verified_at` exists live, and the shared
batch from the other-bots drafts (`daily_logs` shape, live-only tables,
category values, bot_jobs constraints, storage taxonomy, deployed
functions) before later bots — Secretary itself does not depend on them.

Manual trigger (secret holder only, after merge + deploy approvals):

```sh
curl -X POST "$SUPABASE_URL/functions/v1/bot-worker" \
  -H "x-bot-worker-secret: <redacted>" \
  -d '{"action":"enqueue_secretary_report","user_id":"<owner uuid>"}'
# then run_queue as above; report + Boss verification finish in one run
```

Proof: enqueue twice (second `created:false`), `run_queue`, both jobs
completed, Secretary job `verified_by='Boss Bot'`, result text is the
one-paragraph summary, audit rows for both jobs, counts spot-checked
against the app. Negative tests: Emergency Stop on → enqueue/run
refused; complete a task between report and verification → honest
mismatch.

Rollback: undeploy the updated worker, drop `enqueue_secretary_report`,
and restore claim/complete/reaper RPCs from the Brainy migration. The
migration alters no data.


## Program Manager slice (pm_delivery_scan)

Approved by Christina 2026-12-18 after Deadline, Tasky, Brainy, and
Secretary proofs. Read-only delivery-risk report: open tasks grouped by
lane = `tasks.category` (exact live values; blank category bucketed as
`(uncategorized)`), per-lane open/overdue/blocked/unassigned/undated,
risk list (blocked + overdue high-priority, capped 25), and
multi-assignee handoff candidates (comma-containing `assigned_to`,
capped 25) — flagged only. **Program Manager never reassigns,
reschedules, publishes, sends, spends, or deploys.** Boundary: Boss
assigns/verifies, Program Manager reports delivery risk, Build
Secretary records build detail.

- **Allowlist:** ten types now — the eight above plus
  `pm_delivery_scan`, `boss_verify_pm_scan` — in all four places.
  Complete RPC validates PM evidence: action, scanned_at, scan_date
  matching the job payload, total_open/risk/multi counts non-negative
  integers, lanes object present.
- **Boss verification:** recounts lanes/risks/multi-assignees with
  canonical (sorted-key) comparison; stamps `verified_by='Boss Bot'`
  only on exact match.

Pieces: migration
`supabase/migrations/20261218200000_pm_delivery_scan.sql`, worker
dispatch + `enqueue_pm_scan` action, pure logic + tests. No new
tables; `tasks.category/status/priority/due_date/assigned_to/title`
confirmed in the 2026-12-16 live checks and Brainy's live category
breakdown. No new schema check required before the migration paste;
spot-check one lane count against the app at proof time.

Manual trigger (secret holder only, after merge + deploy approvals):
enqueue_pm_scan with owner user_id (optional scan_date), enqueue
twice, then run_queue. Proof: both jobs completed, PM job
`verified_by='Boss Bot'`, audit rows, one lane spot-checked.

Rollback: undeploy the updated worker, drop `enqueue_pm_scan`, and
restore claim/complete/reaper RPCs from the Secretary migration. The
migration alters no data.


## Build Secretary slice (build_records_scan)

Approved by Christina 2026-12-18 after Deadline, Tasky, Brainy,
Secretary, and Program Manager proofs. Read-only development-tracking
report over build-category tasks — Business Command Center, Wellness
App, Website (category trimmed before matching, so the live
`Business Command Center ` trailing-space variant counts): open,
stale (open, untouched >14 days; exactly 14 is not stale), undated,
unassigned, missing `expected_outcome` (null or blank), blocked,
per-category counts, stale/blocked lists capped 25 oldest first, and
a deterministic agenda draft in evidence (draft only, excluded from
Boss comparison as derived text). **Slice 1 has no GitHub access:
Build Secretary never reads/writes GitHub, merges, deploys,
publishes, sends, or spends.** Any GitHub action is a separate
explicitly approved future slice. Decisions home stays job output;
nothing new is stored.

- **Allowlist:** twelve types now — the ten above plus
  `build_records_scan`, `boss_verify_build_scan` — in all four
  places. Complete RPC validates Build Secretary evidence: action,
  scanned_at, scan_date matching the job payload,
  total_open/stale/missing-outcome counts non-negative integers,
  by_category object present.
- **Boss verification:** recounts counts/lists with canonical
  (sorted-key) comparison; stamps `verified_by='Boss Bot'` only on
  exact match.

Pieces: migration
`supabase/migrations/20261218210000_build_records_scan.sql`, worker
dispatch + `enqueue_build_scan` action, pure logic + tests. No new
tables; `tasks.category/status/priority/due_date/assigned_to/title/
updated_at/expected_outcome` confirmed in the 2026-12-16 live checks
and Brainy's live category breakdown. Build categories are the three
above from live values — Christina can change the list in a later
slice. No new schema check required before the migration paste;
spot-check the stale list against the app at proof time.

Manual trigger (secret holder only, after merge + deploy approvals):
enqueue_build_scan with owner user_id (optional scan_date), enqueue
twice, then run_queue. Proof: both jobs completed, Build Secretary
job `verified_by='Boss Bot'`, audit rows, stale list spot-checked.

Rollback: undeploy the updated worker, drop `enqueue_build_scan`,
and restore claim/complete/reaper RPCs from the Program Manager
migration. The migration alters no data.

## Security & Policy Monitor slice (2026-12-18)

`security_board_scan` + `boss_verify_security_scan`, approved by
Christina after Deadline, Tasky, Brainy, Secretary, Program Manager,
and Build Secretary proofs. Read-only board + job-log report: security
tasks open/overdue (category or assignee contains "security"), bot jobs
by status and action_type, ACTIVE non-allowlisted jobs (headline
finding, must be 0 — terminal legacy jobs such as old `assign_task`
are counted separately as `legacy_non_allowlisted_count`),
awaiting-approval jobs (`approval_status='pending'`), completed
allowlisted jobs older than 1 day without Boss verification, and
Emergency Stop state (`null` = unknown, reported honestly). The scan
chain excludes itself from job counts so Boss recount is stable.
**Slice 1 never inspects live RLS policies, storage rules, auth
settings, or function permissions, and never changes any security
setting, publishes, sends, spends, or deploys.** Live policy inspection
is a new privileged surface needing Christina's explicit separate
approval; the `prevent_bot_execution_control_audit_mutation`
public-execute revoke stays a separate approval-gated cleanup, never
bundled here.

- **Allowlist:** fourteen types now — the twelve above plus
  `security_board_scan`, `boss_verify_security_scan` — in all four
  places. Complete RPC validates Security evidence: action,
  scanned_at, scan_date matching the job payload,
  jobs_by_status/jobs_by_action_type objects, headline counts
  non-negative integers.
- **Boss verification:** recounts board + job log with canonical
  (sorted-key) comparison; stamps `verified_by='Boss Bot'` only on
  exact match.

Pieces: migration
`supabase/migrations/20261218220000_security_board_scan.sql`, worker
dispatch + `enqueue_security_scan` action, pure logic + tests. No new
tables; `tasks`/`bot_jobs` columns confirmed in the 2026-12-15/16 live
checks; migration grants service_role select on `bot_execution_control`
for the read-only stop state (unreadable reports unknown). Expected
proof headline: active non-allowlisted = 0.

Manual trigger (secret holder only, after merge + deploy approvals):
enqueue_security_scan with owner user_id (optional scan_date), enqueue
twice, then run_queue. Proof: both jobs completed, Security job
`verified_by='Boss Bot'`, audit rows, non-allowlisted headline 0.

Rollback: undeploy the updated worker, drop `enqueue_security_scan`,
and restore claim/complete/reaper RPCs from the Build Secretary
migration. The migration alters no data.

## Cheer slice (cheer_wins_verify)

`cheer_wins_verify` + `boss_verify_cheer_wins`, approved by Christina
2026-12-18 after Deadline, Tasky, Brainy, Secretary, Program Manager,
Build Secretary, and Security Monitor proofs. Read-only Done-vs-Wall-
of-Wins matching: Done tasks vs `daily_logs` wins. Live check
2026-12-18: `daily_logs` holds only `entry_type='Progress'` (132) and
`'Report'` (182) — no `'Accomplishment'` rows. Real wins are Progress
rows in the app's `triggerCelebration`/`cheerMessage` format —
"🏆 <title> — completed! Cheer Bot says: …". A row counts as a win iff
`entry_type='Accomplishment'` (compatibility) OR `entry_type='Progress'`
AND text matches that exact cheer pattern (`isCheerWin` in handler.ts);
plain Progress daily records and Report rows never count. Evidence
states `win_source` accordingly. No task link exists, so matching is
by normalized-title containment
(case/punctuation/emoji-insensitive) and reported plainly with
matched, missing-win, orphan-win, and ambiguous (one win matching
multiple Done tasks, or duplicate wins for one Done task) counts and
lists capped 25. **HARD LINE: Cheer never posts, publishes, or sends
anything — no posting action exists in the worker; any future post
needs Christina's approval of the exact text first.** Evidence
carries `posted:false`, enforced in the complete RPC. Missing wins
are reported, never auto-created.

- **Allowlist:** sixteen types now — the fourteen above plus
  `cheer_wins_verify`, `boss_verify_cheer_wins` — in all four places.
  Complete RPC validates Cheer evidence: action, scanned_at,
  scan_date matching the job payload, match_method, `posted=false`,
  headline counts non-negative integers. (This migration also fixes
  the Build Secretary Boss-child `requested_by_bot` label, a copy
  error in the Security migration; label only.)
- **Boss verification:** recounts + rematches with canonical
  (sorted-key) comparison; stamps `verified_by='Boss Bot'` only on
  exact match. Boss verifies the report, not that title matching is
  perfect — ambiguity is reported, not hidden.

Pieces: migration
`supabase/migrations/20261218230000_cheer_wins_verify.sql`, worker
dispatch + `enqueue_cheer_verify` action, pure logic + tests. No new
tables; migration grants service_role select on `daily_logs`.
**Schema check done 2026-12-18:** Christina ran
`select entry_type, count(*) from public.daily_logs group by 1;` —
Progress 132, Report 182, no Accomplishment — and sampled Progress
rows confirmed the 🏆 cheer pattern above. The worker fetches
`entry_type in ('Accomplishment','Progress')` and `isCheerWin`
applies the exact filter.

Manual trigger (secret holder only, after merge + deploy approvals):
enqueue_cheer_verify with owner user_id (optional scan_date),
enqueue twice, then run_queue. Proof: both jobs completed, Cheer job
`verified_by='Boss Bot'`, audit rows, missing/orphan lists
spot-checked with Christina, nothing posted.

Rollback: undeploy the updated worker, drop `enqueue_cheer_verify`,
and restore claim/complete/reaper RPCs from the Security migration.
The migration alters no data.


## Doc slice (doc_metadata_scan)

`doc_metadata_scan` + `boss_verify_doc_scan`, approved by Christina
2026-12-18 after Deadline, Tasky, Brainy, Secretary, Program Manager,
Build Secretary, Security Monitor, and Cheer proofs. Read-only Supabase
Storage **metadata** scan of the owner's folder in bucket
`private-documents`. Repo evidence: `src/App.jsx` Document Center lists
`<user_id>/<folder>/<uuid>-<name>` in `private-documents`, standard
folders are Business Plans & Policies, Books & Publishing, Academy
Courses & Workbooks, Marketing & Brand Assets, Finance &
Administration, Completed & Archived, and **Needs Review** (the
auto-sort fallback); the archived storage migration creates the
non-public bucket with owner-prefix policies. Evidence: total
objects/bytes, counts per top folder (nested paths count under their
top folder, root files under `(root)`), Needs Review backlog,
root-unfiled count, folder placeholders (`.folder`/dotfiles) counted
separately, oldest unfiled (root + Needs Review) capped 25 with
path/date/size only. **HARD LINES: Doc never downloads or reads file
contents and never moves, renames, deletes, shares, or publishes — no
such action exists in the worker.** Evidence carries
`contents_read:false` and `modified:false`, enforced in the complete
RPC. Slice 1 reports the live taxonomy as-is; organizing is a later
slice in small owner-approved batches, and content summaries need new
privacy approval.

- **Allowlist:** eighteen types now — the sixteen above plus
  `doc_metadata_scan`, `boss_verify_doc_scan` — in all four places.
  Complete RPC validates Doc evidence: action, scanned_at, scan_date
  matching the job payload, bucket `private-documents`,
  `contents_read=false`, `modified=false`, folders object, headline
  counts non-negative integers.
- **Boss verification:** re-lists metadata and recounts with canonical
  (sorted-key) comparison; stamps `verified_by='Boss Bot'` only on
  exact match.
- **Worker read path:** recursive Storage `list` under the owner
  prefix (depth ≤ 8, cap 1,000 objects) with the service role — no
  download, no signed URLs. Migration also grants service_role select
  on `storage.buckets`/`storage.objects` up front.

Pieces: migration
`supabase/migrations/20261218240000_doc_metadata_scan.sql`, worker
dispatch + `enqueue_doc_scan` action, pure logic + tests. No new
tables.

**SCHEMA CHECK — Christina runs BEFORE the migration is pasted**
(live bucket/folder values are repo-evidenced, not yet live-confirmed;
the Cheer lesson). Read-only, in Supabase SQL Editor, paste results
back for reconciliation:

```sql
select id, name, public from storage.buckets order by id;
select bucket_id, (storage.foldername(name))[1] as owner_prefix,
       (storage.foldername(name))[2] as top_folder, count(*) as objects
from storage.objects
group by 1, 2, 3 order by 1, 2, 3;
select bucket_id, name, created_at,
       metadata ->> 'size' as size_bytes
from storage.objects order by created_at limit 5;
```

Expected: a non-public `private-documents` bucket; owner_prefix equal
to Christina's user_id; top_folder values among the standard folders
(including `Needs Review`) or null for root files. If the bucket name,
owner scoping, or folder names differ live, stop and reconcile the
worker/migration before pasting — do not paste first.

Manual trigger (secret holder only, after schema check + merge +
deploy approvals): enqueue_doc_scan with owner user_id (optional
scan_date), enqueue twice, then run_queue. Proof: both jobs completed,
Doc job `verified_by='Boss Bot'`, audit rows, folder counts
spot-checked in the Supabase Storage UI, nothing read or modified.

Rollback: undeploy the updated worker, drop `enqueue_doc_scan`, and
restore claim/complete/reaper RPCs from the Cheer migration. The
migration alters no data.

## Maily slice (maily_draft)

`maily_draft` + `boss_verify_maily_draft`, approved by Christina
2026-12-18 after Deadline, Tasky, Brainy, Secretary, Program Manager,
Build Secretary, Security Monitor, Cheer, and Doc proofs. **Draft
only**, task-scoped like Tasky: a task assigned to `Maily` (exact name
in `BotTeam.jsx` / `App.jsx`) that passes the owner-approval gate gets
a deterministic template draft — greeting, purpose from
notes → expected_outcome → title, closing, Integrity Rising sign-off
(mirroring the app's Maily draft builder) — saved in job output as
`draft_status:"pending_owner_approval"`, `sent:false`,
`template_version:"maily-template-v1"`. Task status is not changed.
**HARD LINE: Maily cannot send — no email connector, no send action
type, and no recipient exists in the worker, by design.** The complete
RPC structurally refuses evidence unless pending + `sent=false`.
Sending is a separate future decision (approved connector,
per-message exact recipient + text approval, consent/opt-out rules);
Christina copies/sends approved drafts herself meanwhile. Drafts live
in job output in slice 1; a drafts table only if Christina asks.

- **Allowlist:** twenty types now — the eighteen above plus
  `maily_draft`, `boss_verify_maily_draft` — in all four places.
- **Approval gate:** enqueue is owner-approved (Tasky model),
  `approval_required=true`, `approval_status='approved'` after the
  gate check; claim re-enforces; worker re-checks assignment +
  approval at execution time via `maily_task_check`. Approval-flagged
  tasks are refused unless owner approval is recorded (live gate
  reconciled 2026-12-16).
- **Boss verification:** re-reads the task, rebuilds the template
  draft, canonical (sorted-key) compare; verifies pending +
  `sent=false` + still assigned to Maily + zero send-type jobs for the
  task; stamps `verified_by='Boss Bot'` only on exact match.

Pieces: migration `supabase/migrations/20261218250000_maily_draft.sql`,
worker dispatch + `enqueue_maily_draft` action, pure logic + tests.
No new tables.

**SCHEMA CHECK — Christina runs BEFORE the migration is pasted**
(read-only, Supabase SQL Editor, paste results back):

```sql
select assigned_to, approval_required, approval_status, count(*)
from public.tasks group by 1, 2, 3 order by 1, 2, 3;
select column_name, data_type from information_schema.columns
where table_schema = 'public' and table_name = 'tasks'
  and column_name in ('notes', 'expected_outcome',
                      'owner_approved_by', 'owner_approved_at')
order by column_name;
```

Expected: assignee values include exact `Maily` for the proof task
(or Christina creates/assigns one first); approval_status values only
`not_required`/`pending`/`approved`/`rejected`; all four columns
present. If the assignee spelling differs live, stop and reconcile
before pasting.

Manual trigger (secret holder only, after schema check + merge +
deploy approvals): create a test task assigned to Maily (approval not
required, or owner-approved), `enqueue_maily_draft` with owner user_id
+ task_id twice, then `run_queue`. Proof: both jobs completed, Maily
job `verified_by='Boss Bot'`, draft in output pending + `sent:false`,
audit rows, nothing sent (no send path exists — that absence is the
proof).

Rollback: undeploy the updated worker, drop `enqueue_maily_draft` and
`maily_task_check`, restore claim/complete/reaper RPCs from the Doc
migration. The migration alters no data.

## Scout slice (scout_research_queue_scan)

`scout_research_queue_scan` + `boss_verify_scout_scan`, approved by
Christina 2026-12-18 after Deadline, Tasky, Brainy, Secretary,
Program Manager, Build Secretary, Security Monitor, Cheer, Doc, and
Maily proofs — the last of the twelve bots. **Honest research queue
report only.** Research tasks are identified by assignee: a
comma-separated `assigned_to` token equal (case-insensitive) to
`Scout` (canonical name in `BotTeam.jsx` / `App.jsx`) or `Scout Bot`
(live value: Christina's 2026-12-18 check showed 8 tasks assigned
`Scout Bot`, plus `Scout` inside multi-assignee strings; substring
matches like `Scoutmaster` do not count). Counts: total / open /
done / blocked / overdue / undated, lacking source evidence (stated
heuristic: no URL in `notes`/`expected_outcome`), by status, open by
category, oldest open capped 25. **HARD LINES: no web access, no
findings, nothing invented** — evidence carries `web_accessed:false`
and `findings_count:0`, enforced in the complete RPC; there is no
fetch/search/publish action type. Real research is a later slice
needing a search tool, a citations store (Christina decides — new
table), and a structural source-per-claim rule.

- **Allowlist:** twenty-two types now — the twenty above plus
  `scout_research_queue_scan`, `boss_verify_scout_scan` — in all
  four places.
- **Approval gate:** read-only, `approval_required=false`,
  `approval_status='not_required'`; Emergency Stop blocks enqueue,
  claim, and completion.
- **Boss verification:** recounts with the same identification rule,
  canonical (sorted-key) compare; rejects evidence claiming web
  access or findings; stamps `verified_by='Boss Bot'` only on exact
  match.

Pieces: migration
`supabase/migrations/20261218260000_scout_research_queue_scan.sql`,
worker dispatch + `enqueue_scout_scan` action, pure logic + tests.
No new tables.

**SCHEMA CHECK — Christina runs BEFORE the migration is pasted**
(read-only, Supabase SQL Editor, paste results back):

```sql
select assigned_to, status, count(*) from public.tasks
where assigned_to ilike '%scout%' group by 1, 2 order by 1, 2;
select category, count(*) from public.tasks group by 1 order by 1;
select title, status, assigned_to,
       (notes ~* 'https?://|www\.') as notes_has_url,
       (expected_outcome ~* 'https?://|www\.') as outcome_has_url
from public.tasks where assigned_to ilike '%scout%'
order by created_at limit 10;
```

Expected: assignee tokens include `Scout Bot` and/or `Scout`
(possibly inside multi-assignee strings); statuses only
`Planned`/`In Progress`/`Blocked`/`Done`. If research tasks are
marked some other way live (e.g. only by category), stop and
reconcile the identification rule before pasting.

Manual trigger (secret holder only, after schema check + merge +
deploy approvals): `enqueue_scout_scan` with owner user_id (optional
scan_date), enqueue twice, then `run_queue`. Proof: both jobs
completed, Scout job `verified_by='Boss Bot'`, audit rows, queue
list spot-checked against the app, `web_accessed:false` /
`findings_count:0` in output.

Rollback: undeploy the updated worker, drop `enqueue_scout_scan`,
restore claim/complete/reaper RPCs from the Maily migration. The
migration alters no data.

## Doc read/move slice (doc_read_file, doc_move_file) — draft, approved 2026-12-25

Christina approved Doc reading contents and moving files as approved
slices. Draft PR only: do not apply the migration, redeploy the worker,
or run a proof until she approves each exact step by name.

- **Read** (`doc_read_file` + `boss_verify_doc_read`): one owner-named
  text file at a time (`.txt/.md/.markdown/.csv/.json/.log`) inside the
  owner's own `private-documents` prefix. 1 MB cap checked from metadata
  before download; evidence carries a 4000-char excerpt, word/line/char
  counts, and SHA-256, with `modified/deleted/published=false` enforced
  in the complete RPC. Boss re-reads and compares hash/counts/excerpt.
  No bulk reading; PDF/binary parsing is a later slice.
- **Move** (`doc_move_file` + `boss_verify_doc_move`): `propose_doc_move`
  creates a pending proposal in `bot_doc_move_proposals` and moves
  nothing. Christina approves that exact source -> destination
  (`approve_doc_move_proposal`, authenticated owner), which enqueues the
  move. Same filename always (never a rename), destination must not
  already exist (never overwrite), never delete/share/publish. Boss
  verifies applied + owner-decided + at destination + gone from source.
- **Per-company folders:** the destination folder comes from that
  company's own approved folder map. Integrity Rising's six folders are
  hers; every other company gets its own folders adjusted to its needs.
  Nothing in this slice hard-codes a folder name, and paths stay under
  the owner `user_id` prefix until company-prefix storage + the
  two-company denial proof are built and proven.
- Allowlist grows 26 -> 30 (handler, claim, complete, reaper, registry,
  core template). Emergency Stop blocks enqueue/propose/approve/claim/
  complete. Migration: `20261225050000_doc_read_move.sql`.
- Proof plan after exact approvals: migration paste in split steps,
  worker redeploy (**Edge Functions -> bot_worker, not SQL Editor**),
  one harmless text file read + Boss verify, one Needs Review file move
  proposal approved exactly + Boss verify, then a refused unapproved
  move check. Nothing is proven until those run.
