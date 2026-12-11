# Owner Assignment Plan & Review — Stage 1 Specification

**Status:** Owner-approved requirement; implementation specification only  
**Tracking:** GitHub Issue #87 — Build Bot Execution Bridge  
**Base:** `main`  
**Safety:** This document does not authorize production deployment, migrations, privileged execution, or merging.

## 1. Problem found in the current flow

The current `supabase/functions/bot-action-request/index.ts` path calls `request_bot_task_assignment`, then immediately calls `claim_bot_job_by_id`, then `complete_bot_task_assignment` in the same request. The existing request RPC creates an action job with `approval_required=true` and `approval_status='approved'`.

That does not provide the owner with a plan document or a genuine pre-execution review. A Review link that opens only the task record is not an acceptable review experience.

## 2. Required lifecycle

The assignment lifecycle must be separated into distinct states:

1. **Draft / proposed:** owner or authorized coordinator creates the assignment request.
2. **Plan submitted:** assigned bot prepares and saves a structured plan document. No execution job may be claimed.
3. **Pending owner review:** the Owner Review workspace displays the saved plan and exact proposed action.
4. **Approved / rejected / changes requested:** owner decision is recorded with actor and timestamp. Changes requested or rejection never starts execution.
5. **Queued for execution:** only an approved, unchanged proposal can create or release an executable job.
6. **Working:** worker claims the exact approved job after server-side validation.
7. **Submitted for closeout:** worker saves actual deliverables, evidence, and completion report.
8. **Completed:** final assignment package remains separate from the editable task record.

The task remains editable and linked throughout; it is not itself the assignment plan or completed deliverable.

## 3. Required plan document

Every proposal must have a persisted, owner-scoped plan document linked to the task and proposal. The plan must include:

- Assignment title, task ID, requester, proposed assignee, and original instructions.
- Goal, scope, assumptions, and exclusions.
- Numbered execution steps and any specialist-bot handoffs.
- Expected deliverables and acceptance criteria.
- Required resources, dependencies, and estimated timeline.
- Risks, privacy/security considerations, and actions requiring separate approval.
- Proposed save locations and closeout evidence expected.

A missing or unreadable plan is a blocking condition, not an empty review screen.

## 4. Owner Review workspace

The Review action must open a dedicated proposal/review view, not the task editor alone. It must show:

- The complete saved plan document and its version.
- Linked task context without conflating the task with the plan.
- Proposed action type, target, and relevant payload summary.
- Risk flags, dependencies, and separate approval requirements.
- Proposal status and prior decision/review history.

Owner actions:

- **Approve plan** — approve this exact version and proposed action.
- **Request changes** — require a reason/instructions and return to plan preparation.
- **Reject** — require a reason and prevent execution.

If no plan exists, show: **“Plan not submitted — execution cannot start.”**

## 5. Server-side approval and integrity requirements

UI visibility is not a security boundary. Enforcement must occur in Postgres/RPC execution paths and worker claim paths.

- No action job can be claimed or started until a valid plan exists and owner approval is recorded.
- Approval must be bound to the exact plan version/hash, action type, normalized payload, target, and target version where applicable.
- Any material change to the plan, payload, action, or target invalidates approval and returns the proposal to review.
- Approval for one action is not blanket approval for external communications, publishing, spending, deployment, destructive changes, or permission/security changes; those retain separate policy gates.
- The Emergency Stop remains enforced.
- Audit records capture proposer, plan version/hash, reviewer, decision, timestamps, job linkage, and execution outcome. Do not put secrets, claim tokens, or unrestricted payloads in audit metadata.

## 6. Completed assignment package

On closeout, preserve the approved plan alongside the actual final deliverables, evidence, completion report, and review/execution history. Provide a dedicated Completed Assignments view. The task remains independently editable and links to the package.

## 7. Acceptance criteria

1. A new assignment cannot execute before a readable plan document is saved.
2. Review opens the plan and proposal, not merely the task.
3. Missing plan, pending review, rejection, or requested changes block worker claims server-side.
4. Approval is bound to a stable plan/action/target hash.
5. Any material change after approval invalidates the approval.
6. Only the exact approved proposal can be queued and claimed.
7. Final deliverables are saved as a separate completed-assignment package.
8. The task remains editable and is not overwritten by the assignment package.
9. Owner decisions and lifecycle transitions are auditable.
10. Existing Emergency Stop and least-privilege controls continue to work.

## 8. Implementation sequence

### Stage 1 — Plan data model and server-side state transitions
Inspect the live schema and every caller first. Add the smallest migration needed for persisted plan versions, hashes, owner decisions, and proposal linkage. Update RPCs so proposal creation does not auto-approve, and worker claim functions fail closed unless a plan exists and its exact hash is approved. Add SQL tests for pending, missing-plan, changed-plan, rejected, and approved cases.

### Stage 2 — Owner Review interface
Add the dedicated review route/view and connect it to owner-scoped plan/proposal reads and decision RPCs. Keep the task editor separate. Add UI tests for missing plan and all decision states.

### Stage 3 — Execution and closeout
Change the action request flow so it prepares a proposal and stops; it must not claim and complete work in the same request. Only after owner approval may a separate worker claim the job. Save final deliverables and evidence in a separate completed-assignment package.

### Stage 4 — Validation
Run type checks, unit/integration tests, SQL tests, and CI on a review branch. Review all diffs and security behavior. Do not merge, deploy, run production migrations, or execute privileged work without separate explicit owner approval.

## 9. Important existing behavior to correct

The current action-request Edge Function immediately requests, claims, and completes an assignment in one request. The current request RPC also creates the action job with an already-approved status. These behaviors must be removed or redesigned before the proposed pre-execution owner review can be considered implemented.

**No production changes are authorized by this specification.**