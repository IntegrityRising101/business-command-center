# Social Account Registry — Phase 1 (draft-only)

Companies add their social media accounts so the Social Media Bot knows
where it may **draft** content. This is the first slice of
`SOCIAL_MEDIA_MANAGER_BOT_SPEC.md` Phase 1.

## What a company enters
Company name, platform (Facebook, Instagram, LinkedIn, TikTok, YouTube, X,
WordPress, Pinterest, Threads, Other), handle and/or public profile URL,
account type (page/profile/organization/channel/group).

## Hard limits
- **No passwords, tokens, cookies, or API keys** — not in this form, chat,
  GitHub, or the `social_accounts` table. Validation rejects those fields.
- Every account starts `not_connected`, `publishing_enabled=false`,
  `draft_only=true`, `owner_approval_required=true`. Database checks enforce
  the last three in Phase 1; the registry cannot enable publishing.
- The bot drafts per account; the owner approves exact text, media,
  destination account, and time. Editing an approved post returns it to
  review (per the bot spec).
- Real connections come in Phase 2 via official OAuth per platform,
  server-side token storage, verified permissions, free-first cost check.
- No autonomous comments, DMs, moderation, ads, or spend.

## Pieces
- `src/lib/socialAccounts.js` — validation + hard-limit normalization.
- `src/components/SocialAccountRegistry.jsx` — registry form/list UI
  (standalone; wire into App navigation in a follow-up so it does not
  collide with `feature/social-media-engagement-calculator`).
- `supabase/migrations/20261220010000_social_account_registry.sql` —
  `social_accounts` table + owner RLS. Draft only; apply live only with
  owner approval of exact SQL, in split steps.
- The engagement calculator can later read registered accounts to label
  metrics by company/platform; it needs no credentials either.

## Owner rules (Christina, Dec 20, 2026)
- The Social Media Bot ensures/oversees all registered accounts, posting,
  weekly schedules, and whatever comes up across them.
- Everything is approved by the owner before it is posted. No exceptions,
  no blanket approval.
- The bot cannot write emails. It may read email and report to the owner.
  (Email drafting/sending stays with Maily's separate approval flow.)
