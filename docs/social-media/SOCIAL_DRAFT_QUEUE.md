# Social Media Bot — Draft Queue & Weekly Schedule (Phase 1)

Started Dec 25, 2026, on Christina's "Start Social Media Bot."

## Already built before this slice
- Engagement calculator (#185), social account registry (#186), and wiring
  (#187) are merged. Companies can register accounts the bot may draft for.
- The registry stores no passwords/tokens and forces `not_connected`,
  `draft_only=true`, `publishing_enabled=false`,
  `owner_approval_required=true`.

## This slice
- `src/lib/socialDrafts.js` — draft validation, exact-version approval,
  weekly grouping. Facebook drafts capped at 1,024 characters (Christina's
  Page rule). Reels/videos must declare AI content so the AI label is set
  when posting. Email drafts are rejected: the Social Media Bot cannot
  write emails; it may read email and report to the owner in a separate
  read-only slice (Maily keeps email drafting).
- `src/components/SocialDraftQueue.jsx` — weekly queue UI. Approved means
  the exact text/account/time is ready for the owner to post herself.
  Editing an approved draft sends it back for review. Nothing publishes.
- `src/test/socialDrafts.test.js` — hard-limit tests.

## Still blocked before anything goes live
1. `social_accounts` migration (`20261220010000`) is **not applied live**.
   It also predates company isolation: it is owner-only with no
   `company_id`. Before Christina approves exact SQL, it must be updated to
   the Slice 2 company model (company_id + membership RLS + stamp trigger),
   and the migration-ledger reconciliation (#208) must be settled so a
   merge cannot trigger an unexpected apply.
2. No platform connections exist. Real connections are Phase 2: official
   OAuth per platform, server-side token storage, verified permissions,
   free-first cost check, each separately approved.
3. Boss verification for Social Media Bot jobs, and a `social_post_drafts`
   table with company RLS, are the next slices after the registry table.

## Owner rules (Christina, Dec 20, 2026)
- Companies can add their social accounts; the bot oversees accounts,
  posting plans, and weekly schedules.
- Everything is approved by the owner before it is posted. No exceptions,
  no blanket approval.
- The bot cannot write emails. It may read email and report to the owner.
- No autonomous comments, DMs, moderation, ads, or spend.
