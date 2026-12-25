// Deno tests for the pure handler logic. Run: deno test handler.test.ts
import {
  brainyScanIdempotencyKey,
  buildMailyDraft,
  buildScanIdempotencyKey,
  cheerWinsIdempotencyKey,
  docScanIdempotencyKey,
  mailyDraftIdempotencyKey,
  chicagoDate,
  deadlineScanIdempotencyKey,
  decideTaskyOutcome,
  isAllowedActionType,
  isCheerWin,
  pmScanIdempotencyKey,
  secretaryReportIdempotencyKey,
  scoutScanIdempotencyKey,
  isScoutAssignee,
  hasSourceUrl,
  securityScanIdempotencyKey,
  summarizeBrainy,
  summarizeBuildRecords,
  summarizeCheer,
  summarizeDocMetadata,
  summarizeDeadlines,
  summarizeProgramManager,
  summarizeSecretary,
  summarizeScout,
  summarizeSecurity,
  taskyTaskIdempotencyKey,
  verifyBrainyEvidence,
  verifyBuildEvidence,
  verifyCheerEvidence,
  verifyDocEvidence,
  validateDocRelativePath,
  isDocReadablePath,
  buildDocReadEvidence,
  verifyDocReadEvidence,
  validateDocMove,
  buildDocMoveEvidence,
  verifyDocMoveEvidence,
  type DocMoveProposal,
  verifyMailyEvidence,
  verifyDeadlineEvidence,
  verifyPmEvidence,
  verifySecretaryEvidence,
  verifyScoutEvidence,
  verifySecurityEvidence,
  verifyTaskyEvidence,
  validateTaskEditValue,
  buildTaskEditEvidence,
  verifyTaskEditEvidence,
  type TaskEditProposal,
  type BotJobRow,
  type TaskCheck,
  type TaskRow,
} from "./handler.ts";

