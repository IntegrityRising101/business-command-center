// Boss failure alerts: pure derivation of owner-visible alerts from saved
// bot_jobs rows. In-app only — this module never sends email, SMS, or push,
// never retries a job, and never changes any record.
//
// Alert kinds:
// - boss_verification_mismatch: a boss_verify_* job completed but recorded
//   verified=false, so the parent job was NOT marked Boss-verified. This was
//   previously silent.
// - boss_verification_failed: a boss_verify_* job itself failed/dead-lettered.
// - job_failed: any other bot job failed (dead-letter called out in detail).
// - job_stale: a job sat queued/working/retry_wait past the stale threshold,
//   which is how a scheduled morning run that never executed becomes visible.
//
// An alert clears itself when a later job for the same bot + action_type
// succeeds (for verifications: completes with verified=true), so a healthy
// next run removes yesterday's alert without any acknowledgement state.
// Alerts older than the window are dropped. While the Emergency Stop is
// active, stale alerts are suppressed (queued work is expected to wait),
// but failures and mismatches still show.

export const ALERT_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
export const STALE_JOB_MS = 2 * 60 * 60 * 1000;

const isBossVerify = (job) =>
  typeof job?.action_type === 'string' && job.action_type.startsWith('boss_verify_');

const jobTime = (job) => {
  const raw = job?.completed_at || job?.updated_at || job?.created_at;
  const time = raw ? Date.parse(raw) : NaN;
  return Number.isFinite(time) ? time : null;
};

const clip = (value, max = 300) => {
  const text = String(value ?? '').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

const mismatchDetail = (job) => {
  const payload = job.output_payload || {};
  const mismatches = Array.isArray(payload.mismatches) ? payload.mismatches : [];
  if (mismatches.length) return clip(mismatches.join('; '));
  return clip(job.result || job.error || 'Boss recount did not match the bot evidence.');
};

const failureDetail = (job) => {
  const parts = [];
  if (job.failure_code === 'dead_letter') {
    parts.push(
      `Dead-lettered after ${job.attempt_count ?? '?'} of ${job.max_attempts ?? '?'} attempts; it will not retry on its own.`,
    );
  } else if (job.failure_code) {
    parts.push(`Failure code: ${job.failure_code}.`);
  }
  if (job.error) parts.push(clip(job.error));
  else if (job.result) parts.push(clip(job.result));
  return parts.join(' ') || 'No error detail was saved on the job.';
};

// A later success for the same bot + action_type supersedes an older alert.
const isSuperseded = (job, jobs) => {
  const time = jobTime(job);
  if (time === null) return false;
  return jobs.some((other) => {
    if (other === job || other.bot_name !== job.bot_name) return false;
    if ((other.action_type || null) !== (job.action_type || null)) return false;
    if (other.status !== 'completed') return false;
    const otherTime = jobTime(other);
    if (otherTime === null || otherTime <= time) return false;
    if (isBossVerify(job)) return other.output_payload?.verified === true;
    return true;
  });
};

export function deriveBotAlerts(jobs, options = {}) {
  const now = options.now ?? Date.now();
  const executionStopped = Boolean(options.executionStopped);
  const rows = Array.isArray(jobs) ? jobs.filter(Boolean) : [];
  const alerts = [];

  for (const job of rows) {
    const time = jobTime(job);
    if (time === null || now - time > ALERT_WINDOW_MS) continue;
    if (isSuperseded(job, rows)) continue;

    const base = {
      id: job.id || `${job.bot_name}-${job.action_type || job.status}-${time}`,
      botName: job.bot_name || 'Unknown bot',
      actionType: job.action_type || job.job_kind || 'workspace_review',
      title: job.title || '',
      at: new Date(time).toISOString(),
    };

    if (isBossVerify(job) && job.status === 'completed' && job.output_payload?.verified !== true) {
      alerts.push({
        ...base,
        kind: 'boss_verification_mismatch',
        severity: 'high',
        headline: `Boss verification did not pass for ${base.botName}`,
        detail: mismatchDetail(job),
        nextStep:
          'Do not treat that bot result as verified. Review the mismatch, then re-run the bot job once the cause is fixed; a passing Boss verification clears this alert.',
      });
    } else if (job.status === 'failed') {
      const verify = isBossVerify(job);
      alerts.push({
        ...base,
        kind: verify ? 'boss_verification_failed' : 'job_failed',
        severity: 'high',
        headline: verify
          ? `Boss verification job failed for ${base.botName}`
          : `${base.botName} job failed`,
        detail: failureDetail(job),
        nextStep: executionStopped
          ? 'Emergency Stop is active, so nothing will retry until you resume bot execution. Check the error above before resuming.'
          : 'Check the error above. Fix the cause first, then re-run the job; a later successful run clears this alert. Nothing was sent anywhere.',
      });
    } else if (
      !executionStopped &&
      ['queued', 'working', 'retry_wait'].includes(job.status) &&
      now - time > STALE_JOB_MS
    ) {
      alerts.push({
        ...base,
        kind: 'job_stale',
        severity: 'medium',
        headline: `${base.botName} job has been ${job.status.replace('_', ' ')} for over 2 hours`,
        detail: clip(
          job.error ||
            'The job was saved but has not finished. A scheduled run can sit like this if the worker never picked it up.',
        ),
        nextStep:
          'Confirm the bot_worker function is deployed and the daily schedule steps are finished, then check this job again. Do not re-run until you know whether the worker is running.',
      });
    }
  }

  return alerts.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
