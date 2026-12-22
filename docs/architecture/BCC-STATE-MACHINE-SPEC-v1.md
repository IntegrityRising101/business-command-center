# BCC State Machine Specification v1.0

**Status:** Draft for owner and architecture review  
**Artifact type:** Planning specification only  
**Repository:** `IntegrityRising101/business-command-center`  
**Scope:** Business Command Center (BCC) foundation  
**Implementation status:** Not implemented by this document

---

## 1. Purpose and governing principles

This document defines a proposed, reviewable state model for BCC tasks, assignments, approvals, execution jobs, verification reviews, documents, and Emergency Stop operations. It is intended to make lifecycle behavior explicit before further implementation.

BCC is an evolving system. This specification is a target-state design to be reconciled with existing tables, triggers, Edge Functions, bot workflows, audit records, and user-interface behavior. It does **not** authorize replacing existing structures or assuming that every proposed state already exists in production.

### Platform invariants

1. **Approved Action = Exact Executed Action.** The executed action must be byte-for-byte or canonically equivalent to the exact immutable proposal version approved by the authorized owner.
2. **Fail closed.** Missing, conflicting, stale, unverifiable, or unauthorized evidence prevents a protected transition or execution.
3. **Owner authority.** Bots cannot grant themselves permissions, approve their own protected actions, bypass approval gates, disable Emergency Stop, or change governance rules.
4. **Least privilege.** Each actor may perform only transitions allowed by its role, assignment, and explicit permissions.
5. **Auditable transitions.** Every material state change records who or what initiated it, when, why, from which state, to which state, and the evidence/result.
6. **Preserve existing history.** Reconciliation must preserve existing records and compatibility unless a separately reviewed migration explicitly addresses them.
7. **No implicit production change.** This document is not a migration, deployment instruction, merge authorization, or permission to alter live data.

## 2. State-transition contract

Every state machine and transition must define:

- Current state and permitted next state(s)
- Authorized actor(s) and permission check
- Preconditions and required evidence
- Required owner or reviewer approval
- Audit event and correlation identifiers
- Timeout behavior
- Retry and idempotency behavior
- Failure and recovery behavior
- Whether the transition is reversible, and by whom

A transition not explicitly allowed is denied. Clients may display a requested transition, but authoritative validation must occur server-side.

### Actor categories

- **Owner:** Christina / authorized BCC owner; governance authority and approval authority.
- **Assigned bot:** A bot explicitly assigned to the task or job, within its capability and permission scope.
- **Authorized reviewer:** A human or designated reviewer authorized for the relevant review; cannot approve outside delegated scope.
- **System worker:** Trusted server-side worker or Edge Function operating under a restricted service identity.
- **User/member:** Authenticated user with explicit access to the relevant business and record.
- **Administrator:** A future explicitly authorized platform administrator; no implied authority over owner-only approvals.

Bots must not approve their own proposals or mark their own work verified when independent verification is required.

## 3. Task lifecycle

### Proposed states

| State | Meaning |
|---|---|
| Draft | Created but not yet ready for work |
| Queued | Ready and waiting for assignment or scheduling |
| Assigned | An accountable owner/bot has accepted responsibility |
| In Progress | Work has started |
| Blocked | Work cannot proceed; blocker and next action are recorded |
| Awaiting Approval | A required owner/reviewer decision is pending |
| Submitted | Work is handed off for verification |
| Verified | Required review passed; completion may proceed |
| Needs Revision | Review found specific corrections required |
| Partial | Some defined work is complete, but the task is not fully complete |
| Failed | Work ended unsuccessfully and requires recovery or closure |
| Completed | All completion conditions have been satisfied |

### Allowed transitions

- Draft → Queued, Failed
- Queued → Assigned, Draft, Failed
- Assigned → In Progress, Queued, Blocked, Failed
- In Progress → Blocked, Awaiting Approval, Submitted, Partial, Failed
- Blocked → Assigned, In Progress, Awaiting Approval, Failed
- Awaiting Approval → In Progress, Submitted, Failed
- Submitted → Verified, Needs Revision, Failed
- Needs Revision → Assigned, In Progress, Failed
- Partial → Assigned, In Progress, Submitted, Completed only when the task definition explicitly permits partial completion
- Verified → Completed, Needs Revision if a material defect is found before closure
- Failed → Queued or Assigned only through an audited, authorized recovery/retry
- Completed → no ordinary outgoing transition. A correction requires a separately audited owner-authorized Reopen command that creates a new work cycle and returns the task to Queued; it does not erase or rewrite the completed cycle.

