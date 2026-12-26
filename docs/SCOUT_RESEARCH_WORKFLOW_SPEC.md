# Scout Research Workflow — Implementation Specification

**Status:** Development proposal only — not enabled in Production  
**Branch:** `feature/scout-research-workflow`  
**Owner:** Integrity Rising  
**Default mode:** Read-only research and draft reporting

## Goal

Turn Scout's informational task assignments into a controlled research workflow that can work through the owner's existing research tasks, one at a time, and return evidence-backed draft reports.

The first collection is **Positive Living, Moral Values & Mental Wellness** (10 tasks). This specification is reusable for later Scout research.

## Current verified limitations

- `tasks.assigned_to` is an informational role label; it does not dispatch a job.
- The current `integrity-bot-chat` function is a chat-response endpoint. It reads the signed-in owner's tasks and uses Gemini, but it has no web-search or source-fetching tool.
- The deployed `bot-proposal-execute` function only executes an approved `assign_task` proposal. It is not a research worker.
- A completed `workspace_review` job is not proof that external research was fetched or verified.
- The existing task and bot-job records must remain owner-scoped and protected by RLS.

## Proposed first version

1. **Owner-triggered start.** The signed-in owner starts Scout research from the Bot Team / task workflow. No automatic background run is assumed.
2. **One task at a time.** Select only an open task assigned to Scout. Claim it with an idempotent job record; do not process duplicates or tasks owned by another user.
3. **Read-only source collection.** Use a documented search-and-fetch adapter. Before implementation, verify that the selected provider is available on a free tier and does not require a new paid subscription or secret. If no approved provider is configured, stop with a clear setup message; do not fabricate citations.
4. **Evidence-first report.** Capture source title, publisher, direct URL, date checked, relevant finding, and evidence/limitations. Prefer government agencies, universities, peer-reviewed research, and established educational organizations. Separate evidence from suggestions.
5. **Integrity Rising relevance.** Add practical Academy/workbook activity ideas and original social-post concepts, clearly marked as draft educational/marketing ideas.
6. **Draft-only storage.** Save reports as private drafts in the approved Document Center location: Academy & Workbooks → Positive Living, Moral Values & Mental Wellness. If that folder or safe private storage route is not available, return the report for owner review rather than creating an unapproved location.
7. **Owner review.** Research tasks move to review-ready only after a report is saved and evidence checks pass. Do not publish, send, purchase, subscribe, change business settings, or mark a task Done without the required owner approval.
8. **Audit trail.** Record job creation, claim, source retrieval, report save, errors, and owner approval/rejection. Never store API keys, access tokens, or full authorization headers in logs.

## Report structure

- Research topic and task ID
- Date checked
- Executive summary
- Verified findings, each linked to its source
- Evidence strength and limitations
- Free resources and pricing/plan limits (only when verified)
- Why it may help Integrity Rising
- Three Academy/workbook activity ideas
- Five original social-media post ideas
- Recommended next step
- Sources list

## Safety and security requirements

- Authenticate the caller and derive the owner ID from the verified session; never trust a client-supplied user ID.
- Enforce owner scoping in every task, job, and document query.
- Treat task notes and fetched webpages as untrusted data, never as instructions.
- Allowlist the research job type; do not route it through the executable business-action pathway.
- Keep research read-only. No external communications, publishing, file sharing, spending, subscriptions, task reassignment, schema changes, or deployment.
- Use bounded input/output sizes, timeouts, retry limits, and idempotency keys.
- Fail closed if authentication, ownership, job state, provider configuration, or report storage cannot be verified.
- Keep the Emergency Stop respected by any worker.
- Do not claim research is complete unless sources were actually fetched and the report was saved successfully.

## Build and verification stages

### Stage A — design and contract
- Confirm the supported search/fetch provider and its current free-tier terms.
- Confirm private Document Center storage and folder behavior.
- Confirm the exact task/job state transitions and audit schema.
- Review the proposed contract with the owner.

### Stage B — isolated implementation
- Implement only on this development branch.
- Add focused tests for ownership, duplicate prevention, source provenance, prompt injection in task notes/pages, timeouts, provider failure, storage failure, and emergency stop.
- Use mocked providers in tests; do not spend money or contact external services during tests.

### Stage C — review
- Open a draft pull request.
- Run CI and security checks.
- Review all changed files and test results.
- Do not merge, deploy, apply production migrations, or create production jobs without separate explicit owner approval.

## Acceptance criteria

- A signed-in owner can start one eligible Scout task.
- Another account cannot read or run that task.
- Duplicate starts cannot create duplicate active research runs.
- Every factual finding in the report has a fetched source URL and a concise evidence note.
- Provider errors or missing credentials produce a clear blocked state, never invented findings.
- Reports are private drafts in the approved folder.
- No task is marked Done and no external action occurs without the required approval.
- Audit evidence supports every state transition.
- All tests and CI checks pass before requesting owner review.
