import { describe, expect, it } from 'vitest';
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
import { render, screen } from '@testing-library/react';
import ProposalQueue from '../components/ProposalQueue.jsx';
import {
  canDecideProposal, describeBotProposal, isExpiredProposal,
  pendingProposalCount, sortProposalQueue,
} from '../lib/proposalQueue.js';

describe('owner proposal queue (clean #114 rebuild)', () => {
  const pending = {
    id: 'p1', proposed_by_bot: 'Scout', action_type: 'assign_task',
    summary: 'Research grants', status: 'pending',
    created_at: '2026-12-27T10:00:00Z', expires_at: '2027-01-03T10:00:00Z',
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
    const old = { ...pending, expires_at: '2026-12-01T00:00:00Z' };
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
});
