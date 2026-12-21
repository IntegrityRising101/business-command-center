import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { describeProposal } from '../lib/taskEditProposals';

// Owner approval queue for bot-proposed task edits. Bots propose only;
// nothing applies until Christina approves that exact change here.
// Approval enqueues the apply job (Boss verifies after). No deletes.
export default function TaskEditProposals({ tasks = [] }) {
  const [proposals, setProposals] = useState([]);
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase
      .from('bot_task_edit_proposals')
      .select('id,task_id,proposed_by_bot,field_name,current_value,proposed_value,reason,status,created_at')
      .eq('status', 'pending')
      .order('created_at', { ascending: true });
    if (error) {
      // Table arrives with the approval-gated task-edit migration; until
      // Christina approves/applies it, stay quiet instead of erroring.
      setProposals([]);
      return;
    }
    setProposals(data ?? []);
  }, []);

  useEffect(() => { load(); }, [load]);

  const decide = async (proposal, approve) => {
    if (!supabase) return;
    setBusyId(proposal.id);
    const { error } = await supabase.rpc(
      approve ? 'approve_task_edit_proposal' : 'reject_task_edit_proposal',
      { p_proposal_id: proposal.id },
    );
    setBusyId(null);
    if (error) {
      setNotice(`Could not save your decision: ${error.message}`);
      return;
    }
    setNotice(approve
      ? 'Approved exact change — apply job queued; Boss will verify.'
      : 'Proposal rejected — nothing changed.');
    load();
  };

  const titleFor = (id) => tasks.find((t) => t.id === id)?.title;

  return (
    <section className="owner-office-panel" aria-label="Bot task-edit proposals">
      <div className="owner-office-heading">
        <div>
          <p className="bot-kicker">OWNER APPROVAL QUEUE</p>
          <h3>✏️ Bot task-edit proposals</h3>
        </div>
        <span className="owner-office-status">{proposals.length} pending</span>
      </div>
      <p>
        Bots may propose one change at a time — status, assignee, or due date.
        Nothing applies until you approve that exact change. Bots never
        delete tasks or clear a field.
      </p>
      {notice && <p className="owner-office-notice" role="status">{notice}</p>}
      {proposals.map((p) => (
        <div className="owner-office-list-row" key={p.id}>
          <span>
            <b>{describeProposal(p, titleFor(p.task_id))}</b>
            <small>{p.reason}</small>
          </span>
          <span>
            <button className="gold" disabled={busyId === p.id} onClick={() => decide(p, true)}>
              Approve exact change
            </button>{' '}
            <button disabled={busyId === p.id} onClick={() => decide(p, false)}>
              Reject
            </button>
          </span>
        </div>
      ))}
      {!proposals.length && <p className="muted">No bot task-edit proposals waiting for your decision.</p>}
    </section>
  );
}
