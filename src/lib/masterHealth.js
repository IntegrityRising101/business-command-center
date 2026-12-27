// Pillar 3 — cross-project master health dashboard (read-only aggregation).
//
// Pure functions over the task and log rows the app already loads. Nothing
// here edits, assigns, deletes, publishes, or spends: it only counts what is
// already there so the owner can see every project area side by side and
// decide elsewhere (Tasks / Owner Office) what to act on.
//
// Honesty rule: tasks carry category/status/priority/due_date/assigned_to
// and approval fields, but no money fields. This module therefore reports
// `budget: { connected: false, ... }` instead of inventing budget numbers.
//
// Dates: `today` is injectable (a 'YYYY-MM-DD' string or a Date) so tests
// are deterministic. A task whose due_date is missing or unparseable counts
// as "undated" rather than overdue — a bad date must never look like a
// missed deadline.

export const UNCATEGORIZED = 'Uncategorized';
export const NO_BUDGET_NOTE =
  'No budget data connected — tasks do not carry money or budget fields yet, so no budget figures are shown.';

const DONE_STATUSES = new Set(['done', 'completed', 'complete']);
const BLOCKED_STATUSES = new Set(['blocked', 'waiting', 'on hold', 'on-hold']);
const IN_PROGRESS_STATUSES = new Set(['in progress', 'in-progress', 'doing', 'active']);
const HIGH_PRIORITIES = new Set(['high', 'urgent', 'critical']);

// Same status vocabulary App.jsx uses, normalized defensively so rows with
// missing or differently-cased statuses still aggregate safely.
export function normalizeTaskStatus(value) {
  const s = String(value || '').trim().toLowerCase();
  if (DONE_STATUSES.has(s)) return 'Done';
  if (BLOCKED_STATUSES.has(s)) return 'Blocked';
  if (IN_PROGRESS_STATUSES.has(s)) return 'In Progress';
  return 'Planned';
}

export function isDone(task) {
  return normalizeTaskStatus(task?.status) === 'Done';
}

export function isBlocked(task) {
  return normalizeTaskStatus(task?.status) === 'Blocked';
}

export function isHighPriority(task) {
  return HIGH_PRIORITIES.has(String(task?.priority || '').trim().toLowerCase());
}

export function taskCategory(task) {
  const category = String(task?.category || '').trim();
  return category || UNCATEGORIZED;
}

// Parse a date-ish value to a 'YYYY-MM-DD' day string, or null when the
// value is missing or not a real calendar date. Accepts date-only strings
// and full ISO timestamps (the day part is used, in UTC for timestamps).
export function toDayString(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  }
  const text = String(value || '').trim();
  if (!text) return null;
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const [, year, month, day] = match;
  const parsed = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  // Reject overflow dates such as 2026-02-31 that Date would roll forward.
  if (
    parsed.getUTCFullYear() !== Number(year)
    || parsed.getUTCMonth() !== Number(month) - 1
    || parsed.getUTCDate() !== Number(day)
  ) {
    return null;
  }
  return `${year}-${month}-${day}`;
}

function resolveToday(today) {
  return toDayString(today) || new Date().toISOString().slice(0, 10);
}

export function isOverdue(task, today) {
  if (isDone(task)) return false;
  const due = toDayString(task?.due_date);
  return due !== null && due < resolveToday(today);
}

export function isUndated(task) {
  return !isDone(task) && toDayString(task?.due_date) === null;
}

export function isUnassigned(task) {
  return !isDone(task) && !String(task?.assigned_to || '').trim();
}

// Approval-pending mirrors the app's gate: approval is required and the
// status is still pending (or not recorded yet). Approved and not-required
// tasks are not waiting on the owner; a rejected task is a decision already
// made, not a pending one.
export function isApprovalPending(task) {
  if (isDone(task) || !task?.approval_required) return false;
  const status = String(task.approval_status || '').trim().toLowerCase();
  return status === '' || status === 'pending';
}

function emptyCounts() {
  return {
    total: 0,
    open: 0,
    done: 0,
    overdue: 0,
    overdueHigh: 0,
    high: 0,
    unassigned: 0,
    undated: 0,
    blocked: 0,
    approvalPending: 0,
  };
}

function countTask(counts, task, today) {
  counts.total += 1;
  if (isDone(task)) {
    counts.done += 1;
    return;
  }
  counts.open += 1;
  if (isOverdue(task, today)) {
    counts.overdue += 1;
    if (isHighPriority(task)) counts.overdueHigh += 1;
  }
  if (isHighPriority(task)) counts.high += 1;
  if (isUnassigned(task)) counts.unassigned += 1;
  if (isUndated(task)) counts.undated += 1;
  if (isBlocked(task)) counts.blocked += 1;
  if (isApprovalPending(task)) counts.approvalPending += 1;
}

function completionPercent(counts) {
  if (counts.total === 0) return 0;
  return Math.round((counts.done / counts.total) * 100);
}

const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

