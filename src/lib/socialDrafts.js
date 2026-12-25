// Social Media Bot — draft queue + weekly schedule (Phase 1, draft-only).
// Hard limits (Christina, Dec 20 2026): companies add their accounts; the bot
// oversees accounts, posting plans, and weekly schedules; EVERYTHING is
// approved by the owner before posting; the bot cannot write emails (it may
// read email and report to the owner — that stays a separate read-only slice).
// Nothing in this module publishes, schedules on a platform, sends email,
// comments, DMs, moderates, or spends. Approved = ready for the owner to
// post herself, or for a future separately-approved official connection.

export const SOCIAL_DRAFT_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'rejected',
  'posted_manually',
];

export const SOCIAL_DRAFT_KINDS = ['post', 'reel', 'story', 'video', 'link'];

// Christina's Facebook Page rule: posts at or under 1,024 characters.
export const PLATFORM_TEXT_LIMITS = {
  Facebook: 1024,
  Instagram: 2200,
  LinkedIn: 3000,
  TikTok: 2200,
  YouTube: 5000,
  X: 280,
  WordPress: 10000,
  Pinterest: 500,
  Threads: 500,
  Other: 2000,
};

const SECRET_FIELDS = ['password', 'token', 'cookie', 'api_key', 'apiKey', 'secret'];

export function validateSocialDraft(input = {}) {
  const errors = [];
  for (const field of SECRET_FIELDS) {
    if (input[field]) errors.push(`Never enter a ${field} here.`);
  }
  if (input.kind === 'email') {
    errors.push('The Social Media Bot cannot write emails. Email drafts stay with Maily.');
  } else if (input.kind && !SOCIAL_DRAFT_KINDS.includes(input.kind)) {
    errors.push('Choose post, reel, story, video, or link.');
  }
  if (!String(input.company_id || '').trim()) errors.push('A company is required.');
  if (!String(input.platform || '').trim()) errors.push('A platform is required.');
  if (!String(input.account_label || '').trim()) {
    errors.push('Name the exact account this draft is for.');
  }
  const text = String(input.text || '').trim();
  if (!text) errors.push('Draft text is required.');
  const limit = PLATFORM_TEXT_LIMITS[input.platform] || PLATFORM_TEXT_LIMITS.Other;
  if (text.length > limit) {
    errors.push(`${input.platform || 'This platform'} drafts must be ${limit} characters or fewer (now ${text.length}).`);
  }
  if ((input.kind === 'reel' || input.kind === 'video') && input.ai_content !== true && input.ai_content !== false) {
    errors.push('Say whether this reel/video uses AI content, so the AI label can be set when posting.');
  }
  if (input.scheduled_for && Number.isNaN(Date.parse(input.scheduled_for))) {
    errors.push('Scheduled time must be a valid date and time.');
  }
  return errors;
}

export function normalizeSocialDraft(input = {}) {
  return {
    company_id: String(input.company_id || '').trim(),
    platform: String(input.platform || '').trim(),
    account_label: String(input.account_label || '').trim(),
    kind: SOCIAL_DRAFT_KINDS.includes(input.kind) ? input.kind : 'post',
    text: String(input.text || '').trim(),
    media_note: String(input.media_note || '').trim(),
    ai_content: input.ai_content === true,
    scheduled_for: input.scheduled_for || null,
    timezone: String(input.timezone || 'America/Chicago').trim(),
    status: 'draft',
    publishing_enabled: false,
    owner_approval_required: true,
    approved_snapshot: null,
  };
}

// Exact-version fingerprint: approval binds to this text/account/time.
// Editing anything below changes the fingerprint and voids approval.
export function draftFingerprint(draft = {}) {
  const parts = [
    draft.company_id, draft.platform, draft.account_label, draft.kind,
    draft.text, draft.media_note || '', draft.ai_content ? 'ai' : 'no-ai',
    draft.scheduled_for || '', draft.timezone || 'America/Chicago',
  ];
  let hash = 5381;
  const joined = parts.join('|');
  for (let i = 0; i < joined.length; i += 1) {
    hash = ((hash << 5) + hash + joined.charCodeAt(i)) >>> 0;
  }
  return `sd-${hash.toString(16)}`;
}

