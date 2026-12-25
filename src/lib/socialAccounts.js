// Social account registry — Phase 1 (draft-only).
// Companies register WHERE the Social Media Bot may draft for.
// This registry never stores passwords, tokens, cookies, or API keys.
// Real connections happen later via official OAuth, server-side only.

export const SOCIAL_PLATFORMS = [
  'Facebook', 'Instagram', 'LinkedIn', 'TikTok', 'YouTube', 'X',
  'WordPress', 'Pinterest', 'Threads', 'Other',
];

export const CONNECTION_STATUSES = ['not_connected', 'pending_oauth', 'connected', 'blocked', 'disconnected'];

const FORBIDDEN_KEYS = ['password', 'token', 'access_token', 'refresh_token', 'api_key', 'apikey', 'secret', 'cookie', 'session'];

export function validateSocialAccount(input = {}) {
  const errors = [];
  for (const key of Object.keys(input)) {
    if (FORBIDDEN_KEYS.includes(key.toLowerCase())) {
      errors.push(`"${key}" must never be entered here. Connections use official OAuth later — no passwords or tokens in the registry, chat, or GitHub.`);
    }
  }
  const company = String(input.company_name || '').trim();
  const platform = String(input.platform || '').trim();
  const handle = String(input.handle || '').trim();
  const url = String(input.profile_url || '').trim();
  if (!company) errors.push('Company name is required.');
  if (!SOCIAL_PLATFORMS.includes(platform)) errors.push(`Platform must be one of: ${SOCIAL_PLATFORMS.join(', ')}.`);
  if (!handle && !url) errors.push('Add a handle or a public profile URL.');
  if (url && !/^https:\/\//i.test(url)) errors.push('Profile URL must start with https://');
  if (handle && /\s/.test(handle)) errors.push('Handle cannot contain spaces.');
  return { ok: errors.length === 0, errors };
}

export function normalizeSocialAccount(input = {}) {
  const { ok, errors } = validateSocialAccount(input);
  if (!ok) throw new Error(errors.join(' '));
  return {
    company_name: String(input.company_name).trim(),
    platform: String(input.platform).trim(),
    handle: String(input.handle || '').trim().replace(/^@/, ''),
    profile_url: String(input.profile_url || '').trim() || null,
    account_type: ['page', 'profile', 'organization', 'channel', 'group'].includes(input.account_type)
      ? input.account_type : 'page',
    // Hard limits, Phase 1: registry only. The bot drafts; the owner approves
    // exact text per account; nothing publishes from this registry.
    connection_status: 'not_connected',
    publishing_enabled: false,
    draft_only: true,
    owner_approval_required: true,
  };
}

export function canBotPublish(account) {
  // Phase 1 answer is always no. Publishing requires a later phase:
  // official OAuth connected + verified permissions + owner approval of
  // the exact post for this exact account.
  return Boolean(account)
    && account.connection_status === 'connected'
    && account.publishing_enabled === true
    && account.draft_only === false;
}

export const SOCIAL_BOT_RULES = Object.freeze({
  overseesAllAccounts: true,        // all registered accounts
  overseesPosting: true,            // posting pipeline
  overseesWeeklySchedules: true,    // weekly schedules
  handlesWhateverComesUp: true,     // issues across accounts, reported to owner
  ownerApprovalBeforePosting: true, // everything approved before posted
  canWriteEmail: false,             // cannot write emails
  canReadEmailAndReport: true,      // may read email and report to owner
});
