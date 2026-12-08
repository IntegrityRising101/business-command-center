# BCC Specification vs. Current Implementation Gap Analysis v1.0

**Status:** Draft for owner and architecture review  
**Artifact type:** Review-only planning document  
**Related specification:** PR #123 — BCC State Machine Specification v1.0  
**Baseline inspected:** GitHub `main` at `f9645b918fbd10a0b37e3d716f250d5a5277a151`  
**Implementation boundary:** No code, schema, migration, live Supabase data, or production settings changed by this document.

---

## 1. Purpose and review method

This document compares the target-state model in PR #123 with the implementation visible in the repository baseline and the previously observed live Supabase state. It identifies where the six required transition controls are documented, partially represented, missing from the inspected repository, or not yet verified.

This is a gap analysis, not a certification of the live production environment. Repository files show committed source and migration intent; they do not prove that every migration or Edge Function is deployed. Previously observed live Supabase details are identified separately and must be rechecked before implementation.

### Status labels

- **Documented:** Defined in a specification or code comment, but not necessarily enforced.
- **Implemented in repository:** Source or migration logic exists in the inspected GitHub baseline.
- **Partial:** Some related controls exist, but they do not satisfy the complete requirement.
- **Missing in inspected baseline:** No supporting implementation was found in the inspected files.
- **Not verified live:** Requires a read-only check of the current Supabase deployment or runtime.

## 2. Executive findings

1. PR #123 is a useful target-state architecture, but it is not a description of the current system.
2. The repository contains a working foundation for a narrow owner-approved task-assignment action and a PostgreSQL-enforced Emergency Stop.
3. The current task schema shown in `supabase/schema.sql` has only `Planned`, `In Progress`, and `Done` task statuses. It does not implement the full task lifecycle in PR #123.
4. The inspected assignment execution path is narrow and largely synchronous: request assignment, claim the job, update the task assignee, and complete the job. It does not implement the full Received/Reviewed/Started/Paused/Submitted/Verified/Completed assignment lifecycle.
5. Approval checks exist for task assignment, but the inspected path does not demonstrate immutable proposal-version/hash binding across proposal, approval, and execution.
6. Append-only bot-job audit logging and Emergency Stop code exist in the repository. They do not yet establish complete audit coverage for every lifecycle entity and transition.
7. Verification, document lifecycle enforcement, a transactional event outbox, and lifecycle reporting are not demonstrated by the inspected files.
8. The actual live database may contain additional objects beyond the checked-in schema. Those must be inventoried before any migration is proposed.

**Overall assessment: FOUNDATION PRESENT; STATE-MACHINE IMPLEMENTATION INCOMPLETE.** The next work should be targeted reconciliation and tests, not a wholesale redesign or broad schema expansion.

## 3. Six-element standard

Every material transition must specify and enforce:

1. **Allowed transition:** exact source and destination states; all unlisted transitions denied.
2. **Authorized actor:** actor identity, role, assignment scope, and server-side permission check.
3. **Required evidence:** inputs, outputs, acceptance criteria, supporting references, and reviewer findings.
4. **Approval:** whether approval is required, who may grant it, and which immutable version/hash it covers.
5. **Audit:** event name, actor, server timestamp, entity, prior/new state, reason, correlation, evidence reference, and result.
6. **Failure behavior:** timeout, retry, idempotency, cancellation, escalation, and recovery behavior.

A transition is not complete merely because a client or bot reports success. Server-side enforcement and durable evidence are required.

## 4. Comparison of PR #123 with the inspected implementation