export function submitForApproval(draft) {
  const errors = validateSocialDraft(draft);
  if (errors.length) return { ok: false, errors, draft };
  return { ok: true, errors: [], draft: { ...draft, status: 'pending_approval' } };
}

export function approveDraft(draft, { approvedBy, approvedAt } = {}) {
  if (!draft || draft.status !== 'pending_approval') {
    return { ok: false, errors: ['Only a draft waiting for approval can be approved.'], draft };
  }
  if (!approvedBy) return { ok: false, errors: ['The approving owner is required.'], draft };
  return {
    ok: true,
    errors: [],
    draft: {
      ...draft,
      status: 'approved',
      approved_snapshot: {
        fingerprint: draftFingerprint(draft),
        approved_by: approvedBy,
        approved_at: approvedAt || null,
      },
      // Approval never enables publishing in Phase 1.
      publishing_enabled: false,
    },
  };
}

export function rejectDraft(draft) {
  if (!draft || draft.status !== 'pending_approval') {
    return { ok: false, errors: ['Only a draft waiting for approval can be rejected.'], draft };
  }
  return { ok: true, errors: [], draft: { ...draft, status: 'rejected', approved_snapshot: null } };
}

// Any edit to an approved draft sends it back for review. No exceptions.
export function editDraft(draft, changes = {}) {
  const next = { ...draft, ...changes };
  if (draft?.status === 'approved' && draftFingerprint(next) !== draft.approved_snapshot?.fingerprint) {
    return { ...next, status: 'pending_approval', approved_snapshot: null, publishing_enabled: false };
  }
  return next;
}

// Owner-only record after she posts an approved exact version herself.
// This never publishes anything; it only closes the loop in the queue.
export function markPostedManually(draft, { postedAt, postUrl } = {}) {
  if (!isApprovalCurrent(draft)) {
    return { ok: false, errors: ['Only an approved exact version can be marked posted.'], draft };
  }
  const url = String(postUrl || '').trim();
  if (url && !url.startsWith('https://')) {
    return { ok: false, errors: ['Post URL must start with https://.'], draft };
  }
  return {
    ok: true,
    errors: [],
    draft: {
      ...draft,
      status: 'posted_manually',
      posted_at: postedAt || null,
      post_url: url || null,
      publishing_enabled: false,
    },
  };
}

export function isApprovalCurrent(draft) {
  return Boolean(
    draft?.status === 'approved'
    && draft.approved_snapshot?.fingerprint === draftFingerprint(draft),
  );
}

// Phase 1: the bot can never publish, even an approved draft.
export function canBotPublish() {
  return false;
}

// Weekly schedule view: group drafts by their scheduled calendar day
// (YYYY-MM-DD as entered), unscheduled last. Read-only planning only.
export function groupDraftsByDay(drafts = []) {
  const groups = new Map();
  for (const draft of drafts) {
    const day = draft.scheduled_for ? String(draft.scheduled_for).slice(0, 10) : 'Unscheduled';
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(draft);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === 'Unscheduled' ? 1 : b === 'Unscheduled' ? -1 : a.localeCompare(b)))
    .map(([day, items]) => ({
      day,
      items: [...items].sort((x, y) => String(x.scheduled_for || '').localeCompare(String(y.scheduled_for || ''))),
    }));
}

export function weeklySummary(drafts = []) {
  const byStatus = Object.fromEntries(SOCIAL_DRAFT_STATUSES.map((s) => [s, 0]));
  for (const draft of drafts) {
    if (draft.status in byStatus) byStatus[draft.status] += 1;
  }
  return {
    total: drafts.length,
    byStatus,
    awaitingApproval: byStatus.pending_approval,
    approvedReadyForOwner: drafts.filter(isApprovalCurrent).length,
    postedManually: byStatus.posted_manually,
  };
}
