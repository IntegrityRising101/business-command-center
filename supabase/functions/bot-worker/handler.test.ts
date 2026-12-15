// Deno tests for the pure handler logic. Run: deno test handler.test.ts
import {
  deadlineScanIdempotencyKey,
  isAllowedActionType,
  summarizeDeadlines,
  verifyDeadlineEvidence,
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

Deno.test("allowlist contains only read-only v1 handlers", () => {
  assertEquals(isAllowedActionType("deadline_scan"), true, "deadline");
  assertEquals(isAllowedActionType("boss_verify_deadline_scan"), true, "verify");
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