### Task transition controls

- **Create / Draft → Queued:** Owner or authorized user; task description, scope, priority, and acceptance criteria must be sufficiently defined.
- **Queued → Assigned:** Owner or authorized assignment coordinator; assignee, role/capability fit, and due date if applicable must be recorded.
- **Assigned → In Progress:** Assigned bot or responsible human; assignment must be active and permissions valid.
- **In Progress → Blocked:** Assigned actor; blocker reason, impact, and next step required.
- **In Progress → Awaiting Approval:** Assigned actor or system workflow; exact decision requested and supporting evidence required.
- **In Progress → Submitted:** Assigned actor; completion summary, output references, and acceptance evidence required.
- **Submitted → Verified:** Authorized reviewer or independent verification process; verification evidence required.
- **Submitted → Needs Revision:** Authorized reviewer; specific findings and requested corrections required.
- **Verified → Completed:** System or authorized owner after all required checks pass.
- **Any active state → Failed:** System or authorized actor; failure code/reason and recovery classification required.

A task must not be marked Completed solely because a bot reports that it is finished. Required verification and acceptance criteria must be satisfied.

## 4. Assignment lifecycle

### Proposed states

Received → Reviewed → Started → Paused → Resumed → Submitted → Verified → Completed

Additional exception/review states: **Needs Revision, Declined, Blocked, Cancelled, Failed**. Needs Revision is a formal assignment state because the allowed-transition list uses it after submission.

### Allowed transitions

- Received → Reviewed, Declined, Cancelled
- Reviewed → Started, Declined, Blocked, Cancelled
- Started → Paused, Blocked, Submitted, Failed, Cancelled
- Paused → Resumed, Cancelled, Failed
- Resumed → Paused, Blocked, Submitted, Failed, Cancelled
- Blocked → Reviewed, Resumed, Cancelled, Failed
- Submitted → Verified, Needs Revision, Failed
- Needs Revision → Reviewed, Started
- Verified → Completed
- Declined, Cancelled, Completed → no ordinary outgoing transition

### Assignment controls

- Assignment creation records the assigning actor, recipient, task ID, scope, instructions, and timestamp.
- Receipt must be acknowledged by the assigned actor; assignment is not considered started merely because it was created.
- Review confirms the assignee understands the scope, can perform the work, and has required access.
- Pause/block events require a reason and preserve progress.
- Submission includes outputs and evidence; verification is performed by an authorized reviewer or independent process.
- Reassignment must close or supersede the prior assignment record without erasing its history.
- Bots may request help or review from another bot, but may not silently transfer ownership or expand another bot's permissions.

## 5. Approval lifecycle and immutable proposal binding

### Proposed states

Draft → Submitted → Under Review → Approved or Rejected  
Submitted / Under Review → Expired or Withdrawn  
Approved → Executed or Revoked  
Executed → Archived

An approved proposal may be revoked before execution by an authorized owner. A changed proposal is a **new immutable version** and requires a new approval.

### Exact-action binding

Each proposal version must have a stable proposal ID, immutable version identifier, canonical payload, and cryptographic hash. Approval binds to that exact version and hash.

Required binding evidence:

- `proposal_id`
- `proposal_version_id`
- `proposal_hash`
- `approved_hash`
- `execution_hash`
- `approved_by`
- `approved_at`
- `approval_expires_at` (where expiration applies)
- `execution_id` and `executed_at` when executed

**Execution condition:**

`proposal_hash == approved_hash == execution_hash`

The canonicalization and hashing algorithm must be documented and versioned. The hash must cover every field that can materially change the action, including target, operation, parameters, scope, and relevant execution constraints. Volatile display-only metadata may be excluded only through a documented canonicalization rule.

