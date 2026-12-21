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
