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


test('Deadline Bot provides separate urgency buckets without editing tasks', async () => {
  const component = await readFile(new URL('../src/components/BotTeam.jsx', import.meta.url), 'utf8');
  const start = component.indexOf("case 'Deadline Bot':");
  const end = component.indexOf("case 'Doc Bot':", start);
  assert.notEqual(start, -1, 'Deadline Bot report exists');
  assert.notEqual(end, -1, 'Doc Bot report follows Deadline Bot');
  const report = component.slice(start, end);
  assert.match(report, /OVERDUE — OWNER ATTENTION/);
  assert.match(report, /DUE TODAY/);
  assert.match(report, /NEXT 7 DAYS/);
  assert.match(report, /MISSING DUE DATES/);
  assert.match(report, /has not changed task dates, owners, or statuses/);
});

test('Brainy analyzes priority mix, owner workload, and high-priority gaps', async () => {
  const component = await readFile(new URL('../src/components/BotTeam.jsx', import.meta.url), 'utf8');
  const start = component.indexOf("case 'Brainy':");
  const end = component.indexOf("case 'Maily':", start);
  assert.notEqual(start, -1, 'Brainy report exists');
  assert.notEqual(end, -1, 'Maily report follows Brainy');
  const report = component.slice(start, end);
  assert.match(report, /priorityCounts/);
  assert.match(report, /ownerLoad/);
  assert.match(report, /highNoDate/);
  assert.match(report, /highNoOwner/);
  assert.match(report, /TOP PRIORITY QUEUE/);
  assert.match(report, /does not infer staff capacity, change assignments, or edit task records/);
});


test('Doc Bot creates a classified records plan and keeps file operations approval-gated', async () => {
  const component = await readFile(new URL('../src/components/BotTeam.jsx', import.meta.url), 'utf8');
  const start = component.indexOf("case 'Doc Bot':");
  const end = component.indexOf("case 'Scout':", start);
  assert.notEqual(start, -1, 'Doc Bot report exists');
  assert.notEqual(end, -1, 'Scout report follows Doc Bot');
  const report = component.slice(start, end);
  assert.match(report, /Business Plans & Policies/);
  assert.match(report, /Books & Publishing/);
  assert.match(report, /Academy Courses & Workbooks/);
  assert.match(report, /Finance & Administration/);
  assert.match(report, /OWNER APPROVAL FLAGGED/);
  assert.match(report, /does not move, rename, share, publish, or delete anything/);
});

test('Scout prepares categorized, free-first research briefs without claiming live research', async () => {
  const component = await readFile(new URL('../src/components/BotTeam.jsx', import.meta.url), 'utf8');
  const start = component.indexOf("case 'Scout':");
  const end = component.indexOf("case 'Brainy':", start);
  assert.notEqual(start, -1, 'Scout report exists');
  assert.notEqual(end, -1, 'Brainy report follows Scout');
  const report = component.slice(start, end);
  assert.match(report, /Funding & grants/);
  assert.match(report, /Partners & community/);
  assert.match(report, /Tools & resources/);
  assert.match(report, /Research brief:/);
  assert.match(report, /FREE-FIRST RULE/);
  assert.match(report, /has not searched the web or verified current opportunities/);
});


test('Build Secretary creates a build status pack with action, milestone, minutes, and decision registers', async () => {
  const component = await readFile(new URL('../src/components/BotTeam.jsx', import.meta.url), 'utf8');
  const start = component.indexOf("case 'Build Secretary':");
  const end = component.indexOf("return lines.join('\\n');", start);
  assert.notEqual(start, -1, 'Build Secretary product exists');
  assert.notEqual(end, -1, 'Build Secretary report ends before the report return');
  const report = component.slice(start, end);
  assert.match(report, /BUILD STATUS & DECISION PACK/);
  assert.match(report, /PRIORITIZED ACTION REGISTER/);
  assert.match(report, /MILESTONE & RELEASE CHECKLIST/);
  assert.match(report, /MEETING MINUTES TEMPLATE/);
  assert.match(report, /DECISION REGISTER/);
  assert.match(report, /FOLLOW-UP REGISTER/);
  assert.match(report, /does not claim a meeting occurred, invent decisions/);
});

test('Secretary Bot creates a daily office packet with verified completion and follow-up registers', async () => {
  const component = await readFile(new URL('../src/components/BotTeam.jsx', import.meta.url), 'utf8');
  const start = component.indexOf("case 'Secretary Bot':");
  const end = component.indexOf("case 'Boss Bot':", start);
  assert.notEqual(start, -1, 'Secretary Bot product exists');
  assert.notEqual(end, -1, 'Boss Bot follows Secretary Bot');
  const report = component.slice(start, end);
  assert.match(report, /DAILY OFFICE PACKET/);
  assert.match(report, /VERIFIED COMPLETION REGISTER/);
  assert.match(report, /COMPLETION VERIFICATION QUEUE/);
  assert.match(report, /OPEN WORK REGISTER/);
  assert.match(report, /OWNER FOLLOW-UP LIST/);
  assert.match(report, /without a saved completion timestamp/);
  assert.match(report, /does not change task records or send messages/);
});


