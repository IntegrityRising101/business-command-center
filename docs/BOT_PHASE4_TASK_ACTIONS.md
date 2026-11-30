# Phase 4 — Narrow Task Actions (Design and Test Plan)

## Scope

Phase 4 expands the Business Command Center bot action engine only after Phase 1–3 are reviewed, merged, and deployed. This document is a design contract; it does not enable any new production action.

## Action registry

| Action | Default handling | Required controls |
|---|---|---|
| `add_task_note` | Owner approval | Append-only note; preserve existing notes; exact task ID and note text bound to approval |
| `propose_due_date` | Owner approval | Store proposed date separately; do not change the live due date until approval |
| `change_task_priority` | Owner approval | Exact task ID and new priority bound to approval; validate allowed priority values |
| `change_task_status` | Owner approval | Only allow explicitly enumerated transitions; never infer completion |
| `mark_task_complete` | Disabled initially | Requires owner approval plus explicit completion evidence; no bot-generated claim counts as evidence |
| `create_follow_up_task` | Owner approval | Validate title, owner, project/category and due date; idempotency key prevents duplicates |

No routine write actions are enabled by this plan. We can later consider low-risk automation only after negative tests prove that each action is owner-scoped, reversible, logged, and explicitly allowlisted.

## Actions that remain prohibited

Bots cannot delete tasks or files, alter permissions/RLS/authentication/secrets, spend money, create subscriptions, send messages, publish content, make legal or financial commitments, or deploy code.

## Approval binding

Every approval request must include:
- Authenticated owner ID (derived from the verified JWT, never trusted from the browser payload)
- Registered bot name
- Exact action type
- Exact target task ID
- Complete proposed change
- Human-readable rationale
- Unique idempotency key

The approval endpoint must re-check ownership, current task state, allowed transition, and exact payload immediately before execution. Any changed/stale target must fail closed and require a new request.

## Audit requirements

Record requester bot, owner, action, target, approval decision, timestamps, idempotency key, execution result, and safe before/after values. Do not store secrets or unnecessary personal content in audit fields. A job is successful only after the database confirms the write.

## Required tests before enabling each action

1. Valid owner request creates exactly one pending approval.
2. Another user cannot read, approve, reject, or execute the request.
3. Missing or invalid JWT is rejected.
4. Unknown bot and unknown action are rejected.
5. Altering the target or proposed value after approval invalidates execution.
6. Replaying the same idempotency key cannot duplicate the write.
7. Stale, deleted, completed, or otherwise ineligible tasks fail without mutation.
8. Rejection leaves the task unchanged.
9. Approval changes only the fields authorized by that action.
10. Failure is visible as failure; the UI never reports success from model text alone.

## Rollout gates

- Gate A: PR #79 reviewed and merged under repository protection.
- Gate B: migration and matching Edge Functions reviewed and deployed together.
- Gate C: assignment approval tested end-to-end on a dedicated test task.
- Gate D: each additional action implemented in a separate, narrowly scoped change and tested before being enabled.
- Gate E: scheduled workers remain disabled until leases, retries, idempotency, monitoring, and failure recovery are verified.

## Document handling boundary

Doc Bot may inventory and classify business documents and prepare proposed folder structures. It must not connect to Google Drive, move, rename, share, publish, or delete files as part of this phase. Those capabilities require a separate owner-approved integration and permission review.
