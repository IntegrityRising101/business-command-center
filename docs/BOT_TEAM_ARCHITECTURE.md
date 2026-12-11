# Bot Team architecture — implementation notes

## Current verified model
- The Bot Team page defines 12 assistant workspaces in `src/components/BotTeam.jsx`.
- The Task form has a selectable assignee field, but its names were maintained in a separate inline array.
- Gemini chat is a shared authenticated Edge Function that selects a specialist prompt using `bot_name`; it is not 12 independent model services.
- Workspace test jobs currently create a `bot_jobs` record and generate a rule-based report in the browser. They do not invoke a background worker.
- The canonical registry now lives in `src/lib/botRegistry.js`. Registry entries explicitly state `canExecute: false` until a tested, permission-scoped execution handler exists.

## Safety and execution boundary
- Task assignment records responsibility only; it does not grant database or external-service permissions.
- The Gemini chat function is read-only and must remain so in this phase.
- No schema, RLS, authentication, secrets, external communication, publishing, spending, or deployment permissions are changed.
- Owner approval remains required for consequential actions.
- A workspace report must not be represented as a completed external action.

## Next implementation stages
1. Make the UI, task form, and Gemini endpoint use one canonical bot identity list.
2. Add tests for registry integrity and safe default capabilities.
3. Inspect the existing `bot_jobs` table migration and RLS before implementing server-side job execution.
4. Design a narrowly scoped task-action API with explicit allowlists and owner approval checks. This requires a separate owner review before any database/security changes.
5. Add per-job evidence, failure reporting, retries, and completion verification.
6. Test with a non-owner account and verify cross-account isolation before proposing merge.

## Non-goals in this branch
- No autonomous background worker.
- No new paid AI provider or subscription.
- No automatic task completion or permission elevation.
- No direct file moves, email sending, publishing, or production deployment.
