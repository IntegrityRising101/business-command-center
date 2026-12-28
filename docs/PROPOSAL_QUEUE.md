# Owner proposal queue — clean rebuild of #114

Status: draft. Nothing live. #114 stays open until Christina approves
closing it after this replacement is reviewed.

## What already existed (not rebuilt)

- `bot_proposals` / `bot_proposal_audit` foundation + submission RPC
  (live ledger 20261207055951 / 20261207060238, baseline stubs in repo).
- Cancel/expire audit (#203, merged Dec 27, 2026).
- Approval-gated task edits (#191, proven) — separate queue, unchanged.
- Proven Boss `assign_task` flow — unchanged by this draft. Routing
  assignment through proposals is a behavior change Christina must
  approve explicitly before any execution wiring.

## What this draft adds (gap-only)

- `src/lib/proposalQueue.js` — pure helpers; decide = RBAC
  `approvals.decide` (admin/owner), manager reviews, bots never decide,
  expired proposals cannot be approved.
- `src/components/ProposalQueue.jsx` — Owner Office queue panel.
  Decisions call `decide_bot_proposal`; until the draft SQL is approved
  and applied, the panel is read-only/empty and nothing executes.
- `supabase/audits/proposal_queue_company_gap_draft.sql` — DRAFT ONLY,
  outside migrations so merging cannot apply it. Adds `company_id`
  (Slice 2), membership select RLS, and the admin/owner decide RPC.
  No delete path; audit trigger from #203 records decisions.
- Tests in `src/test/taskEditProposals.test.js` (already in the Sonar
  workflow test list, so coverage counts without a workflow edit).

## Separate approvals still needed

1. Merge this draft PR.
2. Run the draft SQL by exact name in **BCC Supabase → SQL Editor**.
3. Execution wiring (worker picks up approved proposals, Emergency
   Stop refusal proof) — not in this draft.
4. Two-company denial proof for proposals.
5. Close #114.