| Area | Target in PR #123 | Evidence in inspected repository | Gap / assessment |
|---|---|---|---|
| Task lifecycle | 13 proposed states and explicit transition list | `supabase/schema.sql` constrains tasks to Planned, In Progress, Done; UI task components use the existing task model | **Major gap.** Full lifecycle is not implemented in the inspected baseline |
| Assignment lifecycle | Received, Reviewed, Started, Paused, Resumed, Submitted, Verified, Completed plus exceptions | Assignment RPC creates a queued action job, claims it, updates `tasks.assigned_to`, and completes it | **Major gap.** This is an assignment operation, not the full assignment lifecycle |
| Approval lifecycle | Immutable proposal versions, owner approval, expiration/revocation, exact hash binding | Assignment RPC checks task approval fields; action job has approval fields; no complete proposal-version/hash comparison was found in the inspected execution path | **Major gap.** Approval is represented, but exact-action binding is not demonstrated |
| Execution lifecycle | Queued, Ready, Running, Paused, Completed, Failed, Cancelled; worker preconditions | `bot_jobs` execution functions support queued/working/completed and related retry/failure fields; allowlisted `assign_task` action | **Partial.** Narrow action execution exists; complete state machine and all preconditions are not demonstrated |
| Verification lifecycle | Independent review, evidence, Needs Revision/Rejected handling | No dedicated verification lifecycle implementation found in inspected repository files | **Missing in inspected baseline** |
| Document lifecycle | Version-specific approval, publication, superseding, archival | Document Center UI and private document storage plan exist; no complete document state/approval lifecycle found | **Missing/partial.** Storage and organization are not lifecycle governance |
| Emergency Stop | Owner-controlled states, in-flight policy, reset and durable audit | `bot_execution_control`, stop/resume RPCs, advisory-lock serialization, trigger enforcement, and private audit table are in migration | **Strong partial foundation.** Implemented states are a boolean stop flag, not the full four-state incident lifecycle |
| Audit/event foundation | Append-only audit for material transitions; event contract/outbox | `bot_job_audit` migration and trigger capture job lifecycle metadata; Emergency Stop has separate audit | **Partial.** Job and stop events exist; complete task/assignment/approval/verification/document audit and transactional outbox are not demonstrated |
| Reporting | Authoritative queues and metrics | UI summaries and task views exist | **Partial.** No complete event-derived lifecycle reporting model demonstrated |

## 5. Six-element review by lifecycle

### 5.1 Task lifecycle

**Allowed transitions**
- PR #123 defines a detailed target transition list.
- The inspected task schema allows only Planned, In Progress, and Done.
- The existing UI status model is therefore not yet aligned with Draft, Queued, Assigned, Blocked, Awaiting Approval, Submitted, Verified, Needs Revision, Partial, and Failed.

**Authorized actors**
- The permissions specification describes owner-controlled bot roles and least privilege.
- The assignment RPC restricts the action to a registered bot list and checks owner/task scope.
- A complete actor-to-transition authorization matrix for all task states was not found.

**Required evidence**
- The assignment flow checks task existence, open status, and approval fields.
- The full completion evidence and acceptance-criteria model described in PR #123 is not demonstrated.

**Approval**
- Task-level approval fields exist in the schema/migrations and are checked for the protected assignment action.
- This is not equivalent to immutable, version-bound approval of every protected action.

**Audit**
- Bot-job audit records job lifecycle events.
- Full task-state transition audit coverage was not demonstrated.

**Failure/timeout/retry**
- Bot jobs include attempt/lease/retry-related fields and failure codes.
- Task-state timeout, escalation, and recovery policies remain incomplete.

**Finding:** Major lifecycle gap. Preserve the existing task records and evolve the status model only after a mapping and compatibility plan are approved.

### 5.2 Assignment lifecycle

**Allowed transitions**
- The implemented assignment RPC path is a narrow sequence: queue assignment job, claim job, complete assignment.
- It does not demonstrate the full assignment lifecycle or all exception transitions.

**Authorized actors**
- The Edge Function verifies the signed-in user.
- Database RPCs use service-role execution and check owner/task scope and registered bot identity.
- The complete authority matrix for assignment receipt, review, pause, resume, submission, and independent verification is not implemented in the inspected path.

**Required evidence**
- The action payload contains task ID and bot name.
- A complete submission package, progress record, and verification evidence model is not demonstrated.

**Approval**
- The assignment request checks owner approval when the task requires it.
- This is a useful gate, but it is not a proposal-version approval record.

**Audit**
- Bot-job lifecycle audit captures job creation, claim, completion, failure, and related changes.
- Separate assignment events for every lifecycle transition are not demonstrated.

**Failure/timeout/retry**
- Job attempt limits, leases, retry timing, and failure codes are represented in the execution schema/functions.
- Assignment-specific timeout, reassignment, escalation, and recovery rules need definition.

**Finding:** Major gap. Do not describe the current task assignment operation as a complete assignment workflow.

### 5.3 Approval integrity

**Allowed transitions**
- PR #123 defines an approval lifecycle and distinguishes approved, rejected, expired, withdrawn, revoked, executed, and archived.
- The inspected execution path does not demonstrate enforcement of that complete lifecycle.

**Authorized actors**
- The product permissions specification reserves protected approvals to the owner unless a bounded preapproval policy exists.
- The inspected assignment path checks owner approval fields.
- A general prohibition on proposer/executor self-approval is not demonstrated end-to-end.

**Required evidence**
- Current task assignment approval evidence is represented by approval status, approver, and timestamp fields.
- Proposal version, canonical payload, approval record, and immutable hash evidence are not demonstrated in the inspected action path.

