import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import {
  canDecideProposal, describeBotProposal, isExpiredProposal,
  pendingProposalCount, sortProposalQueue,
} from '../lib/proposalQueue';

// Owner proposal queue (clean rebuild of #114). Bots propose only; nothing
// executes until Christina approves that exact proposal. Decisions call
// the live decide_bot_proposal RPC (admin/owner, pending-only; approving
// records the decision, worker execution is a separate slice). Selects
// only live bot_proposals columns (verified Dec 27, 2026). No deletes.
export default function ProposalQueue({ role = 'owner', initialProposals = null }) {
  const [proposals, setProposals] = useState(initialProposals ?? []);
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    if (!supabase || initialProposals) return;
    const { data, error } = await supabase
      .from('bot_proposals')
      .select('id,requesting_bot,action_type,title,explanation,risk_level,target_task_id,status,created_at,company_id')
      .eq('status', 'pending')
      .order('created_at', { ascending: true });
    setProposals(error ? [] : (data ?? []));
  }, [initialProposals]);

  useEffect(() => { load(); }, [load]);

  const decide = async (proposal, approve) => {
    if (!supabase) return;
    setBusyId(proposal.id);
    const { error } = await supabase.rpc('decide_bot_proposal', {
      p_proposal_id: proposal.id,
      p_approve: approve,
    });
    setBusyId(null);
    if (error) {
      setNotice(`Decision not saved: ${error.message}`);
      return;
    }
    setNotice(approve
      ? 'Approved exact proposal — execution is queued for the worker; Boss will verify.'
      : 'Proposal rejected — nothing changed.');
    setProposals((rows) => rows.filter((row) => row.id !== proposal.id));
  };

  const queue = sortProposalQueue(proposals);
  return (
    <section className="owner-office-panel" aria-label="Bot proposal queue">
      <div className="owner-office-heading">
        <div>
          <p className="bot-kicker">OWNER APPROVAL QUEUE</p>
          <h3>🗳️ Bot proposals</h3>
        </div>
        <span className="owner-office-status">{pendingProposalCount(queue)} pending</span>
      </div>
      <p>
        Bots may propose work here. Nothing executes until you approve that
        exact proposal. Bots never approve, publish, spend, or delete.
      </p>
      {notice && <p className="owner-office-notice" role="status">{notice}</p>}
      {queue.map((p) => (
        <div className="owner-office-list-row" key={p.id}>
          <span>
            <b>{describeBotProposal(p)}</b>
            <small>{isExpiredProposal(p) ? 'Expired — cannot approve.' : (p.explanation ?? '')}</small>
          </span>
          <span>
            <button
              type="button"
              className="gold"
              disabled={busyId === p.id || !canDecideProposal(role, p)}
              onClick={() => decide(p, true)}
            >
              Approve exact proposal
            </button>{' '}
            <button
              type="button"
              disabled={busyId === p.id || !canDecideProposal(role, p)}
              onClick={() => decide(p, false)}
            >
              Reject
            </button>
          </span>
        </div>
      ))}
      {!queue.length && <p className="muted">No bot proposals waiting for your decision.</p>}
    </section>
  );
}
