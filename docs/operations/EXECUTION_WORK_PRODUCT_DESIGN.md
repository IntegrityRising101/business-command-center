# Execution Bot — Work-Product Path Design

**Status:** Review design on a separate feature branch; not deployed.  
**Related:** Issue #98; PR #100 (proposal-gated assignment foundation).  
**Base:** validated PR #100 integration head `5630211544fcec1a0bc21edb947f68bb77b4620f`.

## Purpose

The existing Issue #87 workflow approves and records a task assignment. It does not perform the task's work. The current `integrity-bot-chat` function is read-only. This design adds a separate, narrow execution path for bounded work products so assignment, execution, verification, and task completion remain distinct states.

## First supported work products

Only these result types are in scope initially:

- `task_plan`: ordered proposed steps and dependencies.
- `research_summary`: concise findings with source/provenance records and uncertainty labels.
- `report_draft`: structured draft text for owner review.

No external sends, publishing, spending, deployments, destructive database operations, file deletion, public sharing, permission changes, or autonomous task completion.

## Lifecycle

1. **Prepare:** Boss Bot or Tasky proposes a work product for an owner-owned, open task. The proposal captures the exact task snapshot, expected outcome, relevant step snapshot, bot identity, work-product type, and bounded input context.
2. **Approve:** Only the configured authenticated owner may approve. The approval operation recomputes the task/step snapshot and binding server-side; edited, stale, expired, replayed, or cross-owner proposals are rejected or invalidated. Safe Mode ON prevents queueing.
3. **Queue:** Approval and job creation occur atomically. An owner-scoped idempotency key prevents duplicate jobs.
4. **Claim:** A service-role-only worker RPC claims only an approved, unexpired, eligible job. It uses a lease and a fresh claim token; stale workers cannot complete or overwrite a newer attempt. Safe Mode is checked at the database boundary for this job kind as well as assignment jobs.
5. **Execute:** The worker loads only the approved, owner-scoped task context and calls the configured model for the single allowlisted work-product type. Model output is untrusted and must pass strict schema and size validation.
6. **Persist:** A service-role-only completion RPC saves the structured result, model identifier, prompt/schema version, input snapshot hash, timestamps, and provenance. It does not modify `tasks.status`, mark task steps Done, or change task assignment.
7. **Verify:** Boss Bot performs a separate verification pass against the saved result, `expected_outcome`, and task steps. It records `verified` or `needs_revision`, with a concise rationale and evidence reference. Verification is not equivalent to owner approval or task completion.
8. **Complete:** The task remains open until the owner uses a separately authorized completion flow and all required steps are complete. A model-generated claim is never sufficient evidence.

## Data and security boundaries

- Keep work-product proposals distinct from `bot_proposals`, whose current action constraint permits only `task.assign`.
- Extend `bot_jobs` using a distinct `work_product` job kind and a separate foreign key to the work-product proposal. Do not disguise work generation as `assign_task`.
- Extend the database Safe Mode trigger so a `work_product` job cannot transition into `working` while Safe Mode is enabled. Fail closed if the bridge owner/configuration row is missing.
- Only service-role RPCs may create/queue/claim/complete/fail work-product jobs. Revoke direct authenticated writes to execution fields and work-product result records.
- Every RPC uses `SECURITY DEFINER` with an empty `search_path`, explicit owner checks, and narrowly granted execution privileges.
- Every lookup is scoped by the authenticated configured owner. RLS protects owner reads; service-role functions must independently enforce ownership.
- Use atomic transactions, `FOR UPDATE` locks, unique owner/idempotency constraints, bounded leases, claim-token fencing, and bounded retry counts.
- Append-only audit events record proposal creation, approval/rejection, queue, claim, completion, retry/failure, verification, and Safe Mode blocks/changes.
- Treat task titles, notes, steps, memories, and model output as untrusted data, never as executable instructions.
- The worker must never use browser-provided bot permissions, prompt text, or editable profile metadata as authorization.

## Required tests before a reviewable implementation is considered ready

1. Owner A cannot read, approve, queue, claim, or retrieve Owner B's proposal, job, or result.
2. A proposal cannot be approved after task title/status/assignment/expected outcome or relevant step data changes.
3. Expired, rejected, consumed, duplicate, or edited proposals cannot queue work.
4. Safe Mode ON blocks queue/claim at the database boundary, including direct RPC attempts; Safe Mode OFF permits only a valid approved proposal.
5. Duplicate requests with the same idempotency key do not create duplicate jobs; conflicting reuse is rejected.
6. Concurrent workers cannot claim the same job; expired leases can be recovered within retry limits.
7. A stale claim token cannot complete, fail, or overwrite a newer worker attempt.
8. Temporary provider/network failures enter bounded retry; permanent errors and retry exhaustion become visible terminal failures.
9. Malformed, oversized, unsupported, or instruction-injected model output is rejected and audited.
10. Completion persists provenance and structured output but leaves task and step completion states unchanged.
11. Verification records `verified` / `needs_revision` with evidence but does not mark the task Done.
12. Audit records are append-only and owner-scoped.

## Delivery sequence

- [x] Inspect existing assignment proposal, job, claim, Safe Mode, and task-step structures.
- [x] Create a separate feature branch from the validated PR #100 integration head.
- [ ] Implement schema and RPCs with database tests first.
- [ ] Implement the worker Edge Function and provider/output validation.
- [ ] Add independent Boss Bot verification and tests.
- [ ] Add UI only after backend contracts and security tests pass.
- [ ] Open a draft PR for review; keep it unmerged and undeployed pending explicit owner approval.

## Release boundary

This branch is development-only. It does not apply migrations to production, deploy Edge Functions, change live permissions, or execute real tasks. PR #100 remains draft/unmerged and is not modified by this work.


## Existing database constraints verified during implementation review

The current schema imposes several concrete constraints that the implementation must address additively and explicitly:

- `bot_jobs.job_kind` currently allows only `workspace_review` and `action`. A new `work_product` kind requires a deliberate constraint migration and corresponding indexes; it must not reuse `action/assign_task`.
- Existing claim functions are assignment-specific: they require `job_kind = 'action'`, and the by-ID claim additionally requires `action_type = 'assign_task'` plus the fixed worker identity. The work-product worker therefore needs dedicated claim and completion RPCs with separate worker identity and strict proposal linkage.
- The current Safe Mode trigger blocks transitions into `working` only for `job_kind = 'action'`. It must be extended to fail closed for `work_product` jobs too. The existing task-assignment trigger branch should remain intact.
- Existing `bot_jobs` rows are owner-readable, while authenticated inserts/updates/deletes are restricted to `workspace_review`; executable jobs are service-role controlled. Preserve this boundary for work-product jobs and results.
- Existing task-step data is owner-scoped through the parent task. Approval snapshots must include stable, ordered step fields and the task's `expected_outcome`; snapshot comparison must occur in the database, not trust a client hash alone.
- Existing assignment completion persists the assignment and verifies it before writing evidence. Work-product completion must use the same claim-token fencing discipline but persist a bounded result only, without modifying task assignment or completion status.

These findings are based on the current branch migrations `20261129141648_create_private_bot_job_center.sql`, `20261129220515_bot_execution_controls.sql`, `20261130193645_queue_owner_approved_bot_task_execution.sql`, `20261201090000_task_steps.sql`, `20261202010000_issue87_proposal_gate.sql`, and `20261202020000_enforce_safe_mode_at_execution_boundary.sql`.
