# Issue #87 Reconciliation — Current Main Compatibility Plan

**Status:** Preparation and source review only. No production database, Edge Function, merge, or deployment changes have been made.

## Safe repair base

Rebuild the proposal-gated Execution Bot on `reconcile/issue-87-from-current-main`, based on current `main`. Do not merge the historical 101-commit PR #100 branch into main.

## Confirmed current-main dependencies

- Current main has the owner-scoped Emergency Stop migration at `supabase/migrations/20261204040000_bot_execution_emergency_stop.sql`.
- Current main's `bot-action-request` Edge Function accepts the legacy `action_type: assign_task` request and calls `request_bot_task_assignment`.
- Current `src/App.jsx` invokes that legacy request from both task-save assignment and Boss Bot assignment paths.
- Current `BotTeam.jsx` contains the existing bot roster, Bot Job Center, and Emergency Stop controls. These must be preserved.
- Current `BotChat.jsx` contains private conversations and owner-controlled bot memory. These must be preserved.
- Current main migration filenames differ from the older baseline migration filenames carried by PR #100. PR #100's historical migrations must not be copied blindly.

## Additional migration-history blocker

The tracked current-main migration directory does not include the original bootstrap migration that creates `public.tasks` and `public.daily_logs`, nor the recovered migration that creates `public.bot_jobs`. Those base definitions are present in the historical PR #100 branch, but not in current main's tracked migration history. This means a clean-room replay from current main cannot yet be certified from the tracked migrations alone. Before the proposal gate can be validated, reconstruct and reconcile the missing baseline migration history against the live Supabase migration ledger and the current schema. Do not blindly replay historical migrations over the live database.

## Required integration changes

1. Create a new additive proposal-gate migration against the actual current-main schema. Verify every referenced column, constraint, function signature, and trigger before relying on it.
2. Preserve the Emergency Stop trigger and its owner-scoped advisory-lock behavior. The proposal worker claim and completion paths must remain blocked by Emergency Stop and by global Safe Mode.
3. Replace the legacy direct assignment API with the owner-authenticated proposal API. Do not retain a bypass that can queue or assign a task without a proposal and explicit owner approval.
4. Update both task-board assignment entry points in `src/App.jsx` to create proposals, not assign tasks directly.
5. Integrate proposal review, approve/reject, and Safe Mode controls into the existing `BotChat.jsx` without replacing its private chat or memory features.
6. Integrate proposal status refresh into `BotTeam.jsx` without removing the current roster, Bot Job Center, or Emergency Stop control.
7. Preserve existing task board, Bot Team, chat, memory, and Emergency Stop functionality while adding proposal review.
8. Add isolated database tests for proposal creation, owner approval/rejection, idempotency, expiry, stale target, binding mismatch, Safe Mode at claim and completion, Emergency Stop at claim and completion, lease expiry, retry fencing, append-only audit, and forbidden TRUNCATE.
9. Run clean-room migration replay and all CI checks on the repair branch. Do not treat frontend build/type-check success as database validation.

## Release boundary

PR #100 remains draft and unmerged. The repair branch is not production. No Supabase migration or Edge Function may be applied/deployed, and no PR may be merged, without a separate explicit owner approval after validation and walkthrough.
