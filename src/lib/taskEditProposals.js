// Approval-gated task edits (owner side).
// A bot proposes ONE change; Christina approves or rejects that exact
// proposal. Approval enqueues the apply job server-side — this UI never
// edits a task directly, and there is no delete/clear action here.
export const TASK_EDIT_FIELD_LABELS = {
  status: 'Status',
  assigned_to: 'Assigned to',
  due_date: 'Due date',
};

export function describeProposal(proposal, taskTitle) {
  const label = TASK_EDIT_FIELD_LABELS[proposal?.field_name] ?? proposal?.field_name ?? 'Field';
  const from = proposal?.current_value ?? '(empty)';
  const to = proposal?.proposed_value ?? '';
  const title = taskTitle || 'a task';
  return `${proposal?.proposed_by_bot ?? 'A bot'} proposes: ${label} ${from} → ${to} on “${title}”`;
}

export function isPendingProposal(proposal) {
  return proposal?.status === 'pending';
}
