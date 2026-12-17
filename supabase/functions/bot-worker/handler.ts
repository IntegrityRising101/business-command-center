// Pure handler logic for the Bot Execution Engine (Deadline Bot + Tasky slices).
// No I/O here so it can be unit-tested without Supabase or Deno globals.

export interface TaskRow {
  id: string;
  title: string;
  status: string;
  priority: string | null;
  due_date: string | null; // YYYY-MM-DD
  assigned_to: string | null;
}

export interface DeadlineEvidence {
  action: "deadline_scan";
  scanned_at: string;
  scan_date: string;
  due_soon_days: number;
  counts: { open: number; overdue: number; due_today: number; due_soon: number; undated: number };
  overdue: Array<{ id: string; title: string; due_date: string; priority: string | null; assigned_to: string | null }>;
  due_soon: Array<{ id: string; title: string; due_date: string; priority: string | null; assigned_to: string | null }>;
  undated_task_ids: string[];
  truncated: boolean;
}

const LIST_CAP = 100;

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function summarizeDeadlines(
  tasks: TaskRow[],
  scanDate: string,
  scannedAt: string,
  dueSoonDays = 7,
): DeadlineEvidence {
  const open = tasks.filter((t) => t.status !== "Done");
  const soonLimit = addDays(scanDate, dueSoonDays);
  const overdue = open.filter((t) => t.due_date !== null && t.due_date < scanDate);
  const dueToday = open.filter((t) => t.due_date === scanDate);
  const dueSoon = open.filter(
    (t) => t.due_date !== null && t.due_date > scanDate && t.due_date <= soonLimit,
  );
  const undated = open.filter((t) => t.due_date === null);
  const brief = (t: TaskRow) => ({
    id: t.id,
    title: t.title,
    due_date: t.due_date as string,
    priority: t.priority,
    assigned_to: t.assigned_to,
  });
  const byDue = (a: TaskRow, b: TaskRow) => String(a.due_date).localeCompare(String(b.due_date));
  return {
    action: "deadline_scan",
    scanned_at: scannedAt,
    scan_date: scanDate,
    due_soon_days: dueSoonDays,
    counts: {
      open: open.length,
      overdue: overdue.length,
      due_today: dueToday.length,
      due_soon: dueSoon.length,
      undated: undated.length,
    },
    overdue: [...overdue].sort(byDue).slice(0, LIST_CAP).map(brief),
    due_soon: [...dueToday, ...dueSoon].sort(byDue).slice(0, LIST_CAP).map(brief),
    undated_task_ids: undated.slice(0, LIST_CAP).map((t) => t.id),
    truncated:
      overdue.length > LIST_CAP || dueToday.length + dueSoon.length > LIST_CAP || undated.length > LIST_CAP,
  };
}

export interface VerificationResult {
  action: "boss_verify_deadline_scan";
  verified: boolean;
  verified_at: string;
  parent_job_id: string;
  reported_counts: DeadlineEvidence["counts"] | null;
  fresh_counts: DeadlineEvidence["counts"];
  mismatches: string[];
}

// Boss verification: evidence must exist with required keys, and its counts
// must match a fresh scan. A mismatch is recorded honestly (verified=false),
// never silently overwritten.
export function verifyDeadlineEvidence(
  parentJobId: string,
  reported: unknown,
  fresh: DeadlineEvidence,
  verifiedAt: string,
): VerificationResult {
  const mismatches: string[] = [];
  const rep = (reported ?? {}) as Partial<DeadlineEvidence>;
  if (rep.action !== "deadline_scan") mismatches.push("evidence.action is not deadline_scan");
  if (!rep.scanned_at) mismatches.push("evidence.scanned_at missing");
  if (!rep.counts) mismatches.push("evidence.counts missing");
  const reportedCounts = rep.counts ?? null;
  if (reportedCounts) {
    (Object.keys(fresh.counts) as Array<keyof DeadlineEvidence["counts"]>).forEach((k) => {
      if (reportedCounts[k] !== fresh.counts[k]) {
        mismatches.push(`counts.${k}: reported ${reportedCounts[k]}, fresh ${fresh.counts[k]}`);
      }
    });
  }
  return {
    action: "boss_verify_deadline_scan",
    verified: mismatches.length === 0,
    verified_at: verifiedAt,
    parent_job_id: parentJobId,
    reported_counts: reportedCounts,
    fresh_counts: fresh.counts,
    mismatches,
  };
}

// Handler allowlist: the ONLY action types the worker may execute.
// Deliberately no publish/send/spend/deploy/security handlers. Tasky writes
// are limited to the guarded status lifecycle in tasky_update_task_status.
export const ALLOWED_ACTION_TYPES = [
  "deadline_scan",
  "boss_verify_deadline_scan",
  "tasky_execute_task",
  "boss_verify_tasky_task",
] as const;
export type AllowedActionType = (typeof ALLOWED_ACTION_TYPES)[number];