If the approved version is missing, altered, expired, revoked, or cannot be verified, execution is denied. The system must not silently substitute a newer proposal version.

### Approval authority

- Owner approval is required for protected actions unless the owner has explicitly established a bounded, documented preapproval policy.
- The proposer or executing bot cannot approve its own protected action.
- A reviewer may recommend approval but cannot substitute for owner approval where owner approval is required.
- Approval records are immutable; corrections are represented by additional audit events, not edits to the original approval.
- A material change to an approved action invalidates that approval for the changed version.

### Expiration and retries

A default approval lifetime is **not yet established**. Any proposed duration (including 30 days) is a policy decision requiring owner review before implementation.

A retry may reuse an approval only if the exact approved hash is unchanged, the approval remains valid and unrevoked, the action's retry policy permits it, and no one-time-use constraint has been consumed. A changed action requires new approval.

## 6. Execution job lifecycle

### Proposed states

Queued → Ready → Running → Completed  
Running → Paused, Failed, Cancelled  
Paused → Ready, Cancelled, Failed  
Queued / Ready → Cancelled, Failed

### Preconditions for Ready → Running

The trusted server-side execution worker must verify all of the following:

1. Emergency Stop is OFF and no applicable execution lock is active.
2. Safe Mode and environment policy permit the requested operation.
3. A valid approval exists when required.
4. Approved hash, current proposal hash, and execution hash match exactly.
5. Proposal is not expired, revoked, superseded, or already consumed where one-time execution applies.
6. Worker identity, action type, target, and scope are allowlisted.
7. Actor permissions and business/tenant boundaries are valid.
8. Required idempotency key and audit correlation identifiers are present.
9. Required pre-execution checks and dependencies have passed.

Any failed or indeterminate check results in denial and an audit record. The worker must not continue on a best-effort basis.

### Execution and failure rules

- Only trusted server-side workers execute protected actions; bot chat or client UI cannot directly bypass the execution gate.
- Each job has a unique execution ID and idempotency key.
- Duplicate delivery must not cause duplicate side effects where the operation can be made idempotent.
- A worker crash or timeout must leave a recoverable, observable state; it must not be reported as Completed without evidence.
- Retry limits, backoff, and permanent-versus-temporary failure classification must be defined per action type.
- A retry must re-run all security and approval checks.
- If the action payload changes, the approval hash no longer matches and execution fails closed.
- Completion requires a recorded result and, where applicable, downstream verification.

## 7. Verification lifecycle

### Proposed states

Pending Review → Verified, Needs Revision, or Rejected

Needs Revision → Pending Review after corrected work is resubmitted.  
Rejected is terminal unless the owner explicitly authorizes a new review cycle.

### Verification requirements

- Verification criteria must be defined before work begins whenever practical.
- Evidence must identify the submitted output/version being reviewed.
- Reviewer identity, decision, timestamp, criteria, and findings must be recorded.
- The person or bot that performed the work must not independently satisfy a required independent-review control.
- Verification failure returns work for revision or rejects it; it does not silently complete the task.
- A material change after verification invalidates the prior verification for the changed output.

## 8. Document lifecycle

### Proposed states

Draft → Submitted for Review → Approved → Published  
Submitted for Review → Needs Revision or Rejected  
Published → Archived

Documents may also be marked Superseded when a newer approved version replaces them. Superseding a document must preserve the prior version and its audit history.

### Document controls

- Record document ID, version, owner, classification, location/reference, and content hash where integrity checking is required.
- Approval applies to a specific version, not to a mutable filename or folder.
- Only authorized actors may publish, archive, or supersede controlled documents.
- Moving or renaming a file does not constitute content approval.
- Sensitive documents must follow access-control and retention policies.
- Duplicate-folder cleanup or document reorganization must not silently delete or overwrite source records.

## 9. Emergency Stop lifecycle

### States

- **OFF:** Execution may proceed only when all other gates pass.
- **ACTIVATED:** Protected execution is blocked.
- **REVIEWING:** Owner-authorized investigation and controlled recovery are underway.
- **RESET:** Owner-authorized return to OFF after required checks pass.

### Controls

