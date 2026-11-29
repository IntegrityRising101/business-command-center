import test from 'node:test';
import assert from 'node:assert/strict';
import {BOT_NAMES, BOT_REGISTRY, isRegisteredBot} from '../src/lib/botRegistry.js';

test('bot registry has unique names and stable roles', () => {
  assert.equal(BOT_NAMES.length, 12);
  assert.equal(new Set(BOT_NAMES).size, BOT_NAMES.length);
  for (const bot of BOT_REGISTRY) {
    assert.ok(bot.name.trim());
    assert.ok(bot.role.trim());
    assert.equal(bot.canExecute, false, 'workspace roles must not imply execution authority');
  }
});

test('only registered bot workspaces are selectable', () => {
  assert.equal(isRegisteredBot('Boss Bot'), true);
  assert.equal(isRegisteredBot('Doc Bot'), true);
  assert.equal(isRegisteredBot('Unknown Bot'), false);
});
