# Pillar 2 — Plug-and-Play Compliance & Onboarding Wizard

Status: **draft / preview only.** Christina approved building this on
2026-12-25 ("lets build it"). Nothing here merges, deploys, runs live SQL,
creates accounts or companies, or sends anything without her separate,
explicit approval naming that step.

## What this slice is

A new **Onboarding** tab with an accessible multi-step wizard that builds a
*draft* setup summary for a new company in local state only:

1. **Admin account** — first owner/admin, email-code sign-in first. No phone
   or passkey is assumed, and passwords/codes are never typed into the wizard
   or shared in chat (the lib rejects secret-shaped fields).
2. **Company profile** — name, type, description, and needs, so setup fits
   this company instead of copying another one.
3. **Team & roles** — viewer / member / admin / owner. Only the owner
   approves or deletes; admins manage setup but publishing, spending,
   security changes, and deletes still need owner approval.
4. **Sign-in security (MFA)** — email code is always the base route;
   authenticator app or passkey are optional extras, never required, and no
   SMS/phone-only policy is offered.
5. **Company folders** — a folder map built from the company's type + needs.
6. **Bot templates** — core templates (Boss, Tasky, Maily, Scout, Social,
   Security, Cheer, Secretary) all start **disabled/draft**. No bot
   publishes, spends, changes security, or deletes without owner approval.
7. **Security baseline** — checklist that must be fully acknowledged.
8. **Review & approval gate** — draft summary with the gate stated plainly.
   There is deliberately no "Create company" button in this preview.

Files:

- `src/lib/onboardingWizard.js` — pure logic (steps, roles, MFA policies,
  per-company folder builder, bot templates, baseline, validation,
  progress, summary). No secrets, no I/O.
- `src/components/OnboardingWizard.jsx` — accessible preview UI
  (`type="button"` everywhere, labelled fields, fieldset/legend groups,
  `aria-current="step"`, progressbar role). Local state only; no fetch, no
  Supabase. Banner: "Preview — nothing is created or saved."
- `src/test/onboardingWizard.test.js` — unit tests for the lib.
- `src/App.jsx` — minimal wiring: import, `'Onboarding'` in the nav tabs
  array, and one render line.

## Per-company folder rule (Christina, 2026-12-25)

Integrity Rising's folders are hers. Every other company gets its **own**
folders, adjusted to its type and needs — never a copy of Integrity Rising's
structure. The folder builder therefore keys off company type
(wellness/coaching, professional services, retail/products, creator/content,
nonprofit/community, trades/home services, other) plus needs (client
records, sells products, team-shared, events, regulated documents, marketing
content), and roots every path at that company's own name. Tests assert no
generated path contains Integrity Rising areas.

## Why it stays preview for now

Slice 2 company row-level security is live (41 policies verified
2026-12-25), but **no second company goes live until the two-company denial
proof passes** — proof that company A cannot read or write company B's rows —
**and** the owner approves the exact setup. Until then the wizard says, in
the UI and in every summary object, that setup is draft/preview and nothing
is created or saved.

## Owner-approval rules baked in

- Owner/manager approves everything.
- No bot deletes without permission; bots start disabled/draft.
- No publish, spend, or security change without owner approval.
- Email-code sign-in first; never assume phone/passkey; never ask for
  passwords or codes in chat.

## Honest caveats

- **Sonar coverage:** the Sonar workflow currently runs only the
  documentFolders / DocumentCenter / botDeliveriesPanel / botDeliveries
  tests for coverage, so `src/test/onboardingWizard.test.js` may not count
  toward Sonar coverage until the workflow's test list is updated. This PR
  deliberately does **not** edit any workflow, and the lowercase SonarCloud
  key (`integrityrising101_business-command-center`) is untouched.
- **Merge-order conflict:** this PR touches the `App.jsx` nav tabs line,
  which the Pillar 3 PR also touches. Whichever merges second will need a
  small conflict resolution on that line (keep both tabs).
- No persistence: refreshing the page discards the draft, by design.

## Next slices (each needs Christina's approval)

1. Two-company denial proof, then owner-approved live company creation
   behind the same wizard summary.
2. Persisting an approved draft (company + memberships + folder rows).
3. Email-code invite flow for team members.
4. Adding the onboarding tests to the Sonar workflow's coverage list
   (workflow edit — separate approval).
