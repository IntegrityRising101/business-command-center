# Core Bot Templates — BCC for Any Company (Slice 1)

Christina's direction, Dec. 21, 2026: the Business Command Center should
work for any company, and different companies might need different bots.
Plan: every company gets the same safe core team, then picks industry-pack
bots, and can make its own custom bots.

This slice is the **core template catalog only** (`src/lib/botTemplates.js`).
It is plain data plus pure helpers. It enables nothing, writes nothing,
adds no table, and grants no access. Nothing here is live for a second
company.

## The core team (every company)

| Template | Proven bot it maps to | One clear job |
|---|---|---|
| Boss | Boss Bot | Oversees, assigns, verifies finished work |
| Tasky | Tasky | Approved tasks and deadlines |
| Secretary | Secretary Bot | Daily owner report |
| Doc | Doc Bot | Document organization + Bot Deliveries |
| Security Monitor | Security & Policy Monitor | Watches for risky/unapproved activity |
| Maily | Maily | Drafts email only; owner approves before anything sends |
| Scout | Scout | Research with cited sources |
| Cheer | Cheer Bot | Encouragement; never posts |

Each template records: job, what it may look at, the already-allowlisted
action types it may use, a default schedule, and hard limits. A company may
rename a bot (display name only) — the registry bot, action types, and
limits cannot be widened by an instance.

## Safety rules that never change

- No bot may publish, spend money, change security settings, or deploy
  without that company's owner approval.
- Boss verifies; Emergency Stop works per company.
- Every instance starts **disabled / draft** and must pass one harmless
  proof task, Boss-verified, before joining a company's team — the same
  proof rule as the current eleven bots.
- Templates are **not** company separation. A second company is not invited
  into the same Supabase project until companies/memberships +
  `company_id` RLS are built and proven with cross-company denial tests
  (see draft PR #193 audit/plan).

## Build order after this slice

1. ~~Bot template catalog (core)~~ — this slice, list only
2. Per-company on/off switches and rename for core bots
3. Industry packs (wellness, shop, trades, restaurant, nonprofit, creator)
   — Christina picks the first pack
4. Custom bot maker form — draft bots only
5. Proof-task + Boss verification for each new bot

Merging this draft, and draft PR #193, are separate decisions for Christina.
No merge, deploy, or live SQL is part of this slice.
