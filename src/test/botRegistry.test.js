import { describe, expect, it } from 'vitest';
import {
  BOT_NAMES,
  BOT_REGISTRY,
  REGISTERED_ACTION_TYPES,
  getBot,
  isExecutionAllowed,
  isRegisteredBot,
} from '../lib/botRegistry.js';

describe('canonical bot registry', () => {
  it('contains twelve unique bots: Boss plus eleven proven specialists', () => {
    expect(BOT_NAMES).toHaveLength(12);
    expect(new Set(BOT_NAMES).size).toBe(12);
    expect(BOT_NAMES[0]).toBe('Boss Bot');
  });

  it('reflects executing bots, not the old non-executing registry', () => {
    expect(BOT_REGISTRY.every((bot) => bot.canExecute === true)).toBe(true);
    expect(BOT_REGISTRY.every((bot) => bot.name.trim() && bot.role.trim() && bot.limits.trim())).toBe(true);
  });

  it('covers exactly the 26 allowlisted worker action types, once each', () => {
    expect(REGISTERED_ACTION_TYPES).toHaveLength(26);
    expect(new Set(REGISTERED_ACTION_TYPES).size).toBe(26);
    // 13 specialist actions + 13 Boss verify actions (Scout: queue+research; Tasky: execute+approved edit apply)
    expect(REGISTERED_ACTION_TYPES.filter((a) => a.startsWith('boss_verify_'))).toHaveLength(13);
    expect(getBot('Boss Bot').actionTypes).toHaveLength(13);
    for (const bot of BOT_REGISTRY.slice(1)) {
      expect(bot.actionTypes).toHaveLength(['Scout','Tasky'].includes(bot.name) ? 2 : 1);
    }
  });

  it('keeps hard limits on draft/report-only bots', () => {
    expect(getBot('Maily').mode).toBe('draft_only');
    expect(getBot('Maily').limits).toMatch(/cannot send/i);
    expect(getBot('Cheer Bot').limits).toMatch(/never posts/i);
    expect(getBot('Doc Bot').limits).toMatch(/one owner-named text file/i);
    expect(getBot('Doc Bot').limits).toMatch(/never overwrite, rename, delete/i);
    expect(getBot('Scout').limits).toMatch(/owner-approved Tavily/i);
    expect(getBot('Scout').limits).toMatch(/800 credits/i);
    expect(getBot('Scout').limits).toMatch(/nothing published/i);
  });

  it('recognizes registered names and rejects unknown names', () => {
    expect(isRegisteredBot('Boss Bot')).toBe(true);
    expect(isRegisteredBot('Security & Policy Monitor')).toBe(true);
    expect(isRegisteredBot('Unknown Bot')).toBe(false);
    expect(getBot('Unknown Bot')).toBeNull();
  });
});

describe('Emergency Stop fail-closed gate', () => {
  it.each([
    [false, false, false],
    [false, true, false],
    [true, true, false],
    [true, false, true],
  ])('allows execution only when status is verified and not stopped (%s, %s)', (ready, stopped, expected) => {
    expect(isExecutionAllowed(ready, stopped)).toBe(expected);
  });
});