**Approval**
- Task assignment requires approval under defined conditions.
- The required invariant `proposal_hash == approved_hash == execution_hash` is stated in PR #123 but is not shown as an enforced check in the inspected `bot-action-request` / assignment RPC flow.

**Audit**
- Bot-job audit includes approval-related changes.
- An immutable approval-decision ledger linked to a proposal version/hash was not demonstrated.

**Failure/timeout/retry**
- PR #123 correctly leaves approval lifetime unresolved pending owner policy.
- The inspected path does not demonstrate approval expiry, revocation, supersession, or action-specific retry-consumption enforcement.

**Finding:** Critical gap before expanding protected execution beyond the narrow existing action. Do not add new protected action types until exact-action binding is enforced and tested.

### 5.4 Execution integrity

**Allowed transitions**
- Existing job statuses and claim/completion functions support a limited execution path.
- PR #123's complete execution state model is not fully represented.

**Authorized actors**
- The inspected Edge Function authenticates the user and calls restricted service-role RPCs.
- The database restricts the worker identifier for the exact assignment worker and checks the registered bot name.
- General per-action worker capability and permission matrices are not demonstrated.

**Required evidence**
- Claim token, worker ID, timestamps, and result fields support the narrow job operation.
- A versioned execution evidence package tied to proposal hash and independent verification is not demonstrated.

**Approval**
- Assignment approval checks exist.
- Exact immutable proposal-to-execution hash binding is missing from the inspected path.

**Audit**
- The bot-job audit migration adds append-only lifecycle audit and safe structured fields.
- It must be validated against the actual legacy live table before application; the checked-in migration's `CREATE TABLE IF NOT EXISTS` does not by itself reshape an existing legacy table.

**Failure/timeout/retry**
- Job attempts, leases, next-attempt timing, and failure codes are present in the job model/functions.
- Per-action retry safety, bounded backoff, approval reuse, and recovery policy need explicit tests and policy.

**Finding:** Partial foundation. Keep the allowlist narrow and fail closed until hash binding, worker scope, retry/idempotency, and audit behavior pass tests.

### 5.5 Verification and completion

**Allowed transitions**
- PR #123 proposes Pending Review, Verified, Needs Revision, and Rejected.
- No dedicated verification state machine was found in the inspected baseline.

**Authorized actors**
- PR #123 requires authorized or independent reviewers.
- A dedicated reviewer authorization mechanism was not demonstrated.

**Required evidence**
- PR #123 requires criteria, output/version, reviewer decision, findings, and timestamp.
- No complete evidence submission/review record was found.

**Approval**
- Verification is distinct from owner approval in the target design.
- The inspected path does not demonstrate this separation as a complete workflow.

**Audit**
- Job completion can be audited, but that does not prove independent verification occurred.
- Dedicated verification events were not found in the inspected audit implementation.

**Failure/timeout/retry**
- Needs Revision and Rejected behavior, review timeouts, re-review, and escalation are not demonstrated.

**Finding:** Critical gap. A job marked completed must not be represented as independently verified or accepted unless the verification control is implemented.

### 5.6 Document lifecycle

**Allowed transitions**
- PR #123 proposes Draft, Submitted for Review, Approved, Published, Needs Revision, Rejected, Archived, and Superseded.
- Inspected Document Center and storage artifacts do not demonstrate this complete state model.

**Authorized actors**
- Document organization exists as a product feature.
- Version-specific approval and publication authority are not fully enforced in the inspected files.

**Required evidence**
- Document IDs, versions, classification, location, and content hashes are target requirements.
- A complete version/evidence record was not demonstrated.

**Approval**
- PR #123 correctly states approval must attach to a specific version, not merely a filename.
- This is not demonstrated in the current Document Center implementation.

**Audit**
- File organization and storage do not by themselves provide a durable document lifecycle audit.
- Complete document state events were not found.

**Failure/timeout/retry**
- Review timeout, revision, publication failure, and safe restore behavior remain to be specified and tested.

**Finding:** Separate future lifecycle work. Do not conflate folder cleanup, storage, or file movement with approval or publication.

### 5.7 Emergency Stop

**Allowed transitions**
- The repository implements a persisted `is_stopped` flag and stop/resume actions.
- PR #123's OFF, ACTIVATED, REVIEWING, RESET incident lifecycle is not implemented as four persisted states.

**Authorized actors**
- The Edge Function verifies the signed-in user before invoking service-role RPCs.
- The control table is not directly accessible to browser roles.
- The SQL function takes the owner ID as a parameter; the authenticated Edge Function supplies the verified user's ID. Any additional caller path must remain restricted to service role.

