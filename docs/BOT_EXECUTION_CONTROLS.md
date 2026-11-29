# Bot Execution Controls — Stage 1

## What this migration changes

This is a development-branch migration only. It does not apply itself to the live Supabase project.

- Distinguishes `workspace_review` records from executable `action` jobs.
- Preserves existing records as `workspace_review` through the column default.
- Adds bounded retry, idempotency, worker lease, claim-token, and structured payload fields.
- Keeps authenticated browser inserts and updates limited to the owner's workspace-review records.
- Adds an atomic `FOR UPDATE SKIP LOCKED` claim function that only the Supabase `service_role` may execute.
- Prevents the worker from claiming a job that requires approval until `approval_status = 'approved'`.
- Does not grant bots direct task, document, email, publishing, spending, permissions, or deployment capabilities.

## Deliberate limitations

This stage does not implement the worker or expose an action-creation endpoint. It only establishes database controls for a later reviewed worker. The existing workspace review UI remains a report generator, not an autonomous agent. A later stage must add owner approval/rejection operations, worker completion guarded by claim token, lease recovery, and action-specific handlers.

## Before any live application

1. Reconcile the repository migration history with the live Supabase migration history.
2. Test this migration against a disposable Supabase development database.
3. Verify owner isolation and role grants with separate authenticated users.
4. Add integration tests for concurrent claims, stale leases, idempotent retries, approval bypass attempts, and forged browser updates.
5. Review and approve the worker implementation separately.

No production migration, merge, or deployment is authorized by this change.
