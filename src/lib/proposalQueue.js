// Owner proposal queue (clean rebuild of #114, gap-only).
// Bots propose; nothing executes until an admin/owner approves that exact
// proposal. Pure helpers only — decisions go through the live
// decide_bot_proposal RPC. Row fields are the live bot_proposals columns
// (requesting_bot/title/explanation, verified Dec 27, 2026). No deletes.
import { can } from './rbac.js';

export const PROPOSAL_STATUSES = Object.freeze([
  'pending', 'approved', 'rejected', 'cancelled', 'expired', 'executed', 'failed',
]);

export function isPendingProposalRow(proposal) {
  return proposal?.status === 'pending';
}

export function isExpiredProposal(proposal, now = new Date()) {
  if (!isPendingProposalRow(proposal) || !proposal?.expires_at) return false;
  const expiry = new Date(proposal.expires_at);
  return !Number.isNaN(expiry.getTime()) && expiry <= now;
}

// Only admin/owner may decide (RBAC approvals.decide). Manager may review,
// bots may never decide. Expired proposals cannot be approved.
export function canDecideProposal(role, proposal, now = new Date()) {
  return can(role, 'approvals.decide')
    && isPendingProposalRow(proposal)
    && !isExpiredProposal(proposal, now);
}

export function describeBotProposal(proposal) {
  const bot = proposal?.requesting_bot ?? 'A bot';
  const action = proposal?.action_type ?? 'an action';
  const summary = proposal?.title ?? '';
  return summary ? `${bot} proposes ${action}: ${summary}` : `${bot} proposes ${action}`;
}

// Pending first, oldest first (fair queue); decided rows keep input order after.
export function sortProposalQueue(proposals = []) {
  return [...proposals].sort((a, b) => {
    const pendingDelta = Number(isPendingProposalRow(b)) - Number(isPendingProposalRow(a));
    if (pendingDelta !== 0) return pendingDelta;
    if (!isPendingProposalRow(a)) return 0;
    return String(a?.created_at ?? '').localeCompare(String(b?.created_at ?? ''));
  });
}

export function pendingProposalCount(proposals = [], now = new Date()) {
  return proposals.filter((p) => isPendingProposalRow(p) && !isExpiredProposal(p, now)).length;
}
