import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { BOT_NAMES, BOT_REGISTRY, isRegisteredBot } from '../src/lib/botRegistry.js';

test('canonical bot registry contains twelve unique, non-executing workspaces', () => {
  assert.equal(BOT_NAMES.length, 12);
  assert.equal(new Set(BOT_NAMES).size, 12);
  for (const bot of BOT_REGISTRY) {
    assert.ok(bot.name.trim());
    assert.ok(bot.role.trim());
    assert.equal(bot.canExecute, false);
  }
});

test('task assignment and Bot Team use the canonical registry', async () => {
  const app = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const team = await readFile(new URL('../src/components/BotTeam.jsx', import.meta.url), 'utf8');
  assert.match(app, /import \{BOT_NAMES\} from '\.\/lib\/botRegistry'/);
  assert.match(app, /new Set\(BOT_NAMES\)/);
  assert.match(team, /import \{BOT_NAMES\} from '\.\.\/lib\/botRegistry'/);
  for (const name of BOT_NAMES) {
    assert.ok(team.includes(name), name + ' is missing from the Bot Team workspace');
  }
  assert.match(app, /const assignBotTask=async/);
  assert.match(app, /bot-action-request/);
});

test('Gemini specialist prompts include every registered bot and response contract', async () => {
  const edge = await readFile(new URL('../supabase/functions/integrity-bot-chat/index.ts', import.meta.url), 'utf8');
  assert.match(edge, /const responseContracts: Record<string, string>/);
  for (const name of BOT_NAMES) {
    assert.ok(edge.includes('"' + name + '"'), name + ' is missing from the specialist registry');
    assert.ok(edge.includes('"' + name + '":'), name + ' is missing from response contracts');
  }
  assert.match(edge, /Do not fabricate research or citations/);
  assert.match(edge, /Never claim code changes or deployments occurred/);
});

test('unknown bot names are not accepted as specialist workspaces', () => {
  assert.equal(isRegisteredBot('Boss Bot'), true);
  assert.equal(isRegisteredBot('Security & Policy Monitor'), true);
  assert.equal(isRegisteredBot('Unknown Bot'), false);
});
