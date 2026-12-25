# Social Media Section — Finished Draft (Phase 1)

Started Dec 25, 2026, on Christina's "Start Social Media Bot," then
"Finish building Social Media section on BCC."

## The section
The **Social Media** tab now opens one finished section
(`src/components/SocialMediaSection.jsx`) with five views:

- **Overview** — account/draft/approval/posted counts and the owner rules.
- **Accounts** — the merged registry (#186): each company adds its own
  accounts. No password/token fields; every account is `not_connected`,
  draft-only, owner-approval-required.
- **Drafts & Schedule** — draft composer (company, platform, exact account,
  kind, exact text with character count, media note, AI-content answer for
  reels/videos, planned date/time + timezone) plus the weekly queue.
  Drafts move draft → pending approval → approved/rejected. Approval binds
  to the exact version; editing approved text/account/media/time sends it
  back for approval. Approved means copy the exact text and post it
  yourself; "I posted this myself" only records that. Nothing publishes.
- **Calculator** — the merged engagement calculator (#185).
- **Analytics** — the merged analytics dashboard (#187 wiring).

Accounts and drafts currently save in the signed-in browser only
(localStorage, keyed by user), plainly labeled in the UI, until Christina
approves the exact database SQL below. They do not sync between devices yet.

## Hard limits kept
- Companies add accounts; the bot oversees accounts, posting plans, and
  weekly schedules. Per-company folders/accounts stay separate.
- Everything is approved by the owner before posting. No blanket approval.
- Facebook drafts capped at 1,024 characters. Reels/videos declare AI
  content so the AI label is set when posting.
- The Social Media Bot cannot write emails. It may read email and report
  to the owner in a separate read-only slice (Maily keeps email drafting).
- No platform connection, publishing, platform scheduling, comments, DMs,
  moderation, ads, or spend. `canBotPublish()` is always false.
- Manager approval rule: deletes need explicit owner permission for the
  exact item; this section offers reject/edit, not bulk delete.

## Database draft (not live)
`supabase/audits/social_media_section_draft.sql` — deliberately outside
`supabase/migrations/` so merging this PR cannot apply it. It creates/
updates `social_accounts` with `company_id` + Slice 2 membership RLS and
adds `social_post_drafts` (exact-version approval fields, Facebook cap,
publishing disabled in schema), stamp triggers, and a verify select
(expected 8 policies / 2 stamp triggers).

Before it runs, each separately approved:
1. Settle the migration ledger (#208) so nothing applies unexpectedly.
2. Christina approves that exact SQL file by name and runs it in
   **BCC Supabase → SQL Editor** (not Wellness, not Edge Functions).
3. Wire the section to Supabase reads/writes + Boss verification for
   Social Media Bot jobs, then proof: draft → approve → edit voids
   approval → unapproved draft cannot be marked posted.
4. Platform connections are Phase 2: official OAuth per platform,
   server-side tokens, free-first, each separately approved. Publishing
   stays off until a controlled test post is approved and verified.
