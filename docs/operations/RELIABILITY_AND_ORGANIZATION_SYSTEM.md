# Reliability & Organization System

This document defines one repeatable operating system for keeping the Business Command Center organized, tested, and safe to change.

## 1. One source of truth

Use these records together; do not create competing task lists in chat, spreadsheets, or disconnected notes.

| Record | Purpose |
| --- | --- |
| [Master Task List](../MASTER_TASK_LIST.md) | Owner-facing priorities, owners, due dates, blockers, and next actions |
| [Project Progress](../PROJECT_PROGRESS.md) | Dated accomplishments and verified project history |
| GitHub Issues | Incoming bugs, incidents, maintenance, and feature requests |
| GitHub Pull Requests | Proposed code changes, review, test evidence, and release decision |
| This operating system | Rules for intake, triage, repair, testing, approval, and reporting |

Every work item must link to its related issue, pull request, project, and task when those records exist. A chat discussion is not proof that a code change or test was completed.

## 2. Required task record

Every actionable task should contain:

- **Title:** one clear outcome.
- **Project / area:** Task Management, Bot Team, Documents, Security, CI/CD, or another named area.
- **Priority:** P0 Critical, P1 High, P2 Normal, or P3 Low.
- **Owner:** one accountable person or bot; use Unassigned only until triaged.
- **Status:** Backlog, Ready, In Progress, Blocked, Review, Testing, Done, or Deferred.
- **Due date:** required for committed deadlines; do not invent one.
- **Acceptance criteria:** observable conditions for completion.
- **Blocker / dependency:** name the issue or task preventing progress.
- **Evidence:** PR, commit, test run, screenshot, or other verifiable result.

Do not mark work Done because code was written. Mark it Done only after its acceptance criteria and required verification pass.

## 3. Intake and triage

1. Capture each new problem as a GitHub Issue using the appropriate template.
2. Check for an existing issue before creating a duplicate.
3. Assign a project area, priority, owner, and next action.
4. Link dependencies and affected PRs.
5. Put the task in the Master Task List.
6. Keep unrelated work out of the active repair branch.

### Priority definitions

- **P0 Critical:** active security exposure, data loss, production outage, or unauthorized access. Stop risky changes and escalate immediately.
- **P1 High:** blocks release, core task workflows, authentication, or critical data integrity.
- **P2 Normal:** important defect or planned improvement with a safe workaround.
- **P3 Low:** polish, convenience, or non-blocking cleanup.

## 4. Safe repair and approval rules

### May be repaired and tested without a separate approval

Only low-risk, reversible work within an already-approved scope: spelling/text corrections, broken internal links, minor layout defects, and straightforward code fixes with focused tests.

Each repair must be recorded in the relevant issue/PR and verified before it is called fixed.

### Owner approval required before action

- Database schema or migration changes, production SQL, data deletion, or bulk data changes.
- Authentication, authorization, RLS, secrets, permissions, tenant isolation, or security-policy changes.
- Production deployments, public publishing, external messages, or account connections.
- Paid services, subscriptions, API credits, or spending.
- Major architecture changes or changes with unclear impact.

If the risk is unclear, stop, explain the impact, and request approval. Never treat a proposal as an approved action.

## 5. Required pull-request lifecycle

1. **Draft:** state the problem, scope, risks, and intended outcome.
2. **Review:** inspect the diff and dependencies; confirm no unrelated changes.
3. **Automated validation:** run the required workflow on the exact PR head SHA.
4. **Manual verification:** test the affected user journey and permissions.
5. **Owner gate:** obtain approval for any action in the approval-required list.
6. **Merge:** only after required checks and approvals pass.
7. **Release verification:** confirm the deployed version and smoke-test the live workflow.
8. **Closeout:** update the Master Task List and dated Project Progress record.

A missing check is **NOT RUN**, not passed. A test file declaring assertions is not evidence that those assertions executed. Record the workflow URL, commit SHA, result, and date.

## 6. Task Management release gate

For Issue #87 and future task-assignment changes, require all of the following:

- Frontend production build passes.
- Relevant Edge Functions pass Deno type checks.
- Migration versions are unique.
- A clean, isolated Supabase database reset succeeds.
- The complete database test suite executes and passes.
- Safe Mode defaults ON and proposal creation does not assign a task.
- Approval, rejection, replay, retry, stale-claim fencing, and audit immutability are tested.
- Manual task edits and proposal-based assignments behave correctly.
- An authenticated browser walkthrough passes.
- Production migration history is checked read-only before any release.
- Owner approval is recorded before production migrations, function deployment, or merge when required.

For Issue #87, the 45 pgTAP assertions are a target count only until a real test run reports their result.

## 7. CI workflow registration rule

GitHub requires a workflow file on the repository's default branch for reliable pull-request workflow registration and manual `workflow_dispatch` availability. A workflow file added only to a feature branch is not enough to make the manual Run workflow control available from the default branch.

Current Issue #87 finding (2026-12-02):
- `.github/workflows/issue87-validation.yml` exists on `integration/issue-87-main-reconcile`.
- It does not exist on `main`.
- No workflow runs were returned for the current PR head SHA.
- The PR remains a draft and no production migrations have been applied.

**Next controlled step:** add the validation workflow to the default branch through a reviewed change. The existing `deploy.yml` also deploys GitHub Pages on pushes to `main`, so a direct change to `main` can trigger a live deployment. Do not make that change silently. Use a reviewed PR and explicitly account for the deployment side effect before merging.

## 8. Weekly maintenance rhythm

- **Daily / each work session:** review P0/P1 blockers, due dates, failed checks, and owner approvals.
- **At each PR:** verify the exact head SHA, workflow status, diff scope, and acceptance criteria.
- **Weekly:** reconcile open tasks against issues and PRs; close duplicates; update progress history; review overdue work and stale branches.
- **At release:** record the deployed commit, migration status, smoke-test result, and rollback path.

## 9. Status language

Use only evidence-based status labels:

- **NOT RUN:** no execution record exists.
- **QUEUED / IN PROGRESS:** execution has started but is not complete.
- **PASSED:** the relevant check completed successfully for the exact commit.
- **FAILED:** the check completed and reported failure.
- **BLOCKED:** a named dependency or permission prevents progress.
- **VERIFIED:** the acceptance criteria were checked and evidence is linked.

Never describe a change as fixed, secure, deployed, or complete without the corresponding verification.

## 10. Owner report format

Every project report should use this order:

1. Overall status and date.
2. Completed work with evidence.
3. Open P0/P1 issues.
4. Blockers and decisions needed from the owner.
5. Work in progress and next action.
6. Tests: passed, failed, and not run.
7. Changes requiring approval.
8. Next review date.

Keep reports short, link to source records, and separate facts from recommendations.