- Emergency Stop activation is permitted to the owner and designated emergency mechanism; any additional actor must be explicitly authorized.
- Activation immediately blocks new protected executions. In-flight action handling must be action-specific and fail safe; the system must record whether work was stopped, allowed to reach a safe boundary, or requires manual intervention.
- Bots cannot deactivate or bypass Emergency Stop.
- Reset requires owner authorization, reason, incident/reference, verification that the cause is addressed, and a durable audit record.
- Emergency Stop state must be checked by the server-side executor at execution time, not trusted from a stale client value.
- Emergency Stop events must be durable and visible to the owner.

## 10. Audit and event contract

Every material transition records, at minimum:

- Event ID and event type
- Entity type, entity ID, and business/tenant scope
- Previous state and new state
- Actor type and actor ID
- Server-generated timestamp
- Reason, result, and failure code where applicable
- Correlation ID and causation ID
- Proposal/version/hash and execution identifiers when relevant
- Evidence references or safe evidence metadata

Do not place secrets, credentials, access tokens, full sensitive payloads, or unnecessary personal data in audit snapshots. Prefer allowlisted structured fields and references to protected evidence. Audit records are append-only; corrections are additional events.

### Proposed initial event contract

The following event names form the proposed first foundation set. They are design names, not a claim that producers or consumers already exist.

- TaskCreated
- TaskUpdated
- TaskAssigned
- AssignmentReceived
- AssignmentStarted
- AssignmentPaused
- AssignmentBlocked
- AssignmentSubmitted
- ApprovalRequested
- ApprovalApproved
- ApprovalRejected
- ExecutionQueued
- ExecutionStarted
- ExecutionCompleted
- ExecutionFailed
- VerificationPassed
- VerificationFailed
- DocumentCreated
- DocumentUpdated
- ReportGenerated
- EmergencyStopActivated

The event contract must define schema version, required fields, entity/correlation identifiers, producer, consumer expectations, idempotency key, and retry/dead-letter behavior before implementation.

## 11. Timeout, retry, and failure policy

Timeout values must be selected per workflow and action type. There is no universal timeout established by this specification. In particular, a 30-day approval expiration is an example only, not an approved policy.

Every timeout policy must state:

- Starting condition and clock source
- Duration and escalation threshold
- Resulting state
- Notification/escalation recipient
- Whether the operation is safe to retry
- Whether approval expires or must be renewed
- Required audit event

Retries must be bounded, idempotent where possible, and audited. A retry must not bypass current permissions, Emergency Stop, approval validity, hash binding, or verification requirements. Permanent failures require owner-visible reporting and an explicit recovery path.

## 12. Event outbox and dispatch architecture

The proposed event flow is:

`Authoritative State Change → Transactional Outbox → Dispatcher → Independent Consumers`

- The state change and outbox event should be committed atomically where supported.
- Dispatch is at-least-once; consumers must be idempotent.
- Each event has a stable event ID, schema version, correlation ID, and creation time.
- Consumer failure must not erase the source event or block unrelated consumers.
- Retries, dead-letter handling, replay authorization, and retention must be specified.
- Replays must not repeat non-idempotent external side effects without explicit safeguards.
- Audit history remains authoritative even if a reporting or notification consumer is delayed.

Potential consumers include bot workspace updates, owner dashboards, notifications, reporting, and audit projections. Consumer implementation is out of scope for this planning document.

## 13. Reporting foundation

After lifecycle and event contracts are validated, BCC may derive reporting for:

- Active assignments
- Blocked assignments
- Awaiting approvals
- Verification queue
- Failed and retrying executions
- Completed and verified work
- Emergency Stop status and related incidents

Metrics must be derived from authoritative records/events and must not become a second source of truth. Reports should expose freshness and incomplete-data indicators.

## 14. Existing-system reconciliation and implementation gates

Before coding any state enforcement:

1. Inventory current tables, columns, constraints, triggers, RLS policies, Edge Functions, bot workflows, and UI status values.
2. Map each existing status and transition to this proposed model.
3. Identify conflicts, missing evidence, legacy states, and backward-compatibility requirements.
4. Confirm the exact approval/hash enforcement point in the trusted execution path.
5. Review audit coverage and ensure no new full sensitive job snapshots are introduced.
6. Define migration and rollback plans without deleting or rewriting historical audit evidence.
7. Add tests for allowed transitions, denied transitions, role checks, hash mismatch, expired/revoked approvals, retries, idempotency, and Emergency Stop.
8. Validate in a non-production environment.
9. Obtain explicit owner approval before merge, deployment, or production database changes.

