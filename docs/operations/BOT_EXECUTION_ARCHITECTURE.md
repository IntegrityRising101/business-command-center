# Bot Execution Architecture

**Project:** Business Command Center  
**Workstream:** Issue #87 — proposal-gated bot task execution  
**Last reviewed:** 2026-12-02  
**Status:** Architecture and integration work in review; not approved for production release.

## 1. Purpose

Move the Bot Team from recommendation-only conversations toward controlled, auditable execution of approved work. A bot may propose an action, but it must not silently change task ownership or perform a restricted action.

This document is the working source of truth for the execution model. It separates architecture decisions from implementation and release evidence.

## 2. Scope and first supported action

The first action type is `task.assign`.

The initial execution path covers:
1. A permitted proposer creates an assignment proposal for an existing task.
2. The system records the proposed assignee and a snapshot of the task state.
3. The proposal waits for the required owner decision.
4. Approval revalidates the proposal and task before queueing work.
5. A trusted worker claims the exact approved job, executes the assignment, and records the outcome.
6. The system exposes the result and audit history to the owner and relevant bots.

Other action types must remain disabled until separately specified, permissioned, implemented, and tested.

## 3. Bot roles

| Bot | Responsibility in the execution system |
| --- | --- |
| **Boss Bot** | Coordinates work, reviews priorities and blockers, requests proposals, and reports verified outcomes. It does not bypass approval. |
| **Tasky** | Task specialist. Proposes task assignments and supports the approved task workflow. |
| **Build Secretary / Secretary Bot** | Maintains organized records, prepares summaries, and flags missing or inconsistent evidence. It does not invent completion. |
| **Deadline Bot** | Identifies due-date risk and overdue work; may recommend a next action. |
| **Doc Bot** | Helps classify and organize business documents within explicitly granted access. File moves require the applicable owner-controlled permission; deletion is not part of this execution scope. |
| **Scout** | Researches business gaps and opportunities and provides evidence-backed recommendations. |
| **Brainy** | Supports analysis and planning using available, authorized data. |
| **Cheer Bot** | Recognizes verified progress and milestones; it does not change task records. |

A bot's role description does not itself grant a permission. Each action must be checked against the registered bot capability and the owner's policy.

## 4. Proposal and approval lifecycle

Expected lifecycle:

`draft → pending_owner_review → approved → queued → claimed → completed`

Alternative terminal or recovery outcomes include `rejected`, `stale`, `failed`, and `expired`. Exact database enum values must match the migration and implementation; this diagram describes the conceptual lifecycle.

### Required rules

- Safe Mode defaults to **ON**.
- Creating a proposal while Safe Mode is ON must not enqueue a job or change `tasks.assigned_to`.
- Only explicitly permitted proposer bots may create a proposal.
- Only registered, enabled assignee bots with the relevant capability may be proposed.
- Approval is an owner action and must be explicit and attributable.
- Approval must re-check current policy, proposal state, task state, and proposal/task binding. A stale proposal must not execute.
- Rejection records rejection metadata separately from approval metadata.
- No bot may treat a proposal, a generated suggestion, or a chat message as approval.

## 5. Execution worker and claim safety

The worker must operate on a specific approved proposal-linked job. It must not claim arbitrary or unapproved task work.

### Claim and completion invariants

1. Claiming is restricted to the trusted server-side execution role.
2. A claim has a unique claim token and a bounded lease.
3. Completion must be tied to the exact job, proposal, and claim token that were claimed.
4. The completion RPC must lock the `bot_jobs` row with `FOR UPDATE`.
5. **Check `v_job.claim_token IS DISTINCT FROM p_claim_token` first, immediately after the row is locked.**
6. If the token mismatches, stop without mutating the job, proposal, task, or audit state.
7. Only after the token matches may the function check remaining completion preconditions and apply the result.
8. An expired or superseded worker must not overwrite a newer worker's valid claim.
9. Claim and completion operations must be idempotent or safely reject replays.

The claim-token comparison is a fencing rule: a stale worker must never clobber work performed under a newer claim.

## 6. Stale proposals, manual edits, retries, and recovery

- **Task changed after proposal:** compare the current task snapshot/binding with the proposal snapshot. Mark the proposal stale or reject execution; do not apply the old assignment.
- **Manual assignment changed:** invalidate or block a proposal whose assumptions no longer match the task.
- **Duplicate approval/replay:** enforce state transitions and unique proposal/job linkage so the same approval cannot create multiple effective executions.
- **Worker lease expired:** permit bounded recovery only when the old claim is no longer valid. A replacement worker receives a new claim token.
- **Retry limit reached:** stop automatic retries and report a failure requiring owner review.
- **Rejected proposal:** retain the decision and reason in the audit trail; never queue it.
- **Safe Mode re-enabled:** prevent new restricted execution. Existing in-flight work must follow an explicitly defined safe interruption/recovery policy; do not assume it is automatically cancelled.

