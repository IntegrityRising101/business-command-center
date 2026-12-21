# Approval-gated task edits

Bots may **propose** one task change at a time. Nothing applies until
Christina approves that exact proposal. No bot deletes a task or clears
a field in this slice.

## Flow

1. A bot calls `propose_task_edit` (service-role only) with one field —
   `status`, `assigned_to`, or `due_date` — the proposed value, and a
   reason. The current value is captured; a no-op or field-clearing
   proposal is refused. Emergency Stop blocks proposing.
2. The proposal sits `pending` in `bot_task_edit_proposals`.
3. Christina approves or rejects it in **Owner Office → Bot task-edit
   proposals**. Decisions go through `approve_task_edit_proposal` /
   `reject_task_edit_proposal` (authenticated owner only; no direct
   table writes). Approval enqueues `task_edit_apply`
   (`approval_required=true`, `approved`); it does not edit the task.
4. The worker applies via `apply_approved_task_edit`, which re-checks
   the owner decision, Emergency Stop, and that the task still holds
   the captured current value — a stale proposal is refused, never
   overwriting a newer owner edit. Marking `Done` with open steps is
   refused, same as the task board.
5. Boss verifies by fresh re-read (`boss_verify_task_edit`) and stamps
   `verified_by='Boss Bot'` only when the applied value exactly matches
   the approved proposal and `deleted=false`.

Allowlist: 24 → 26 (`task_edit_apply`, `boss_verify_task_edit`) in
handler / claim / complete / reaper + bot registry.

## Proof plan (after Christina approves merge + exact SQL)

1. Paste migration in split steps in the BCC Supabase SQL Editor.
2. Redeploy `bot_worker` (single file, Edge Functions — not SQL Editor).
3. Propose one harmless edit (e.g. a due date for one undated task).
4. Christina approves it in Owner Office; run the queue; Boss verifies.
5. Negative proof: an unapproved proposal must not apply.

## Hard limits (unchanged)

No publish / send / spend / security-change / deploy by bots. No
deletes. Drive access is a later, separate, read-only-first slice.