**Required evidence**
- Stop/resume reason, actor ID, and timestamp are written to a private audit table.
- Incident reference, investigation evidence, recovery checks, and per-action in-flight disposition are not fully represented.

**Approval**
- Resume is exposed through the authenticated owner endpoint.
- A distinct reset authorization workflow with documented incident checks is not demonstrated.

**Audit**
- Stop/resume events are written to `bot_execution_control_audit`.
- Audit retention, owner visibility, and runtime evidence should be validated live.

**Failure/timeout/retry**
- The migration uses a per-owner advisory lock to serialize stop/resume with assignment request, claim, and completion.
- The companion document describes that a transaction already holding the lock may finish before the stop request returns; the stop is effective once the successful response is returned.
- The in-flight race and all worker paths still require runtime testing.

**Finding:** Strongest existing safety foundation, but the four-state incident lifecycle and comprehensive runtime validation remain open.

## 6. Audit coverage and migration compatibility

### Repository evidence

The main branch includes:
- `supabase/migrations/20261204040000_bot_execution_emergency_stop.sql`
- `supabase/migrations/20261207110000_bot_job_execution_audit.sql`
- `supabase/tests/bot_job_execution_audit.test.sql`
- `docs/BOT_EXECUTION_EMERGENCY_STOP.md`

The bot-job audit design uses structured lifecycle fields and states that it avoids copying payloads, claim tokens, and free-form error text. Update/delete and truncate protection are included in the migration.

### Compatibility warning

The live Supabase database was previously observed to contain a `public.bot_job_audit` table with a legacy shape and existing triggers. The repository migration uses `CREATE TABLE IF NOT EXISTS`; that statement does not add missing columns to an already-existing table. The previously observed live table also had legacy full-snapshot fields and a trigger that wrote old/new job snapshots.

Therefore:
- Do not assume the migration is safe to apply directly to the existing live database.
- Keep the audit reconciliation PR separate from this gap-analysis PR.
- Recheck the current live schema, constraints, policies, and triggers read-only before proposing any DDL.
- Preserve historical audit records. Do not sanitize, truncate, or delete historical snapshots without a separate risk review and explicit owner approval.
- Validate that all new audit writes use safe, allowlisted metadata and do not expose secrets or full sensitive payloads.

## 7. Event foundation and reporting

PR #123 proposes a transactional outbox and independent consumers. No outbox table, dispatcher, consumer idempotency contract, dead-letter mechanism, or authorized replay workflow was found in the inspected repository tree.

Current bot-job audit records and UI summaries are useful foundations, but they are not a transactional outbox and should not be treated as one.

Before event implementation, define:
- Versioned event schemas and required fields.
- Atomic state-change plus outbox insertion.
- Stable event IDs, correlation/causation IDs, and idempotency keys.
- At-least-once delivery and idempotent consumers.
- Bounded retries, dead-letter handling, replay authority, and retention.
- Separation of authoritative audit history from delayed reporting projections.

Reporting should follow lifecycle/event integrity, not precede it.

## 8. Corrections and clarifications recommended for PR #123

The specification should be revised or clarified before architectural approval:

1. **Assignment state consistency:** `Needs Revision` is used in the assignment transition list but is not included in the initial assignment state list. Add it explicitly or remove the transition.
2. **Task state consistency:** `Verified → Needs Revision` is allowed before closure, while `Completed` is described as having no ordinary outgoing transition. Clarify how defects discovered after completion are reopened and whether this requires a new review cycle.
3. **Actor matrix:** Add a transition-by-transition table showing the exact permitted actor/role and server-side permission check. General actor categories are not sufficient for implementation.
4. **Evidence matrix:** Specify required evidence for every transition into Submitted, Verified, Completed, Approved, Published, and other protected terminal/decision states.
5. **Approval matrix:** Distinguish owner approval, delegated review, and independent verification. Explicitly define when owner approval is mandatory and how any preapproval policy is bounded.
6. **Audit matrix:** Name the event and mandatory fields for every material transition, including denied transitions and failed authorization checks.
7. **Failure/timeout matrix:** For each lifecycle, define clock start, timeout result, escalation, retry safety, idempotency, cancellation, and recovery actor. Do not invent a universal 30-day approval expiration.
8. **Emergency Stop:** Distinguish stop activation from incident review and owner-authorized reset. Specify how each category of in-flight action is handled.
9. **Hash canonicalization:** Specify the canonical payload format, hash algorithm/version, exact fields covered, and server-side point at which all three hashes are compared.
10. **Partial completion:** Define acceptance criteria and evidence for tasks that permit Partial; do not allow Partial to bypass verification.
11. **Event contract:** Include a concrete versioned event envelope and delivery guarantees before implementation begins.
12. **Existing-system mapping:** Add a mapping appendix from current task/job/approval fields and statuses to the proposed states. Mark unavailable fields as future work rather than assuming they exist.