## 7. Audit, privacy, and authorization

- Preserve an append-only audit trail for proposal creation, approval, rejection, queueing, claiming, completion, failure, and recovery.
- Prevent UPDATE, DELETE, and TRUNCATE of protected audit history through database permissions and enforcement.
- Use server-side authorization for privileged RPCs; do not expose service-role credentials to the browser.
- SECURITY DEFINER functions must use a controlled search path (including an empty `search_path` where designed) and fully qualified object references.
- Restrict privileged function execution to the intended service role or explicitly authorized role.
- Validate the authenticated owner identity against the configured bridge owner identity.
- Keep each company's data isolated. A client-side company selector is not a security boundary.
- Never put secrets, private credentials, or sensitive customer data in bot prompts, logs, or documentation.

## 8. Owner controls and approval boundaries

Owner approval is required before:
- changing database schema or applying production SQL;
- changing authentication, authorization, RLS, secrets, permissions, or tenant isolation;
- production deployment or public publishing;
- sending external communications;
- spending money, enabling paid services, or purchasing API credits;
- deleting data or performing bulk changes;
- making a major architectural change or any action whose risk is unclear.

Low-risk, reversible fixes may be performed only within an already approved scope and must still be logged and tested. If uncertain, stop and ask.

## 9. Verification requirements

A release candidate is not complete until evidence exists for the exact commit SHA.

### Automated checks
- Frontend production build.
- Relevant Edge Function type checks.
- Migration filename/version uniqueness.
- Clean isolated database reset.
- Full database/security test suite execution, including the Issue #87 invariants.
- Claim-token mismatch fencing and proof that a mismatched token causes no mutation.
- Expired lease and stale-worker rejection.
- Manual task-edit invalidation.
- Safe Mode and proposal creation without assignment side effects.
- Approval, rejection, replay, retry, and bounded recovery.
- Audit immutability, including TRUNCATE protection.
- Task-step audit visibility after parent-task deletion, where applicable.

### Manual walkthrough
1. Sign in as the authorized owner.
2. Confirm Safe Mode is ON.
3. Ask Boss Bot or Tasky to propose an assignment.
4. Confirm a proposal appears for owner review and the task assignee does not change.
5. Reject one proposal and verify the reason and audit record.
6. Create a fresh proposal and approve it as owner.
7. Verify the approved job is queued, claimed, and completed by the trusted worker.
8. Verify the task assignment and audit history reflect the actual result.
9. Test a stale task edit and a duplicate/replayed action; confirm neither causes an unauthorized assignment.
10. Confirm the UI reports the true outcome and never claims success when execution failed.

## 10. Current implementation and release record — 2026-12-02

### Confirmed in the development branch / PR review
- Issue #87 proposal-gate integration is in draft PR [#100](https://github.com/IntegrityRising101/business-command-center/pull/100), branch `integration/issue-87-main-reconcile`.
- The integration includes proposal-gated assignment paths, Safe Mode defaults, proposal/task binding, claim and completion safeguards, audit protections, and validation tests.
- The Issue #87 validation workflow was corrected to run only for its integration branch.
- The corrected integration-branch validation run completed successfully; the database test step reported 45 assertions passed, alongside the configured build/type-check/migration checks.
- The separate Task Board improvements are in draft PR [#102](https://github.com/IntegrityRising101/business-command-center/pull/102).

### Not yet verified or released
- PR #100 is still draft and unmerged.
- PR #102 is still draft and unmerged.
- Production database migrations for Issue #87 have **not** been applied.
- Production Edge Functions have **not** been deployed as part of this work.
- An authenticated end-to-end browser walkthrough of proposal creation, approval, rejection, retry, and actual execution remains a release requirement.
- Do not describe all bots as autonomous or fully operational. The first supported execution action is task assignment; other bot capabilities remain separately gated.

## 11. Work sequence

1. Finish Task Management UI and verify its current PR independently.
2. Complete the Issue #87 branch review and exact-SHA validation.
3. Perform the authenticated end-to-end execution walkthrough.
4. Review production migration and Edge Function deployment plans; obtain explicit owner approval before any production change.
5. After Task Management is stable, complete the Document Center.
6. Then connect and verify the broader Bot Team roles against this shared execution architecture.
7. Update the Master Task List and Project Progress with dated evidence after each milestone.

## 12. Definition of done

The first execution milestone is complete only when an authorized owner can request an assignment proposal, see that no assignment occurs before approval, approve it, observe the trusted worker execute the exact approved job, and verify the resulting task update and immutable audit trail. Stale claims, replays, rejected proposals, Safe Mode, and failures must all behave safely.

**A proposal is not an execution. A queued job is not a completed task. Only verified evidence can establish completion.**
