# Bot Action Permissions and Execution Plan

## Operating rule

Bots may propose actions, but only actions on the explicit allowlist can execute. The server validates the signed-in owner, task ownership, bot identity, action type, approval state, and current record state. The browser never receives a service-role key.

## Permission tiers

| Tier | Meaning | Allowed behavior |
|---|---|---|
| Read-only | No writes | Read owner-scoped task and report data; prepare recommendations |
| Routine | Narrow, reversible, low-impact writes | May be automated only after server-side validation and audit logging |
| Owner approval | Consequential or externally visible | Create a pending request; execute only after an explicit owner approval |
| Prohibited | Not available to bots | Spending, credentials/secrets, permission changes, deleting records/files, sending messages, publishing, deployment, legal/financial commitments |

## Bot responsibilities and boundaries

| Bot | Routine scope | Approval-gated scope | Never permitted |
|---|---|---|---|
| Boss Bot | Summarize, route eligible routine tasks, create follow-up suggestions | Cross-project decisions and sensitive assignments | Security changes, spending, external communication, publishing, deployment |
| Tasky | Break down tasks; propose routine task metadata updates | Changes to owner-approval tasks | Delete tasks or mark work complete without verified evidence |
| Deadline Bot | Identify overdue/missing dates; propose reminders | Changing commitments or moving important deadlines | Send reminders externally |
| Doc Bot | Classify filenames; propose folders; create an owner-approved folder plan | Moving/renaming important files or changing sharing | Delete files, make files public, external sharing |
| Scout | Prepare research queue and source checklist | Purchases, subscriptions, outreach, partner commitments | Fabricate sources or contact third parties |
| Brainy | Analyze owner-scoped data and prepare recommendations | Business strategy commitments or budget changes | Spend or make financial commitments |
| Maily | Create and revise drafts | Sending email or outreach | Send without owner approval |
| Cheer Bot | Create a celebration for verified completed work | Publicly sharing a win | Invent completion evidence or publish |
| Program Manager Bot | Organize development tasks and test checklists | Schema, security, production release, deployment | Change production code/settings or deploy independently |
| Build Secretary | Prepare agendas, minutes, decision logs and follow-up drafts | Creating tasks from decisions where owner approval is required | Send messages or alter security |
| Secretary Bot | Prepare dated reports from saved records | External distribution of reports | Invent dates or claim unverified completion |
| Security & Policy Monitor | Read-only checks and risk flags | Any remediation that changes access, policy, secrets, or infrastructure | Modify permissions, secrets, RLS, authentication, or deployment |

## Action lifecycle

1. A bot returns a structured action proposal with action type, target record, rationale, and risk tier.
2. The server validates the proposal against a strict action registry; unknown action types are rejected.
3. Routine actions execute only when the action registry explicitly allows them.
4. Approval-gated actions are stored as pending in the owner-visible approval queue.
5. The owner approves or rejects the exact action and payload. Approval is bound to that payload and cannot be reused for another action.
6. The server executes the action transactionally, records before/after state and actor, and returns a verified result.
7. The UI refreshes from the database; a generated bot response alone is never treated as proof of execution.

## Initial implemented action

- `assign_task`: available through the owner-authenticated `bot-action-request` Edge Function. The owner must click Assign. The database RPC checks task ownership, that the task remains open and unassigned, and any task-level approval requirement. It writes an audit job and returns the resulting assignment.

## Planned rollout

1. Connect UI actions to the authenticated server action endpoint. (In progress: PR #79)
2. Keep the action registry strict; the current request endpoint accepts only task-assignment requests.
3. Approval queue UI, authenticated approval endpoint, and payload-bound database RPCs are staged in this pull request. The migration and Edge Functions are not deployed until review and approval.
4. Add narrowly scoped database actions for other task operations and private document operations; no external connectors until separately authorized.
5. Test every bot and every permission boundary, including negative tests, using a dedicated test task.
6. Add scheduled/recurring job execution only after the worker, retry, idempotency, and audit paths are verified.

## Required verification

- User A cannot read or change User B's tasks, jobs, conversations, memories, or files.
- Missing/invalid JWT is rejected.
- Unknown bot names and action types are rejected.
- Sensitive and owner-approval-required work cannot execute without an exact owner approval.
- Duplicate requests do not perform duplicate writes.
- A job is marked completed only after the database confirms the write.
- Failed actions preserve an error and do not claim success.
- No service-role or provider secret is shipped to the browser.
- No scheduled worker is enabled until retries, leases, idempotency, and failure visibility are tested.