## 9. Recommended implementation sequence

Follow the foundation-first order and make each phase independently reviewable:

### Phase A — Audit completion
- Reconcile the legacy live `bot_job_audit` table with the safe structured schema.
- Verify append-only behavior, owner-only read access, event coverage, and safe metadata.
- Test audit records for creation, claim, completion, failure, retry, approval change, and Emergency Stop.

### Phase B — Approval integrity
- Inventory existing proposal/approval records and RPCs.
- Define immutable proposal versions and canonical hashing.
- Enforce `proposal_hash == approved_hash == execution_hash` in the trusted server-side execution path.
- Test mismatch, altered payload, expired/revoked approval, duplicate request, and retry behavior.

### Phase C — Execution integrity
- Keep the action allowlist narrow.
- Verify worker identity, action scope, idempotency, retry policy, leases, and Emergency Stop at the authoritative execution boundary.
- Test denied transitions and concurrent stop/claim/complete behavior.

### Phase D — Lifecycle formalization
- Map existing task and assignment statuses before adding new states.
- Add server-side transition validation and actor/evidence/approval/audit controls.
- Introduce verification as a distinct control before treating work as accepted.

### Phase E — Event foundation
- Design and test the transactional outbox, dispatcher, consumer idempotency, retry, and dead-letter behavior.

### Phase F — Reporting foundation
- Derive approval queues, blocked work, active assignments, verification queues, and execution metrics from authoritative records/events.

No phase authorizes automatic merge, deployment, production DDL, historical-data edits, or expansion to new bot capabilities.

## 10. Required tests before implementation approval

At minimum, tests must prove:

- Every allowed transition succeeds only for an authorized actor.
- Every unlisted transition is denied server-side.
- Missing evidence blocks protected transitions.
- Owner approval cannot be self-granted by the proposer/executor.
- Any proposal/approval/execution hash mismatch blocks execution.
- Expired, revoked, superseded, or consumed approvals are rejected according to policy.
- Retries are bounded, idempotent, and re-run all safety checks.
- Audit entries are written for successful and denied protected operations without storing secrets or full sensitive payloads.
- Audit history cannot be updated, deleted, or truncated by ordinary roles.
- Emergency Stop blocks all applicable execution paths and correctly handles in-flight work.
- Verification is independent when required and cannot be replaced by a bot's completion claim.
- Existing task, job, and audit history survives migration and remains readable.
- Tenant/owner boundaries are enforced in database and server-side paths.

## 11. Evidence inventory and limitations

### Inspected GitHub files on main
- `supabase/schema.sql`
- `supabase/migrations/20261204040000_bot_execution_emergency_stop.sql`
- `supabase/migrations/20261207110000_bot_job_execution_audit.sql`
- `supabase/functions/bot-action-request/index.ts`
- `supabase/functions/bot-execution-control/index.ts`
- `docs/BUSINESS_RULES_AND_BOT_PERMISSIONS_SPEC.md`
- `docs/BOT_EXECUTION_EMERGENCY_STOP.md`
- `supabase/tests/bot_job_execution_audit.test.sql`
- The state-machine target document in PR #123.

### Limitations
- This review did not execute tests or change the live Supabase project.
- GitHub source inspection cannot establish which migrations/functions are currently deployed.
- Previously observed live database details need a fresh read-only verification before implementation.
- Microsoft OneDrive manuals linked in the review were not retrieved during this pass; this analysis relies on the supplied six-element review and the repository artifacts listed above.
- Absence from the inspected repository is reported as “not found in inspected baseline,” not proof that no private or live-only implementation exists.

## 12. Owner review decisions

Keep these decisions open until explicitly approved:
- Whether all task submissions require independent verification or only selected risk classes.
- Which task categories permit Partial completion.
- Approval expiration and one-time-use rules by action type.
- Retry counts/backoff and permanent-failure recovery by action type.
- Exact in-flight action behavior for each Emergency Stop scenario.
- Document classification, retention, and publication authority.
- Event schema, retention, dead-letter, and replay policy.
- Which legacy statuses remain, map to new states, or are retired.

**Review conclusion:** The current BCC has a meaningful execution and Emergency Stop foundation, but it does not yet implement the full state-machine contract in PR #123. Proceed with audit and approval integrity first. Keep this document review-only and keep PR #123 in draft until its transition-level controls and consistency issues are resolved.
