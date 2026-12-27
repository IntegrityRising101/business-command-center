# Business Command Center — Role-Based Access Control (RBAC)

Draft built Dec. 25, 2026 from Build Secretary's RBAC specification.
**Nothing in this draft is live.** Merging it changes no database, no
policy, and no bot behavior; each enforcement slice below needs
Christina's explicit approval naming that step.

## Where RBAC already stands (do not rebuild)

- `public.company_members.role` already exists with
  `owner / admin / member / viewer` (Slice 1b, Dec. 22, 2026).
- Slice 2 company RLS is live (Dec. 25, 2026 verify:
  41 policies / 0 unexpected / 0 public-anon / 0 RLS-disabled /
  16 stamp triggers): viewer reads, member inserts/updates,
  admin/owner deletes, reads audit tables, and decides bot proposals.
- Bot hard limits already exist in the bot registry/templates:
  no bot may publish, spend, change security, or deploy without
  owner approval, and Boss verifies completed work.

So this draft adds the missing pieces instead of duplicating those:
the **manager** tier, one shared **permission matrix** in code
(`src/lib/rbac.js`), and the plan for member management and UI gating.

## The matrix

Human roles, highest to lowest: **Owner > Admin > Manager > Member >
Viewer**. Each tier keeps every permission below it. **Bot** is an
actor type, not a company role: bots never sign in as members.

| Area | Viewer | Member | Manager | Admin | Owner | Bot |
| --- | --- | --- | --- | --- | --- | --- |
| Tasks | read | create, update own/assigned | assign, review, update any | delete | all | read assigned, execute pre-approved |
| Documents | read | create, update own, upload to assigned folders | organize, update any | delete | all | read assigned, organize approved moves |
| Bots | view | propose | trigger approved workflows, review logs | configure | all | execute pre-approved, log result |
| Approvals | — | — | review/recommend | decide | decide | never |
| Audit | — | — | — | read | read | log own result only |
| Members | — | — | view | invite, change role (not owner) | remove, transfer company | never |
| Settings | — | — | view | manage | manage + security + billing | never |
| Publish / spend | — | — | — | — | final approval | never |

Rules baked into `src/lib/rbac.js`:

- **Fail closed.** Unknown role or unknown action is denied for
  everyone, including owner. New powers are added deliberately.
- **Bots cannot delete without permission.** A bot delete needs both
  explicit delete permission and owner approval for that exact item
  (Christina's rule, Dec. 25, 2026).
- **Bots can never** decide approvals, approve publishing or spending,
  change security/billing/membership/settings, or configure bots —
  approval flags do not lift this.
- The matrix minimums line up with live Slice 2 RLS: read = viewer,
  write = member, delete/audit/decide = admin. Manager sits between
  member and admin, so adding it widens nothing that Slice 2 locked.

## Draft pieces in this PR

1. `src/lib/rbac.js` — the matrix above as code: `can(role, action,
   context)`, `hasAtLeastRole`, `permissionsFor`,
   `minimumHumanRoleFor`, `explainDenial`. Pure functions, no I/O.
2. `src/test/rbac.test.js` — matrix, ladder, bot limits, and
   fail-closed tests.
3. `supabase/audits/rbac_manager_role_draft.sql` — **not run, and not
   in `supabase/migrations/`**, so merging this PR cannot apply it.
   It adds `'manager'` to the role check and teaches
   `is_company_member()` the manager tier. It also fixes a fail-open
   flaw in the current function: the `case` ends in `else true`, so
   an unknown minimum role passes any member; the draft ends in
   `else false` with explicit viewer/manager cases.

## Enforcement slices still to build (each separately approved)

1. **Manager role live** — Christina approves the draft SQL by name,
   runs it in **BCC Supabase → SQL Editor**, pastes the verify rows.
2. **UI gating** — hide/disable delete, decide, settings, and member
   controls by role using `can()`. Cosmetic only; RLS stays the lock.
   Needs the app to load the signed-in user's company role (today it
   does not read `company_members`).
3. **Member management** — invite / change-role / remove RPCs.
   Writes to `companies`/`company_members` are service_role-only
   today. Guardrails: only owner removes members or grants owner;
   admin cannot grant owner or demote an owner; last owner cannot be
   demoted or removed; every change audit-logged.
4. **Bot enforcement** — worker checks the acting bot's registry
   limits against this matrix before executing, including the
   delete-permission rule; Boss verification records the check.
5. **Denial proof** — extend the Pillar 1 two-company denial matrix
   with role denials (viewer write, member delete, manager decide,
   admin billing, bot publish/delete-without-permission) using test
   accounts, before any second company or non-owner member is invited.

## Boundaries that do not change

- No second company and no non-owner member until the denial proof
  passes and Christina approves inviting them.
- Owner approval stays required for publishing, spending, security
  changes, production deploys, and deletes by bots.
- Each company keeps its own members, roles, folders, and bots;
  a role in one company grants nothing in another.
