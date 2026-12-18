// Pure handler logic for the Bot Execution Engine (Deadline + Tasky + Brainy + Secretary + Program Manager + Build Secretary).
// No I/O here so it can be unit-tested without Supabase or Deno globals.

export interface TaskRow {
  id: string;
  title: string;
  status: string;
  priority: string | null;
  due_date: string | null; // YYYY-MM-DD
  assigned_to: string | null;
  category?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  completed_at?: string | null;
  expected_outcome?: string | null;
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

// Canonical JSON: object keys sorted at every level. Evidence stored in
// Postgres jsonb comes back with keys reordered, so Boss verification must
// compare canonical forms, never raw JSON.stringify (Brainy lesson).
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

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
  "brainy_analysis_scan",
  "boss_verify_brainy_scan",
  "secretary_daily_report",
  "boss_verify_secretary_report",
  "pm_delivery_scan",
  "boss_verify_pm_scan",
  "build_records_scan",
  "boss_verify_build_scan",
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

// ---------------------------------------------------------------------------
// Brainy slice: brainy_analysis_scan + boss_verify_brainy_scan
// Read-only pattern analysis. Brainy recommends; it never reassigns,
// reschedules, publishes, sends, spends, or deploys.
// ---------------------------------------------------------------------------

export interface BrainyEvidence {
  action: "brainy_analysis_scan";
  scanned_at: string;
  scan_date: string;
  stale_days: number;
  counts: {
    total: number; open: number; done: number; blocked: number;
    unassigned_open: number; undated_open: number; overdue_open: number;
    stale_open: number; completed_last_7_days: number;
  };
  by_status: Record<string, number>;
  open_by_priority: Record<string, number>;
  open_by_assignee: Record<string, number>;
  open_by_category: Record<string, number>;
  oldest_open: Array<{ id: string; title: string; status: string; assigned_to: string | null; due_date: string | null; created_at: string | null }>;
  blocked: Array<{ id: string; title: string; assigned_to: string | null; due_date: string | null }>;
  recommendations: string[];
  truncated: boolean;
}

function countBy(tasks: TaskRow[], key: (t: TaskRow) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const t of tasks) out[key(t)] = (out[key(t)] ?? 0) + 1;
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

export function brainyScanIdempotencyKey(userId: string, scanDate: string): string {
  return `brainy-scan:${userId}:${scanDate}`;
}

export function summarizeBrainy(
  tasks: TaskRow[],
  scanDate: string,
  scannedAt: string,
  staleDays = 14,
): BrainyEvidence {
  const open = tasks.filter((t) => t.status !== "Done");
  const done = tasks.filter((t) => t.status === "Done");
  const staleBefore = addDays(scanDate, -staleDays);
  const weekAgo = addDays(scanDate, -7);
  const datePart = (v: string | null | undefined) => (v ? v.slice(0, 10) : null);
  const blocked = open.filter((t) => t.status === "Blocked");
  const unassigned = open.filter((t) => !t.assigned_to);
  const undated = open.filter((t) => !t.due_date);
  const overdue = open.filter((t) => t.due_date !== null && t.due_date < scanDate);
  const stale = open.filter((t) => {
    const updated = datePart(t.updated_at) ?? datePart(t.created_at);
    return updated !== null && updated < staleBefore;
  });
  const completedRecent = done.filter((t) => {
    const completed = datePart(t.completed_at);
    return completed !== null && completed >= weekAgo && completed <= scanDate;
  });
  const openByAssignee = countBy(open, (t) => t.assigned_to ?? "unassigned");
  const recommendations: string[] = [];
  if (blocked.length) recommendations.push(`Review ${blocked.length} blocked task(s) first; blocked work hides the next step.`);
  if (overdue.length) recommendations.push(`Re-date or close ${overdue.length} overdue open task(s) so the board tells the truth.`);
  if (unassigned.length) recommendations.push(`Assign an owner to ${unassigned.length} unassigned open task(s), or park them deliberately.`);
  if (undated.length) recommendations.push(`Give ${undated.length} undated open task(s) a due date or a review date.`);
  if (stale.length) recommendations.push(`Check ${stale.length} stale open task(s) untouched for over ${staleDays} days; revive, shrink, or close them.`);
  const overloaded = Object.entries(openByAssignee).filter(([name, n]) => name !== "unassigned" && n >= 20);
  for (const [name, n] of overloaded) recommendations.push(`${name} carries ${n} open tasks; consider spreading or sequencing that load.`);
  if (!recommendations.length) recommendations.push("Board looks balanced: no blocked, overdue, unassigned, undated, or stale open tasks found.");
  const oldest = [...open].sort((a, b) =>
    String(a.created_at ?? "9999").localeCompare(String(b.created_at ?? "9999")));
  return {
    action: "brainy_analysis_scan",
    scanned_at: scannedAt,
    scan_date: scanDate,
    stale_days: staleDays,
    counts: {
      total: tasks.length, open: open.length, done: done.length,
      blocked: blocked.length, unassigned_open: unassigned.length,
      undated_open: undated.length, overdue_open: overdue.length,
      stale_open: stale.length, completed_last_7_days: completedRecent.length,
    },
    by_status: countBy(tasks, (t) => t.status),
    open_by_priority: countBy(open, (t) => t.priority ?? "none"),
    open_by_assignee: openByAssignee,
    open_by_category: countBy(open, (t) => t.category ?? "uncategorized"),
    oldest_open: oldest.slice(0, LIST_CAP).map((t) => ({
      id: t.id, title: t.title, status: t.status,
      assigned_to: t.assigned_to, due_date: t.due_date,
      created_at: t.created_at ?? null,
    })),
    blocked: blocked.slice(0, LIST_CAP).map((t) => ({
      id: t.id, title: t.title, assigned_to: t.assigned_to, due_date: t.due_date,
    })),
    recommendations,
    truncated: oldest.length > LIST_CAP || blocked.length > LIST_CAP,
  };
}

export interface BrainyVerificationResult {
  action: "boss_verify_brainy_scan";
  verified: boolean;
  verified_at: string;
  parent_job_id: string;
  reported_counts: BrainyEvidence["counts"] | null;
  fresh_counts: BrainyEvidence["counts"];
  mismatches: string[];
}

// Boss re-scans and compares counts plus the grouped breakdowns. Drift is
// recorded honestly (verified=false), never silently overwritten.
export function verifyBrainyEvidence(
  parentJobId: string,
  reported: unknown,
  fresh: BrainyEvidence,
  verifiedAt: string,
): BrainyVerificationResult {
  const mismatches: string[] = [];
  const rep = (reported ?? {}) as Partial<BrainyEvidence>;
  if (rep.action !== "brainy_analysis_scan") mismatches.push("evidence.action is not brainy_analysis_scan");
  if (!rep.scanned_at) mismatches.push("evidence.scanned_at missing");
  if (!rep.counts) mismatches.push("evidence.counts missing");
  const reportedCounts = rep.counts ?? null;
  if (reportedCounts) {
    (Object.keys(fresh.counts) as Array<keyof BrainyEvidence["counts"]>).forEach((k) => {
      if (reportedCounts[k] !== fresh.counts[k]) {
        mismatches.push(`counts.${k}: reported ${reportedCounts[k]}, fresh ${fresh.counts[k]}`);
      }
    });
  }
  const groups = ["by_status", "open_by_priority", "open_by_assignee", "open_by_category"] as const;
  for (const g of groups) {
    if (canonicalJson(rep[g] ?? null) !== canonicalJson(fresh[g])) {
      mismatches.push(`${g}: reported ${canonicalJson(rep[g] ?? null)}, fresh ${canonicalJson(fresh[g])}`);
    }
  }
  return {
    action: "boss_verify_brainy_scan",
    verified: mismatches.length === 0,
    verified_at: verifiedAt,
    parent_job_id: parentJobId,
    reported_counts: reportedCounts,
    fresh_counts: fresh.counts,
    mismatches,
  };
}


// ---------------------------------------------------------------------------
// Secretary slice: secretary_daily_report + boss_verify_secretary_report
// Deterministic daily report from tasks + bot_jobs. Job output only:
// never written to daily_logs, never sent or published anywhere.
// ---------------------------------------------------------------------------

export interface BotJobRow {
  id: string;
  title: string;
  status: string;
  action_type: string | null;
  approval_status: string | null;
  created_at?: string | null;
  completed_at?: string | null;
  verified_at?: string | null;
}

export interface SecretaryEvidence {
  action: "secretary_daily_report";
  report_date: string;
  timezone: "America/Chicago";
  scanned_at: string;
  counts: {
    tasks_completed: number; tasks_created: number; tasks_overdue: number;
    tasks_open: number; bot_jobs_completed: number; bot_jobs_failed: number;
    bot_jobs_verified: number; awaiting_approval: number;
  };
  completed_titles: string[];
  overdue_titles: string[];
  awaiting_approval_titles: string[];
  truncated: boolean;
  summary: string;
}

export function secretaryReportIdempotencyKey(userId: string, reportDate: string): string {
  return `secretary-report:${userId}:${reportDate}`;
}

// Calendar date (YYYY-MM-DD) of a timestamp in America/Chicago, so a
// completion at 1 AM UTC still belongs to the previous Chicago evening.
export function chicagoDate(timestamp: string | null | undefined): string | null {
  if (!timestamp) return null;
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(d);
  const get = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

const SECRETARY_TITLE_CAP = 10;
// The report chain excludes itself from bot-job counts, so Boss recounting
// after the Secretary job completes still sees the same numbers.
const SELF_ACTIONS = new Set(["secretary_daily_report", "boss_verify_secretary_report"]);

export function summarizeSecretary(
  tasks: TaskRow[],
  jobs: BotJobRow[],
  reportDate: string,
  scannedAt: string,
): SecretaryEvidence {
  const completed = tasks.filter((t) => chicagoDate(t.completed_at) === reportDate);
  const created = tasks.filter((t) => chicagoDate(t.created_at) === reportDate);
  const open = tasks.filter((t) => t.status !== "Done");
  const overdue = open.filter((t) => t.due_date !== null && t.due_date < reportDate);
  const countable = jobs.filter((j) => !SELF_ACTIONS.has(j.action_type ?? ""));
  const jobsCompleted = countable.filter(
    (j) => j.status === "completed" && chicagoDate(j.completed_at) === reportDate);
  const jobsFailed = countable.filter(
    (j) => j.status === "failed" && chicagoDate(j.completed_at) === reportDate);
  const jobsVerified = countable.filter((j) => chicagoDate(j.verified_at) === reportDate);
  const awaiting = countable.filter(
    (j) => j.approval_status === "pending" || j.status === "needs_approval");
  const titles = (rows: Array<{ title: string }>) =>
    rows.map((r) => r.title).sort((a, b) => a.localeCompare(b)).slice(0, SECRETARY_TITLE_CAP);
  const counts = {
    tasks_completed: completed.length,
    tasks_created: created.length,
    tasks_overdue: overdue.length,
    tasks_open: open.length,
    bot_jobs_completed: jobsCompleted.length,
    bot_jobs_failed: jobsFailed.length,
    bot_jobs_verified: jobsVerified.length,
    awaiting_approval: awaiting.length,
  };
  const summary =
    `Secretary report for ${reportDate}: ${counts.tasks_completed} task(s) completed, ` +
    `${counts.tasks_created} created, ${counts.tasks_open} still open ` +
    `(${counts.tasks_overdue} overdue). Bot jobs: ${counts.bot_jobs_completed} completed, ` +
    `${counts.bot_jobs_failed} failed, ${counts.bot_jobs_verified} Boss-verified, ` +
    `${counts.awaiting_approval} awaiting approval.`;
  return {
    action: "secretary_daily_report",
    report_date: reportDate,
    timezone: "America/Chicago",
    scanned_at: scannedAt,
    counts,
    completed_titles: titles(completed),
    overdue_titles: titles(overdue),
    awaiting_approval_titles: titles(awaiting),
    truncated: completed.length > SECRETARY_TITLE_CAP ||
      overdue.length > SECRETARY_TITLE_CAP || awaiting.length > SECRETARY_TITLE_CAP,
    summary,
  };
}

export interface SecretaryVerificationResult {
  action: "boss_verify_secretary_report";
  verified: boolean;
  verified_at: string;
  parent_job_id: string;
  reported_counts: SecretaryEvidence["counts"] | null;
  fresh_counts: SecretaryEvidence["counts"];
  mismatches: string[];
}

// Boss recounts the same windows; counts and title lists must match
// canonically (key order and title order never cause false mismatches).
export function verifySecretaryEvidence(
  parentJobId: string,
  reported: unknown,
  fresh: SecretaryEvidence,
  verifiedAt: string,
): SecretaryVerificationResult {
  const mismatches: string[] = [];
  const rep = (reported ?? {}) as Partial<SecretaryEvidence>;
  if (rep.action !== "secretary_daily_report") mismatches.push("evidence.action is not secretary_daily_report");
  if (!rep.scanned_at) mismatches.push("evidence.scanned_at missing");
  if (rep.report_date !== fresh.report_date) {
    mismatches.push(`report_date: reported ${rep.report_date ?? "null"}, fresh ${fresh.report_date}`);
  }
  if (!rep.counts) mismatches.push("evidence.counts missing");
  const reportedCounts = rep.counts ?? null;
  if (reportedCounts && canonicalJson(reportedCounts) !== canonicalJson(fresh.counts)) {
    (Object.keys(fresh.counts) as Array<keyof SecretaryEvidence["counts"]>).forEach((k) => {
      if (reportedCounts[k] !== fresh.counts[k]) {
        mismatches.push(`counts.${k}: reported ${reportedCounts[k]}, fresh ${fresh.counts[k]}`);
      }
    });
  }
  const titleFields = ["completed_titles", "overdue_titles", "awaiting_approval_titles"] as const;
  for (const f of titleFields) {
    const reportedTitles = [...(rep[f] ?? [])].sort((a, b) => a.localeCompare(b));
    if (canonicalJson(reportedTitles) !== canonicalJson(fresh[f])) {
      mismatches.push(`${f}: reported ${canonicalJson(reportedTitles)}, fresh ${canonicalJson(fresh[f])}`);
    }
  }
  return {
    action: "boss_verify_secretary_report",
    verified: mismatches.length === 0,
    verified_at: verifiedAt,
    parent_job_id: parentJobId,
    reported_counts: reportedCounts,
    fresh_counts: fresh.counts,
    mismatches,
  };
}


// ---------------------------------------------------------------------------
// Program Manager slice: pm_delivery_scan + boss_verify_pm_scan
// Read-only delivery-risk report by lane (tasks.category). PM flags only:
// never reassigns, reschedules, publishes, sends, spends, or deploys.
// Boss assigns/verifies; PM reports risk; Build Secretary records detail.
// ---------------------------------------------------------------------------

export interface PmLane {
  open: number; overdue: number; blocked: number; unassigned: number; undated: number;
}

export interface PmTaskBrief {
  id: string; title: string; lane: string; status: string;
  priority: string | null; due_date: string | null; assigned_to: string | null;
}

export interface PmEvidence {
  action: "pm_delivery_scan";
  scanned_at: string;
  scan_date: string;
  total_open: number;
  lanes: Record<string, PmLane>;
  risk_count: number;
  risk_tasks: PmTaskBrief[];
  multi_assignee_count: number;
  multi_assignee_tasks: PmTaskBrief[];
  truncated: boolean;
}

export function pmScanIdempotencyKey(userId: string, scanDate: string): string {
  return `pm-scan:${userId}:${scanDate}`;
}

const PM_LIST_CAP = 25;

function pmLaneName(category: string | null | undefined): string {
  return category && category.trim() ? category : "(uncategorized)";
}

function isMultiAssignee(assignedTo: string | null): boolean {
  if (!assignedTo) return false;
  return assignedTo.split(",").map((x) => x.trim()).filter(Boolean).length > 1;
}

export function summarizeProgramManager(
  tasks: TaskRow[],
  scanDate: string,
  scannedAt: string,
): PmEvidence {
  const open = tasks.filter((t) => t.status !== "Done");
  const lanes: Record<string, PmLane> = {};
  for (const t of open) {
    const lane = pmLaneName(t.category);
    const entry = lanes[lane] ?? { open: 0, overdue: 0, blocked: 0, unassigned: 0, undated: 0 };
    entry.open += 1;
    if (t.due_date !== null && t.due_date < scanDate) entry.overdue += 1;
    if (t.status === "Blocked") entry.blocked += 1;
    if (!t.assigned_to || !t.assigned_to.trim()) entry.unassigned += 1;
    if (!t.due_date) entry.undated += 1;
    lanes[lane] = entry;
  }
  const sortedLanes = Object.fromEntries(
    Object.entries(lanes).sort(([a], [b]) => a.localeCompare(b)));
  const brief = (t: TaskRow): PmTaskBrief => ({
    id: t.id, title: t.title, lane: pmLaneName(t.category), status: t.status,
    priority: t.priority, due_date: t.due_date, assigned_to: t.assigned_to,
  });
  const byDueThenTitle = (a: TaskRow, b: TaskRow) =>
    String(a.due_date ?? "9999-12-31").localeCompare(String(b.due_date ?? "9999-12-31")) ||
    a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
  const risk = open.filter((t) =>
    t.status === "Blocked" ||
    (t.priority === "high" && t.due_date !== null && t.due_date < scanDate));
  const multi = open.filter((t) => isMultiAssignee(t.assigned_to));
  return {
    action: "pm_delivery_scan",
    scanned_at: scannedAt,
    scan_date: scanDate,
    total_open: open.length,
    lanes: sortedLanes,
    risk_count: risk.length,
    risk_tasks: [...risk].sort(byDueThenTitle).slice(0, PM_LIST_CAP).map(brief),
    multi_assignee_count: multi.length,
    multi_assignee_tasks: [...multi].sort(byDueThenTitle).slice(0, PM_LIST_CAP).map(brief),
    truncated: risk.length > PM_LIST_CAP || multi.length > PM_LIST_CAP,
  };
}

export interface PmVerificationResult {
  action: "boss_verify_pm_scan";
  verified: boolean;
  verified_at: string;
  parent_job_id: string;
  reported_total_open: number | null;
  fresh_total_open: number;
  mismatches: string[];
}

// Boss recounts lanes, risks, and multi-assignee flags; canonical compare
// so lane key order (jsonb) never causes false mismatches.
export function verifyPmEvidence(
  parentJobId: string,
  reported: unknown,
  fresh: PmEvidence,
  verifiedAt: string,
): PmVerificationResult {
  const mismatches: string[] = [];
  const rep = (reported ?? {}) as Partial<PmEvidence>;
  if (rep.action !== "pm_delivery_scan") mismatches.push("evidence.action is not pm_delivery_scan");
  if (!rep.scanned_at) mismatches.push("evidence.scanned_at missing");
  if (rep.scan_date !== fresh.scan_date) {
    mismatches.push(`scan_date: reported ${rep.scan_date ?? "null"}, fresh ${fresh.scan_date}`);
  }
  if (rep.total_open !== fresh.total_open) {
    mismatches.push(`total_open: reported ${rep.total_open ?? "null"}, fresh ${fresh.total_open}`);
  }
  if (canonicalJson(rep.lanes ?? null) !== canonicalJson(fresh.lanes)) {
    mismatches.push(`lanes: reported ${canonicalJson(rep.lanes ?? null)}, fresh ${canonicalJson(fresh.lanes)}`);
  }
  if (rep.risk_count !== fresh.risk_count) {
    mismatches.push(`risk_count: reported ${rep.risk_count ?? "null"}, fresh ${fresh.risk_count}`);
  }
  if (canonicalJson(rep.risk_tasks ?? null) !== canonicalJson(fresh.risk_tasks)) {
    mismatches.push("risk_tasks do not match a fresh scan");
  }
  if (rep.multi_assignee_count !== fresh.multi_assignee_count) {
    mismatches.push(
      `multi_assignee_count: reported ${rep.multi_assignee_count ?? "null"}, fresh ${fresh.multi_assignee_count}`);
  }
  if (canonicalJson(rep.multi_assignee_tasks ?? null) !== canonicalJson(fresh.multi_assignee_tasks)) {
    mismatches.push("multi_assignee_tasks do not match a fresh scan");
  }
  return {
    action: "boss_verify_pm_scan",
    verified: mismatches.length === 0,
    verified_at: verifiedAt,
    parent_job_id: parentJobId,
    reported_total_open: rep.total_open ?? null,
    fresh_total_open: fresh.total_open,
    mismatches,
  };
}


// ---------------------------------------------------------------------------
// Build Secretary slice: build_records_scan + boss_verify_build_scan
// Read-only development-tracking report over build-category tasks.
// Slice 1 has NO GitHub access: never reads/writes GitHub, merges, deploys,
// publishes, sends, or spends. Agenda text is a deterministic draft only.
// ---------------------------------------------------------------------------

export const BUILD_CATEGORIES = [
  "Business Command Center",
  "Wellness App",
  "Website",
] as const;

export interface BuildTaskBrief {
  id: string; title: string; category: string; status: string;
  priority: string | null; due_date: string | null;
  assigned_to: string | null; updated_at: string | null;
}

export interface BuildCategoryCounts {
  open: number; stale: number; undated: number;
  unassigned: number; missing_outcome: number; blocked: number;
}

export interface BuildEvidence {
  action: "build_records_scan";
  scanned_at: string;
  scan_date: string;
  build_categories: string[];
  total_open: number;
  stale_count: number;
  undated_count: number;
  unassigned_count: number;
  missing_outcome_count: number;
  blocked_count: number;
  by_category: Record<string, BuildCategoryCounts>;
  stale_tasks: BuildTaskBrief[];
  blocked_tasks: BuildTaskBrief[];
  agenda_draft: string;
  truncated: boolean;
}

export function buildScanIdempotencyKey(userId: string, scanDate: string): string {
  return `build-scan:${userId}:${scanDate}`;
}

const BUILD_LIST_CAP = 25;
const STALE_MS = 14 * 24 * 60 * 60 * 1000;

function buildCategory(category: string | null | undefined): string | null {
  if (!category) return null;
  const trimmed = category.trim();
  return (BUILD_CATEGORIES as readonly string[]).includes(trimmed) ? trimmed : null;
}

function isStaleBuildTask(t: TaskRow, scanDate: string): boolean {
  if (!t.updated_at) return false;
  const updated = Date.parse(t.updated_at);
  if (Number.isNaN(updated)) return false;
  // Exactly 14 days untouched is not stale; more than 14 days is.
  return Date.parse(`${scanDate}T00:00:00Z`) - updated > STALE_MS;
}

function missingOutcome(t: TaskRow): boolean {
  return !t.expected_outcome || !t.expected_outcome.trim();
}

export function summarizeBuildRecords(
  tasks: TaskRow[],
  scanDate: string,
  scannedAt: string,
): BuildEvidence {
  const open = tasks.filter((t) => t.status !== "Done" && buildCategory(t.category) !== null);
  const byCategory: Record<string, BuildCategoryCounts> = {};
  for (const c of BUILD_CATEGORIES) {
    byCategory[c] = { open: 0, stale: 0, undated: 0, unassigned: 0, missing_outcome: 0, blocked: 0 };
  }
  for (const t of open) {
    const entry = byCategory[buildCategory(t.category) as string];
    entry.open += 1;
    if (isStaleBuildTask(t, scanDate)) entry.stale += 1;
    if (!t.due_date) entry.undated += 1;
    if (!t.assigned_to || !t.assigned_to.trim()) entry.unassigned += 1;
    if (missingOutcome(t)) entry.missing_outcome += 1;
    if (t.status === "Blocked") entry.blocked += 1;
  }
  const brief = (t: TaskRow): BuildTaskBrief => ({
    id: t.id, title: t.title, category: buildCategory(t.category) as string,
    status: t.status, priority: t.priority, due_date: t.due_date,
    assigned_to: t.assigned_to, updated_at: t.updated_at ?? null,
  });
  const oldestFirst = (a: TaskRow, b: TaskRow) =>
    String(a.updated_at ?? "9999-12-31").localeCompare(String(b.updated_at ?? "9999-12-31")) ||
    a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
  const stale = open.filter((t) => isStaleBuildTask(t, scanDate));
  const blocked = open.filter((t) => t.status === "Blocked");
  const staleBriefs = [...stale].sort(oldestFirst).slice(0, BUILD_LIST_CAP).map(brief);
  const blockedBriefs = [...blocked].sort(oldestFirst).slice(0, BUILD_LIST_CAP).map(brief);
  const agendaLines = [
    `Build agenda draft for ${scanDate} (draft only — nothing sent or scheduled):`,
    `- ${open.length} open build task(s); ${stale.length} stale, ${blocked.length} blocked.`,
  ];
  for (const b of blockedBriefs.slice(0, 5)) agendaLines.push(`- Blocked: ${b.title} (${b.category})`);
  for (const b of staleBriefs.slice(0, 5)) agendaLines.push(`- Stale: ${b.title} (${b.category})`);
  return {
    action: "build_records_scan",
    scanned_at: scannedAt,
    scan_date: scanDate,
    build_categories: [...BUILD_CATEGORIES],
    total_open: open.length,
    stale_count: stale.length,
    undated_count: open.filter((t) => !t.due_date).length,
    unassigned_count: open.filter((t) => !t.assigned_to || !t.assigned_to.trim()).length,
    missing_outcome_count: open.filter(missingOutcome).length,
    blocked_count: blocked.length,
    by_category: byCategory,
    stale_tasks: staleBriefs,
    blocked_tasks: blockedBriefs,
    agenda_draft: agendaLines.join("\n"),
    truncated: stale.length > BUILD_LIST_CAP || blocked.length > BUILD_LIST_CAP,
  };
}

export interface BuildVerificationResult {
  action: "boss_verify_build_scan";
  verified: boolean;
  verified_at: string;
  parent_job_id: string;
  reported_total_open: number | null;
  fresh_total_open: number;
  mismatches: string[];
}

// Boss recounts build records; canonical compare so by_category key order
// (jsonb) never causes false mismatches. agenda_draft is derived text and
// is excluded from comparison, per the approved draft spec.
export function verifyBuildEvidence(
  parentJobId: string,
  reported: unknown,
  fresh: BuildEvidence,
  verifiedAt: string,
): BuildVerificationResult {
  const mismatches: string[] = [];
  const rep = (reported ?? {}) as Partial<BuildEvidence>;
  if (rep.action !== "build_records_scan") mismatches.push("evidence.action is not build_records_scan");
  if (!rep.scanned_at) mismatches.push("evidence.scanned_at missing");
  if (rep.scan_date !== fresh.scan_date) {
    mismatches.push(`scan_date: reported ${rep.scan_date ?? "null"}, fresh ${fresh.scan_date}`);
  }
  const countFields = [
    "total_open", "stale_count", "undated_count",
    "unassigned_count", "missing_outcome_count", "blocked_count",
  ] as const;
  for (const f of countFields) {
    if (rep[f] !== fresh[f]) mismatches.push(`${f}: reported ${rep[f] ?? "null"}, fresh ${fresh[f]}`);
  }
  if (canonicalJson(rep.build_categories ?? null) !== canonicalJson(fresh.build_categories)) {
    mismatches.push("build_categories do not match");
  }
  if (canonicalJson(rep.by_category ?? null) !== canonicalJson(fresh.by_category)) {
    mismatches.push(`by_category: reported ${canonicalJson(rep.by_category ?? null)}, fresh ${canonicalJson(fresh.by_category)}`);
  }
  if (canonicalJson(rep.stale_tasks ?? null) !== canonicalJson(fresh.stale_tasks)) {
    mismatches.push("stale_tasks do not match a fresh scan");
  }
  if (canonicalJson(rep.blocked_tasks ?? null) !== canonicalJson(fresh.blocked_tasks)) {
    mismatches.push("blocked_tasks do not match a fresh scan");
  }
  return {
    action: "boss_verify_build_scan",
    verified: mismatches.length === 0,
    verified_at: verifiedAt,
    parent_job_id: parentJobId,
    reported_total_open: rep.total_open ?? null,
    fresh_total_open: fresh.total_open,
    mismatches,
  };
}
