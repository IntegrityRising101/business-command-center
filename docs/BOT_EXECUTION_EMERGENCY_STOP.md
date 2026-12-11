# Bot Execution Emergency Stop

## Scope
The Emergency Stop is owner-scoped and enforced in PostgreSQL, not just in the browser. The signed-in owner invokes the `bot-execution-control` Edge Function; it verifies the JWT with Supabase Auth and uses the service role only on the server to read or change that owner's stop state.

## Enforcement
- A per-owner control row defaults to running when no stop row exists.
- A database trigger rejects every new bot-job insert (including report/workspace jobs and saved drafts), lifecycle transitions into `queued`, `retry_wait`, `working`, or `completed`, and job-kind changes while stopped.
- The request, exact-job claim, general worker claim, and assignment-completion RPCs all serialize on the same owner advisory lock and re-check the stop state.
- Stop/resume changes are written to a private audit table.
- The control and audit tables have RLS enabled and no direct browser grants. Only service-role RPCs can read or change them.
- A stop prevents new work and prevents a claimed task-assignment job from committing its task change after the stop has been set. A transaction already holding the owner execution lock may finish before the stop request returns; the stop is effective once the owner receives the successful response.

## Validation still required
1. Confirm the stop button updates the persisted owner control.
2. Confirm report/workspace job inserts, saved-draft inserts, action requests, exact claims, general claims, and completion transitions are rejected while stopped.
3. Confirm another owner remains unaffected.
4. Confirm resume works only through the authenticated owner endpoint.
5. Confirm every stop/resume event appears in the audit table.
6. Test the in-flight race: stop and completion contend for the same owner lock; no task assignment commits after a successful stop response.

## Deployment boundary
This PR is code and migration preparation only. It does not apply the migration, deploy an Edge Function, merge to `main`, or change the live Supabase project. The repository's tracked migration history must be reconciled with existing live migrations before a clean-room replay can be certified.


## Automated checks
The pull-request validation workflow runs the frontend production build and Deno type-checks both `bot-action-request` and `bot-execution-control`. These checks validate source/build integrity; they do not replace database migration or runtime concurrency tests.
