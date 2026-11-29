# Bot Execution Controls — Stage 1

## What this migration changes

This migration is proposed for an isolated development database only. It has not been applied to the live Supabase project.

- Distinguishes `workspace_review` records from executable `action` jobs.
- Preserves existing records as `workspace_review` through the column default.
- Adds bounded retry, idempotency, worker lease, claim-token, and structured payload fields.
- Keeps authenticated browser inserts, updates, and deletes limited to the owner's workspace-review records.
- Removes the existing owner-wide delete policy so browser clients cannot delete executable action jobs.
- Adds an atomic `FOR UPDATE SKIP LOCKED` claim function that only the Supabase `service_role` may execute.
- Prevents the worker from claiming a job that requires approval until `approval_status = 'approved'`.
- Does not grant bots direct task, document, email, publishing, spending, permissions, or deployment capabilities.

## Deliberate limitations

This stage does not implement the worker or expose an action-creation endpoint. It only establishes database controls for a later reviewed worker. The existing workspace review UI remains a report generator, not an autonomous agent. A later stage must add owner approval/rejection operations, worker completion guarded by claim token, lease recovery, and action-specific handlers.

## Verified against the current live schema (read-only inspection)

- `bot_jobs.id` is UUID.
- `bot_jobs` already contains `user_id`, `priority`, `approval_required`, `approval_status`, `started_at`, and `updated_at`.
- The existing RLS policies are named `Owners can create their bot jobs`, `Owners can update their bot jobs`, `Owners can delete their bot jobs`, and `Owners can view their bot jobs`.
- The migration drops/replaces the exact existing INSERT, UPDATE, and DELETE policy names; the owner-scoped SELECT policy is preserved.

This schema and policy inspection was read-only. No live database rows, policies, or schema were changed.

## Before any live application

1. Reconcile the repository migration history with the live Supabase migration history.
2. Test this migration against a disposable Supabase development database. Supabase branching is unavailable on the current plan; do not upgrade solely for this step.
3. Verify owner isolation and role grants with separate authenticated users.
4. Add integration tests for concurrent claims, stale leases, idempotent retries, approval bypass attempts, and forged browser updates/deletes.
5. Review and approve the worker implementation separately.

No production migration, merge, or deployment is authorized by this change.


## First guarded action path (code only; not deployed)

Two Edge Functions now define a narrow, owner-authorized task-assignment path:

- `bot-action-request`: verifies the caller's Supabase access token, verifies that the task belongs to that user, accepts only a registered bot name and an unassigned/open task, and creates an idempotent action job marked explicitly approved. Calling this endpoint is intended to be wired only to a clear owner "Approve and run" interaction.
- `bot-action-worker`: requires the separate `BOT_WORKER_SECRET`, claims one action job through the service-role-only claim RPC, and supports only `assign_task`. It rechecks owner/task state before assigning. Unsupported actions fail closed.

The task schema was checked in `src/App.jsx`: the task board uses `id`, `user_id`, `title`, `status`, and `assigned_to`; no task-level `approval_required` column was found. Approval is therefore enforced at the action-job level in this first path.

**Not yet operational:** neither function is deployed, the migration is not applied, and the UI does not yet call `bot-action-request` or invoke the worker. The worker has no scheduler/automatic trigger. Do not set production secrets, deploy, apply SQL, or enable a schedule until the owner reviews the code and approves those separate steps. The existing Bot Team "workspace review" button still creates a report, not an action job.

**Current supported action:** assigning one unassigned, open task to one registered bot after an explicit owner approval. No status changes, task-content edits, email sending, file moves, publishing, spending, permissions changes, or deployments are implemented.
