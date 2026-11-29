import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const migrationPath = new URL('../supabase/migrations/20261129170000_bot_execution_controls.sql', import.meta.url);

test('bot execution migration keeps action jobs separate from workspace reviews', async () => {
  const sql = await readFile(migrationPath, 'utf8');
  assert.match(sql, /job_kind in \('workspace_review','action'\)/);
  assert.match(sql, /with check \(auth\.uid\(\) = user_id and job_kind = 'workspace_review'\)/);
  assert.match(sql, /using \(auth\.uid\(\) = user_id and job_kind = 'workspace_review'\)/);
});

test('browser clients cannot insert, update, or delete executable action jobs', async () => {
  const sql = await readFile(migrationPath, 'utf8');
  assert.match(sql, /drop policy if exists "Owners can create their bot jobs"/i);
  assert.match(sql, /create policy "Owners can create workspace review jobs"[\s\S]*?job_kind = 'workspace_review'/i);
  assert.match(sql, /create policy "Owners can update workspace review jobs"[\s\S]*?job_kind = 'workspace_review'/i);
  assert.match(sql, /drop policy if exists "Owners can delete their bot jobs"/i);
  assert.match(sql, /create policy "Owners can delete workspace review jobs"[\s\S]*?job_kind = 'workspace_review'/i);
});

test('action job claiming is atomic and blocks unapproved work', async () => {
  const sql = await readFile(migrationPath, 'utf8');
  assert.match(sql, /for update skip locked/i);
  assert.match(sql, /not j\.approval_required or j\.approval_status = 'approved'/i);
  assert.match(sql, /j\.attempt_count < j\.max_attempts/i);
  assert.match(sql, /claim_token = gen_random_uuid\(\)/i);
  assert.match(sql, /grant execute on function public\.claim_next_bot_job\(text\) to service_role/i);
  assert.match(sql, /revoke all on function public\.claim_next_bot_job\(text\) from public, anon, authenticated/i);
});

test('job retries and idempotency are bounded', async () => {
  const sql = await readFile(migrationPath, 'utf8');
  assert.match(sql, /max_attempts between 1 and 5/i);
  assert.match(sql, /unique index if not exists bot_jobs_owner_idempotency_uidx/i);
  assert.match(sql, /status in \('queued', 'retry_wait'\)/i);
});


test('Tasky reports whole-board counts consistently with Deadline Bot', async () => {
  const component = await readFile(new URL('../src/components/BotTeam.jsx', import.meta.url), 'utf8');
  const start = component.indexOf("case 'Tasky':");
  const end = component.indexOf("case 'Deadline Bot':", start);
  assert.notEqual(start, -1, 'Tasky report exists');
  assert.notEqual(end, -1, 'Deadline Bot report follows Tasky');
  const taskyReport = component.slice(start, end);
  assert.match(taskyReport, /const boardMissingDue=open\.filter\(t=>!t\.due_date\)/);
  assert.match(taskyReport, /const boardMissingOwner=open\.filter\(t=>!t\.assigned_to\)/);
  assert.match(taskyReport, /const queue=\[\.\.\.open\]/);
  assert.match(taskyReport, /priorityRank\(a\)-priorityRank\(b\).*due_date/);
  assert.match(taskyReport, /TASK BREAKDOWN — FIRST THREE PRIORITIES/);
  assert.match(taskyReport, /Confirm the outcome and what/);
  assert.match(taskyReport, /has not edited the task board/);
});
