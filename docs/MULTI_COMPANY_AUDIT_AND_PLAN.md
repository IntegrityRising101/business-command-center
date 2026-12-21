# BCC for any company — audit and plan (2026-12-21)

Goal (Christina): make Business Command Center usable for any company,
without breaking the proven eleven-bot team.

## Audit: what is single-company today

1. **Data model is single-owner, not multi-company.** Rows are scoped by
   `user_id` with owner RLS. There is no `company_id`/`organization_id`
   anywhere in `src/` or `supabase/migrations/`. One login = one implicit
   company. Two people from the same company cannot share a workspace,
   and one person cannot belong to two companies.
2. **Branding/copy is hardcoded.** "INTEGRITY RISING · OWNER BRIEFING"
   (BossBriefing), bot descriptions naming Christina (BotTeam), Maily
   draft introducing Integrity Rising, `integrity-bot-chat` function name,
   brand voice guide written for Integrity Rising only.
3. **Timezone is assumed America/Chicago** in schedule, Secretary,
   Scout caps, and deliveries. Correct for Christina; wrong default for
   a company elsewhere.
4. **Storage is owner-prefixed** (`Owner/Bot Deliveries`, private-documents
   under the owner id). No company prefix, no shared company folder.
5. **Worker/bots are owner-scoped.** Enqueue RPCs take `p_user_id`;
   daily schedule enqueues per owner; approval = the owner. No roles
   (admin/member/viewer), no per-company Emergency Stop.
6. **Social registry already anticipates companies** (company field,
   draft-only, no tokens) — good foundation, migration not applied live.
7. Existing specs already state the rule: tenant isolation must be
   database/server-side RLS + storage, never a client-side filter
   (`docs/BUSINESS_RULES_AND_BOT_PERMISSIONS_SPEC.md` §6).

## What must NOT happen

- Do not claim multi-company support from a name/logo change or a
  client-side company filter. That would risk one company seeing
  another's tasks, documents, and bot deliveries.
- Do not retrofit `company_id` onto live tables in one big migration.
  Proven bots, schedule, and task-edit all key off `user_id`.

## Smallest safe slice (this draft PR)

Company-profile config layer only:
- `src/lib/companyProfile.js` — name/owner label/timezone/tagline,
  defaults exactly to Integrity Rising / America/Chicago, optional
  `VITE_COMPANY_*` env override for a second deployment.
- Tests proving default = current behavior, another company parses,
  invalid values fall back safely.
- No database change, no RLS change, no worker change, no bot change.
  Nothing live changes; proven bots untouched.

This lets a second company run its own deployment with its own name
and timezone (separate Supabase project = real isolation today), while
true shared multi-tenancy is built properly.

## Later slices (each needs Christina's approval; order matters)

1. **Companies + memberships** tables (company, user, role
   owner/admin/member/viewer), RLS, backfill: Christina = owner of
   Integrity Rising company. Read-only UI showing current company.
2. **Add nullable `company_id`** to tasks/documents/bot_jobs/etc.,
   backfill from membership, dual-scope RLS (user OR company member),
   prove with two test accounts that cross-company reads fail.
3. **Worker + RPC scoping** by company (enqueue, schedule per company
   timezone, Emergency Stop per company, approval by role).
4. **Storage company prefix** + Bot Deliveries per company; migrate
   `Owner/` folder under the company prefix.
5. **Copy/branding sweep**: components read company profile; per-company
   brand voice guide; rename bot-chat function generically.
6. **Onboarding**: create company, invite members, per-company social
   accounts (registry already shaped for this), billing only if wanted.

Proof bar for slice 2 onward: two companies, two logins, automated
cross-tenant read/write denial tests, Boss verification still passing,
daily schedule still proven — before any real second company is invited.
