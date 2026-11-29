# Bot Execution Controls — Stage 1

## What this migration changes

This migration was applied to the live Supabase project on 2026-11-29 after passing the no-cost PostgreSQL integration workflow. Do not reapply it manually.

- Distinguishes `workspace_review` records from executable `action` jobs.
- Preserves existing records as `workspace_review` through the column default.
- Adds bounded retry, idempotency, worker lease, claim-token, and structured payload fields.
- Keeps authenticated browser inserts, updates, and deletes limited to the owner's workspace-review records.
- Removes the existing owner-wide delete policy so browser clients cannot delete executable action jobs.
- Adds an atomic `FOR UPDATE SKIP LOCKED` claim function that only the Supabase `service_role` may execute.
- Prevents the worker from claiming a job that requires approval until `approval_status = 'approved'`.
- Does not grant bots direct task, document, email, publishing, spending, permissions, or deployment capabilities.

## Deliberate limitations

The database migrations are applied to the live Supabase project. The owner-authenticated `bot-action-request` Edge Function is deployed with JWT verification enabled. The existing workspace review UI remains a rule-based report generator, not an autonomous agent. The current narrow action endpoint is synchronous; the separate worker foundation is not scheduled or activated. Additional integration tests and atomicity/reconciliation work remain required before the worker can safely be activated.

## Verified against the current live schema (read-only inspection)

- `bot_jobs.id` is UUID.
- `bot_jobs` already contains `user_id`, `priority`, `approval_required`, `approval_status`, `started_at`, and `updated_at`.
- The existing RLS policies are named `Owners can create their bot jobs`, `Owners can update their bot jobs`, `Owners can delete their bot jobs`, and `Owners can view their bot jobs`.
- The migration drops/replaces the exact existing INSERT, UPDATE, and DELETE policy names; the owner-scoped SELECT policy is preserved.

This schema and policy inspection was read-only. No live database rows, policies, or schema were changed.

## Before any live application

1. Reconcile the repository migration history with the live Supabase migration history.
2. Before enabling the live UI, test an authenticated owner assignment from the app and verify a second account cannot access or assign the first account's tasks.
3. Add deeper concurrency, stale-lease, idempotent-retry, and forged browser update/delete tests before activating the queued worker.
4. Review and approve the worker implementation separately; it remains undeployed and unscheduled.

No production migration, merge, or deployment is authorized by this change.


## First guarded action path (code only; not deployed)

**Static review updates (2026-11-29):** Corrected PostgreSQL claim-query clause ordering (`LIMIT` before `FOR UPDATE SKIP LOCKED`) and made worker completion verify that the claim-token/worker-ID guarded update returned a row. These are code-review fixes only; no runtime execution is claimed.

Two Edge Functions now define a narrow, owner-authorized task-assignment path:

- `bot-action-request`: verifies the caller's Supabase access token, verifies task ownership and approval state, accepts only a registered bot name and an unassigned/open task, creates an idempotent action record, then performs the single allowlisted `assigned_to` update server-side. The UI invokes it only after a clear owner "Approve & assign" confirmation.
- `bot-action-worker`: a separate service-secret-protected worker foundation that claims approved action jobs through the service-role-only claim RPC. It supports only `assign_task` and rechecks owner/task state. It is reserved for future queued/background work; the current first assignment flow executes synchronously in `bot-action-request`.

Read-only inspection of the live Supabase schema confirmed `tasks.approval_required`, `tasks.approval_status`, `tasks.owner_approved_at`, and `tasks.owner_approved_by` are present. The request and worker now require an explicitly approved task to have `approval_status = 'approved'`, a non-null `owner_approved_at`, and `owner_approved_by` matching the task owner. The action job separately records the owner's explicit assignment confirmation (`approval_required = true`, `approval_status = 'approved'`).

**Code path now wired, but not live:** the Boss Bot assignment controls call `bot-action-request` after an explicit confirmation. The endpoint performs the assignment synchronously and saves a completed action record. The migration is applied and `bot-action-request` is deployed; the frontend changes remain on this draft PR and are not live until the PR is released. The separate worker remains undeployed and unscheduled. The separate worker has no scheduler/automatic trigger and is not required for the synchronous first assignment flow.

**Current supported action:** assigning one unassigned, open task to one registered bot after explicit owner approval. The task-level `approval_required` flag is informational in the current task schema; the action itself is gated by the owner confirmation and the protected approved action-job record. No status changes, task-content edits, email sending, file moves, publishing, spending, permissions changes, or deployments are implemented.
