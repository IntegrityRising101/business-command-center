// Deno tests for the pure handler logic. Run: deno test handler.test.ts
import {
  brainyScanIdempotencyKey,
  deadlineScanIdempotencyKey,
  decideTaskyOutcome,
  isAllowedActionType,
  summarizeBrainy,
  summarizeDeadlines,
  taskyTaskIdempotencyKey,
  verifyBrainyEvidence,
  verifyDeadlineEvidence,
  verifyTaskyEvidence,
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

Deno.test("allowlist contains only deadline + tasky + brainy handlers", () => {
  assertEquals(isAllowedActionType("deadline_scan"), true, "deadline");
  assertEquals(isAllowedActionType("boss_verify_deadline_scan"), true, "verify");
  assertEquals(isAllowedActionType("tasky_execute_task"), true, "tasky");
  assertEquals(isAllowedActionType("boss_verify_tasky_task"), true, "tasky verify");
  assertEquals(isAllowedActionType("brainy_analysis_scan"), true, "brainy");
  assertEquals(isAllowedActionType("boss_verify_brainy_scan"), true, "brainy verify");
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

Deno.test("verifyBrainyEvidence ignores JSON key order in breakdowns", () => {
  // Regression: live proof 2026-12-18 — evidence stored in Postgres jsonb
  // came back with keys reordered and Boss reported false mismatches.
  const ev = summarizeBrainy(brainyTasks, "2026-12-18", "2026-12-18T16:00:00Z");
  const reorder = (o: Record<string, number>) =>
    Object.fromEntries(Object.entries(o).reverse());
  const reported = {
    ...ev,
    by_status: reorder(ev.by_status),
    open_by_priority: reorder(ev.open_by_priority),
    open_by_assignee: reorder(ev.open_by_assignee),
    open_by_category: reorder(ev.open_by_category),
  };
  const result = verifyBrainyEvidence("job-1", reported, ev, "t");
  assertEquals(result.verified, true, "reordered keys still verify");
  assertEquals(result.mismatches, [], "no mismatches");
});

Deno.test("brainy idempotency key is stable per owner per day and within live limits", () => {
  const key = brainyScanIdempotencyKey("11111111-1111-4111-8111-111111111111", "2026-12-18");
  assertEquals(key, "brainy-scan:11111111-1111-4111-8111-111111111111:2026-12-18", "key");
  if (key.length < 8 || key.length > 160) throw new Error(`key length ${key.length} outside 8-160`);
});