test('Maily saves editable email drafts as owner-review work products and never sends them', async () => {
  const component = await readFile(new URL('../src/components/BotTeam.jsx', import.meta.url), 'utf8');
  const start = component.indexOf('const makeDraft=async()=>');
  const end = component.indexOf('const copyDraft=', start);
  assert.notEqual(start, -1, 'Maily draft creator exists');
  assert.notEqual(end, -1, 'Maily draft creator ends before copy action');
  const draft = component.slice(start, end);
  assert.match(draft, /title:'Maily — Integrity Rising introduction email draft'/);
  assert.match(draft, /status:'completed'/);
  assert.match(draft, /result:body/);
  assert.match(draft, /Nothing was sent/);
  assert.match(draft, /bot_jobs/);
});


test('Boss Bot creates an owner decision and operations brief without performing gated actions', async () => {
  const component = await readFile(new URL('../src/components/BotTeam.jsx', import.meta.url), 'utf8');
  const start = component.indexOf("case 'Boss Bot':");
  const end = component.indexOf("case 'Tasky':", start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const report = component.slice(start, end);
  assert.match(report, /OWNER DECISION & OPERATIONS BRIEF/);
  assert.match(report, /PRIORITY ACTION REGISTER/);
  assert.match(report, /OWNER DECISION QUEUE/);
  assert.match(report, /OPERATIONS GAPS/);
  assert.match(report, /does not approve requests, assign tasks/);
});

test('Cheer Bot creates a progress board from recorded wins and completed tasks only', async () => {
  const component = await readFile(new URL('../src/components/BotTeam.jsx', import.meta.url), 'utf8');
  const start = component.indexOf("case 'Cheer Bot':");
  const end = component.indexOf("case 'Program Manager Bot':", start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const report = component.slice(start, end);
  assert.match(report, /PROGRESS & CELEBRATION BOARD/);
  assert.match(report, /RECENT WALL OF WINS/);
  assert.match(report, /AREAS OF PROGRESS/);
  assert.match(report, /NEXT MOMENTUM MOVES/);
  assert.match(report, /does not invent achievements/);
});


test('Bot Job Center exposes downloadable saved work products', async () => {
  const component = await readFile(new URL('../src/components/BotTeam.jsx', import.meta.url), 'utf8');
  assert.match(component, /const downloadJobProduct=job=>/);
  assert.match(component, /new Blob\(\[String\(job.result\)\]/);
  assert.match(component, /link.download=\`\$\{safeName\}\.txt\`/);
  assert.match(component, /Download product/);
  assert.match(component, /disabled=\{!job.result\}/);
});


test('Program Manager creates a software delivery coordination pack with release gates', async () => {
  const component = await readFile(new URL('../src/components/BotTeam.jsx', import.meta.url), 'utf8');
  const start = component.indexOf("case 'Program Manager Bot':");
  const end = component.indexOf("case 'Security & Policy Monitor':", start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const report = component.slice(start, end);
  assert.match(report, /SOFTWARE DELIVERY COORDINATION/);
  assert.match(report, /WORKSTREAM HEALTH/);
  assert.match(report, /RECOMMENDED BOT HANDOFFS/);
  assert.match(report, /RELEASE GATE/);
  assert.match(report, /does not assign work, edit code/);
});

test('Security Monitor creates an explicit verification checklist without claiming a live audit', async () => {
  const component = await readFile(new URL('../src/components/BotTeam.jsx', import.meta.url), 'utf8');
  const start = component.indexOf("case 'Security & Policy Monitor':");
  const end = component.indexOf("case 'Build Secretary':", start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const report = component.slice(start, end);
  assert.match(report, /READ-ONLY REVIEW/);
  assert.match(report, /DIRECT VERIFICATION CHECKLIST/);
  assert.match(report, /has NOT inspected live Supabase policies/);
  assert.match(report, /No permissions, policies, secrets/);
});


test('Bot action endpoint returns the task and job shape consumed by the app', async () => {
  const endpoint = await readFile(new URL('../supabase/functions/bot-action-request/index.ts', import.meta.url), 'utf8');
  assert.match(endpoint, /assigned:\s*true/);
  assert.match(endpoint, /task:\s*\{/);
  assert.match(endpoint, /id:\s*result\.task_id/);
  assert.match(endpoint, /title:\s*result\.task_title/);
  assert.match(endpoint, /assigned_to:\s*result\.assigned_to/);
  assert.match(endpoint, /job:\s*\{/);
  assert.match(endpoint, /id:\s*result\.job_id/);
});