No schema expansion or new bot capabilities should be justified solely by this document. Prefer extending existing structures when they can safely and clearly support the required contract.

## 15. Open decisions for owner review

These items must remain unresolved until explicitly decided:

- Approval expiration duration and action-specific exceptions.
- Which task types permit Partial completion.
- Whether all Submitted tasks require independent verification or only defined risk classes.
- Retry counts, backoff, and one-time-use approval rules by action type.
- Emergency Stop behavior for each category of in-flight operation.
- Document classification, retention, and publication authority.
- Event schema versioning, outbox retention, dead-letter retention, and replay authority.
- Which existing statuses are aliases, legacy states, or genuine distinct states.

## 16. Acceptance checklist

A reviewer should be able to answer from this specification and its approved companion policies:

- What states exist for each entity?
- Which transitions are allowed and forbidden?
- Who may initiate each transition?
- What permissions, evidence, and approvals are required?
- Which events and audit records are produced?
- How are timeouts, failures, retries, and recovery handled?
- How is the exact approved proposal bound to execution?
- How does Emergency Stop block execution?
- How are existing records and workflows preserved during reconciliation?

**Review outcome:** This document is ready for architecture and owner review as a planning artifact. It is not implementation approval.

## 17. Transition-level control requirements

This section supplements the transition lists above and closes the gap between general lifecycle principles and implementation-ready controls. Every transition not expressly listed in Sections 3–10 remains denied. A transition is not implementation-ready until its actor, evidence, approval, audit, and failure/timeout/retry behavior are defined.

### 17.1 Common rules for every transition

- **Allowed transition:** The server checks the exact current state and requested next state. Client-side status changes are never authoritative.
- **Authorized actor:** The server verifies authenticated identity, role, assignment ownership, capability, and business/tenant scope. Bot names or client-supplied role labels are not proof of authority.
- **Required evidence:** Evidence must be linked to the exact entity and version being changed. Missing, stale, or unverifiable evidence blocks protected transitions.
- **Approval:** Approval must be attached to the exact immutable proposal/version/hash. The proposer or executing bot cannot approve its own protected action. Delegation is valid only when the owner has explicitly defined its scope.
- **Audit:** Record event ID/type, entity ID/type, previous and requested state, actor type/ID, server timestamp, reason, result/failure code, correlation ID, and safe evidence references. Record denied protected attempts too. Do not store secrets, tokens, full sensitive payloads, or unnecessary personal data.
- **Failure/timeout/retry:** Audit failure blocks protected transitions. Retries must be bounded, idempotent, and re-run all permission, approval, hash, and Emergency Stop checks. No timeout duration or retry count is implied by this specification.
- **Unresolved policy:** Until the owner approves a workflow-specific timeout, expiration, retry, or escalation value, automation must not invent one or silently transition state. It may flag and report overdue work.

### 17.2 Task transition matrix

