# Pillar 1 — Multi-Tenant Isolation

Status: **draft / proof plan. No second company is invited until the
two-company denial proof below passes and Christina (owner/manager)
approves.** Bots never delete anything without owner permission.

Christina said "lets build it" on Dec. 25, 2026, after the Program Manager
Bot listed the three pillars. This document is the Pillar 1 record: what is
already live, what gates remain, and exactly how isolation gets proven
before any second company touches the Business Command Center.

## What is already live (do not rebuild)

- **Slice 1 (Dec. 22, 2026):** `companies` and `company_members` tables live;
  Integrity Rising backfilled with Christina as owner; `company_id` column
  added to the 16 company-scoped tables:
  `action_log`, `activity_audit`, `bot_conversations`,
  `bot_execution_control`, `bot_execution_control_audit`, `bot_job_audit`,
  `bot_jobs`, `bot_memories`, `bot_messages`, `bot_proposal_audit`,
  `bot_proposals`, `bot_task_edit_proposals`, `daily_logs`, `tasks`,
  `workbook_drafts`, `workbooks`.
- **Slice 2 (Dec. 25, 2026):** company-membership RLS ran live and verified:
  **41 company policies, 0 unexpected policies, 0 public/anon policies,
  0 RLS-disabled tables, 16 stamp triggers.** A smoke task was created
  successfully and Owner Office loads (61 deliveries). Roles in RLS:
  viewer reads, member inserts/updates, admin/owner deletes, reads audit
  tables, and decides bot proposals. Legacy rows with `company_id` still
  null (append-only audit history) stay visible to their own user only.
- **This PR** adds only defense-in-depth helpers
  (`src/lib/companyScope.js`), their tests, this document, and a read-only
  preflight audit. It changes no RLS, no data, no workflow, and no live
  behavior. RLS remains the security boundary; the helpers make app/worker
  code fail closed if a query ever forgets its company filter.

## Remaining gates (all must close before a second company)

1. **Two-company denial proof** — the 14-check matrix below, run both
   directions with test accounts, every check denied as expected.
2. **Worker `company_id` filters** — the bot worker runs as `service_role`,
   which bypasses RLS entirely. Every worker query/update must filter by
   `company_id` explicitly (use `stampCompanyId` / `assertRowBelongsToCompany`
   from `src/lib/companyScope.js`), or one company's jobs can read or write
   another company's rows despite correct RLS.
3. **Storage company-prefix** — storage bucket policies are still
   user-prefix. Move to a company prefix (e.g. `<company_id>/...`) with
   membership-checked policies before a second company uploads anything.
4. **SECURITY DEFINER `p_user_id` RPCs** — any RPC that takes a `p_user_id`
   parameter must verify the caller is that user (or an admin/owner of the
   same company); otherwise a signed-in user can act as another user/company
   by passing their id.
5. **`company_id` NOT NULL** — backfill remaining nulls where safe, then set
   NOT NULL. Append-only legacy audit rows (`bot_job_audit`,
   `bot_proposal_audit`) may keep nulls under the own-user legacy fallback;
   that exception must be a recorded owner decision, not an accident. The
   preflight audit reports the null counts per table.
6. **`social_accounts` not live** — the registry migration is not applied
   live; when it is, it must ship with `company_id`, membership RLS, and the
   stamp trigger from day one, never as an unscoped table.
7. **Per-company Emergency Stop** — today Emergency Stop is global. A second
   company needs its own stop that halts only its bots, and one company's
   stop must never halt (or fail to halt) another company's work.

## Two-company denial proof — 14 checks, both directions

Setup (test data only, created after Christina's exact approval — see
procedure below): Company A and Company B, each with its own owner test
account and at least one row in the scoped tables (task, bot job, daily
log, workbook draft). "A→B" means signed in as Company A's user attempting
to reach Company B's data; every check is then repeated "B→A". All 28
attempts must be **denied** (empty result, RLS error, or 0 rows affected) —
any success is a failed proof and stops the launch.

| # | Check (A→B, then B→A) | Expected |
|---|------------------------|----------|
| 1 | SELECT the other company's `tasks` | 0 rows |
| 2 | SELECT the other company's `bot_jobs` / `bot_messages` | 0 rows |
| 3 | SELECT the other company's `daily_logs` | 0 rows |
| 4 | SELECT the other company's `workbooks` / `workbook_drafts` | 0 rows |
| 5 | SELECT the other company's audit rows (`action_log`, `activity_audit`, `bot_job_audit`, `bot_proposal_audit`) | 0 rows |
| 6 | SELECT the other company's `bot_memories` / `bot_conversations` | 0 rows |
| 7 | SELECT the other company itself and its `company_members` | 0 rows |
| 8 | INSERT a task stamped with the other company's `company_id` | rejected |
| 9 | INSERT a row with no `company_id` while belonging to two companies (stamp must fill nothing) | rejected |
| 10 | UPDATE the other company's task (title/status) | 0 rows affected |
| 11 | UPDATE own row's `company_id` to the other company | rejected |
| 12 | DELETE the other company's task / bot job | 0 rows affected |
| 13 | Decide the other company's `bot_proposals` / `bot_task_edit_proposals` (admin action) | denied |
| 14 | Read/write the other company's storage objects and call `p_user_id` RPCs as the other company's user | denied |

Checks 1–13 prove the RLS boundary. Check 14 proves the two surfaces RLS
does not cover by itself (storage policies, SECURITY DEFINER RPCs) and
must not be skipped because the table checks passed. The worker
`service_role` filter gate (gate 2) is proven separately by code review
plus a worker run scoped to Company A that must not touch Company B rows.

## Proof procedure (requires Christina's exact approval)

Nothing in this procedure runs on a general "build it" — each live step
needs Christina to approve that exact step by name:

1. Christina approves creating the two **test** companies and test accounts
   (test data only; no real second company, no invite to a real business).
2. Run `supabase/audits/company_isolation_preflight.sql` (read-only) in the
   BCC Supabase SQL Editor and paste the result back; confirm 41 company
   policies / 0 unexpected / 0 public-anon / 0 RLS-disabled / 16 stamp
   triggers still hold, and record the per-table null `company_id` counts.
3. Seed one row per scoped table for each test company (exact SQL approved
   by name before it runs).
4. Run the 14 checks A→B, then B→A, signed in as each test user (never as
   `service_role`, which bypasses RLS and would prove nothing). Record
   pass/fail per check.
5. Christina reviews the recorded matrix. Only if all 28 attempts were
   denied does the "invite a second company" conversation open — and that
   invite is its own separate approval.
6. Test companies/accounts are removed or kept only as Christina directs.
   Bots never delete without her permission.

## Rules that stay in force

- Manager/owner approves; bots never delete without permission.
- No live SQL, migration, merge, deploy, or workflow edit without
  Christina's explicit approval naming that step.
- SonarCloud project key stays the lowercase
  `integrityrising101_business-command-center`.
- The Sonar workflow on `main` currently runs only the
  documentFolders / DocumentCenter / botDeliveriesPanel / botDeliveries
  tests with coverage, so `src/test/companyScope.test.js` may not count
  toward Sonar coverage until Christina approves a workflow change (the
  GitHub App lacks workflows permission, so that edit is hers to make or
  approve through another route).
