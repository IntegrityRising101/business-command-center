import { describe, expect, it } from 'vitest';
import {
  CORE_BOT_TEMPLATES,
  CORE_TEMPLATE_IDS,
  getCoreBotTemplate,
  instantiateCoreBotTemplates,
  validateCoreBotTemplates,
} from '../lib/botTemplates.js';

describe('core bot templates', () => {
  it('catalogs exactly the eight core bots from the plan', () => {
    expect(CORE_TEMPLATE_IDS).toEqual([
      'boss', 'tasky', 'secretary', 'doc',
      'security-monitor', 'maily', 'scout', 'cheer',
    ]);
    for (const t of CORE_BOT_TEMPLATES) {
      expect(t.job.length).toBeGreaterThan(10);
      expect(t.mayLookAt.length).toBeGreaterThan(0);
      expect(t.limits.length).toBeGreaterThan(0);
    }
  });

  it('every template maps to a proven registry bot with allowlisted actions only', () => {
    expect(validateCoreBotTemplates()).toEqual([]);
    // Boss verification actions are checks, never assignable template work.
    expect(getCoreBotTemplate('boss').actionTypes).toEqual([]);
    expect(getCoreBotTemplate('maily').limits.join(' ')).toMatch(/cannot send/i);
    expect(getCoreBotTemplate('cheer').limits.join(' ')).toMatch(/never posts/i);
  });

  it('instantiates the full core team as disabled drafts needing proof', () => {
    const team = instantiateCoreBotTemplates('acme-co');
    expect(team).toHaveLength(8);
    for (const bot of team) {
      expect(bot.companyId).toBe('acme-co');
      expect(bot.enabled).toBe(false);
      expect(bot.status).toBe('draft');
      expect(bot.proof).toEqual({ required: true, bossVerified: false });
      expect(bot.ownerApprovalRequired).toBe(true);
      expect(bot.safetyRules.join(' ')).toMatch(/without owner approval/i);
    }
  });

  it('rename changes display name only, never registry bot or limits', () => {
    const [bot] = instantiateCoreBotTemplates('acme-co', [
      { id: 'maily', displayName: 'Postie', registryBotName: 'Boss Bot', limits: [] },
    ]);
    expect(bot.displayName).toBe('Postie');
    expect(bot.registryBotName).toBe('Maily');
    expect(bot.limits.length).toBeGreaterThan(0);
  });

  it('rejects unknown, duplicate, and empty selections', () => {
    expect(() => instantiateCoreBotTemplates('acme-co', ['nope'])).toThrow(/unknown/);
    expect(() => instantiateCoreBotTemplates('acme-co', ['doc', 'doc'])).toThrow(/duplicate/);
    expect(() => instantiateCoreBotTemplates('acme-co', [])).toThrow(/at least one/);
    expect(() => instantiateCoreBotTemplates('')).toThrow(/companyId/);
  });
});