export function isAllowedActionType(value: unknown): value is AllowedActionType {
  return typeof value === "string" && (ALLOWED_ACTION_TYPES as readonly string[]).includes(value);
}

export function deadlineScanIdempotencyKey(userId: string, scanDate: string): string {
  return `deadline-scan:${userId}:${scanDate}`;
}

// ---------------------------------------------------------------------------
// Tasky slice: tasky_execute_task + boss_verify_tasky_task
// Work product is a structured task check + guarded status lifecycle.
// No content editing, publishing, sending, spending, or deploying.
// ---------------------------------------------------------------------------

export interface TaskCheck {
  task_id: string;
  title: string;
  status: string;
  assigned_to: string | null;
  due_date: string | null;
  steps: { total: number; done: number; open: number; blocked: number; overdue: number };
}

export interface TaskyEvidence {
  action: "tasky_execute_task";
  task_id: string;
  before_status: string;
  after_status: string;
  steps: TaskCheck["steps"];
  due_state: "overdue" | "due_today" | "upcoming" | "undated" | "done";
  blockers: string[];
  executed_at: string;
}

export function taskyTaskIdempotencyKey(taskId: string): string {
  return `tasky-task:${taskId}`;
}

// Decide the honest final status from a fresh task check. Done only when
// every step is Done (or there are no steps); Blocked only when a step is
// Blocked; otherwise the task stays In Progress with named blockers.
export function decideTaskyOutcome(
  check: TaskCheck,
  today: string,
  executedAt: string,
): TaskyEvidence {
  const blockers: string[] = [];
  let after = check.status;
  if (check.status === "Done") {
    after = "Done";
  } else if (check.steps.open === 0) {
    after = "Done";
  } else if (check.steps.blocked > 0) {
    after = "Blocked";
    blockers.push(`${check.steps.blocked} step(s) are Blocked`);
    if (check.steps.open > check.steps.blocked) {
      blockers.push(`${check.steps.open - check.steps.blocked} other step(s) still open`);
    }
  } else {
    after = "In Progress";
    blockers.push(`${check.steps.open} step(s) still open`);
  }
  if (!check.due_date && after !== "Done") blockers.push("task has no due date");
  if (check.assigned_to !== "Tasky") blockers.push(`task is assigned to ${check.assigned_to ?? "nobody"}, not Tasky`);
  const dueState: TaskyEvidence["due_state"] =
    after === "Done" ? "done"
    : !check.due_date ? "undated"
    : check.due_date < today ? "overdue"
    : check.due_date === today ? "due_today"
    : "upcoming";
  return {
    action: "tasky_execute_task",
    task_id: check.task_id,
    before_status: check.status,
    after_status: after,
    steps: check.steps,
    due_state: dueState,
    blockers,
    executed_at: executedAt,
  };
}

export interface TaskyVerificationResult {
  action: "boss_verify_tasky_task";
  verified: boolean;
  verified_at: string;
  parent_job_id: string;
  task_id: string | null;
  reported_after_status: string | null;
  fresh_status: string | null;
  mismatches: string[];
}

// Boss re-reads the task fresh: assignment, final status, and step counts
// must match Tasky's evidence. Drift is recorded honestly, never overwritten.
export function verifyTaskyEvidence(
  parentJobId: string,
  reported: unknown,
  fresh: TaskCheck | null,
  verifiedAt: string,
): TaskyVerificationResult {
  const mismatches: string[] = [];
  const rep = (reported ?? {}) as Partial<TaskyEvidence>;
  if (rep.action !== "tasky_execute_task") mismatches.push("evidence.action is not tasky_execute_task");
  if (!rep.task_id) mismatches.push("evidence.task_id missing");
  if (!rep.after_status) mismatches.push("evidence.after_status missing");
  if (!rep.steps) mismatches.push("evidence.steps missing");
  if (!fresh) {
    mismatches.push("task not found on fresh read");
  } else {
    if (rep.task_id && fresh.task_id !== rep.task_id) mismatches.push("task_id does not match fresh task");
    if (fresh.assigned_to !== "Tasky") {
      mismatches.push(`assigned_to is ${fresh.assigned_to ?? "null"}, not Tasky`);
    }
    if (rep.after_status && fresh.status !== rep.after_status) {
      mismatches.push(`status: reported ${rep.after_status}, fresh ${fresh.status}`);
    }
    if (rep.steps) {
      (Object.keys(fresh.steps) as Array<keyof TaskCheck["steps"]>).forEach((k) => {
        if (rep.steps![k] !== fresh.steps[k]) {
          mismatches.push(`steps.${k}: reported ${rep.steps![k]}, fresh ${fresh.steps[k]}`);
        }
      });
    }
  }
  return {
    action: "boss_verify_tasky_task",
    verified: mismatches.length === 0,
    verified_at: verifiedAt,
    parent_job_id: parentJobId,
    task_id: rep.task_id ?? fresh?.task_id ?? null,
    reported_after_status: rep.after_status ?? null,
    fresh_status: fresh?.status ?? null,
    mismatches,
  };
}