| Transition | Authorized actor | Evidence and approval | Audit | Failure/timeout/retry |
|---|---|---|---|---|
| Create → Draft | Owner or authorized user | Business scope, creator, task ID; no approval unless category policy requires it | TaskCreated | Invalid scope denied; duplicate create is idempotent |
| Draft → Queued | Owner or authorized user | Description, scope, priority, acceptance criteria; owner approval for protected action requests | TaskQueued | Missing criteria blocks; no automatic timeout |
| Queued → Assigned | Owner or authorized assignment coordinator | Assignee, capability match, instructions, due date if set; approval per task policy | TaskAssigned | On failure retain Queued; prevent duplicate assignment |
| Assigned → In Progress | Assigned bot or responsible human | Active assignment acknowledgement and valid permissions | TaskStarted | Stale/revoked assignment denied; idempotent retry |
| Assigned → Queued | Owner or authorized coordinator | Reassignment reason; preserve prior assignment record; approval if protected policy requires | TaskRequeued | Never erase prior assignment; duplicate request is idempotent |
| Active state → Blocked | Assigned actor or trusted system | Blocker, impact, progress checkpoint, next step | TaskBlocked | Preserve progress; overdue blocker is escalated, not auto-cleared |
| In Progress → Awaiting Approval | Assigned actor or trusted workflow | Exact decision requested, proposal version/hash, supporting evidence; owner approval when protected | ApprovalRequested | Missing or mismatched evidence blocks; changed payload requires new approval |
| In Progress → Submitted | Assigned actor | Completion summary, output/version references, acceptance evidence | TaskSubmitted | Missing deliverable blocks; duplicate submission is idempotent |
| Submitted → Verified | Authorized reviewer, independent where required | Criteria results and reviewed output version/hash; reviewer decision | TaskVerified | Incomplete evidence stays pending; never auto-verify on timeout |
| Submitted → Needs Revision | Authorized reviewer | Specific findings and corrective instructions | TaskNeedsRevision | Missing findings blocks; resubmission starts a new review attempt |
| Verified → Completed | Trusted system or owner | All acceptance criteria and required verification pass | TaskCompleted | Audit/write failure blocks completion; no duplicate side effect |
| Failed → Queued or Assigned | Owner or authorized recovery coordinator | Failure classification, recovery plan, preserved evidence; owner approval for protected recovery | TaskRecoveryAuthorized | Retry limits/backoff are action-specific owner decisions |
| Completed → Reopen command | Owner only | Reopen reason, defect reference, new work-cycle ID; owner authorization is the approval | TaskReopened | New cycle returns to Queued; prior completed cycle remains immutable |

Partial completion is not an alternate path around verification. It is allowed only for task categories with owner-approved partial criteria. The task definition must specify what portion is accepted and what remains outstanding.

### 17.3 Assignment transition matrix

| Transition | Authorized actor | Evidence and approval | Audit | Failure/timeout/retry |
|---|---|---|---|---|
| Create → Received | Owner or authorized coordinator | Task ID, assignee, scope, instructions, assignment ID; approval if task policy requires | AssignmentCreated | Invalid scope/assignee denied; idempotent create |
| Received → Reviewed | Assigned bot or responsible human | Receipt acknowledgement, capability/access check, scope confirmation | AssignmentReviewed | Failed capability check routes to Declined or Blocked with reason |
| Received/Reviewed → Declined | Assigned actor | Decline reason and current assignment ID | AssignmentDeclined | Preserve record; no silent reassignment |
| Reviewed → Started | Assigned actor | Accepted scope, valid permissions, start timestamp | AssignmentStarted | Stale assignment denied; idempotent start |
| Started/Resumed → Paused | Assigned actor or trusted system | Pause reason and progress checkpoint | AssignmentPaused | Preserve checkpoint; overdue pause escalates only |
| Paused → Resumed | Assigned actor | Resume acknowledgement and permission recheck | AssignmentResumed | Deny if assignment is revoked or cancelled |
| Started/Resumed → Blocked | Assigned actor | Blocker, impact, checkpoint, requested help/decision | AssignmentBlocked | Remain blocked until authorized resolution |
| Blocked → Reviewed/Resumed | Owner/coordinator for review; assigned actor for resume | Resolution evidence and updated instructions; approval if scope changes materially | AssignmentUnblocked / AssignmentResumed | Unresolved blocker cannot be bypassed |
| Started/Resumed → Submitted | Assigned actor | Deliverables, output version/hash, completion summary | AssignmentSubmitted | Missing evidence blocks; duplicate submission is idempotent |
| Submitted → Needs Revision | Authorized reviewer | Findings and failed criteria | AssignmentNeedsRevision | No automatic acceptance on timeout |
| Needs Revision → Reviewed/Started | Assigned actor; coordinator if scope changes | Corrected output or updated plan; new owner approval if protected scope changes | AssignmentRevisionAccepted | Prior review retained; changed protected action requires new approval |
| Submitted → Verified → Completed | Authorized independent reviewer, then trusted system/owner | Review evidence tied to exact submitted version; completion criteria | AssignmentVerified / AssignmentCompleted | No self-verification; audit failure blocks completion |
| Any nonterminal state → Cancelled | Owner or authorized coordinator | Cancellation reason and in-flight disposition; owner approval for protected job | AssignmentCancelled | Stop at safe boundary; preserve partial work |
| Eligible state → Failed | Trusted system or authorized actor | Failure code, reason, recovery classification | AssignmentFailed | Retry/recovery follows task and execution policy |

