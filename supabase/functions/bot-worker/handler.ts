// Pure handler logic for the Bot Execution Engine (Deadline + Tasky + Brainy + Secretary + Program Manager + Build Secretary + Security Monitor + Cheer + Doc + Maily + Scout).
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
  notes?: string | null;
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
  "security_board_scan",
  "boss_verify_security_scan",
  "cheer_wins_verify",
  "boss_verify_cheer_wins",
  "doc_metadata_scan",
  "boss_verify_doc_scan",
  "doc_read_file",
  "boss_verify_doc_read",
  "doc_move_file",
  "boss_verify_doc_move",
  "maily_draft",
  "boss_verify_maily_draft",
  "scout_research_queue_scan",
  "boss_verify_scout_scan",
  "scout_web_research",
  "boss_verify_scout_research",
  "task_edit_apply",
  "boss_verify_task_edit",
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
  timing_notes: string[];
}

// Boss recounts the same windows. Task counts and title lists must match
// canonically (key order and title order never cause false mismatches).
// Bot-job completed/verified counts are volatile while the daily bots run
// together: an increase since the report is timing, not a mismatch. A
// decrease can never be timing, so it still fails.
export function verifySecretaryEvidence(
  parentJobId: string,
  reported: unknown,
  fresh: SecretaryEvidence,
  verifiedAt: string,
): SecretaryVerificationResult {
  const mismatches: string[] = [];
  const timingNotes: string[] = [];
  const rep = (reported ?? {}) as Partial<SecretaryEvidence>;
  if (rep.action !== "secretary_daily_report") mismatches.push("evidence.action is not secretary_daily_report");
  if (!rep.scanned_at) mismatches.push("evidence.scanned_at missing");
  if (rep.report_date !== fresh.report_date) {
    mismatches.push(`report_date: reported ${rep.report_date ?? "null"}, fresh ${fresh.report_date}`);
  }
  if (!rep.counts) mismatches.push("evidence.counts missing");
  const reportedCounts = rep.counts ?? null;
  if (reportedCounts) {
    const volatileUp = new Set(["bot_jobs_completed", "bot_jobs_verified"]);
    (Object.keys(fresh.counts) as Array<keyof SecretaryEvidence["counts"]>).forEach((k) => {
      const reportedValue = reportedCounts[k];
      const freshValue = fresh.counts[k];
      if (typeof reportedValue !== "number" || reportedValue === freshValue) {
        if (reportedValue !== freshValue) {
          mismatches.push(`counts.${k}: reported ${reportedValue ?? "null"}, fresh ${freshValue}`);
        }
      } else if (volatileUp.has(k) && freshValue > reportedValue) {
        timingNotes.push(`counts.${k} moved since report: reported ${reportedValue}, fresh ${freshValue}`);
      } else {
        mismatches.push(`counts.${k}: reported ${reportedValue}, fresh ${freshValue}`);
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
    timing_notes: timingNotes,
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

// ---------------------------------------------------------------------------
// Security & Policy Monitor slice: security_board_scan + boss_verify_security_scan
// Read-only board + job-log report. Slice 1 never inspects live RLS
// policies, storage rules, auth settings, or function permissions, and
// never changes any security setting, publishes, sends, spends, or deploys.
// Live policy inspection and the prevent_..._mutation revoke are separate
// approval-gated items, deliberately not included here.
// ---------------------------------------------------------------------------

export interface SecurityJobBrief {
  id: string; title: string; status: string;
  action_type: string | null; approval_status: string | null;
  created_at: string | null; completed_at: string | null;
}

export interface SecurityEvidence {
  action: "security_board_scan";
  scanned_at: string;
  scan_date: string;
  security_tasks_open: number;
  security_tasks_overdue: number;
  jobs_scanned: number;
  jobs_by_status: Record<string, number>;
  jobs_by_action_type: Record<string, number>;
  // Headline finding: ACTIVE jobs (could still execute) whose action_type is
  // outside the allowlist. Must be 0. Terminal legacy jobs (e.g. old
  // assign_task / workspace reviews) are counted separately below so history
  // does not masquerade as a live risk.
  non_allowlisted_count: number;
  non_allowlisted_jobs: SecurityJobBrief[];
  legacy_non_allowlisted_count: number;
  awaiting_approval_count: number;
  awaiting_approval_jobs: SecurityJobBrief[];
  unverified_old_count: number;
  unverified_old_jobs: SecurityJobBrief[];
  emergency_stop_on: boolean | null; // null = unknown, reported honestly
  excluded_action_types: string[];
  truncated: boolean;
}

export function securityScanIdempotencyKey(userId: string, scanDate: string): string {
  return `security-scan:${userId}:${scanDate}`;
}

const SECURITY_LIST_CAP = 25;
const ACTIVE_JOB_STATUSES = ["queued", "working", "needs_approval", "retry_wait"];
// The scan chain excludes itself so Boss recount is stable (Secretary lesson).
const SECURITY_CHAIN = ["security_board_scan", "boss_verify_security_scan"];

function isSecurityTask(t: TaskRow): boolean {
  return /security/i.test(t.category ?? "") || /security/i.test(t.assigned_to ?? "");
}

export function summarizeSecurity(
  tasks: TaskRow[],
  jobs: BotJobRow[],
  scanDate: string,
  scannedAt: string,
  emergencyStopOn: boolean | null,
  allowlist: readonly string[] = ALLOWED_ACTION_TYPES,
): SecurityEvidence {
  const securityOpen = tasks.filter((t) => t.status !== "Done" && isSecurityTask(t));
  const scoped = jobs.filter((j) => !SECURITY_CHAIN.includes(j.action_type ?? ""));
  const byStatus: Record<string, number> = {};
  const byAction: Record<string, number> = {};
  for (const j of scoped) {
    byStatus[j.status] = (byStatus[j.status] ?? 0) + 1;
    const a = j.action_type ?? "(none)";
    byAction[a] = (byAction[a] ?? 0) + 1;
  }
  const brief = (j: BotJobRow): SecurityJobBrief => ({
    id: j.id, title: j.title, status: j.status, action_type: j.action_type,
    approval_status: j.approval_status,
    created_at: j.created_at ?? null, completed_at: j.completed_at ?? null,
  });
  const oldestFirst = (a: BotJobRow, b: BotJobRow) =>
    String(a.created_at ?? "9999-12-31").localeCompare(String(b.created_at ?? "9999-12-31")) ||
    a.id.localeCompare(b.id);
  const nonAllowlisted = scoped.filter(
    (j) => ACTIVE_JOB_STATUSES.includes(j.status) && !allowlist.includes(j.action_type ?? ""));
  const legacy = scoped.filter(
    (j) => !ACTIVE_JOB_STATUSES.includes(j.status) && !allowlist.includes(j.action_type ?? ""));
  const awaiting = scoped.filter((j) => j.approval_status === "pending");
  const oldCutoff = addDays(scanDate, -1);
  const unverifiedOld = scoped.filter((j) =>
    j.status === "completed" && !j.verified_at &&
    allowlist.includes(j.action_type ?? "") &&
    !(j.action_type ?? "").startsWith("boss_verify_") &&
    (j.completed_at ?? "").slice(0, 10) !== "" &&
    (j.completed_at ?? "").slice(0, 10) < oldCutoff);
  return {
    action: "security_board_scan",
    scanned_at: scannedAt,
    scan_date: scanDate,
    security_tasks_open: securityOpen.length,
    security_tasks_overdue: securityOpen.filter(
      (t) => t.due_date !== null && t.due_date < scanDate).length,
    jobs_scanned: scoped.length,
    jobs_by_status: byStatus,
    jobs_by_action_type: byAction,
    non_allowlisted_count: nonAllowlisted.length,
    non_allowlisted_jobs: [...nonAllowlisted].sort(oldestFirst).slice(0, SECURITY_LIST_CAP).map(brief),
    legacy_non_allowlisted_count: legacy.length,
    awaiting_approval_count: awaiting.length,
    awaiting_approval_jobs: [...awaiting].sort(oldestFirst).slice(0, SECURITY_LIST_CAP).map(brief),
    unverified_old_count: unverifiedOld.length,
    unverified_old_jobs: [...unverifiedOld].sort(oldestFirst).slice(0, SECURITY_LIST_CAP).map(brief),
    emergency_stop_on: emergencyStopOn,
    excluded_action_types: [...SECURITY_CHAIN],
    truncated:
      nonAllowlisted.length > SECURITY_LIST_CAP ||
      awaiting.length > SECURITY_LIST_CAP ||
      unverifiedOld.length > SECURITY_LIST_CAP,
  };
}

export interface SecurityVerificationResult {
  action: "boss_verify_security_scan";
  verified: boolean;
  verified_at: string;
  parent_job_id: string;
  reported_non_allowlisted: number | null;
  fresh_non_allowlisted: number;
  mismatches: string[];
  timing_notes: string[];
}

// Boss recounts board + job log. Strict where it matters: any ACTIVE
// non-allowlisted job in the fresh scan fails, and Emergency Stop changing
// fails. Volatile job-log counts (jobs_scanned, by status/action type,
// awaiting/unverified/legacy) move while the daily bots finish jobs
// together, so they are timing notes -- provided the reported evidence is
// internally consistent and no headline count dropped (jobs disappearing
// or completed jobs un-completing is never timing).
export function verifySecurityEvidence(
  parentJobId: string,
  reported: unknown,
  fresh: SecurityEvidence,
  verifiedAt: string,
): SecurityVerificationResult {
  const mismatches: string[] = [];
  const timingNotes: string[] = [];
  const rep = (reported ?? {}) as Partial<SecurityEvidence>;
  if (rep.action !== "security_board_scan") mismatches.push("evidence.action is not security_board_scan");
  if (!rep.scanned_at) mismatches.push("evidence.scanned_at missing");
  if (rep.scan_date !== fresh.scan_date) {
    mismatches.push(`scan_date: reported ${rep.scan_date ?? "null"}, fresh ${fresh.scan_date}`);
  }
  for (const f of ["security_tasks_open", "security_tasks_overdue"] as const) {
    if (rep[f] !== fresh[f]) mismatches.push(`${f}: reported ${rep[f] ?? "null"}, fresh ${fresh[f]}`);
  }
  if ((rep.emergency_stop_on ?? null) !== fresh.emergency_stop_on) {
    mismatches.push(
      `emergency_stop_on: reported ${rep.emergency_stop_on ?? "unknown"}, fresh ${fresh.emergency_stop_on ?? "unknown"}`);
  }
  // Real risk, fresh or reported: an active job outside the allowlist.
  if (fresh.non_allowlisted_count > 0) {
    mismatches.push(
      `non_allowlisted_count: fresh scan found ${fresh.non_allowlisted_count} active non-allowlisted job(s), must be 0`);
  }
  if ((rep.non_allowlisted_count ?? 0) > 0) {
    mismatches.push(
      `non_allowlisted_count: reported scan found ${rep.non_allowlisted_count} active non-allowlisted job(s), must be 0`);
  }
  // Reported evidence must be internally consistent.
  const sum = (rec: Record<string, number> | undefined) =>
    rec ? Object.values(rec).reduce((a, b) => a + (typeof b === "number" ? b : NaN), 0) : NaN;
  if (typeof rep.jobs_scanned !== "number") {
    mismatches.push("jobs_scanned missing");
  } else {
    if (sum(rep.jobs_by_status) !== rep.jobs_scanned) {
      mismatches.push(
        `jobs_by_status sums to ${sum(rep.jobs_by_status)}, not jobs_scanned ${rep.jobs_scanned}`);
    }
    if (sum(rep.jobs_by_action_type) !== rep.jobs_scanned) {
      mismatches.push(
        `jobs_by_action_type sums to ${sum(rep.jobs_by_action_type)}, not jobs_scanned ${rep.jobs_scanned}`);
    }
    if (fresh.jobs_scanned < rep.jobs_scanned) {
      mismatches.push(`jobs_scanned dropped: reported ${rep.jobs_scanned}, fresh ${fresh.jobs_scanned}`);
    } else if (fresh.jobs_scanned > rep.jobs_scanned) {
      timingNotes.push(`jobs_scanned moved since scan: reported ${rep.jobs_scanned}, fresh ${fresh.jobs_scanned}`);
    }
  }
  const reportedCompleted = rep.jobs_by_status?.completed;
  const freshCompleted = fresh.jobs_by_status.completed ?? 0;
  if (typeof reportedCompleted === "number") {
    if (freshCompleted < reportedCompleted) {
      mismatches.push(
        `jobs_by_status.completed dropped: reported ${reportedCompleted}, fresh ${freshCompleted}`);
    } else if (freshCompleted > reportedCompleted) {
      timingNotes.push(
        `jobs_by_status.completed moved since scan: reported ${reportedCompleted}, fresh ${freshCompleted}`);
    }
  }
  for (const f of ["legacy_non_allowlisted_count", "awaiting_approval_count", "unverified_old_count"] as const) {
    if (typeof rep[f] !== "number") {
      mismatches.push(`${f} missing`);
    } else if (rep[f] !== fresh[f]) {
      timingNotes.push(`${f} moved since scan: reported ${rep[f]}, fresh ${fresh[f]}`);
    }
  }
  return {
    action: "boss_verify_security_scan",
    verified: mismatches.length === 0,
    verified_at: verifiedAt,
    parent_job_id: parentJobId,
    reported_non_allowlisted: rep.non_allowlisted_count ?? null,
    fresh_non_allowlisted: fresh.non_allowlisted_count,
    mismatches,
    timing_notes: timingNotes,
  };
}

// ---------------------------------------------------------------------------
// Cheer slice: cheer_wins_verify + boss_verify_cheer_wins
// Read-only Done-vs-Wall-of-Wins matching. Live check 2026-12-18:
// daily_logs has only entry_type 'Progress' (132) and 'Report' (182) --
// no 'Accomplishment' rows. Real wins are Progress rows written by the
// app's cheerMessage/triggerCelebration as
// "🏆 <title> — completed! Cheer Bot says: …". A row counts as a win iff
// entry_type='Accomplishment' (kept for compatibility) OR entry_type=
// 'Progress' AND text matches that exact cheer pattern (isCheerWin).
// Plain Progress daily records and Report rows never count. No task
// link exists, so matching is normalized-title containment, reported
// plainly.
// HARD LINE: Cheer never posts/publishes/sends anything. There is no
// posting action in this worker at all; any future post needs Christina's
// approval of the exact text first. Slice 1 also fixes nothing silently:
// missing wins are reported, never auto-created.
// ---------------------------------------------------------------------------

export interface WinRow {
  id: string;
  entry_date: string | null;
  text: string;
  entry_type?: string | null;
  created_at?: string | null;
}

export interface CheerTaskBrief { id: string; title: string; completed_at: string | null }
export interface CheerWinBrief { id: string; entry_date: string | null; text: string }

export interface CheerEvidence {
  action: "cheer_wins_verify";
  scanned_at: string;
  scan_date: string;
  done_count: number;
  wins_count: number;
  matched_count: number;
  missing_win_count: number;
  orphan_win_count: number;
  ambiguous_count: number;
  done_without_completed_at: number;
  missing_wins: CheerTaskBrief[];
  orphan_wins: CheerWinBrief[];
  ambiguous: Array<{ kind: "win_matches_multiple_done" | "done_matches_multiple_wins"; id: string; label: string; match_ids: string[] }>;
  match_method: "normalized-title-containment";
  win_source: "daily_logs:Accomplishment-or-Progress-cheer-pattern";
  posted: false;
  truncated: boolean;
}

export function cheerWinsIdempotencyKey(userId: string, scanDate: string): string {
  return `cheer-wins:${userId}:${scanDate}`;
}

// Deterministic win filter (see header). The Progress branch requires the
// full cheer pattern -- trophy, title, completed marker, and the
// "Cheer Bot says:" signature -- so ordinary Progress records that merely
// mention a task title are not wins.
const CHEER_WIN_PATTERN = /^\s*🏆\s+.+?\s+[—–-]\s+completed!\s+Cheer Bot says:/s;

export function isCheerWin(row: WinRow): boolean {
  if (row.entry_type === "Accomplishment") return true;
  if (row.entry_type !== "Progress") return false;
  return CHEER_WIN_PATTERN.test(row.text ?? "");
}

const CHEER_LIST_CAP = 25;

export function normalizeTitle(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}

export function summarizeCheer(
  tasks: TaskRow[],
  wins: WinRow[],
  scanDate: string,
  scannedAt: string,
): CheerEvidence {
  const done = tasks.filter((t) => t.status === "Done");
  const scopedWins = wins.filter(isCheerWin);
  const doneNorm = done.map((t) => normalizeTitle(t.title));
  const winNorm = scopedWins.map((w) => normalizeTitle(w.text));
  const doneMatches: number[][] = done.map(() => []);
  const winMatches: number[][] = scopedWins.map(() => []);
  done.forEach((t, di) => {
    if (!doneNorm[di]) return;
    scopedWins.forEach((w, wi) => {
      if (winNorm[wi].includes(doneNorm[di])) {
        doneMatches[di].push(wi);
        winMatches[wi].push(di);
      }
    });
  });
  const missing = done.filter((_, di) => doneMatches[di].length === 0);
  const orphan = scopedWins.filter((_, wi) => winMatches[wi].length === 0);
  const ambiguous: CheerEvidence["ambiguous"] = [];
  scopedWins.forEach((w, wi) => {
    if (winMatches[wi].length > 1) {
      ambiguous.push({ kind: "win_matches_multiple_done", id: w.id, label: w.text.slice(0, 200), match_ids: winMatches[wi].map((di) => done[di].id).sort() });
    }
  });
  done.forEach((t, di) => {
    if (doneMatches[di].length > 1) {
      ambiguous.push({ kind: "done_matches_multiple_wins", id: t.id, label: t.title, match_ids: doneMatches[di].map((wi) => scopedWins[wi].id).sort() });
    }
  });
  ambiguous.sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
  const matched = done.filter((_, di) =>
    doneMatches[di].length === 1 && winMatches[doneMatches[di][0]].length === 1);
  const byTitle = (a: TaskRow, b: TaskRow) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
  const byWin = (a: WinRow, b: WinRow) =>
    String(a.entry_date ?? "").localeCompare(String(b.entry_date ?? "")) || a.id.localeCompare(b.id);
  return {
    action: "cheer_wins_verify",
    scanned_at: scannedAt,
    scan_date: scanDate,
    done_count: done.length,
    wins_count: scopedWins.length,
    matched_count: matched.length,
    missing_win_count: missing.length,
    orphan_win_count: orphan.length,
    ambiguous_count: ambiguous.length,
    done_without_completed_at: done.filter((t) => !t.completed_at).length,
    missing_wins: [...missing].sort(byTitle).slice(0, CHEER_LIST_CAP)
      .map((t) => ({ id: t.id, title: t.title, completed_at: t.completed_at ?? null })),
    orphan_wins: [...orphan].sort(byWin).slice(0, CHEER_LIST_CAP)
      .map((w) => ({ id: w.id, entry_date: w.entry_date, text: w.text.slice(0, 200) })),
    ambiguous: ambiguous.slice(0, CHEER_LIST_CAP),
    match_method: "normalized-title-containment",
    win_source: "daily_logs:Accomplishment-or-Progress-cheer-pattern",
    posted: false,
    truncated: missing.length > CHEER_LIST_CAP || orphan.length > CHEER_LIST_CAP || ambiguous.length > CHEER_LIST_CAP,
  };
}

export interface CheerVerificationResult {
  action: "boss_verify_cheer_wins";
  verified: boolean;
  verified_at: string;
  parent_job_id: string;
  reported_missing: number | null;
  fresh_missing: number;
  mismatches: string[];
}

// Boss recounts + rematches; canonical compare. Boss verifies the report,
// not that title matching is perfect — ambiguity is reported, not hidden.
export function verifyCheerEvidence(
  parentJobId: string,
  reported: unknown,
  fresh: CheerEvidence,
  verifiedAt: string,
): CheerVerificationResult {
  const mismatches: string[] = [];
  const rep = (reported ?? {}) as Partial<CheerEvidence>;
  if (rep.action !== "cheer_wins_verify") mismatches.push("evidence.action is not cheer_wins_verify");
  if (!rep.scanned_at) mismatches.push("evidence.scanned_at missing");
  if (rep.scan_date !== fresh.scan_date) {
    mismatches.push(`scan_date: reported ${rep.scan_date ?? "null"}, fresh ${fresh.scan_date}`);
  }
  if (rep.match_method !== fresh.match_method) mismatches.push("match_method mismatch");
  if (rep.win_source !== fresh.win_source) mismatches.push("win_source mismatch");
  if (rep.posted !== false) mismatches.push("evidence.posted must be false (Cheer never posts)");
  const countFields = [
    "done_count", "wins_count", "matched_count", "missing_win_count",
    "orphan_win_count", "ambiguous_count", "done_without_completed_at",
  ] as const;
  for (const f of countFields) {
    if (rep[f] !== fresh[f]) mismatches.push(`${f}: reported ${rep[f] ?? "null"}, fresh ${fresh[f]}`);
  }
  for (const f of ["missing_wins", "orphan_wins", "ambiguous"] as const) {
    if (canonicalJson(rep[f] ?? null) !== canonicalJson(fresh[f])) {
      mismatches.push(`${f} do not match a fresh scan`);
    }
  }
  return {
    action: "boss_verify_cheer_wins",
    verified: mismatches.length === 0,
    verified_at: verifiedAt,
    parent_job_id: parentJobId,
    reported_missing: rep.missing_win_count ?? null,
    fresh_missing: fresh.missing_win_count,
    mismatches,
  };
}


// ---------------------------------------------------------------------------
// Doc slice: doc_metadata_scan + boss_verify_doc_scan
// Read-only Supabase Storage METADATA only, for the owner's folder in the
// private-documents bucket (repo: App.jsx Document Center lists
// '<user_id>/<folder>/<uuid>-<name>'; archived storage migration creates
// bucket 'private-documents', non-public, owner-prefix policies;
// standard folders include 'Needs Review'). Live bucket/folder values
// must be confirmed by the read-only schema check in
// docs/BOT_EXECUTION_ENGINE.md BEFORE the migration is pasted.
// HARD LINES: Doc never downloads or reads file contents, and never
// moves, renames, deletes, shares, or publishes anything. Slice 1 only
// reports the live taxonomy as-is; organizing is a later slice in small
// owner-approved batches. Evidence carries contents_read:false and
// modified:false, enforced in the complete RPC.
// ---------------------------------------------------------------------------

export interface DocObjectRow {
  // Path relative to the owner prefix, e.g. "Needs Review/<uuid>-file.pdf"
  // or "loose.pdf" for a root (unfiled) object.
  path: string;
  size_bytes: number | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface DocEvidence {
  action: "doc_metadata_scan";
  scanned_at: string;
  scan_date: string;
  bucket: string;
  total_objects: number;
  total_bytes: number;
  folders: Record<string, number>;
  needs_review_count: number;
  unfiled_count: number;
  placeholder_count: number;
  oldest_unfiled: Array<{ path: string; created_at: string | null; size_bytes: number | null }>;
  contents_read: false;
  modified: false;
  truncated: boolean;
}

export function docScanIdempotencyKey(userId: string, scanDate: string): string {
  return `doc-scan:${userId}:${scanDate}`;
}

const DOC_LIST_CAP = 25;
export const DOC_BUCKET = "private-documents";
export const DOC_NEEDS_REVIEW_FOLDER = "Needs Review";

export function summarizeDocMetadata(
  objects: DocObjectRow[],
  scanDate: string,
  scannedAt: string,
  bucket: string = DOC_BUCKET,
): DocEvidence {
  const folders: Record<string, number> = {};
  let totalBytes = 0;
  let placeholderCount = 0;
  const unfiled: DocObjectRow[] = [];
  let needsReview = 0;
  let rootCount = 0;
  for (const o of objects) {
    const parts = o.path.split("/").filter(Boolean);
    if (parts.length === 0) continue;
    const name = parts[parts.length - 1];
    // Folder placeholders created by the app ('<folder>/.folder') are not
    // documents; count them separately so totals stay honest.
    if (name === ".folder" || name.startsWith(".")) { placeholderCount++; continue; }
    const top = parts.length > 1 ? parts[0] : "(root)";
    folders[top] = (folders[top] ?? 0) + 1;
    totalBytes += typeof o.size_bytes === "number" && o.size_bytes > 0 ? o.size_bytes : 0;
    if (parts.length === 1) { rootCount++; unfiled.push(o); }
    if (top === DOC_NEEDS_REVIEW_FOLDER) { needsReview++; unfiled.push(o); }
  }
  const totalObjects = Object.values(folders).reduce((a, b) => a + b, 0);
  const oldest = [...unfiled].sort((a, b) =>
    String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) ||
    a.path.localeCompare(b.path));
  return {
    action: "doc_metadata_scan",
    scanned_at: scannedAt,
    scan_date: scanDate,
    bucket,
    total_objects: totalObjects,
    total_bytes: totalBytes,
    folders,
    needs_review_count: needsReview,
    unfiled_count: rootCount,
    placeholder_count: placeholderCount,
    oldest_unfiled: oldest.slice(0, DOC_LIST_CAP).map((o) => ({
      path: o.path, created_at: o.created_at, size_bytes: o.size_bytes,
    })),
    contents_read: false,
    modified: false,
    truncated: oldest.length > DOC_LIST_CAP,
  };
}

export interface DocVerificationResult {
  action: "boss_verify_doc_scan";
  verified: boolean;
  verified_at: string;
  parent_job_id: string;
  reported_total: number | null;
  fresh_total: number;
  mismatches: string[];
}

// Boss re-lists metadata and recounts; canonical compare.
export function verifyDocEvidence(
  parentJobId: string,
  reported: unknown,
  fresh: DocEvidence,
  verifiedAt: string,
): DocVerificationResult {
  const mismatches: string[] = [];
  const rep = (reported ?? {}) as Partial<DocEvidence>;
  if (rep.action !== "doc_metadata_scan") mismatches.push("evidence.action is not doc_metadata_scan");
  if (!rep.scanned_at) mismatches.push("evidence.scanned_at missing");
  if (rep.scan_date !== fresh.scan_date) {
    mismatches.push(`scan_date: reported ${rep.scan_date ?? "null"}, fresh ${fresh.scan_date}`);
  }
  if (rep.bucket !== fresh.bucket) mismatches.push("bucket mismatch");
  if (rep.contents_read !== false) mismatches.push("evidence.contents_read must be false (metadata only)");
  if (rep.modified !== false) mismatches.push("evidence.modified must be false (Doc never modifies)");
  const countFields = [
    "total_objects", "total_bytes", "needs_review_count",
    "unfiled_count", "placeholder_count",
  ] as const;
  for (const f of countFields) {
    if (rep[f] !== fresh[f]) mismatches.push(`${f}: reported ${rep[f] ?? "null"}, fresh ${fresh[f]}`);
  }
  if (canonicalJson(rep.folders ?? null) !== canonicalJson(fresh.folders)) {
    mismatches.push("folders do not match a fresh scan");
  }
  if (canonicalJson(rep.oldest_unfiled ?? null) !== canonicalJson(fresh.oldest_unfiled)) {
    mismatches.push("oldest_unfiled does not match a fresh scan");
  }
  return {
    action: "boss_verify_doc_scan",
    verified: mismatches.length === 0,
    verified_at: verifiedAt,
    parent_job_id: parentJobId,
    reported_total: rep.total_objects ?? null,
    fresh_total: fresh.total_objects,
    mismatches,
  };
}



// ---------------------------------------------------------------------------
// Doc read/move slice: doc_read_file + boss_verify_doc_read,
// doc_move_file + boss_verify_doc_move.
// Approved by Christina 2026-12-25 ("what else do we need for doc bot" ->
// "Read contents, move files — approved slices" -> "yes").
// READ: one owner-named text file at a time, inside the owner's own
// private-documents prefix, size-capped before download, excerpt-capped
// in evidence. No bulk reading, no binary/PDF parsing in this slice.
// MOVE: proposal only until Christina approves that exact source ->
// destination in Owner Office; same filename (a move, never a rename),
// destination must not already exist (never overwrite), never delete.
// Per-company folders: destination folder is whatever that company's
// approved folder map says; nothing here hard-codes Integrity Rising's.
// ---------------------------------------------------------------------------

export const DOC_READ_MAX_BYTES = 1000000;
export const DOC_READ_EXCERPT_CAP = 4000;
export const DOC_READABLE_EXTENSIONS = ["txt", "md", "markdown", "csv", "json", "log"] as const;

// A path relative to the owner prefix. Rejects traversal, absolute paths,
// backslashes, empty/hidden segments, and folder placeholders.
export function validateDocRelativePath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const path = value.trim();
  if (!path || path.length > 500) return null;
  if (path.startsWith("/") || path.includes("\\") || path.includes("\0")) return null;
  const parts = path.split("/");
  if (parts.length > 8) return null;
  for (const part of parts) {
    if (!part || part === "." || part === ".." || part.startsWith(".")) return null;
    if (/[\u0000-\u001f\u007f]/.test(part)) return null;
  }
  return path;
}

export function isDocReadablePath(path: string): boolean {
  const name = path.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return false;
  const ext = name.slice(dot + 1).toLowerCase();
  return (DOC_READABLE_EXTENSIONS as readonly string[]).includes(ext);
}

export interface DocReadEvidence {
  action: "doc_read_file";
  path: string;
  bucket: string;
  size_bytes: number;
  sha256: string;
  char_count: number;
  word_count: number;
  line_count: number;
  excerpt: string;
  excerpt_truncated: boolean;
  contents_read: true;
  modified: false;
  deleted: false;
  published: false;
  read_at: string;
}

export function buildDocReadEvidence(input: {
  path: string; text: string; sha256: string; sizeBytes: number; readAt: string;
}): DocReadEvidence {
  const text = input.text;
  return {
    action: "doc_read_file",
    path: input.path,
    bucket: DOC_BUCKET,
    size_bytes: input.sizeBytes,
    sha256: input.sha256,
    char_count: text.length,
    word_count: text.trim() ? text.trim().split(/\s+/).length : 0,
    line_count: text ? text.split("\n").length : 0,
    excerpt: text.slice(0, DOC_READ_EXCERPT_CAP),
    excerpt_truncated: text.length > DOC_READ_EXCERPT_CAP,
    contents_read: true,
    modified: false,
    deleted: false,
    published: false,
    read_at: input.readAt,
  };
}

export interface DocReadVerificationResult {
  action: "boss_verify_doc_read";
  verified: boolean;
  verified_at: string;
  parent_job_id: string;
  path: string | null;
  mismatches: string[];
}

// Boss re-reads the same file and compares hash/counts/excerpt exactly.
export function verifyDocReadEvidence(
  parentJobId: string,
  reported: unknown,
  fresh: DocReadEvidence | null,
  verifiedAt: string,
): DocReadVerificationResult {
  const mismatches: string[] = [];
  const rep = (reported ?? {}) as Partial<DocReadEvidence>;
  if (rep.action !== "doc_read_file") mismatches.push("evidence.action is not doc_read_file");
  if (rep.contents_read !== true) mismatches.push("evidence.contents_read must be true for a read");
  if (rep.modified !== false) mismatches.push("evidence.modified must be false (read never modifies)");
  if (rep.deleted !== false) mismatches.push("evidence.deleted must be false");
  if (rep.published !== false) mismatches.push("evidence.published must be false");
  if (!fresh) {
    mismatches.push("file could not be re-read for verification");
  } else {
    if (rep.path !== fresh.path) mismatches.push("path does not match a fresh read");
    if (rep.sha256 !== fresh.sha256) mismatches.push("sha256 does not match a fresh read");
    if (rep.char_count !== fresh.char_count) mismatches.push("char_count does not match a fresh read");
    if (rep.word_count !== fresh.word_count) mismatches.push("word_count does not match a fresh read");
    if (rep.excerpt !== fresh.excerpt) mismatches.push("excerpt does not match a fresh read");
  }
  return {
    action: "boss_verify_doc_read",
    verified: mismatches.length === 0,
    verified_at: verifiedAt,
    parent_job_id: parentJobId,
    path: rep.path ?? null,
    mismatches,
  };
}

// Destination for an approved move: dest folder + the SAME filename.
// Returns null for anything that would rename, traverse, or stay put.
export function validateDocMove(sourcePath: unknown, destFolder: unknown): string | null {
  const source = validateDocRelativePath(sourcePath);
  const folder = validateDocRelativePath(destFolder);
  if (!source || !folder) return null;
  if (folder.split("/").length > 5) return null;
  const name = source.split("/").pop() as string;
  const dest = `${folder}/${name}`;
  if (dest === source) return null;
  return dest;
}

export interface DocMoveProposal {
  id: string;
  source_path: string;
  dest_folder: string;
  dest_path: string;
  reason: string;
  status: string;
  decided_by: string | null;
  decided_at: string | null;
  applied_at: string | null;
}

export interface DocMoveEvidence {
  action: "doc_move_file";
  proposal_id: string;
  source_path: string;
  dest_path: string;
  owner_approved: true;
  renamed: false;
  deleted: false;
  overwritten: false;
  applied_at: string;
}

export function buildDocMoveEvidence(
  proposal: DocMoveProposal,
  appliedAt: string,
): DocMoveEvidence {
  return {
    action: "doc_move_file",
    proposal_id: proposal.id,
    source_path: proposal.source_path,
    dest_path: proposal.dest_path,
    owner_approved: true,
    renamed: false,
    deleted: false,
    overwritten: false,
    applied_at: appliedAt,
  };
}

export interface DocMoveVerificationResult {
  action: "boss_verify_doc_move";
  verified: boolean;
  verified_at: string;
  parent_job_id: string;
  proposal_id: string | null;
  mismatches: string[];
}

// Boss checks the proposal is applied + owner-decided, the file is at the
// destination, and it is no longer at the source.
export function verifyDocMoveEvidence(
  parentJobId: string,
  reported: unknown,
  proposal: DocMoveProposal | null,
  sourceExists: boolean,
  destExists: boolean,
  verifiedAt: string,
): DocMoveVerificationResult {
  const mismatches: string[] = [];
  const rep = (reported ?? {}) as Partial<DocMoveEvidence>;
  if (rep.action !== "doc_move_file") mismatches.push("evidence.action is not doc_move_file");
  if (rep.owner_approved !== true) mismatches.push("evidence.owner_approved must be true");
  if (rep.renamed !== false) mismatches.push("evidence.renamed must be false (move keeps filename)");
  if (rep.deleted !== false) mismatches.push("evidence.deleted must be false");
  if (rep.overwritten !== false) mismatches.push("evidence.overwritten must be false");
  if (!proposal) {
    mismatches.push("move proposal could not be re-read");
  } else {
    if (rep.proposal_id !== proposal.id) mismatches.push("proposal_id does not match");
    if (rep.source_path !== proposal.source_path) mismatches.push("source_path does not match proposal");
    if (rep.dest_path !== proposal.dest_path) mismatches.push("dest_path does not match proposal");
    if (proposal.status !== "applied") mismatches.push(`proposal status is ${proposal.status}, not applied`);
    if (!proposal.decided_by || !proposal.decided_at) mismatches.push("proposal has no owner decision");
    const sourceName = proposal.source_path.split("/").pop();
    const destName = proposal.dest_path.split("/").pop();
    if (sourceName !== destName) mismatches.push("filename changed; that is a rename, not a move");
  }
  if (sourceExists) mismatches.push("file still exists at source path");
  if (!destExists) mismatches.push("file not found at destination path");
  return {
    action: "boss_verify_doc_move",
    verified: mismatches.length === 0,
    verified_at: verifiedAt,
    parent_job_id: parentJobId,
    proposal_id: rep.proposal_id ?? null,
    mismatches,
  };
}

// ---------------------------------------------------------------------------
// Maily slice: maily_draft + boss_verify_maily_draft
// DRAFT ONLY. Task-scoped like Tasky: only a task assigned to 'Maily'
// (exact name in BotTeam.jsx / App.jsx assignee list) that passes the
// owner-approval gate. Deterministic template draft (mirrors the app's
// Maily draft builder: greeting, purpose, closing, Integrity Rising
// sign-off) saved in job output, marked pending_owner_approval.
// HARD LINE: Maily cannot send — there is no email connector, no send
// action type, and no recipient anywhere in this worker, by design.
// Evidence carries sent:false, enforced in the complete RPC. Task
// status is not changed. Sending is a separate future decision needing
// an approved connector + per-message exact recipient/text approval.
// ---------------------------------------------------------------------------

export interface MailyTaskRow {
  id: string;
  title: string;
  notes: string | null;
  expected_outcome: string | null;
  assigned_to: string | null;
  status: string;
}

export interface MailyEvidence {
  action: "maily_draft";
  task_id: string;
  task_title: string;
  draft_subject: string;
  draft_body: string;
  draft_status: "pending_owner_approval";
  sent: false;
  template_version: string;
  created_at: string;
}

export const MAILY_TEMPLATE_VERSION = "maily-template-v1";

export function mailyDraftIdempotencyKey(taskId: string): string {
  return `maily-draft:${taskId}`;
}

// Deterministic template: same task fields in, same draft out, so Boss
// can rebuild and compare exactly. Purpose comes from notes, then
// expected_outcome, then the title. Lengths capped so evidence stays
// well inside job-output limits.
export function buildMailyDraft(task: MailyTaskRow, createdAt: string): MailyEvidence {
  const title = String(task.title ?? "").trim().slice(0, 200) || "Integrity Rising";
  const purpose = (String(task.notes ?? "").trim() ||
    String(task.expected_outcome ?? "").trim() ||
    title).slice(0, 2000);
  const draftBody = [
    "Hello there,",
    "",
    "I'm reaching out to introduce Integrity Rising, a community and " +
      "learning platform focused on personal growth, accountability, " +
      "leadership, and helping people move forward with purpose.",
    "",
    purpose,
    "",
    "If this sounds relevant, I'd be glad to share more information or " +
      "learn about your work.",
    "",
    "Thank you,",
    "Christina",
    "Integrity Rising",
    "United by Truth, Driven by Purpose",
  ].join("\n");
  return {
    action: "maily_draft",
    task_id: task.id,
    task_title: title,
    draft_subject: `A quick introduction to Integrity Rising — ${title}`.slice(0, 200),
    draft_body: draftBody,
    draft_status: "pending_owner_approval",
    sent: false,
    template_version: MAILY_TEMPLATE_VERSION,
    created_at: createdAt,
  };
}

export interface MailyVerificationResult {
  action: "boss_verify_maily_draft";
  verified: boolean;
  verified_at: string;
  parent_job_id: string;
  task_id: string | null;
  sent: boolean | null;
  send_job_count: number;
  mismatches: string[];
}

// Boss re-reads the task, rebuilds the template draft, and compares
// canonically (key order is not a mismatch). Also verifies the draft is
// still pending, sent:false, the task is still assigned to Maily, and
// no send-type job exists for the task. Drift is honest, never stamped.
export function verifyMailyEvidence(
  parentJobId: string,
  reported: unknown,
  freshTask: MailyTaskRow | null,
  sendJobCount: number,
  verifiedAt: string,
): MailyVerificationResult {
  const mismatches: string[] = [];
  const rep = (reported ?? {}) as Partial<MailyEvidence>;
  if (rep.action !== "maily_draft") mismatches.push("evidence.action is not maily_draft");
  if (!rep.task_id) mismatches.push("evidence.task_id missing");
  if (!rep.draft_subject) mismatches.push("evidence.draft_subject missing");
  if (!rep.draft_body) mismatches.push("evidence.draft_body missing");
  if (rep.draft_status !== "pending_owner_approval") {
    mismatches.push("evidence.draft_status must be pending_owner_approval");
  }
  if (rep.sent !== false) mismatches.push("evidence.sent must be false (Maily never sends)");
  if (rep.template_version !== MAILY_TEMPLATE_VERSION) mismatches.push("template_version mismatch");
  if (!rep.created_at) mismatches.push("evidence.created_at missing");
  if (sendJobCount !== 0) {
    mismatches.push(`${sendJobCount} send-type job(s) exist for this task (must be 0)`);
  }
  if (!freshTask) {
    mismatches.push("task not found on fresh read");
  } else {
    if (rep.task_id && freshTask.id !== rep.task_id) mismatches.push("task_id does not match fresh task");
    if (freshTask.assigned_to !== "Maily") {
      mismatches.push(`assigned_to is ${freshTask.assigned_to ?? "null"}, not Maily`);
    }
    if (rep.created_at) {
      const fresh = buildMailyDraft(freshTask, rep.created_at);
      if (canonicalJson(rep) !== canonicalJson(fresh)) {
        mismatches.push("draft does not match a fresh template build from the task");
      }
    }
  }
  return {
    action: "boss_verify_maily_draft",
    verified: mismatches.length === 0,
    verified_at: verifiedAt,
    parent_job_id: parentJobId,
    task_id: rep.task_id ?? freshTask?.id ?? null,
    sent: typeof rep.sent === "boolean" ? rep.sent : null,
    send_job_count: sendJobCount,
    mismatches,
  };
}


// ---------------------------------------------------------------------------
// Scout slice: scout_research_queue_scan + boss_verify_scout_scan
// Honest research QUEUE report only. Research tasks are identified by
// assignee: a comma-separated assigned_to token equal (case-insensitive)
// to 'Scout' (canonical name in BotTeam.jsx / App.jsx) or 'Scout Bot'
// (live value Christina's 2026-12-18 check showed 8 such tasks, plus
// 'Scout' inside multi-assignee strings). Source evidence is a stated
// heuristic: a URL in notes or expected_outcome. HARD LINES: no web
// access, no findings, nothing invented -- evidence carries
// web_accessed:false and findings_count:0, enforced in the complete
// RPC. Real research is a later slice needing a search tool, a
// citations store (Christina decides), and source-per-claim rules.
// ---------------------------------------------------------------------------

export const SCOUT_IDENTIFICATION_RULE =
  "assigned_to comma-token equals 'Scout' or 'Scout Bot' (case-insensitive)";

export function isScoutAssignee(assignedTo: string | null | undefined): boolean {
  if (!assignedTo) return false;
  return assignedTo.split(",")
    .map((x) => x.trim().replace(/\.+$/, "").toLowerCase())
    .some((x) => x === "scout" || x === "scout bot");
}

export function hasSourceUrl(task: TaskRow): boolean {
  const text = `${task.notes ?? ""} ${task.expected_outcome ?? ""}`;
  return /https?:\/\/\S+|www\.\S+/i.test(text);
}

export interface ScoutTaskBrief {
  id: string; title: string; status: string; priority: string | null;
  due_date: string | null; category: string | null;
  assigned_to: string | null; created_at: string | null;
  has_source_url: boolean;
}

export interface ScoutEvidence {
  action: "scout_research_queue_scan";
  scanned_at: string;
  scan_date: string;
  identification_rule: string;
  web_accessed: false;
  findings_count: 0;
  research_total: number;
  research_open: number;
  research_done: number;
  blocked_count: number;
  overdue_count: number;
  undated_count: number;
  missing_evidence_count: number;
  with_source_count: number;
  multi_assignee_count: number;
  by_status: Record<string, number>;
  open_by_category: Record<string, number>;
  oldest_research: ScoutTaskBrief[];
  truncated: boolean;
}

export function scoutScanIdempotencyKey(userId: string, scanDate: string): string {
  return `scout-scan:${userId}:${scanDate}`;
}

const SCOUT_LIST_CAP = 25;

export function summarizeScout(
  tasks: TaskRow[],
  scanDate: string,
  scannedAt: string,
): ScoutEvidence {
  const research = tasks.filter((t) => isScoutAssignee(t.assigned_to));
  const open = research.filter((t) => t.status !== "Done");
  const byStatus: Record<string, number> = {};
  for (const t of research) byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
  const byCategory: Record<string, number> = {};
  for (const t of open) {
    const cat = t.category && t.category.trim() ? t.category : "(uncategorized)";
    byCategory[cat] = (byCategory[cat] ?? 0) + 1;
  }
  const sorted = (r: Record<string, number>) => Object.fromEntries(
    Object.entries(r).sort(([a], [b]) => a.localeCompare(b)));
  const oldest = [...open].sort((a, b) =>
    String(a.created_at ?? "9999").localeCompare(String(b.created_at ?? "9999")) ||
    a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  return {
    action: "scout_research_queue_scan",
    scanned_at: scannedAt,
    scan_date: scanDate,
    identification_rule: SCOUT_IDENTIFICATION_RULE,
    web_accessed: false,
    findings_count: 0,
    research_total: research.length,
    research_open: open.length,
    research_done: research.length - open.length,
    blocked_count: open.filter((t) => t.status === "Blocked").length,
    overdue_count: open.filter((t) => t.due_date !== null && t.due_date < scanDate).length,
    undated_count: open.filter((t) => !t.due_date).length,
    missing_evidence_count: open.filter((t) => !hasSourceUrl(t)).length,
    with_source_count: open.filter((t) => hasSourceUrl(t)).length,
    multi_assignee_count: open.filter((t) => isMultiAssignee(t.assigned_to)).length,
    by_status: sorted(byStatus),
    open_by_category: sorted(byCategory),
    oldest_research: oldest.slice(0, SCOUT_LIST_CAP).map((t) => ({
      id: t.id, title: t.title, status: t.status, priority: t.priority,
      due_date: t.due_date, category: t.category ?? null,
      assigned_to: t.assigned_to, created_at: t.created_at ?? null,
      has_source_url: hasSourceUrl(t),
    })),
    truncated: oldest.length > SCOUT_LIST_CAP,
  };
}

export interface ScoutVerificationResult {
  action: "boss_verify_scout_scan";
  verified: boolean;
  verified_at: string;
  parent_job_id: string;
  reported_research_open: number | null;
  fresh_research_open: number;
  mismatches: string[];
}

// Boss recounts the queue with the same identification rule; canonical
// compare so jsonb key order never causes false mismatches. Evidence
// claiming web access or findings is rejected outright.
export function verifyScoutEvidence(
  parentJobId: string,
  reported: unknown,
  fresh: ScoutEvidence,
  verifiedAt: string,
): ScoutVerificationResult {
  const mismatches: string[] = [];
  const rep = (reported ?? {}) as Partial<ScoutEvidence>;
  if (rep.action !== "scout_research_queue_scan") {
    mismatches.push("evidence.action is not scout_research_queue_scan");
  }
  if (!rep.scanned_at) mismatches.push("evidence.scanned_at missing");
  if (rep.web_accessed !== false) {
    mismatches.push("evidence.web_accessed must be false (Scout slice 1 has no web access)");
  }
  if (rep.findings_count !== 0) {
    mismatches.push("evidence.findings_count must be 0 (no invented findings)");
  }
  const fields = [
    "scan_date", "identification_rule", "research_total", "research_open",
    "research_done", "blocked_count", "overdue_count", "undated_count",
    "missing_evidence_count", "with_source_count", "multi_assignee_count",
    "by_status", "open_by_category", "oldest_research", "truncated",
  ] as const;
  for (const f of fields) {
    if (canonicalJson(rep[f] ?? null) !== canonicalJson(fresh[f])) {
      mismatches.push(`${f}: reported ${canonicalJson(rep[f] ?? null)}, fresh ${canonicalJson(fresh[f])}`);
    }
  }
  return {
    action: "boss_verify_scout_scan",
    verified: mismatches.length === 0,
    verified_at: verifiedAt,
    parent_job_id: parentJobId,
    reported_research_open: rep.research_open ?? null,
    fresh_research_open: fresh.research_open,
    mismatches,
  };
}

// ---------------------------------------------------------------------------
// Approval-gated task edits: task_edit_apply + boss_verify_task_edit
// A bot only PROPOSES one change (status / assigned_to / due_date) into
// bot_task_edit_proposals. Nothing applies until Christina approves that
// exact proposal in Owner Office; approval enqueues task_edit_apply, the
// apply RPC re-checks approval + current value, and Boss verifies by
// fresh re-read. No deletes, no clearing a field, no other fields.
// ---------------------------------------------------------------------------

export const TASK_EDIT_FIELDS = ["status", "assigned_to", "due_date"] as const;
export type TaskEditField = (typeof TASK_EDIT_FIELDS)[number];
export const TASK_EDIT_STATUSES = ["Planned", "In Progress", "Blocked", "Done"] as const;

export interface TaskEditProposal {
  id: string;
  task_id: string;
  task_title: string | null;
  proposed_by_bot: string;
  field_name: string;
  current_value: string | null;
  proposed_value: string;
  reason: string;
  status: string;
  decided_by: string | null;
  decided_at: string | null;
  applied_at: string | null;
  task_status: string | null;
  task_assigned_to: string | null;
  task_due_date: string | null;
}

export function validateTaskEditValue(field: string, value: unknown): string | null {
  if (!(TASK_EDIT_FIELDS as readonly string[]).includes(field)) return null;
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (!v) return null; // never clear/delete a field in this slice
  if (field === "status") {
    return (TASK_EDIT_STATUSES as readonly string[]).includes(v) ? v : null;
  }
  if (field === "due_date") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : null;
  }
  return v.length <= 200 ? v : null;
}

export function taskEditCurrentValue(p: TaskEditProposal): string | null {
  if (p.field_name === "status") return p.task_status;
  if (p.field_name === "assigned_to") return p.task_assigned_to;
  if (p.field_name === "due_date") return p.task_due_date;
  return null;
}

export interface TaskEditEvidence {
  action: "task_edit_apply";
  proposal_id: string;
  task_id: string;
  field_name: string;
  before_value: string | null;
  after_value: string;
  proposed_by_bot: string;
  owner_approved: true;
  deleted: false;
  applied_at: string;
}

export function buildTaskEditEvidence(
  p: TaskEditProposal, appliedAt: string,
): TaskEditEvidence {
  return {
    action: "task_edit_apply",
    proposal_id: p.id,
    task_id: p.task_id,
    field_name: p.field_name,
    before_value: p.current_value,
    after_value: p.proposed_value,
    proposed_by_bot: p.proposed_by_bot,
    owner_approved: true,
    deleted: false,
    applied_at: appliedAt,
  };
}

export interface TaskEditVerificationResult {
  action: "boss_verify_task_edit";
  parent_job_id: string;
  proposal_id: string | null;
  verified: boolean;
  mismatches: string[];
  verified_at: string;
}

export function verifyTaskEditEvidence(
  parentJobId: string,
  reported: unknown,
  fresh: TaskEditProposal | null,
  verifiedAt: string,
): TaskEditVerificationResult {
  const mismatches: string[] = [];
  const rep = (reported ?? {}) as Partial<TaskEditEvidence>;
  if (rep.action !== "task_edit_apply") mismatches.push("action is not task_edit_apply");
  if (rep.deleted !== false) mismatches.push("deleted must be false");
  if (rep.owner_approved !== true) mismatches.push("owner_approved must be true");
  if (!fresh) {
    mismatches.push("proposal not found on fresh re-read");
  } else {
    if (rep.proposal_id !== fresh.id) mismatches.push("proposal_id mismatch");
    if (rep.task_id !== fresh.task_id) mismatches.push("task_id mismatch");
    if (rep.field_name !== fresh.field_name) mismatches.push("field_name mismatch");
    if (rep.after_value !== fresh.proposed_value) mismatches.push("after_value is not the approved proposed_value");
    if (fresh.status !== "applied") mismatches.push(`proposal status is ${fresh.status}, not applied`);
    if (!fresh.decided_by || !fresh.decided_at) mismatches.push("proposal has no owner decision recorded");
    const nowValue = taskEditCurrentValue(fresh);
    if (nowValue !== fresh.proposed_value) {
      mismatches.push(`task ${fresh.field_name} is ${nowValue ?? "(empty)"}, not approved value ${fresh.proposed_value}`);
    }
    if (validateTaskEditValue(fresh.field_name, fresh.proposed_value) === null) {
      mismatches.push("approved value fails field validation");
    }
  }
  return {
    action: "boss_verify_task_edit",
    parent_job_id: parentJobId,
    proposal_id: fresh?.id ?? (typeof rep.proposal_id === "string" ? rep.proposal_id : null),
    verified: mismatches.length === 0,
    mismatches,
    verified_at: verifiedAt,
  };
}