// Health rules are deliberately plain and explainable; every flag carries
// the reasons that produced it so the owner never has to guess.
//   at-risk: an overdue high-priority task, 3+ overdue, 2+ blocked,
//            or 3+ waiting on approval.
//   watch:   any overdue, blocked, or approval-pending task, any
//            unassigned open task, or 3+ undated open tasks.
//   ok:      none of the above (including all-done or empty).
export function healthFor(counts) {
  const reasons = [];
  if (counts.overdueHigh > 0) reasons.push(`${plural(counts.overdueHigh, 'overdue high-priority task')}`);
  if (counts.overdue > 0) reasons.push(`${plural(counts.overdue, 'overdue task')}`);
  if (counts.blocked > 0) reasons.push(`${plural(counts.blocked, 'blocked task')}`);
  if (counts.approvalPending > 0) reasons.push(`${plural(counts.approvalPending, 'task')} waiting on owner approval`);
  if (counts.unassigned > 0) reasons.push(`${plural(counts.unassigned, 'open task')} with no assignee`);
  if (counts.undated >= 3) reasons.push(`${plural(counts.undated, 'open task')} with no due date`);

  let health = 'ok';
  if (
    counts.overdueHigh > 0
    || counts.overdue >= 3
    || counts.blocked >= 2
    || counts.approvalPending >= 3
  ) {
    health = 'at-risk';
  } else if (
    counts.overdue > 0
    || counts.blocked > 0
    || counts.approvalPending > 0
    || counts.unassigned > 0
    || counts.undated >= 3
  ) {
    health = 'watch';
  }

  if (health === 'ok') {
    reasons.length = 0;
    reasons.push(
      counts.total === 0
        ? 'No tasks yet'
        : counts.open === 0
          ? 'All tasks complete'
          : 'No overdue, blocked, unassigned, or approval-pending tasks',
    );
  }
  return { health, reasons };
}

const HEALTH_RANK = { 'at-risk': 0, watch: 1, ok: 2 };

// Bottlenecks are the cross-project "where is work stuck" list. Thresholds
// keep single undated/high tasks from flooding the list while anything
// overdue, blocked, approval-pending, or unassigned always surfaces.
function bottlenecksFor(projects) {
  const entries = [];
  const add = (project, type, count, severity, message) => {
    if (count > 0) entries.push({ category: project.category, type, count, severity, message });
  };
  for (const project of projects) {
    add(project, 'overdue', project.overdue, project.overdueHigh > 0 || project.overdue >= 3 ? 'at-risk' : 'watch',
      `${project.category}: ${plural(project.overdue, 'overdue task')}${project.overdueHigh ? ` (${project.overdueHigh} high-priority)` : ''}`);
    add(project, 'blocked', project.blocked, project.blocked >= 2 ? 'at-risk' : 'watch',
      `${project.category}: ${plural(project.blocked, 'blocked task')}`);
    add(project, 'approval-pending', project.approvalPending, project.approvalPending >= 3 ? 'at-risk' : 'watch',
      `${project.category}: ${plural(project.approvalPending, 'task')} waiting on owner approval`);
    add(project, 'unassigned', project.unassigned, 'watch',
      `${project.category}: ${plural(project.unassigned, 'open task')} with no assignee`);
    if (project.undated >= 3) {
      add(project, 'undated', project.undated, 'watch',
        `${project.category}: ${plural(project.undated, 'open task')} with no due date`);
    }
    if (project.high >= 3) {
      add(project, 'high-priority', project.high, 'watch',
        `${project.category}: ${plural(project.high, 'open high-priority task')}`);
    }
  }
  return entries.sort((a, b) => (
    HEALTH_RANK[a.severity] - HEALTH_RANK[b.severity]
    || b.count - a.count
    || a.category.localeCompare(b.category)
    || a.type.localeCompare(b.type)
  ));
}

function recentCompletions(tasks, limit) {
  return tasks
    .filter(isDone)
    .map((task) => ({
      id: task.id ?? null,
      title: String(task.title || '').trim() || 'Untitled task',
      category: taskCategory(task),
      completedAt: toDayString(task.completed_at),
    }))
    .sort((a, b) => (
      String(b.completedAt || '').localeCompare(String(a.completedAt || ''))
      || a.title.localeCompare(b.title)
    ))
    .slice(0, Math.max(0, limit));
}

function logSummary(logs) {
  const rows = Array.isArray(logs) ? logs.filter(Boolean) : [];
  let latestLogDate = null;
  for (const log of rows) {
    const day = toDayString(log.date) || toDayString(log.created_at);
    if (day && (!latestLogDate || day > latestLogDate)) latestLogDate = day;
  }
  return { logCount: rows.length, latestLogDate };
}

// Build the whole dashboard model. `tasks`/`logs` may be null, undefined, or
// contain sparse rows; the input arrays are never mutated.
export function buildMasterHealth(tasks, logs, options = {}) {
  const today = resolveToday(options?.today);
  const recentLimit = options?.recentLimit ?? 5;
  const rows = Array.isArray(tasks) ? tasks.filter(Boolean) : [];

  const byCategory = new Map();
  const totals = emptyCounts();
  for (const task of rows) {
    const category = taskCategory(task);
    if (!byCategory.has(category)) byCategory.set(category, emptyCounts());
    countTask(byCategory.get(category), task, today);
    countTask(totals, task, today);
  }

  const projects = [...byCategory.entries()]
    .map(([category, counts]) => ({
      category,
      ...counts,
      completionPercent: completionPercent(counts),
      ...healthFor(counts),
    }))
    .sort((a, b) => (
      HEALTH_RANK[a.health] - HEALTH_RANK[b.health]
      || b.overdue - a.overdue
      || b.open - a.open
      || a.category.localeCompare(b.category)
    ));

  return {
    generatedForDate: today,
    totals: {
      ...totals,
      completionPercent: completionPercent(totals),
      projectCount: projects.length,
      ...healthFor(totals),
      ...logSummary(logs),
    },
    projects,
    bottlenecks: bottlenecksFor(projects),
    recentCompletions: recentCompletions(rows, recentLimit),
    budget: { connected: false, note: NO_BUDGET_NOTE },
  };
}
