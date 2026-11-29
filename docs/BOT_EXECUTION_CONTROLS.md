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
