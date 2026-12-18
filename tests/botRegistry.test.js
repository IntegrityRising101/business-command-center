import { describe, expect, it } from 'vitest';
import { BOT_NAMES, BOT_REGISTRY, isExecutionAllowed, isRegisteredBot } from '../src/lib/botRegistry.js';

describe('canonical bot registry', () => {
  it('contains twelve unique, non-executing assistant workspaces', () => {
    expect(BOT_NAMES).toHaveLength(12);
    expect(new Set(BOT_NAMES).size).toBe(12);
    expect(BOT_REGISTRY.every((bot) => bot.name.trim() && bot.role.trim() && bot.canExecute === false)).toBe(true);
  });
  it('recognizes registered names and rejects unknown names', () => {
    expect(isRegisteredBot('Boss Bot')).toBe(true);
    expect(isRegisteredBot('Security & Policy Monitor')).toBe(true);
    expect(isRegisteredBot('Unknown Bot')).toBe(false);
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
