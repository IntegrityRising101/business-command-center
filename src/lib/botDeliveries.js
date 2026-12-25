// Bot Deliveries folder (Owner Office).
// Christina's rule: bots leave an assignment delivery in the owner's
// folder only after it is completed, the approval gate has passed, and
// Boss verification has passed. Anything queued, failed, unapproved, or
// unverified never appears here. Boss verification jobs themselves are
// checks, not deliveries, so they are excluded too — Boss cannot verify
// its own delivery into the folder.
export const BOT_DELIVERIES_FOLDER = 'Owner/Bot Deliveries';

export function approvalGatePassed(job) {
  // Same gate the worker enforces: approval was not required, or the
  // owner approved it. A required-but-unapproved job never passes.
  return !job?.approval_required || job?.approval_status === 'approved';
}

export function isBossVerifiedDelivery(job) {
  if (!job) return false;
  if (job.status !== 'completed') return false;
  if (job.verified_by !== 'Boss Bot') return false;
  if (!approvalGatePassed(job)) return false;
  if (job.bot_name === 'Boss Bot') return false;
  if (String(job.action_type || '').startsWith('boss_verify_')) return false;
  return true;
}

export function filterDeliveries(jobs = []) {
  return jobs
    .filter(isBossVerifiedDelivery)
    .sort((a, b) => String(b.completed_at || b.created_at || '')
      .localeCompare(String(a.completed_at || a.created_at || '')));
}

export function groupDeliveriesByBot(jobs = []) {
  const groups = new Map();
  for (const job of filterDeliveries(jobs)) {
    const bot = job.bot_name || 'Bot';
    if (!groups.has(bot)) groups.set(bot, []);
    groups.get(bot).push(job);
  }
  return [...groups.entries()]
    .map(([bot, deliveries]) => ({ bot, deliveries }))
    .sort((a, b) => a.bot.localeCompare(b.bot));
}

export function deliveryLabel(job) {
  const title = job?.title || job?.action_type || 'Bot assignment';
  return `${job?.bot_name || 'Bot'} — ${title}`;
}
