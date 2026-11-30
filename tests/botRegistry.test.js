import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {BOT_NAMES, BOT_REGISTRY, isRegisteredBot} from '../src/lib/botRegistry.js';

test('bot registry has unique names and safe default capabilities', () => {
  assert.equal(BOT_NAMES.length, 12);
  assert.equal(new Set(BOT_NAMES).size, BOT_NAMES.length);
  for (const bot of BOT_REGISTRY) {
    assert.ok(bot.name.trim());
    assert.ok(bot.role.trim());
    assert.equal(bot.canExecute, false, 'workspace roles must not imply execution authority');
  }
});

test('task form and Bot Team page use the canonical bot registry', async () => {
  const app = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const team = await readFile(new URL('../src/components/BotTeam.jsx', import.meta.url), 'utf8');
  const edge = await readFile(new URL('../supabase/functions/integrity-bot-chat/index.ts', import.meta.url), 'utf8');
  assert.match(app, /import \{BOT_NAMES\} from '\.\/lib\/botRegistry'/);
  assert.match(app, /\[\.\.\.BOT_NAMES/);
  assert.match(team, /import \{BOT_NAMES\} from '\.\.\/lib\/botRegistry'/);
  for (const name of BOT_NAMES) {
    assert.ok(team.includes(name), name + ' is missing from the visible Bot Team roster');
    assert.ok(edge.includes('"' + name + '"'), name + ' is missing from the Gemini specialist registry');
  }
  assert.match(edge, /not registered for this workspace/);
});

test('only registered assistant workspaces are accepted', () => {
  assert.equal(isRegisteredBot('Boss Bot'), true);
  assert.equal(isRegisteredBot('Doc Bot'), true);
  assert.equal(isRegisteredBot('Unknown Bot'), false);
});

test('every registered bot has a concrete specialist response contract', async () => {
  const edge = await readFile(new URL('../supabase/functions/integrity-bot-chat/index.ts', import.meta.url), 'utf8');
  assert.match(edge, /const responseContracts: Record<string, string>/);
  for (const name of BOT_NAMES) {
    assert.ok(edge.includes('"' + name + '":'), name + ' is missing a specialist response contract');
  }
  assert.match(edge, /Do not fabricate research or citations/);
  assert.match(edge, /completion timestamp exists/);
  assert.match(edge, /Never claim code changes or deployments occurred/);
});
