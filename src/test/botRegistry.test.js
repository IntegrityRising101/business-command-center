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

  it('covers exactly the 30 allowlisted worker action types, once each', () => {
    expect(REGISTERED_ACTION_TYPES).toHaveLength(30);
    expect(new Set(REGISTERED_ACTION_TYPES).size).toBe(30);
    // 15 specialist actions + 15 Boss verify actions (Scout: queue+research; Tasky: execute+approved edit apply; Doc: scan+read+move)
    expect(REGISTERED_ACTION_TYPES.filter((a) => a.startsWith('boss_verify_'))).toHaveLength(15);
    expect(getBot('Boss Bot').actionTypes).toHaveLength(15);
    for (const bot of BOT_REGISTRY.slice(1)) {
      expect(bot.actionTypes).toHaveLength(bot.name === 'Doc Bot' ? 3 : ['Scout','Tasky'].includes(bot.name) ? 2 : 1);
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

// Doc Bot read/move pure logic lives in the Deno worker's handler.ts.
// These tests run under Vitest in the Sonar job (this file is in its test
// list) so the logic is genuinely exercised in CI even though the lcov
// pipeline only measures src/**. Mirrors the Deno handler.test.ts cases.
import {
  buildDocMoveEvidence,
  buildDocReadEvidence,
  isDocReadablePath,
  validateDocMove,
  validateDocRelativePath,
  verifyDocMoveEvidence,
  verifyDocReadEvidence,
} from '../../supabase/functions/bot-worker/handler.ts';

describe('doc read/move worker logic', () => {
  it('accepts owner-relative paths and rejects traversal or hidden segments', () => {
    expect(validateDocRelativePath('02_Books/notes.md')).toBe('02_Books/notes.md');
    expect(validateDocRelativePath('notes.md')).toBe('notes.md');
    for (const bad of ['', '  ', '/etc/passwd', '../secret.txt', 'a/../b.txt', 'a//b.txt',
      'a/.hidden.txt', '.hidden/file.txt', 'a\\b.txt', 'a/./b.txt', null, 42, undefined]) {
      expect(validateDocRelativePath(bad)).toBeNull();
    }
    expect(validateDocRelativePath('a/b/c/d/e/f/g/h/i.txt')).toBeNull(); // too deep
  });

  it('only allows readable text extensions', () => {
    for (const ok of ['a.txt', 'a.md', 'a.markdown', 'a.csv', 'a.json', 'a.log', 'A.MD']) {
      expect(isDocReadablePath(`folder/${ok}`)).toBe(true);
    }
    for (const no of ['a.pdf', 'a.docx', 'a.png', 'noext', '.md']) {
      expect(isDocReadablePath(`folder/${no}`)).toBe(false);
    }
  });

  it('builds read evidence with counts, excerpt cap, and hard flags', () => {
    const ev = buildDocReadEvidence({
      path: 'in/notes.md', text: 'one two\nthree', sha256: 'abc',
      sizeBytes: 13, readAt: '2026-12-25T00:00:00Z',
    });
    expect(ev).toMatchObject({
      action: 'doc_read_file', path: 'in/notes.md', char_count: 13,
      word_count: 3, line_count: 2, excerpt: 'one two\nthree',
      excerpt_truncated: false, contents_read: true,
      modified: false, deleted: false, published: false,
    });
    const long = buildDocReadEvidence({
      path: 'in/big.txt', text: 'x'.repeat(5000), sha256: 'def',
      sizeBytes: 5000, readAt: '2026-12-25T00:00:00Z',
    });
    expect(long.excerpt).toHaveLength(4000);
    expect(long.excerpt_truncated).toBe(true);
    const empty = buildDocReadEvidence({
      path: 'in/empty.txt', text: '', sha256: 'e3b0',
      sizeBytes: 0, readAt: '2026-12-25T00:00:00Z',
    });
    expect(empty.word_count).toBe(0);
    expect(empty.line_count).toBe(0);
  });

  it('verifies read evidence against a fresh read and flags drift', () => {
    const ev = buildDocReadEvidence({
      path: 'in/notes.md', text: 'hello world', sha256: 'abc',
      sizeBytes: 11, readAt: '2026-12-25T00:00:00Z',
    });
    const ok = verifyDocReadEvidence('job1', ev, ev, '2026-12-25T01:00:00Z');
    expect(ok.verified).toBe(true);
    expect(ok.mismatches).toEqual([]);
    const drift = verifyDocReadEvidence('job1', { ...ev, sha256: 'zzz', modified: true }, ev, '2026-12-25T01:00:00Z');
    expect(drift.verified).toBe(false);
    expect(drift.mismatches.join(' ')).toMatch(/sha256/);
    expect(drift.mismatches.join(' ')).toMatch(/modified/);
    const gone = verifyDocReadEvidence('job1', ev, null, '2026-12-25T01:00:00Z');
    expect(gone.verified).toBe(false);
  });

  it('validates moves: same filename, no rename, no stay-put', () => {
    expect(validateDocMove('00_Inbox/notes.md', '02_Books')).toBe('02_Books/notes.md');
    expect(validateDocMove('00_Inbox/notes.md', '02_Books/Sub')).toBe('02_Books/Sub/notes.md');
    expect(validateDocMove('02_Books/notes.md', '02_Books')).toBeNull(); // stay put
    expect(validateDocMove('../notes.md', '02_Books')).toBeNull();
    expect(validateDocMove('00_Inbox/notes.md', '../outside')).toBeNull();
    expect(validateDocMove('00_Inbox/notes.md', 'a/b/c/d/e/f')).toBeNull(); // folder too deep
  });

  it('builds and verifies move evidence only for an applied owner decision', () => {
    const proposal = {
      id: 'p1', source_path: '00_Inbox/notes.md', dest_folder: '02_Books',
      dest_path: '02_Books/notes.md', reason: 'filing', status: 'applied',
      decided_by: 'owner', decided_at: '2026-12-25T00:00:00Z',
      applied_at: '2026-12-25T00:05:00Z',
    };
    const ev = buildDocMoveEvidence(proposal, '2026-12-25T00:05:00Z');
    expect(ev).toMatchObject({
      action: 'doc_move_file', proposal_id: 'p1', owner_approved: true,
      renamed: false, deleted: false, overwritten: false,
    });
    const ok = verifyDocMoveEvidence('job2', ev, proposal, false, true, '2026-12-25T01:00:00Z');
    expect(ok.verified).toBe(true);
    const stillThere = verifyDocMoveEvidence('job2', ev, proposal, true, true, '2026-12-25T01:00:00Z');
    expect(stillThere.verified).toBe(false);
    const unapproved = verifyDocMoveEvidence('job2', ev,
      { ...proposal, status: 'pending', decided_by: null, decided_at: null },
      false, true, '2026-12-25T01:00:00Z');
    expect(unapproved.verified).toBe(false);
    expect(unapproved.mismatches.join(' ')).toMatch(/not applied|no owner decision/);
    const missing = verifyDocMoveEvidence('job2', ev, null, false, false, '2026-12-25T01:00:00Z');
    expect(missing.verified).toBe(false);
  });
});