Needs Revision is explicitly included in the assignment state set to resolve the prior mismatch between the state list and allowed-transition list.

### 17.4 Approval transition matrix

| Transition | Authorized actor | Evidence and approval | Audit | Failure/timeout/retry |
|---|---|---|---|---|
| Draft → Submitted | Proposal creator or authorized requester | Immutable proposal version, canonical payload, hash, requested scope | ApprovalRequested | Missing/invalid hash blocks submission |
| Submitted → Under Review | Owner or authorized reviewer | Proposal version/hash and complete evidence package | ApprovalReviewStarted | Review assignment is idempotent; assignment is not approval |
| Under Review → Approved | Owner for owner-gated actions; delegated reviewer only within explicit policy | Exact version/hash, scope, risk, decision reason; approver distinct from proposer/executor | ApprovalApproved | Self-approval or incomplete evidence denied; decision immutable |
| Under Review → Rejected | Authorized approver | Rejection reason tied to version/hash | ApprovalRejected | Immutable decision; changed proposal is a new version |
| Submitted/Under Review → Withdrawn | Proposal creator or owner | Withdrawal reason; confirm execution has not started | ApprovalWithdrawn | Deny if no longer eligible |
| Submitted/Under Review → Expired | Trusted server process only | Previously owner-approved expiration policy and authoritative clock | ApprovalExpired | If no approved expiration policy exists, do not auto-expire |
| Approved → Revoked | Owner only | Revocation reason and execution-state check | ApprovalRevoked | Serialize with execution; no new execution after revocation |
| Approved → Executed → Archived | Trusted execution service, then retention process | Matching proposal/approved/execution hashes and execution evidence | ApprovalConsumed / ApprovalArchived | Hash mismatch, expired/revoked state, or audit failure blocks execution |

### 17.5 Execution transition matrix

| Transition | Authorized actor | Evidence and approval | Audit | Failure/timeout/retry |
|---|---|---|---|---|
| Create → Queued | Trusted server request handler | Allowlisted action, scoped payload, proposal reference, idempotency/correlation IDs; valid approval if required | ExecutionQueued | Invalid action denied; duplicate key returns original job |
| Queued → Ready | Trusted scheduler/worker | Dependencies, worker availability, safe-mode and approval/hash checks | ExecutionReady | Failed check denies or leaves queued with reason; no bypass |
| Ready → Running | Trusted allowlisted worker | Emergency Stop OFF, worker/action/tenant scope, exact three-way hash match, idempotency, current permissions | ExecutionStarted | Any failed/indeterminate check blocks; lease recovery is bounded and policy-specific |
| Running → Paused | Trusted worker or owner control | Safe checkpoint and pause reason; owner for manual pause of protected work | ExecutionPaused | Preserve checkpoint; no unsafe interruption |
| Paused → Ready | Trusted worker after revalidation | Checkpoint, lease, dependencies, all gates rechecked; approval remains valid | ExecutionResumed | Invalid approval/hash blocks resume |
| Running → Completed | Trusted worker | Durable result, output/evidence reference, completion timestamp | ExecutionCompleted | No completion without result and audit; retry must not repeat side effect |
| Running/Paused → Failed | Trusted worker | Failure code, safe error summary, attempt count | ExecutionFailed | Classify temporary/permanent; retries bounded and idempotent |
| Queued/Ready/Paused → Cancelled | Owner or authorized control service | Cancellation reason and in-flight disposition; owner for protected job | ExecutionCancelled | Cancel only at safe boundary; record manual intervention if needed |

### 17.6 Verification transition matrix

