import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({ rpc: vi.fn(), order: vi.fn(), select: vi.fn() }));
vi.mock('../lib/supabase', () => ({
  supabase: {
    rpc: harness.rpc,
    from: () => ({ select: (cols) => { harness.select(cols); return { eq: () => ({ order: harness.order }) }; } }),
  },
}));
import { describeProposal, isPendingProposal } from '../lib/taskEditProposals.js';

describe('approval-gated task edit proposals (owner UI helpers)', () => {
  it('describes the exact change Christina is approving', () => {
    const text = describeProposal(
      { proposed_by_bot: 'Deadline Bot', field_name: 'due_date', current_value: null, proposed_value: '2026-12-31' },
      'Undated task',
    );
    expect(text).toContain('Deadline Bot proposes');
    expect(text).toContain('Due date (empty) → 2026-12-31');
    expect(text).toContain('Undated task');
  });

  it('only pending proposals await a decision', () => {
    expect(isPendingProposal({ status: 'pending' })).toBe(true);
    expect(isPendingProposal({ status: 'approved' })).toBe(false);
    expect(isPendingProposal({ status: 'rejected' })).toBe(false);
  });
});

import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ProposalQueue from '../components/ProposalQueue.jsx';
import {
  canDecideProposal, describeBotProposal, isExpiredProposal,
  pendingProposalCount, sortProposalQueue,
} from '../lib/proposalQueue.js';

describe('owner proposal queue (clean #114 rebuild)', () => {
  // Live bot_proposals row shape (verified Dec 27, 2026): requesting_bot,
  // title, explanation — there are no proposed_by_bot/summary/reason columns.
  const pending = {
    id: 'p1', requesting_bot: 'Scout', action_type: 'assign_task',
    title: 'Research grants', explanation: 'Scout found a grant deadline.',
    risk_level: 'low', target_task_id: 't1', status: 'pending',
    created_at: '2026-12-27T10:00:00Z', company_id: 'c1',
  };

  it('describes the exact proposal Christina is approving', () => {
    expect(describeBotProposal(pending)).toBe('Scout proposes assign_task: Research grants');
    expect(describeBotProposal({})).toBe('A bot proposes an action');
  });

  it('only admin/owner may decide; manager reviews, bot never decides', () => {
    expect(canDecideProposal('owner', pending)).toBe(true);
    expect(canDecideProposal('admin', pending)).toBe(true);
    expect(canDecideProposal('manager', pending)).toBe(false);
    expect(canDecideProposal('bot', pending)).toBe(false);
    expect(canDecideProposal('owner', { ...pending, status: 'approved' })).toBe(false);
  });

  it('expired pending proposals cannot be approved or counted', () => {
    const old = { ...pending, expires_at: '2026-12-01T00:00:00Z' }; // helper stays expiry-tolerant
    expect(isExpiredProposal(old, new Date('2026-12-27T00:00:00Z'))).toBe(true);
    expect(canDecideProposal('owner', old, new Date('2026-12-27T00:00:00Z'))).toBe(false);
    expect(pendingProposalCount([pending, old], new Date('2026-12-27T00:00:00Z'))).toBe(1);
  });

  it('sorts pending oldest first, decided after', () => {
    const rows = sortProposalQueue([
      { id: 'done', status: 'approved', created_at: '2026-12-01T00:00:00Z' },
      { id: 'new', status: 'pending', created_at: '2026-12-27T00:00:00Z' },
      { id: 'old', status: 'pending', created_at: '2026-12-26T00:00:00Z' },
    ]);
    expect(rows.map((r) => r.id)).toEqual(['old', 'new', 'done']);
  });

  it('renders the queue with approve/reject for the owner', () => {
    render(React.createElement(ProposalQueue, { role: 'owner', initialProposals: [pending] }));
    expect(screen.getByText(/Scout proposes assign_task/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve exact proposal' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeEnabled();
  });

  it('renders empty state and disables decisions for a manager', () => {
    render(React.createElement(ProposalQueue, { role: 'manager', initialProposals: [pending] }));
    expect(screen.getAllByRole('button', { name: 'Approve exact proposal' }).at(-1)).toBeDisabled();
  });

  beforeEach(() => {
    cleanup();
    harness.rpc.mockReset().mockResolvedValue({ error: null });
    harness.order.mockReset().mockResolvedValue({ data: [], error: null });
  });

  it('loads pending proposals from supabase when none are supplied', async () => {
    harness.order.mockResolvedValue({ data: [pending], error: null });
    render(React.createElement(ProposalQueue, { role: 'owner' }));
    expect(await screen.findByText(/Scout proposes assign_task: Research grants/)).toBeInTheDocument();
    expect(screen.getByText('Scout found a grant deadline.')).toBeInTheDocument();
    // Only live columns may be selected (no proposed_by_bot/summary/reason).
    expect(harness.select).toHaveBeenCalledWith(
      'id,requesting_bot,action_type,title,explanation,risk_level,target_task_id,status,created_at,company_id',
    );
  });

  it('shows empty queue when load errors', async () => {
    harness.order.mockResolvedValue({ data: null, error: { message: 'no rpc' } });
    render(React.createElement(ProposalQueue, { role: 'owner' }));
    expect(await screen.findByText('No bot proposals waiting for your decision.')).toBeInTheDocument();
  });

  it('approves exact proposal via RPC and removes it', async () => {
    render(React.createElement(ProposalQueue, { role: 'owner', initialProposals: [pending] }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Approve exact proposal' }).at(-1));
    expect(await screen.findByText(/Approved exact proposal/)).toBeInTheDocument();
    expect(harness.rpc).toHaveBeenCalledWith('decide_bot_proposal', { p_proposal_id: 'p1', p_approve: true });
    await waitFor(() => expect(screen.queryByText(/Scout proposes/)).not.toBeInTheDocument());
  });

  it('rejects via RPC and reports decision errors', async () => {
    render(React.createElement(ProposalQueue, { role: 'owner', initialProposals: [pending] }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Reject' }).at(-1));
    expect(await screen.findByText(/Proposal rejected/)).toBeInTheDocument();
    expect(harness.rpc).toHaveBeenCalledWith('decide_bot_proposal', { p_proposal_id: 'p1', p_approve: false });

    harness.rpc.mockResolvedValue({ error: { message: 'denied' } });
    render(React.createElement(ProposalQueue, { role: 'owner', initialProposals: [{ ...pending, id: 'p2' }] }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Approve exact proposal' }).at(-1));
    expect(await screen.findByText('Decision not saved: denied')).toBeInTheDocument();
  });
});