function assertEquals(actual: unknown, expected: unknown, label: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, got ${a}`);
}

const tasks: TaskRow[] = [
  { id: "1", title: "Overdue", status: "Planned", priority: "high", due_date: "2026-12-10", assigned_to: null },
  { id: "2", title: "Today", status: "In Progress", priority: "medium", due_date: "2026-12-15", assigned_to: "Tasky" },
  { id: "3", title: "Soon", status: "Planned", priority: "low", due_date: "2026-12-20", assigned_to: null },
  { id: "4", title: "Later", status: "Planned", priority: "low", due_date: "2027-01-30", assigned_to: null },
  { id: "5", title: "Undated", status: "Planned", priority: null, due_date: null, assigned_to: null },
  { id: "6", title: "Done overdue", status: "Done", priority: "high", due_date: "2026-12-01", assigned_to: null },
];

Deno.test("summarizeDeadlines counts open tasks only", () => {
  const ev = summarizeDeadlines(tasks, "2026-12-15", "2026-12-15T13:00:00Z");
  assertEquals(ev.counts, { open: 5, overdue: 1, due_today: 1, due_soon: 1, undated: 1 }, "counts");
  assertEquals(ev.overdue.map((t) => t.id), ["1"], "overdue ids");
  assertEquals(ev.due_soon.map((t) => t.id), ["2", "3"], "due soon ids include today");
  assertEquals(ev.undated_task_ids, ["5"], "undated ids");
  assertEquals(ev.truncated, false, "truncated");
});

Deno.test("verifyDeadlineEvidence passes on matching counts", () => {
  const ev = summarizeDeadlines(tasks, "2026-12-15", "2026-12-15T13:00:00Z");
  const v = verifyDeadlineEvidence("job-1", ev, ev, "2026-12-15T13:01:00Z");
  assertEquals(v.verified, true, "verified");
  assertEquals(v.mismatches, [], "mismatches");
});

Deno.test("verifyDeadlineEvidence fails honestly on mismatch or missing evidence", () => {
  const ev = summarizeDeadlines(tasks, "2026-12-15", "2026-12-15T13:00:00Z");
  const changed = summarizeDeadlines(tasks.slice(1), "2026-12-15", "2026-12-15T13:02:00Z");
  assertEquals(verifyDeadlineEvidence("job-1", ev, changed, "t").verified, false, "mismatch");
  assertEquals(verifyDeadlineEvidence("job-1", null, ev, "t").verified, false, "missing");
  assertEquals(verifyDeadlineEvidence("job-1", { action: "assign_task" }, ev, "t").verified, false, "wrong action");
});

Deno.test("allowlist contains only deadline + tasky + brainy + secretary handlers", () => {
  assertEquals(isAllowedActionType("deadline_scan"), true, "deadline");
  assertEquals(isAllowedActionType("boss_verify_deadline_scan"), true, "verify");
  assertEquals(isAllowedActionType("tasky_execute_task"), true, "tasky");
  assertEquals(isAllowedActionType("boss_verify_tasky_task"), true, "tasky verify");
  assertEquals(isAllowedActionType("brainy_analysis_scan"), true, "brainy");
  assertEquals(isAllowedActionType("boss_verify_brainy_scan"), true, "brainy verify");
  assertEquals(isAllowedActionType("secretary_daily_report"), true, "secretary");
  assertEquals(isAllowedActionType("boss_verify_secretary_report"), true, "secretary verify");
  assertEquals(isAllowedActionType("spend_money"), false, "spend excluded");
  assertEquals(isAllowedActionType("deploy_production"), false, "deploy excluded");
  assertEquals(isAllowedActionType("assign_task"), false, "assign not in worker");
  assertEquals(isAllowedActionType("publish_post"), false, "publish excluded");
  assertEquals(isAllowedActionType("send_email"), false, "send excluded");
  assertEquals(isAllowedActionType(undefined), false, "undefined excluded");
});

Deno.test("idempotency key is stable per owner per day", () => {
  const key = deadlineScanIdempotencyKey(
    "11111111-1111-4111-8111-111111111111",
    "2026-12-15",
  );
  assertEquals(key, "deadline-scan:11111111-1111-4111-8111-111111111111:2026-12-15", "key");
  // Live bot_jobs constraint: idempotency_key length must be 8-160.
  if (key.length < 8 || key.length > 160) throw new Error(`key length ${key.length} outside 8-160`);
});

const check = (over: Partial<TaskCheck> = {}): TaskCheck => ({
  task_id: "task-1", title: "Proof", status: "In Progress", assigned_to: "Tasky",
  due_date: "2026-12-20",
  steps: { total: 2, done: 2, open: 0, blocked: 0, overdue: 0 },
  ...over,
});

Deno.test("decideTaskyOutcome: Done only when steps done or none", () => {
  assertEquals(decideTaskyOutcome(check(), "2026-12-16", "t").after_status, "Done", "all done");
  assertEquals(
    decideTaskyOutcome(check({ steps: { total: 0, done: 0, open: 0, blocked: 0, overdue: 0 } }), "2026-12-16", "t").after_status,
    "Done", "no steps");
  const open = decideTaskyOutcome(
    check({ steps: { total: 2, done: 1, open: 1, blocked: 0, overdue: 0 } }), "2026-12-16", "t");
  assertEquals(open.after_status, "In Progress", "open steps stay in progress");
  assertEquals(open.blockers.length > 0, true, "blockers named");
  const blocked = decideTaskyOutcome(
    check({ steps: { total: 2, done: 0, open: 2, blocked: 1, overdue: 1 } }), "2026-12-16", "t");
  assertEquals(blocked.after_status, "Blocked", "blocked step");
});

Deno.test("verifyTaskyEvidence passes on match, fails honestly on drift", () => {
  const ev = decideTaskyOutcome(check(), "2026-12-16", "t");
  const fresh = check({ status: "Done" });
  assertEquals(verifyTaskyEvidence("job-1", ev, fresh, "t").verified, true, "match");
  assertEquals(verifyTaskyEvidence("job-1", ev, check({ status: "In Progress" }), "t").verified, false, "status drift");
  assertEquals(verifyTaskyEvidence("job-1", ev, null, "t").verified, false, "missing task");
  assertEquals(verifyTaskyEvidence("job-1", null, fresh, "t").verified, false, "missing evidence");
});

Deno.test("tasky idempotency key is stable per task and within live limits", () => {
  const key = taskyTaskIdempotencyKey("11111111-1111-4111-8111-111111111111");
  assertEquals(key, "tasky-task:11111111-1111-4111-8111-111111111111", "key");
  if (key.length < 8 || key.length > 160) throw new Error(`key length ${key.length} outside 8-160`);
});

const brainyTasks: TaskRow[] = [
  { id: "1", title: "Blocked old", status: "Blocked", priority: "high", due_date: "2026-12-10", assigned_to: null, category: "Operations", created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-20T00:00:00Z", completed_at: null },
  { id: "2", title: "Active", status: "In Progress", priority: "medium", due_date: "2026-12-20", assigned_to: "Tasky", category: "Operations", created_at: "2026-12-15T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", completed_at: null },
  { id: "3", title: "Undated planned", status: "Planned", priority: null, due_date: null, assigned_to: "Brainy", category: null, created_at: "2026-12-16T00:00:00Z", updated_at: "2026-12-16T00:00:00Z", completed_at: null },
  { id: "4", title: "Done recent", status: "Done", priority: "low", due_date: "2026-12-17", assigned_to: "Tasky", category: "Books", created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", completed_at: "2026-12-17T00:00:00Z" },
  { id: "5", title: "Done old", status: "Done", priority: "low", due_date: null, assigned_to: null, category: "Books", created_at: "2026-10-01T00:00:00Z", updated_at: "2026-10-02T00:00:00Z", completed_at: "2026-10-02T00:00:00Z" },
];

Deno.test("summarizeBrainy counts patterns across all tasks", () => {
  const ev = summarizeBrainy(brainyTasks, "2026-12-18", "2026-12-18T16:00:00Z");
  assertEquals(ev.counts, {
    total: 5, open: 3, done: 2, blocked: 1, unassigned_open: 1,
    undated_open: 1, overdue_open: 1, stale_open: 1, completed_last_7_days: 1,
  }, "brainy counts");
  assertEquals(ev.by_status, { Blocked: 1, Done: 2, "In Progress": 1, Planned: 1 }, "by status");
  assertEquals(ev.open_by_assignee, { Brainy: 1, Tasky: 1, unassigned: 1 }, "by assignee");
  assertEquals(ev.open_by_category, { Operations: 2, uncategorized: 1 }, "by category");
  assertEquals(ev.oldest_open[0].id, "1", "oldest first");
  assertEquals(ev.recommendations.length >= 4, true, "recommendations present");
});

Deno.test("verifyBrainyEvidence passes on match, fails honestly on drift", () => {
  const ev = summarizeBrainy(brainyTasks, "2026-12-18", "2026-12-18T16:00:00Z");
  assertEquals(verifyBrainyEvidence("job-1", ev, ev, "t").verified, true, "match");
  const changed = summarizeBrainy(brainyTasks.slice(1), "2026-12-18", "2026-12-18T16:01:00Z");
  assertEquals(verifyBrainyEvidence("job-1", ev, changed, "t").verified, false, "drift");
  assertEquals(verifyBrainyEvidence("job-1", null, ev, "t").verified, false, "missing");
  assertEquals(verifyBrainyEvidence("job-1", { action: "deadline_scan" }, ev, "t").verified, false, "wrong action");
});

Deno.test("brainy idempotency key is stable per owner per day and within live limits", () => {
  const key = brainyScanIdempotencyKey("11111111-1111-4111-8111-111111111111", "2026-12-18");
  assertEquals(key, "brainy-scan:11111111-1111-4111-8111-111111111111:2026-12-18", "key");
  if (key.length < 8 || key.length > 160) throw new Error(`key length ${key.length} outside 8-160`);
});


Deno.test("verifyBrainyEvidence ignores JSON key order in breakdowns", () => {
  const ev = summarizeBrainy(brainyTasks, "2026-12-18", "2026-12-18T16:00:00Z");
  const reversed = (o: Record<string, number>) =>
    Object.fromEntries(Object.entries(o).reverse());
  const reported = {
    ...ev,
    by_status: reversed(ev.by_status),
    open_by_priority: reversed(ev.open_by_priority),
    open_by_assignee: reversed(ev.open_by_assignee),
    open_by_category: reversed(ev.open_by_category),
  };
  const v = verifyBrainyEvidence("job-1", reported, ev, "t");
  assertEquals(v.verified, true, "key order is not a mismatch");
  assertEquals(v.mismatches, [], "no mismatches");
});

const secretaryTasks: TaskRow[] = [
  // Completed 2026-12-18 01:30 UTC = 2026-12-17 evening in Chicago.
  { id: "1", title: "Evening win", status: "Done", priority: "high", due_date: null, assigned_to: "Tasky", created_at: "2026-12-17T15:00:00Z", completed_at: "2026-12-18T01:30:00Z" },
  { id: "2", title: "Morning win", status: "Done", priority: "low", due_date: null, assigned_to: null, created_at: "2026-12-18T14:00:00Z", completed_at: "2026-12-18T15:00:00Z" },
  { id: "3", title: "Overdue open", status: "Planned", priority: "high", due_date: "2026-12-10", assigned_to: null, created_at: "2026-12-01T15:00:00Z", completed_at: null },
  { id: "4", title: "Future open", status: "In Progress", priority: "medium", due_date: "2026-12-25", assigned_to: "Brainy", created_at: "2026-12-18T16:00:00Z", completed_at: null },
];
const secretaryJobs: BotJobRow[] = [
  { id: "j1", title: "Brainy scan", status: "completed", action_type: "brainy_analysis_scan", approval_status: "not_required", completed_at: "2026-12-18T17:00:00Z", verified_at: "2026-12-18T17:01:00Z" },
  { id: "j2", title: "Old failure", status: "failed", action_type: "deadline_scan", approval_status: "not_required", completed_at: "2026-12-18T18:00:00Z", verified_at: null },
  { id: "j3", title: "Needs OK", status: "needs_approval", action_type: "assign_task", approval_status: "pending", completed_at: null, verified_at: null },
  // The report chain itself must not skew the recount.
  { id: "j4", title: "Secretary report", status: "completed", action_type: "secretary_daily_report", approval_status: "not_required", completed_at: "2026-12-18T19:00:00Z", verified_at: null },
];

Deno.test("chicagoDate uses America/Chicago day bounds", () => {
  assertEquals(chicagoDate("2026-12-18T01:30:00Z"), "2026-12-17", "evening before");
  assertEquals(chicagoDate("2026-12-18T15:00:00Z"), "2026-12-18", "same day");
  assertEquals(chicagoDate(null), null, "null");
  assertEquals(chicagoDate("not-a-date"), null, "invalid");
});

Deno.test("summarizeSecretary counts the report day deterministically", () => {
  const ev = summarizeSecretary(secretaryTasks, secretaryJobs, "2026-12-18", "2026-12-18T20:00:00Z");
  assertEquals(ev.counts, {
    tasks_completed: 1, tasks_created: 2, tasks_overdue: 1, tasks_open: 2,
    bot_jobs_completed: 1, bot_jobs_failed: 1, bot_jobs_verified: 1,
    awaiting_approval: 1,
  }, "secretary counts");
  assertEquals(ev.completed_titles, ["Morning win"], "completed titles");
  assertEquals(ev.overdue_titles, ["Overdue open"], "overdue titles");
  assertEquals(ev.awaiting_approval_titles, ["Needs OK"], "awaiting titles");
  const empty = summarizeSecretary([], [], "2026-12-18", "t");
  assertEquals(empty.counts.tasks_open, 0, "empty day");
});

Deno.test("verifySecretaryEvidence passes on match incl. reordered keys/titles, fails on drift", () => {
  const ev = summarizeSecretary(secretaryTasks, secretaryJobs, "2026-12-18", "t");
  assertEquals(verifySecretaryEvidence("job-1", ev, ev, "t").verified, true, "match");
  const reported = {
    ...ev,
    counts: Object.fromEntries(Object.entries(ev.counts).reverse()),
    completed_titles: [...ev.completed_titles].reverse(),
  };
  assertEquals(verifySecretaryEvidence("job-1", reported, ev, "t").verified, true, "reordered");
  const changed = summarizeSecretary(secretaryTasks.slice(2), secretaryJobs, "2026-12-18", "t");
  assertEquals(verifySecretaryEvidence("job-1", ev, changed, "t").verified, false, "task drift still fails");
  assertEquals(verifySecretaryEvidence("job-1", null, ev, "t").verified, false, "missing");
  assertEquals(verifySecretaryEvidence("job-1", { action: "brainy_analysis_scan" }, ev, "t").verified, false, "wrong action");
});

Deno.test("verifySecretaryEvidence: bot-job counts moving up is timing, dropping fails", () => {
  const ev = summarizeSecretary(secretaryTasks, secretaryJobs, "2026-12-18", "t");
  // Dec. 20 shape: completed 7 -> 20, verified 0 -> 6 while bots ran together.
  const later = {
    ...ev,
    counts: { ...ev.counts, bot_jobs_completed: ev.counts.bot_jobs_completed + 13,
      bot_jobs_verified: ev.counts.bot_jobs_verified + 6 },
  };
  const v = verifySecretaryEvidence("job-1", ev, later, "t");
  assertEquals(v.verified, true, "counts moving up passes");
  assertEquals(v.mismatches, [], "no mismatches");
  assertEquals(v.timing_notes.length, 2, "both moves noted");
  const dropped = {
    ...ev,
    counts: { ...ev.counts, bot_jobs_completed: ev.counts.bot_jobs_completed - 1 },
  };
  assertEquals(verifySecretaryEvidence("job-1", ev, dropped, "t").verified, false,
    "completed count dropping still fails");
  const failedMoved = {
    ...ev,
    counts: { ...ev.counts, bot_jobs_failed: ev.counts.bot_jobs_failed + 1 },
  };
  assertEquals(verifySecretaryEvidence("job-1", ev, failedMoved, "t").verified, false,
    "failed count is not timing");
});

Deno.test("secretary idempotency key is stable per owner per day and within live limits", () => {
  const key = secretaryReportIdempotencyKey("11111111-1111-4111-8111-111111111111", "2026-12-18");
  assertEquals(key, "secretary-report:11111111-1111-4111-8111-111111111111:2026-12-18", "key");
  if (key.length < 8 || key.length > 160) throw new Error(`key length ${key.length} outside 8-160`);
});


const pmTasks: TaskRow[] = [
  { id: "1", title: "Blocked ops", status: "Blocked", priority: "low", due_date: "2026-12-25", assigned_to: "Tasky", category: "Operations" },
  { id: "2", title: "Overdue high", status: "Planned", priority: "high", due_date: "2026-12-10", assigned_to: "Brainy, Scout, Doc", category: "Operations" },
  { id: "3", title: "Overdue low", status: "Planned", priority: "low", due_date: "2026-12-10", assigned_to: null, category: "Books" },
  { id: "4", title: "Undated blank lane", status: "In Progress", priority: null, due_date: null, assigned_to: "  ", category: " " },
  { id: "5", title: "Done blocked", status: "Done", priority: "high", due_date: "2026-12-01", assigned_to: "Tasky, Brainy", category: "Books" },
];

Deno.test("summarizeProgramManager lanes, risk, and multi-assignee flags", () => {
  const ev = summarizeProgramManager(pmTasks, "2026-12-18", "t");
  assertEquals(ev.total_open, 4, "total open");
  assertEquals(ev.lanes["Operations"], { open: 2, overdue: 1, blocked: 1, unassigned: 0, undated: 0 }, "ops lane");
  assertEquals(ev.lanes["Books"], { open: 1, overdue: 1, blocked: 0, unassigned: 1, undated: 0 }, "books lane");
  assertEquals(ev.lanes["(uncategorized)"], { open: 1, overdue: 0, blocked: 0, unassigned: 1, undated: 1 }, "blank lane");
  assertEquals(ev.risk_tasks.map((x) => x.id), ["2", "1"], "risk = blocked + overdue high only");
  assertEquals(ev.multi_assignee_tasks.map((x) => x.id), ["2"], "multi assignee");
  assertEquals(summarizeProgramManager([], "2026-12-18", "t").total_open, 0, "empty");
});

Deno.test("verifyPmEvidence ignores JSON key order in lanes, fails on drift", () => {
  const ev = summarizeProgramManager(pmTasks, "2026-12-18", "t");
  const reported = {
    ...ev,
    lanes: Object.fromEntries(Object.entries(ev.lanes).reverse().map(([k, v]) =>
      [k, Object.fromEntries(Object.entries(v).reverse())])),
  };
  const v = verifyPmEvidence("job-1", reported, ev, "t");
  assertEquals(v.verified, true, "key order is not a mismatch");
  assertEquals(v.mismatches, [], "no mismatches");
  const changed = summarizeProgramManager(pmTasks.slice(1), "2026-12-18", "t");
  assertEquals(verifyPmEvidence("job-1", ev, changed, "t").verified, false, "drift");
  assertEquals(verifyPmEvidence("job-1", null, ev, "t").verified, false, "missing");
});

Deno.test("pm allowlist and idempotency key", () => {
  assertEquals(isAllowedActionType("pm_delivery_scan"), true, "pm allowed");
  assertEquals(isAllowedActionType("boss_verify_pm_scan"), true, "boss pm allowed");
  const key = pmScanIdempotencyKey("11111111-1111-4111-8111-111111111111", "2026-12-18");
  assertEquals(key, "pm-scan:11111111-1111-4111-8111-111111111111:2026-12-18", "key");
  if (key.length < 8 || key.length > 160) throw new Error(`key length ${key.length} outside 8-160`);
});


const buildTasks: TaskRow[] = [
  // Exactly 14 days untouched at scan date: not stale. Missing outcome (empty).
  { id: "1", title: "Boundary", status: "Planned", priority: "high", due_date: "2026-12-25", assigned_to: "Build Secretary Bot", category: "Business Command Center", updated_at: "2026-12-04T00:00:00Z", expected_outcome: "  " },
  // 15 days: stale. Trailing-space category still counts. Missing outcome (null).
  { id: "2", title: "Stale BCC", status: "In Progress", priority: "medium", due_date: null, assigned_to: null, category: "Business Command Center ", updated_at: "2026-12-03T00:00:00Z", expected_outcome: null },
  { id: "3", title: "Blocked app", status: "Blocked", priority: "high", due_date: "2026-12-20", assigned_to: "Tasky", category: "Wellness App", updated_at: "2026-12-17T00:00:00Z", expected_outcome: "Ships" },
  { id: "4", title: "Site page", status: "Planned", priority: "low", due_date: null, assigned_to: " ", category: "Website", updated_at: "2026-11-01T00:00:00Z", expected_outcome: "Live" },
  // Non-build category and Done build task are excluded.
  { id: "5", title: "Ops", status: "Planned", priority: "low", due_date: null, assigned_to: null, category: "Operations", updated_at: "2026-11-01T00:00:00Z", expected_outcome: null },
  { id: "6", title: "Done build", status: "Done", priority: "low", due_date: null, assigned_to: null, category: "Website", updated_at: "2026-11-01T00:00:00Z", expected_outcome: null },
];

Deno.test("summarizeBuildRecords filters build categories, stale boundary, missing outcome", () => {
  const ev = summarizeBuildRecords(buildTasks, "2026-12-18", "t");
  assertEquals(ev.total_open, 4, "build open only");
  assertEquals(ev.stale_count, 2, "exactly 14 days is not stale");
  assertEquals(ev.stale_tasks.map((x) => x.id), ["4", "2"], "stale oldest first");
  assertEquals(ev.undated_count, 2, "undated");
  assertEquals(ev.unassigned_count, 2, "unassigned");
  assertEquals(ev.missing_outcome_count, 2, "null and empty outcome");
  assertEquals(ev.blocked_count, 1, "blocked");
  assertEquals(ev.by_category["Business Command Center"].open, 2, "trailing space category");
  assertEquals(ev.by_category["Wellness App"].blocked, 1, "app blocked");
  if (!ev.agenda_draft.includes("draft only")) throw new Error("agenda must be marked draft");
  assertEquals(summarizeBuildRecords([], "2026-12-18", "t").total_open, 0, "empty");
});

Deno.test("verifyBuildEvidence ignores JSON key order and agenda draft, fails on drift", () => {
  const ev = summarizeBuildRecords(buildTasks, "2026-12-18", "t");
  const reported = {
    ...ev,
    agenda_draft: "different derived text",
    by_category: Object.fromEntries(Object.entries(ev.by_category).reverse().map(([k, v]) =>
      [k, Object.fromEntries(Object.entries(v).reverse())])),
  };
  const v = verifyBuildEvidence("job-1", reported, ev, "t");
  assertEquals(v.verified, true, "key order/agenda is not a mismatch");
  assertEquals(v.mismatches, [], "no mismatches");
  const changed = summarizeBuildRecords(buildTasks.slice(1), "2026-12-18", "t");
  assertEquals(verifyBuildEvidence("job-1", ev, changed, "t").verified, false, "drift");
  assertEquals(verifyBuildEvidence("job-1", null, ev, "t").verified, false, "missing");
});

Deno.test("build allowlist and idempotency key", () => {
  assertEquals(isAllowedActionType("build_records_scan"), true, "build allowed");
  assertEquals(isAllowedActionType("boss_verify_build_scan"), true, "boss build allowed");
  assertEquals(isAllowedActionType("github_merge"), false, "no github action");
  const key = buildScanIdempotencyKey("11111111-1111-4111-8111-111111111111", "2026-12-18");
  assertEquals(key, "build-scan:11111111-1111-4111-8111-111111111111:2026-12-18", "key");
  if (key.length < 8 || key.length > 160) throw new Error(`key length ${key.length} outside 8-160`);
});

const securityTasks: TaskRow[] = [
  { id: "1", title: "Rotate keys", status: "Planned", priority: "high", due_date: "2026-12-10", assigned_to: "Security & Policy Monitor", category: "Operations" },
  { id: "2", title: "Audit log", status: "In Progress", priority: "medium", due_date: "2026-12-25", assigned_to: "Tasky", category: "Security" },
  { id: "3", title: "Ops", status: "Planned", priority: "low", due_date: null, assigned_to: null, category: "Operations" },
  { id: "4", title: "Done sec", status: "Done", priority: "low", due_date: "2026-12-01", assigned_to: "Security & Policy Monitor", category: "Security" },
];
const securityJobs: BotJobRow[] = [
  { id: "a", title: "Rogue", status: "queued", action_type: "rogue_publish", approval_status: "not_required", created_at: "2026-12-17T00:00:00Z", completed_at: null, verified_at: null },
  { id: "b", title: "Legacy assign", status: "completed", action_type: "assign_task", approval_status: "approved", created_at: "2026-12-01T00:00:00Z", completed_at: "2026-12-01T01:00:00Z", verified_at: null },
  { id: "c", title: "Pending", status: "needs_approval", action_type: "tasky_execute_task", approval_status: "pending", created_at: "2026-12-17T00:00:00Z", completed_at: null, verified_at: null },
  { id: "d", title: "Old unverified", status: "completed", action_type: "deadline_scan", approval_status: "not_required", created_at: "2026-12-14T00:00:00Z", completed_at: "2026-12-14T01:00:00Z", verified_at: null },
  { id: "e", title: "Verified", status: "completed", action_type: "brainy_analysis_scan", approval_status: "not_required", created_at: "2026-12-14T00:00:00Z", completed_at: "2026-12-14T01:00:00Z", verified_at: "2026-12-14T02:00:00Z" },
  { id: "f", title: "Self", status: "working", action_type: "security_board_scan", approval_status: "not_required", created_at: "2026-12-18T00:00:00Z", completed_at: null, verified_at: null },
];

Deno.test("summarizeSecurity flags rogue active type, legacy separate, pending, unverified old", () => {
  const ev = summarizeSecurity(securityTasks, securityJobs, "2026-12-18", "t", false);
  assertEquals(ev.security_tasks_open, 2, "security tasks by category or assignee");
  assertEquals(ev.security_tasks_overdue, 1, "overdue");
  assertEquals(ev.non_allowlisted_count, 1, "rogue active job is headline");
  assertEquals(ev.non_allowlisted_jobs.map((x) => x.id), ["a"], "rogue listed");
  assertEquals(ev.legacy_non_allowlisted_count, 1, "terminal legacy counted separately");
  assertEquals(ev.awaiting_approval_count, 1, "pending approval");
  assertEquals(ev.unverified_old_count, 1, "old unverified allowlisted only");
  assertEquals(ev.jobs_scanned, 5, "scan chain excludes itself");
  assertEquals(ev.emergency_stop_on, false, "stop off");
  const unknown = summarizeSecurity([], [], "2026-12-18", "t", null);
  assertEquals(unknown.emergency_stop_on, null, "stop unknown reported honestly");
  assertEquals(unknown.non_allowlisted_count, 0, "empty clean");
});

Deno.test("verifySecurityEvidence ignores JSON key order, fails on drift", () => {
  const cleanJobs = securityJobs.filter((j) => j.id !== "a");
  const ev = summarizeSecurity(securityTasks, cleanJobs, "2026-12-18", "t", false);
  const reported = {
    ...ev,
    jobs_by_status: Object.fromEntries(Object.entries(ev.jobs_by_status).reverse()),
    jobs_by_action_type: Object.fromEntries(Object.entries(ev.jobs_by_action_type).reverse()),
  };
  const v = verifySecurityEvidence("job-1", reported, ev, "t");
  assertEquals(v.verified, true, "key order is not a mismatch");
  assertEquals(v.mismatches, [], "no mismatches");
  const changed = summarizeSecurity(securityTasks, cleanJobs.slice(1), "2026-12-18", "t", false);
  assertEquals(verifySecurityEvidence("job-1", ev, changed, "t").verified, false,
    "jobs_scanned dropping still fails");
  assertEquals(verifySecurityEvidence("job-1", null, ev, "t").verified, false, "missing");
});

Deno.test("verifySecurityEvidence: counts moving up is timing, rogue job still fails", () => {
  const cleanJobs = securityJobs.filter((j) => j.id !== "a");
  const ev = summarizeSecurity(securityTasks, cleanJobs, "2026-12-18", "t", false);
  // Dec. 20 shape: more jobs scanned/completed, fewer queued, by verify time.
  const laterJobs: BotJobRow[] = [
    ...cleanJobs.map((j) => j.id === "c"
      ? { ...j, status: "completed", approval_status: "approved", completed_at: "2026-12-18T01:00:00Z" }
      : j),
    { id: "g", title: "Scout", status: "completed", action_type: "scout_web_research",
      approval_status: "approved", created_at: "2026-12-18T00:30:00Z",
      completed_at: "2026-12-18T01:05:00Z", verified_at: "2026-12-18T01:06:00Z" },
  ];
  const later = summarizeSecurity(securityTasks, laterJobs, "2026-12-18", "t", false);
  const v = verifySecurityEvidence("job-1", ev, later, "t");
  assertEquals(v.verified, true, "volatile counts moving is timing");
  assertEquals(v.mismatches, [], "no mismatches");
  if (v.timing_notes.length === 0) throw new Error("expected timing notes");
  // A rogue active job appearing by verify time is a real failure.
  const rogue = summarizeSecurity(securityTasks, securityJobs, "2026-12-18", "t", false);
  assertEquals(verifySecurityEvidence("job-1", ev, rogue, "t").verified, false,
    "fresh non-allowlisted job fails");
  assertEquals(verifySecurityEvidence("job-1", rogue, rogue, "t").verified, false,
    "reported non-allowlisted job fails");
  // Emergency Stop flipping still fails.
  const stopped = summarizeSecurity(securityTasks, cleanJobs, "2026-12-18", "t", true);
  assertEquals(verifySecurityEvidence("job-1", ev, stopped, "t").verified, false,
    "emergency stop change fails");
  // Internally inconsistent reported evidence still fails.
  const inconsistent = { ...ev, jobs_scanned: ev.jobs_scanned + 5 };
  assertEquals(verifySecurityEvidence("job-1", inconsistent, ev, "t").verified, false,
    "status counts must sum to jobs_scanned");
});

Deno.test("security allowlist and idempotency key", () => {
  assertEquals(isAllowedActionType("security_board_scan"), true, "security allowed");
  assertEquals(isAllowedActionType("boss_verify_security_scan"), true, "boss security allowed");
  assertEquals(isAllowedActionType("change_security_settings"), false, "no settings change");
  assertEquals(isAllowedActionType("inspect_rls_policies"), false, "no policy inspection");
  const key = securityScanIdempotencyKey("11111111-1111-4111-8111-111111111111", "2026-12-18");
  assertEquals(key, "security-scan:11111111-1111-4111-8111-111111111111:2026-12-18", "key");
  if (key.length < 8 || key.length > 160) throw new Error(`key length ${key.length} outside 8-160`);
});

const cheerTasks: TaskRow[] = [
  { id: "1", title: "Launch Workbook!", status: "Done", priority: "high", due_date: null, assigned_to: "Tasky", completed_at: "2026-12-10T00:00:00Z" },
  { id: "2", title: "Write Chapter", status: "Done", priority: "medium", due_date: null, assigned_to: null, completed_at: null },
  { id: "3", title: "Plan", status: "Done", priority: "low", due_date: null, assigned_to: null, completed_at: "2026-12-11T00:00:00Z" },
  { id: "4", title: "Plan B", status: "Done", priority: "low", due_date: null, assigned_to: null, completed_at: "2026-12-11T00:00:00Z" },
  { id: "5", title: "Open thing", status: "Planned", priority: "low", due_date: null, assigned_to: null },
];
// Live shape (checked 2026-12-18): wins are Progress rows with the cheer
// pattern; no Accomplishment rows exist live. Accomplishment still counts
// for compatibility; plain Progress records and Report rows never do.
const cheerWins = [
  { id: "w1", entry_date: "2026-12-10", entry_type: "Progress", text: "🏆 launch workbook — completed! Cheer Bot says: great!" },
  { id: "w2", entry_date: "2026-12-10", entry_type: "Progress", text: "🏆 Launch Workbook — completed! Cheer Bot says: duplicate" },
  { id: "w3", entry_date: "2026-12-11", entry_type: "Progress", text: "🏆 Plan B — completed! Cheer Bot says: great!" },
  { id: "w4", entry_date: "2026-12-12", entry_type: "Accomplishment", text: "🏆 Something Else — completed!" },
  { id: "w5", entry_date: "2026-12-12", entry_type: "Progress", text: "Write Chapter progress note" },
  { id: "w6", entry_date: "2026-12-12", entry_type: "Progress", text: "Business Command Center — Daily Record\nFocus: Write Chapter" },
  { id: "w7", entry_date: "2026-12-12", entry_type: "Report", text: "🏆 Write Chapter — completed! Cheer Bot says: report, not a win" },
  { id: "w8", entry_date: "2026-12-12", entry_type: "Progress", text: "🏆 Write Chapter — completed!" },
];

Deno.test("summarizeCheer matches normalized titles, reports missing/orphan/ambiguous", () => {
  const ev = summarizeCheer(cheerTasks, cheerWins, "2026-12-18", "t");
  assertEquals(ev.done_count, 4, "done only");
  assertEquals(ev.wins_count, 4, "Progress cheer-pattern + Accomplishment wins only");
  assertEquals(ev.win_source, "daily_logs:Accomplishment-or-Progress-cheer-pattern", "win source stated");
  assertEquals(ev.missing_wins.map((x) => x.id), ["2"], "missing win");
  assertEquals(ev.orphan_wins.map((x) => x.id), ["w4"], "orphan win");
  // w3 contains both "plan" and "plan b"; task 1 has duplicate wins w1+w2.
  if (ev.ambiguous_count < 2) throw new Error(`ambiguous ${ev.ambiguous_count}`);
  assertEquals(ev.done_without_completed_at, 1, "no completed_at");
  assertEquals(ev.posted, false, "never posts");
  assertEquals(ev.match_method, "normalized-title-containment", "method stated");
  assertEquals(summarizeCheer([], [], "2026-12-18", "t").done_count, 0, "empty");
});

Deno.test("isCheerWin matches the live Progress cheer pattern only", () => {
  const row = (entry_type: string, text: string) => ({ id: "x", entry_date: null, entry_type, text });
  assertEquals(isCheerWin(row("Progress", "🏆 Operations review — completed! Cheer Bot says: You are building")), true, "live win shape");
  assertEquals(isCheerWin(row("Accomplishment", "anything")), true, "legacy type still counts");
  assertEquals(isCheerWin(row("Progress", "Business Command Center — Daily Record")), false, "plain Progress record");
  assertEquals(isCheerWin(row("Progress", "🏆 Operations review — completed!")), false, "no Cheer Bot signature");
  assertEquals(isCheerWin(row("Progress", "Operations review — completed! Cheer Bot says: hi")), false, "no trophy");
  assertEquals(isCheerWin(row("Report", "🏆 Operations review — completed! Cheer Bot says: hi")), false, "Report never counts");
});

Deno.test("verifyCheerEvidence ignores JSON key order, fails on drift or posted", () => {
  const ev = summarizeCheer(cheerTasks, cheerWins, "2026-12-18", "t");
  const reported = {
    ...ev,
    missing_wins: ev.missing_wins.map((x) => Object.fromEntries(Object.entries(x).reverse())),
    ambiguous: ev.ambiguous.map((x) => Object.fromEntries(Object.entries(x).reverse())),
  };
  const v = verifyCheerEvidence("job-1", reported, ev, "t");
  assertEquals(v.verified, true, "key order is not a mismatch");
  assertEquals(v.mismatches, [], "no mismatches");
  const changed = summarizeCheer(cheerTasks.slice(1), cheerWins, "2026-12-18", "t");
  assertEquals(verifyCheerEvidence("job-1", ev, changed, "t").verified, false, "drift");
  assertEquals(verifyCheerEvidence("job-1", { ...ev, posted: true }, ev, "t").verified, false, "posted rejected");
  assertEquals(verifyCheerEvidence("job-1", null, ev, "t").verified, false, "missing");
});

Deno.test("cheer allowlist and idempotency key", () => {
  assertEquals(isAllowedActionType("cheer_wins_verify"), true, "cheer allowed");
  assertEquals(isAllowedActionType("boss_verify_cheer_wins"), true, "boss cheer allowed");
  assertEquals(isAllowedActionType("cheer_post"), false, "no posting action");
  assertEquals(isAllowedActionType("publish_post"), false, "no publish action");
  const key = cheerWinsIdempotencyKey("11111111-1111-4111-8111-111111111111", "2026-12-18");
  assertEquals(key, "cheer-wins:11111111-1111-4111-8111-111111111111:2026-12-18", "key");
  if (key.length < 8 || key.length > 160) throw new Error(`key length ${key.length} outside 8-160`);
});


const docObjects = [
  { path: "Needs Review/aaa-old.pdf", size_bytes: 100, created_at: "2026-11-01T00:00:00Z", updated_at: null },
  { path: "Needs Review/bbb-new.pdf", size_bytes: 200, created_at: "2026-12-01T00:00:00Z", updated_at: null },
  { path: "Needs Review/.folder", size_bytes: 6, created_at: "2026-11-01T00:00:00Z", updated_at: null },
  { path: "Books & Publishing/Nested/chapter.docx", size_bytes: 300, created_at: "2026-11-15T00:00:00Z", updated_at: null },
  { path: "loose-root.txt", size_bytes: 50, created_at: "2026-10-01T00:00:00Z", updated_at: null },
  { path: ".hidden", size_bytes: 1, created_at: "2026-10-01T00:00:00Z", updated_at: null },
];

Deno.test("summarizeDocMetadata counts folders, backlog, root, placeholders, bytes", () => {
  const ev = summarizeDocMetadata(docObjects, "2026-12-18", "t");
  assertEquals(ev.total_objects, 4, "placeholders/hidden excluded");
  assertEquals(ev.total_bytes, 650, "bytes");
  assertEquals(ev.folders, { "Needs Review": 2, "Books & Publishing": 1, "(root)": 1 }, "top folders incl nested");
  assertEquals(ev.needs_review_count, 2, "backlog");
  assertEquals(ev.unfiled_count, 1, "root unfiled");
  assertEquals(ev.placeholder_count, 2, "placeholders separate");
  assertEquals(ev.oldest_unfiled.map((x) => x.path),
    ["loose-root.txt", "Needs Review/aaa-old.pdf", "Needs Review/bbb-new.pdf"], "oldest first");
  assertEquals(ev.contents_read, false, "metadata only");
  assertEquals(ev.modified, false, "never modifies");
  assertEquals(ev.bucket, "private-documents", "bucket");
  assertEquals(summarizeDocMetadata([], "2026-12-18", "t").total_objects, 0, "empty");
});

Deno.test("verifyDocEvidence ignores JSON key order, fails on drift or contents/modified", () => {
  const ev = summarizeDocMetadata(docObjects, "2026-12-18", "t");
  const reported = {
    ...ev,
    folders: Object.fromEntries(Object.entries(ev.folders).reverse()),
    oldest_unfiled: ev.oldest_unfiled.map((x) => Object.fromEntries(Object.entries(x).reverse())),
  };
  const v = verifyDocEvidence("job-1", reported, ev, "t");
  assertEquals(v.verified, true, "key order is not a mismatch");
  assertEquals(v.mismatches, [], "no mismatches");
  const changed = summarizeDocMetadata(docObjects.slice(1), "2026-12-18", "t");
  assertEquals(verifyDocEvidence("job-1", ev, changed, "t").verified, false, "drift");
  assertEquals(verifyDocEvidence("job-1", { ...ev, contents_read: true }, ev, "t").verified, false, "contents rejected");
  assertEquals(verifyDocEvidence("job-1", { ...ev, modified: true }, ev, "t").verified, false, "modified rejected");
  assertEquals(verifyDocEvidence("job-1", null, ev, "t").verified, false, "missing");
});

Deno.test("doc allowlist and idempotency key", () => {
  assertEquals(isAllowedActionType("doc_metadata_scan"), true, "doc allowed");
  assertEquals(isAllowedActionType("boss_verify_doc_scan"), true, "boss doc allowed");
  assertEquals(isAllowedActionType("doc_move_file"), false, "no move action");
  assertEquals(isAllowedActionType("doc_delete_file"), false, "no delete action");
  assertEquals(isAllowedActionType("doc_read_contents"), false, "no content read action");
  const key = docScanIdempotencyKey("11111111-1111-4111-8111-111111111111", "2026-12-18");
  assertEquals(key, "doc-scan:11111111-1111-4111-8111-111111111111:2026-12-18", "key");
  if (key.length < 8 || key.length > 160) throw new Error(`key length ${key.length} outside 8-160`);
});


const mailyTask = {
  id: "task-maily-1", title: "Introduce Integrity Rising to the library",
  notes: "I would love to connect about a free workshop for your patrons.",
  expected_outcome: "A reply from the library coordinator",
  assigned_to: "Maily", status: "Planned",
};

Deno.test("buildMailyDraft renders the deterministic pending template, never sent", () => {
  const ev = buildMailyDraft(mailyTask, "2026-12-18T18:00:00Z");
  assertEquals(ev.action, "maily_draft", "action");
  assertEquals(ev.draft_status, "pending_owner_approval", "pending");
  assertEquals(ev.sent, false, "never sent");
  assertEquals(ev.template_version, "maily-template-v1", "template");
  if (!ev.draft_subject.includes("Introduce Integrity Rising to the library")) {
    throw new Error(`subject missing title: ${ev.draft_subject}`);
  }
  if (!ev.draft_body.includes("free workshop for your patrons")) {
    throw new Error("body missing purpose from notes");
  }
  if (!ev.draft_body.endsWith("United by Truth, Driven by Purpose")) {
    throw new Error("body missing Integrity Rising sign-off");
  }
  // Purpose falls back notes -> expected_outcome -> title.
  const noNotes = buildMailyDraft({ ...mailyTask, notes: null }, "t");
  if (!noNotes.draft_body.includes("reply from the library coordinator")) {
    throw new Error("expected_outcome fallback failed");
  }
  const bare = buildMailyDraft({ ...mailyTask, notes: "  ", expected_outcome: null }, "t");
  if (!bare.draft_body.includes("Introduce Integrity Rising to the library")) {
    throw new Error("title fallback failed");
  }
  // Deterministic: same task + timestamp, identical draft.
  assertEquals(buildMailyDraft(mailyTask, "2026-12-18T18:00:00Z"), ev, "deterministic");
});

Deno.test("verifyMailyEvidence ignores JSON key order, fails on sent/pending/drift/send-job", () => {
  const ev = buildMailyDraft(mailyTask, "2026-12-18T18:00:00Z");
  const reported = Object.fromEntries(Object.entries(ev).reverse());
  const v = verifyMailyEvidence("job-1", reported, mailyTask, 0, "t");
  assertEquals(v.verified, true, "key order is not a mismatch");
  assertEquals(v.mismatches, [], "no mismatches");
  assertEquals(verifyMailyEvidence("job-1", { ...ev, sent: true }, mailyTask, 0, "t").verified,
    false, "sent=true rejected");
  assertEquals(verifyMailyEvidence("job-1", { ...ev, draft_status: "approved" }, mailyTask, 0, "t").verified,
    false, "non-pending rejected");
  assertEquals(verifyMailyEvidence("job-1", ev, { ...mailyTask, notes: "changed" }, 0, "t").verified,
    false, "task drift");
  assertEquals(verifyMailyEvidence("job-1", ev, { ...mailyTask, assigned_to: "Tasky" }, 0, "t").verified,
    false, "reassignment");
  assertEquals(verifyMailyEvidence("job-1", ev, mailyTask, 1, "t").verified,
    false, "send-type job exists");
  assertEquals(verifyMailyEvidence("job-1", null, mailyTask, 0, "t").verified, false, "missing");
  assertEquals(verifyMailyEvidence("job-1", ev, null, 0, "t").verified, false, "task gone");
});

Deno.test("maily allowlist and idempotency key", () => {
  assertEquals(isAllowedActionType("maily_draft"), true, "maily allowed");
  assertEquals(isAllowedActionType("boss_verify_maily_draft"), true, "boss maily allowed");
  assertEquals(isAllowedActionType("maily_send"), false, "no send action");
  assertEquals(isAllowedActionType("send_email"), false, "no email send action");
  assertEquals(isAllowedActionType("publish_post"), false, "no publish action");
  const key = mailyDraftIdempotencyKey("11111111-1111-4111-8111-111111111111");
  assertEquals(key, "maily-draft:11111111-1111-4111-8111-111111111111", "key");
  if (key.length < 8 || key.length > 160) throw new Error(`key length ${key.length} outside 8-160`);
});


const scoutTasks: TaskRow[] = [
  { id: "s1", title: "Research grants", status: "Planned", priority: "high",
    due_date: "2026-12-10", assigned_to: "Scout Bot", category: "Growth",
    created_at: "2026-11-01T00:00:00Z", notes: "no source yet", expected_outcome: null },
  { id: "s2", title: "Partner prospects", status: "In Progress", priority: "medium",
    due_date: null, assigned_to: "Brainy, Scout, Doc", category: "Growth",
    created_at: "2026-11-05T00:00:00Z", notes: "see https://example.org/list", expected_outcome: null },
  { id: "s3", title: "Old research", status: "Done", priority: "low",
    due_date: "2026-12-01", assigned_to: "scout", category: null,
    created_at: "2026-10-01T00:00:00Z", notes: null, expected_outcome: "www.example.com" },
  { id: "s4", title: "Blocked research", status: "Blocked", priority: "medium",
    due_date: "2027-01-15", assigned_to: "Scout Bot, Boss Bot", category: null,
    created_at: "2026-12-01T00:00:00Z", notes: null, expected_outcome: null },
  { id: "x1", title: "Not research", status: "Planned", priority: "high",
    due_date: "2026-12-10", assigned_to: "Scoutmaster", category: "Growth",
    created_at: "2026-11-01T00:00:00Z", notes: null, expected_outcome: null },
  { id: "x2", title: "Also not", status: "Planned", priority: "high",
    due_date: null, assigned_to: "Tasky", category: "Growth",
    created_at: "2026-11-01T00:00:00Z", notes: null, expected_outcome: null },
];

Deno.test("summarizeScout identifies Scout/Scout Bot tokens, counts queue honestly", () => {
  assertEquals(isScoutAssignee("Scout Bot"), true, "live Scout Bot");
  assertEquals(isScoutAssignee("Brainy, Scout, Doc"), true, "multi Scout");
  assertEquals(isScoutAssignee("scout bot."), true, "case/period");
  assertEquals(isScoutAssignee("Scoutmaster"), false, "no substring match");
  assertEquals(isScoutAssignee(null), false, "null");
  assertEquals(hasSourceUrl(scoutTasks[1]), true, "url in notes");
  assertEquals(hasSourceUrl(scoutTasks[0]), false, "no url");
  const ev = summarizeScout(scoutTasks, "2026-12-18", "t");
  assertEquals(ev.research_total, 4, "total");
  assertEquals(ev.research_open, 3, "open");
  assertEquals(ev.research_done, 1, "done");
  assertEquals(ev.blocked_count, 1, "blocked");
  assertEquals(ev.overdue_count, 1, "overdue open only");
  assertEquals(ev.undated_count, 1, "undated");
  assertEquals(ev.missing_evidence_count, 2, "open lacking URL");
  assertEquals(ev.with_source_count, 1, "open with URL");
  assertEquals(ev.multi_assignee_count, 2, "multi");
  assertEquals(ev.by_status, { Blocked: 1, Done: 1, "In Progress": 1, Planned: 1 }, "by status");
  assertEquals(ev.open_by_category, { "(uncategorized)": 1, Growth: 2 }, "by category");
  assertEquals(ev.oldest_research.map((t) => t.id), ["s1", "s2", "s4"], "oldest open first");
  assertEquals(ev.web_accessed, false, "no web");
  assertEquals(ev.findings_count, 0, "no findings");
  assertEquals(summarizeScout([], "2026-12-18", "t").research_open, 0, "empty");
});

Deno.test("verifyScoutEvidence ignores JSON key order, fails on drift or web/findings", () => {
  const ev = summarizeScout(scoutTasks, "2026-12-18", "t");
  const reported = {
    ...Object.fromEntries(Object.entries(ev).reverse()),
    by_status: Object.fromEntries(Object.entries(ev.by_status).reverse()),
    open_by_category: Object.fromEntries(Object.entries(ev.open_by_category).reverse()),
    oldest_research: ev.oldest_research.map((x) => Object.fromEntries(Object.entries(x).reverse())),
  };
  const v = verifyScoutEvidence("job-1", reported, ev, "t");
  assertEquals(v.verified, true, "key order is not a mismatch");
  assertEquals(v.mismatches, [], "no mismatches");
  const changed = summarizeScout(scoutTasks.slice(1), "2026-12-18", "t");
  assertEquals(verifyScoutEvidence("job-1", ev, changed, "t").verified, false, "drift");
  assertEquals(verifyScoutEvidence("job-1", { ...ev, web_accessed: true }, ev, "t").verified,
    false, "web access rejected");
  assertEquals(verifyScoutEvidence("job-1", { ...ev, findings_count: 3 }, ev, "t").verified,
    false, "invented findings rejected");
  assertEquals(verifyScoutEvidence("job-1", null, ev, "t").verified, false, "missing");
});

Deno.test("scout allowlist and idempotency key", () => {
  assertEquals(isAllowedActionType("scout_research_queue_scan"), true, "scout allowed");
  assertEquals(isAllowedActionType("boss_verify_scout_scan"), true, "boss scout allowed");
  assertEquals(isAllowedActionType("scout_web_research"), true, "web research allowed since Scout research slice");
  assertEquals(isAllowedActionType("boss_verify_scout_research"), true, "boss scout research allowed");
  assertEquals(isAllowedActionType("scout_publish_findings"), false, "no publish action");
  assertEquals(isAllowedActionType("fetch_url"), false, "no fetch action");
  const key = scoutScanIdempotencyKey("11111111-1111-4111-8111-111111111111", "2026-12-18");
  assertEquals(key, "scout-scan:11111111-1111-4111-8111-111111111111:2026-12-18", "key");
  if (key.length < 8 || key.length > 160) throw new Error(`key length ${key.length} outside 8-160`);
});

Deno.test("task edit validation: only status/assigned_to/due_date, never clear", () => {
  assertEquals(validateTaskEditValue("status", "In Progress"), "In Progress", "status ok");
  assertEquals(validateTaskEditValue("status", "Doing"), null, "bad status");
  assertEquals(validateTaskEditValue("due_date", "2026-12-31"), "2026-12-31", "date ok");
  assertEquals(validateTaskEditValue("due_date", "2026-02-30"), null, "impossible date");
  assertEquals(validateTaskEditValue("assigned_to", " Tasky "), "Tasky", "assignee trimmed");
  assertEquals(validateTaskEditValue("assigned_to", "  "), null, "never clear assignee");
  assertEquals(validateTaskEditValue("title", "New"), null, "title not editable");
  assertEquals(validateTaskEditValue("delete", "yes"), null, "no delete field");
  assertEquals(isAllowedActionType("task_edit_apply"), true, "apply allowed");
  assertEquals(isAllowedActionType("boss_verify_task_edit"), true, "boss verify allowed");
  assertEquals(isAllowedActionType("task_delete"), false, "no delete action");
});

const taskEditProposal: TaskEditProposal = {
  id: "p1", task_id: "t1", task_title: "Undated task", proposed_by_bot: "Deadline Bot",
  field_name: "due_date", current_value: null, proposed_value: "2026-12-31",
  reason: "Task has no due date", status: "applied",
  decided_by: "owner-1", decided_at: "2026-12-20T00:00:00Z",
  applied_at: "2026-12-20T00:01:00Z",
  task_status: "Planned", task_assigned_to: null, task_due_date: "2026-12-31",
};

Deno.test("verifyTaskEditEvidence passes only on applied approved exact value", () => {
  const ev = buildTaskEditEvidence(taskEditProposal, "2026-12-20T00:01:00Z");
  assertEquals(ev.deleted, false, "never deleted");
  assertEquals(verifyTaskEditEvidence("job-1", ev, taskEditProposal, "t").verified, true, "exact");
  assertEquals(verifyTaskEditEvidence("job-1", ev,
    { ...taskEditProposal, status: "pending", decided_by: null, decided_at: null }, "t").verified,
    false, "unapproved fails");
  assertEquals(verifyTaskEditEvidence("job-1", ev,
    { ...taskEditProposal, task_due_date: "2027-01-01" }, "t").verified, false, "drift fails");
  assertEquals(verifyTaskEditEvidence("job-1", { ...ev, deleted: true }, taskEditProposal, "t").verified,
    false, "delete claim fails");
  assertEquals(verifyTaskEditEvidence("job-1", ev, null, "t").verified, false, "missing fails");
});

Deno.test("doc read: path validation refuses traversal and placeholders", () => {
  assertEquals(validateDocRelativePath("Needs Review/abc-notes.md"), "Needs Review/abc-notes.md", "ok path");
  assertEquals(validateDocRelativePath("../secret.txt"), null, "traversal");
  assertEquals(validateDocRelativePath("/etc/passwd"), null, "absolute");
  assertEquals(validateDocRelativePath("a\\b.txt"), null, "backslash");
  assertEquals(validateDocRelativePath("Needs Review/.folder"), null, "placeholder");
  assertEquals(validateDocRelativePath(""), null, "empty");
  assertEquals(isDocReadablePath("a/notes.md"), true, "md readable");
  assertEquals(isDocReadablePath("a/book.pdf"), false, "pdf not in this slice");
  assertEquals(isDocReadablePath("a/photo.png"), false, "image not readable");
  assertEquals(isAllowedActionType("doc_read_file"), true, "read allowed");
  assertEquals(isAllowedActionType("doc_delete_file"), false, "no delete action");
  assertEquals(isAllowedActionType("doc_rename_file"), false, "no rename action");
});

Deno.test("doc read evidence + Boss verify by fresh re-read", () => {
  const ev = buildDocReadEvidence({
    path: "Needs Review/abc-notes.md", text: "hello brave world\nsecond line",
    sha256: "a".repeat(64), sizeBytes: 30, readAt: "2026-12-25T10:00:00Z",
  });
  assertEquals(ev.contents_read, true, "contents read");
  assertEquals(ev.modified, false, "not modified");
  assertEquals(ev.word_count, 5, "words");
  assertEquals(verifyDocReadEvidence("job-1", ev, ev, "t").verified, true, "exact");
  assertEquals(verifyDocReadEvidence("job-1", ev,
    { ...ev, sha256: "b".repeat(64) }, "t").verified, false, "changed file fails");
  assertEquals(verifyDocReadEvidence("job-1", { ...ev, modified: true }, ev, "t").verified,
    false, "modified claim fails");
  assertEquals(verifyDocReadEvidence("job-1", ev, null, "t").verified, false, "missing fails");
});

Deno.test("doc move: same filename only, never rename or stay put", () => {
  assertEquals(validateDocMove("Needs Review/abc-notes.md", "02_Books & Publishing"),
    "02_Books & Publishing/abc-notes.md", "move keeps filename");
  assertEquals(validateDocMove("Needs Review/abc-notes.md", "Needs Review"), null, "same place");
  assertEquals(validateDocMove("../abc.md", "Books"), null, "traversal source");
  assertEquals(validateDocMove("Needs Review/abc.md", "../Books"), null, "traversal dest");
  assertEquals(isAllowedActionType("doc_move_file"), true, "move allowed");
  assertEquals(isAllowedActionType("boss_verify_doc_move"), true, "boss move allowed");
});

const docMoveProposal: DocMoveProposal = {
  id: "mp1", source_path: "Needs Review/abc-notes.md",
  dest_folder: "02_Books & Publishing", dest_path: "02_Books & Publishing/abc-notes.md",
  reason: "Belongs with books", status: "applied",
  decided_by: "owner-1", decided_at: "2026-12-25T10:00:00Z",
  applied_at: "2026-12-25T10:01:00Z",
};

Deno.test("verifyDocMoveEvidence passes only on applied approved move", () => {
  const ev = buildDocMoveEvidence(docMoveProposal, "2026-12-25T10:01:00Z");
  assertEquals(ev.renamed, false, "never renamed");
  assertEquals(verifyDocMoveEvidence("job-1", ev, docMoveProposal, false, true, "t").verified,
    true, "exact");
  assertEquals(verifyDocMoveEvidence("job-1", ev,
    { ...docMoveProposal, status: "pending", decided_by: null, decided_at: null },
    false, true, "t").verified, false, "unapproved fails");
  assertEquals(verifyDocMoveEvidence("job-1", ev, docMoveProposal, true, true, "t").verified,
    false, "source still there fails");
  assertEquals(verifyDocMoveEvidence("job-1", ev, docMoveProposal, false, false, "t").verified,
    false, "dest missing fails");
  assertEquals(verifyDocMoveEvidence("job-1", { ...ev, deleted: true },
    docMoveProposal, false, true, "t").verified, false, "delete claim fails");
});
