// Pure handler logic for the Bot Execution Engine first slice.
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

// Handler allowlist: the ONLY action types the worker may execute in v1.
// Deliberately no publish/send/spend/deploy/security handlers.
export const ALLOWED_ACTION_TYPES = ["deadline_scan", "boss_verify_deadline_scan"] as const;
export type AllowedActionType = (typeof ALLOWED_ACTION_TYPES)[number];

export function isAllowedActionType(value: unknown): value is AllowedActionType {
  return typeof value === "string" && (ALLOWED_ACTION_TYPES as readonly string[]).includes(value);
}

export function deadlineScanIdempotencyKey(userId: string, scanDate: string): string {
  return `deadline-scan:${userId}:${scanDate}`;
}
