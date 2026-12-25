import { describe, expect, it } from 'vitest';
import {
  BOT_DELIVERIES_FOLDER,
  approvalGatePassed,
  filterDeliveries,
  groupDeliveriesByBot,
  isBossVerifiedDelivery,
} from '../lib/botDeliveries';

const delivery = (overrides = {}) => ({
  id: 'job-1',
  bot_name: 'Scout',
  title: 'Research Resilience & Overcoming Adversity',
  status: 'completed',
  action_type: 'scout_web_research',
  result: '10 cited findings. Nothing published.',
  approval_required: false,
  approval_status: 'not_required',
  verified_by: 'Boss Bot',
  completed_at: '2026-12-20T22:23:00Z',
  created_at: '2026-12-20T22:21:00Z',
  ...overrides,
});

describe('Bot Deliveries folder', () => {
  it('lives under the Owner', () => {
    expect(BOT_DELIVERIES_FOLDER).toBe('Owner/Bot Deliveries');
  });

  it('accepts a completed, approval-gate-passed, Boss-verified delivery', () => {
    expect(isBossVerifiedDelivery(delivery())).toBe(true);
    expect(isBossVerifiedDelivery(delivery({
      approval_required: true,
      approval_status: 'approved',
    }))).toBe(true);
  });

  it('rejects unfinished, unverified, and unapproved work', () => {
    expect(isBossVerifiedDelivery(delivery({ status: 'queued' }))).toBe(false);
    expect(isBossVerifiedDelivery(delivery({ status: 'failed' }))).toBe(false);
    expect(isBossVerifiedDelivery(delivery({ verified_by: null }))).toBe(false);
    expect(isBossVerifiedDelivery(delivery({
      approval_required: true,
      approval_status: 'pending',
    }))).toBe(false);
    expect(approvalGatePassed(delivery({
      approval_required: true,
      approval_status: 'rejected',
    }))).toBe(false);
  });

  it('excludes Boss verification jobs — checks are not deliveries', () => {
    expect(isBossVerifiedDelivery(delivery({
      bot_name: 'Boss Bot',
      action_type: 'boss_verify_scout_research',
    }))).toBe(false);
    expect(isBossVerifiedDelivery(delivery({
      action_type: 'boss_verify_scout_research',
    }))).toBe(false);
  });

  it('groups only deliveries by bot, newest first', () => {
    const groups = groupDeliveriesByBot([
      delivery({ id: 'a', completed_at: '2026-12-20T20:00:00Z' }),
      delivery({ id: 'b', bot_name: 'Deadline Bot', action_type: 'deadline_scan' }),
      delivery({ id: 'c', status: 'queued' }),
      delivery({ id: 'd', completed_at: '2026-12-20T23:00:00Z' }),
    ]);
    expect(groups.map((g) => g.bot)).toEqual(['Deadline Bot', 'Scout']);
    expect(groups[1].deliveries.map((j) => j.id)).toEqual(['d', 'a']);
    expect(filterDeliveries([delivery({ verified_by: null })])).toEqual([]);
  });
});
