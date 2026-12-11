export function buildProposalDecisionUpdate(proposal, decision, ownerId) {
  if (!proposal?.id || !ownerId || proposal.user_id !== ownerId || proposal.status !== "pending") return null;
  if (decision !== "approved" && decision !== "rejected") return null;

  return {
    status: decision,
    decided_by: ownerId,
    decided_at: new Date().toISOString(),
    decision_reason: decision === "approved"
      ? "Approved by owner in Business Command Center."
      : "Rejected by owner in Business Command Center.",
  };
}

export function canExecuteApprovedProposal(proposal, ownerId) {
  return Boolean(
    proposal?.id &&
    ownerId &&
    proposal.user_id === ownerId &&
    proposal.status === "approved" &&
    proposal.action_type === "assign_task" &&
    proposal.job_id &&
    proposal.target_task_id
  );
}