| Transition | Authorized actor | Evidence and approval | Audit | Failure/timeout/retry |
|---|---|---|---|---|
| Create → Pending Review | Trusted workflow or submitter handoff | Exact output version/hash, criteria, evidence references | VerificationRequested | Missing evidence blocks queueing |
| Pending Review → Verified | Authorized reviewer, independent where required | Completed criteria checklist, reviewed version/hash, decision reason | VerificationPassed | Missing/ambiguous evidence stays pending; never auto-pass |
| Pending Review → Needs Revision | Authorized reviewer | Failed criteria and actionable findings | VerificationNeedsRevision | No silent acceptance |
| Pending Review → Rejected | Authorized reviewer within authority; owner for owner-reserved classes | Evidence and rejection reason | VerificationRejected | Terminal unless owner authorizes a new cycle |
| Needs Revision → Pending Review | Assigned worker resubmits through trusted workflow | New output version/hash and response to findings | VerificationResubmitted | Preserve prior review; create a new review attempt |

### 17.7 Document transition matrix

| Transition | Authorized actor | Evidence and approval | Audit | Failure/timeout/retry |
|---|---|---|---|---|
| Create → Draft | Owner or authorized contributor | Document ID, owner, classification, version | DocumentCreated | Invalid access/classification denied |
| Draft → Submitted for Review | Document owner/contributor | Complete version, content hash, intended use, reviewer | DocumentSubmitted | Missing metadata blocks |
| Submitted → Approved | Owner or authorized document approver | Exact version/hash and review findings; approval applies only to this version | DocumentApproved | Changed file invalidates approval |
| Submitted → Needs Revision | Authorized reviewer | Findings and requested edits | DocumentNeedsRevision | Preserve reviewed version |
| Submitted → Rejected | Authorized approver | Rejection reason and version/hash | DocumentRejected | Immutable decision |
| Approved → Published | Owner or explicitly authorized publisher | Approved version/hash, destination, access check | DocumentPublished | Failure leaves Approved; retry idempotent |
| Published → Archived | Owner or authorized records custodian | Retention/disposition reason and location | DocumentArchived | Do not delete source or audit history |
| Published → Superseded | Owner or authorized document owner | Reference to new approved version | DocumentSuperseded | Preserve old version and links |

### 17.8 Emergency Stop transition matrix

| Transition | Authorized actor | Evidence and approval | Audit | Failure/timeout/retry |
|---|---|---|---|---|
| OFF → ACTIVATED | Owner or designated emergency mechanism | Actor, reason, timestamp, scope; fail-safe activation | EmergencyStopActivated | If audit write fails, execution remains blocked and incident is surfaced |
| ACTIVATED → REVIEWING | Owner | Incident reference, investigation owner, affected jobs | EmergencyStopReviewStarted | Remain ACTIVATED if evidence is incomplete |
| REVIEWING → RESET | Owner only | Root-cause disposition, recovery checks, affected-job reconciliation, reason | EmergencyStopReset | Any failed check leaves stop active |
| RESET → OFF | Trusted control service after owner authorization | Durable reset event, current-state recheck, no unresolved stop condition | EmergencyStopReleased | If release cannot be confirmed, remain blocked |

### 17.9 Owner decisions that remain open

Implementers must not guess: approval lifetime; one-time-use versus reusable approval by action; retry counts/backoff by action; timeout durations/escalation recipients; which task classes permit Partial; which submissions require independent verification; document classification/retention; or safe-boundary behavior for each in-flight action during Emergency Stop. These require explicit owner approval before relevant automation is enabled.

## 18. Transition-level acceptance checklist

Before this specification is marked ready for implementation, reviewers must confirm:

- Every transition has a defined actor, evidence, approval, audit, and failure/timeout/retry rule above or in an approved companion policy.
- Every unlisted transition is denied by the server.
- Unresolved policy values are visibly marked and cannot be silently defaulted by code.
- Existing task/job/audit records and current workflows have an approved mapping and migration/rollback plan.
- The exact proposal/approval/execution hash comparison occurs at the trusted execution boundary.
- Independent verification, Emergency Stop, idempotency, and append-only audit behavior have executable tests.

**Document status remains Draft for owner and architecture review.** This revision clarifies requirements; it does not approve policy values or authorize code, schema, deployment, merge, or production changes.