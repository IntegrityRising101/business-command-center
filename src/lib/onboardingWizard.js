// Pillar 2: plug-and-play compliance & onboarding wizard (pure logic).
//
// Preview/draft only. Nothing in this module creates accounts, companies,
// folders, bots, or database rows, and it never handles secrets: sign-in is
// email-code first, and passwords/codes must never be typed into the wizard.
//
// Per-company rule (Christina, 2026-12-25): Integrity Rising's folders are
// hers. Every other company gets its OWN folders, built from its company
// type and needs below -- never a copy of Integrity Rising's structure.
//
// Company row-level security (Slice 2) is live, but no second company may be
// onboarded for real until the two-company denial proof passes and the owner
// approves. Every summary therefore stays "draft-preview".

export const ONBOARDING_STATUS = 'draft-preview';

export const ONBOARDING_STEPS = [
  {
    id: 'admin-account',
    label: 'Admin account',
    description:
      'The first owner/admin signs in with an email code. No phone or passkey is assumed, and no password or code is ever entered here.',
  },
  {
    id: 'company-profile',
    label: 'Company profile',
    description: 'Name, type, and what this company actually does, so setup fits it instead of copying another company.',
  },
  {
    id: 'team-roles',
    label: 'Team & roles',
    description: 'Who gets viewer, member, admin, or owner access. The owner/manager approves everything.',
  },
  {
    id: 'mfa-policy',
    label: 'Sign-in security (MFA)',
    description: 'Email-code sign-in first. Authenticator or passkey are optional extras, never required and never phone-only.',
  },
  {
    id: 'folders',
    label: 'Company folders',
    description: "This company's own folder map, built from its type and needs -- not a copy of Integrity Rising's folders.",
  },
  {
    id: 'bot-templates',
    label: 'Bot templates',
    description: 'Core bot templates start disabled/draft. No bot publishes, spends, changes security, or deletes without owner approval.',
  },
  {
    id: 'security-baseline',
    label: 'Security baseline',
    description: 'The compliance checklist that must be acknowledged before any real setup.',
  },
  {
    id: 'review',
    label: 'Review & approval gate',
    description: 'A draft summary only. Nothing is created or saved until the two-company denial proof passes and the owner approves.',
  },
];

export const TEAM_ROLES = [
  {
    id: 'viewer',
    label: 'Viewer',
    description: 'Can read what the owner shares with them. Cannot create, edit, approve, or delete.',
    canApprove: false,
    canDelete: false,
    canManageTeam: false,
  },
  {
    id: 'member',
    label: 'Member',
    description: 'Can create and edit their own work. Publishing, spending, security changes, and deletes need owner/manager approval.',
    canApprove: false,
    canDelete: false,
    canManageTeam: false,
  },
  {
    id: 'admin',
    label: 'Admin',
    description: 'Can manage day-to-day setup and invite team members, but publishing, spending, security changes, and deletes still need owner approval.',
    canApprove: false,
    canDelete: false,
    canManageTeam: true,
  },
  {
    id: 'owner',
    label: 'Owner',
    description: 'Approves everything: publishing, spending, security changes, team roles, bot activation, and any delete.',
    canApprove: true,
    canDelete: true,
    canManageTeam: true,
  },
];

export const MFA_POLICIES = [
  {
    id: 'email-code',
    label: 'Email code (recommended)',
    description: 'Sign in with a one-time code sent to email. Works without a phone or passkey.',
    requiresPhone: false,
    requiresPasskey: false,
  },
  {
    id: 'email-code-plus-authenticator',
    label: 'Email code + optional authenticator app',
    description: 'Email code stays the base route; an authenticator app is an optional extra for people who want it.',
    requiresPhone: false,
    requiresPasskey: false,
  },
  {
    id: 'email-code-plus-passkey-optional',
    label: 'Email code + optional passkey',
    description: 'Email code stays the base route; a passkey is optional only on devices that support it, never required.',
    requiresPhone: false,
    requiresPasskey: false,
  },
];

export const COMPANY_TYPES = [
  { id: 'wellness-coaching', label: 'Wellness / coaching practice' },
  { id: 'professional-services', label: 'Professional services' },
  { id: 'retail-products', label: 'Retail / products' },
  { id: 'creator-content', label: 'Creator / content' },
  { id: 'nonprofit-community', label: 'Nonprofit / community' },
  { id: 'trades-home-services', label: 'Trades / home services' },
  { id: 'other', label: 'Other' },
];

export const COMPANY_NEEDS = [
  { id: 'client-records', label: 'Client / customer records' },
  { id: 'sells-products', label: 'Sells products or downloads' },
  { id: 'team-shared', label: 'Team-shared working files' },
  { id: 'events', label: 'Events or appointments' },
  { id: 'regulated-documents', label: 'Regulated or sensitive documents' },
  { id: 'marketing-content', label: 'Marketing content pipeline' },
];

// Folder sets are per company type: each type gets folders shaped around how
// that kind of company works. None of these mirror Integrity Rising's own
// areas (Wellness App, Books, Academy, Merch, ...), which stay hers alone.
const FOLDERS_BY_TYPE = {
  'wellness-coaching': [
    ['Client Care', 'Intake notes, session plans, and follow-ups (owner-approved access only).'],
    ['Programs & Sessions', 'Program outlines, session materials, and schedules.'],
    ['Resources & Handouts', 'Client-facing worksheets and resource packs.'],
    ['Business Admin', 'Contracts, invoices, and operating paperwork.'],
  ],
  'professional-services': [
    ['Client Engagements', 'One subfolder per engagement: scope, deliverables, and correspondence.'],
    ['Templates & Playbooks', 'Reusable proposals, checklists, and standard documents.'],
    ['Billing & Contracts', 'Signed agreements, invoices, and payment records.'],
    ['Business Admin', 'Licenses, insurance, and operating paperwork.'],
  ],
  'retail-products': [
    ['Catalog & Listings', 'Product photos, descriptions, and listing drafts.'],
    ['Orders & Fulfillment', 'Order records, shipping, and returns.'],
    ['Suppliers & Inventory', 'Supplier terms, purchase orders, and stock counts.'],
    ['Business Admin', 'Tax, permits, and operating paperwork.'],
  ],
  'creator-content': [
    ['Content Pipeline', 'Ideas, drafts, and scheduled pieces awaiting owner approval.'],
    ['Media Library', 'Photos, video, and audio assets.'],
    ['Sponsors & Collabs', 'Brand deals, collaboration terms, and deliverables.'],
    ['Business Admin', 'Contracts, invoices, and operating paperwork.'],
  ],
  'nonprofit-community': [
    ['Programs & Services', 'Program plans, materials, and outcome notes.'],
    ['Donors & Grants', 'Grant applications, donor records, and reports.'],
    ['Volunteers', 'Volunteer roster, schedules, and training material.'],
    ['Governance', 'Board minutes, policies, and compliance filings.'],
  ],
  'trades-home-services': [
    ['Jobs & Estimates', 'One subfolder per job: estimate, photos, and sign-off.'],
    ['Scheduling & Dispatch', 'Calendars, routes, and crew assignments.'],
    ['Licenses & Insurance', 'Trade licenses, insurance, and safety records.'],
    ['Business Admin', 'Invoices, warranties, and operating paperwork.'],
  ],
  other: [
    ['Operations', 'Day-to-day operating documents for this company.'],
    ['Customers', 'Customer correspondence and records.'],
    ['Finance & Admin', 'Invoices, contracts, and operating paperwork.'],
  ],
};

const FOLDERS_BY_NEED = {
  'client-records': ['Private Records', 'Sensitive client/customer records. Owner-approved access only; never shared by default.'],
  'sells-products': ['Storefront', 'Product files, pricing drafts, and launch checklists awaiting owner approval.'],
  'team-shared': ['Team Shared', 'Working files the whole team may read and edit.'],
  events: ['Events & Appointments', 'Event plans, bookings, and attendee lists.'],
  'regulated-documents': ['Compliance Vault', 'Regulated documents with restricted access and an owner-approved retention note.'],
  'marketing-content': ['Marketing Drafts', 'Draft posts and campaigns. Nothing publishes without owner approval.'],
};

// Core bot templates always start disabled/draft. Activation, publishing,
// spending, security changes, and deletes all require owner approval, and no
// bot may delete anything without explicit permission.
export const BOT_TEMPLATES = [
  { id: 'boss', label: 'Boss (overseer)', role: 'Assigns work to specialist bots and verifies results before anything counts as done.' },
  { id: 'tasky', label: 'Tasky (tasks)', role: 'Tracks tasks and deadlines; flags work that needs an owner.' },
  { id: 'maily', label: 'Maily (email)', role: 'Reads and summarizes email; sending needs owner approval of the exact text.' },
  { id: 'scout', label: 'Scout (research)', role: 'Researches topics and reports findings with sources; publishes nothing.' },
  { id: 'social', label: 'Social (posting drafts)', role: 'Drafts posts and schedules; everything is approved before posting.' },
  { id: 'security', label: 'Security (checks)', role: 'Runs read-only safety checks and reports; changes no security settings.' },
  { id: 'cheer', label: 'Cheer (wins)', role: 'Celebrates verified wins and milestones.' },
  { id: 'secretary', label: 'Secretary (notes)', role: 'Keeps notes, logs, and summaries organized.' },
].map((bot) => ({
  ...bot,
  status: 'disabled-draft',
  enabled: false,
  requiresOwnerApproval: true,
  canPublish: false,
  canSpend: false,
  canChangeSecurity: false,
  canDelete: false,
}));

export const SECURITY_BASELINE = [
  {
    id: 'owner-approves-everything',
    label: 'Owner/manager approves everything',
    description: 'Publishing, spending, security changes, bot activation, and deletes all wait for owner approval.',
  },
  {
    id: 'email-code-first',
    label: 'Email-code sign-in first',
    description: 'No phone or passkey is assumed; passwords and codes are never shared in chat or typed into this wizard.',
  },
  {
    id: 'least-privilege-roles',
    label: 'Least-privilege team roles',
    description: 'Viewers read, members edit their own work, admins manage setup, only the owner approves.',
  },
  {
    id: 'per-company-isolation',
    label: 'Per-company data isolation',
    description: "Each company's folders and records are its own, separated by company row-level security.",
  },
  {
    id: 'no-bot-deletes',
    label: 'No bot deletes without permission',
    description: 'Bots start disabled/draft and may never delete, publish, spend, or change security on their own.',
  },
  {
    id: 'denial-proof-before-launch',
    label: 'Two-company denial proof before real onboarding',
    description: 'Setup stays draft/preview until cross-company access is proven denied and the owner approves going live.',
  },
];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SECRET_KEYS = ['password', 'code', 'otp', 'token', 'secret', 'apiKey', 'api_key'];

export function slugifyCompanyName(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function createOnboardingDraft(overrides = {}) {
  return {
    adminName: '',
    adminEmail: '',
    signInMethod: 'email-code',
    companyName: '',
    companyType: 'other',
    companyDescription: '',
    needs: [],
    team: [],
    mfaPolicy: 'email-code',
    selectedBotTemplateIds: [],
    acknowledgedBaselineIds: [],
    ...overrides,
  };
}

export function buildFolderMap({ companyName = '', companyType = 'other', needs = [] } = {}) {
  const root = String(companyName || '').trim() || 'Your Company';
  const typeFolders = FOLDERS_BY_TYPE[companyType] || FOLDERS_BY_TYPE.other;
  const seen = new Set();
  const folders = [];
  const add = ([name, purpose], source) => {
    const path = `${root}/${name}`;
    if (seen.has(path)) return;
    seen.add(path);
    folders.push({ name, path, purpose, source, visibility: 'owner-approved' });
  };
  typeFolders.forEach((folder) => add(folder, `company-type:${companyType}`));
  (Array.isArray(needs) ? needs : []).forEach((need) => {
    if (FOLDERS_BY_NEED[need]) add(FOLDERS_BY_NEED[need], `need:${need}`);
  });
  return folders;
}

function secretErrors(draft) {
  return SECRET_KEYS.filter((key) => draft && draft[key])
    .map(() => 'Never enter a password, sign-in code, or secret in this wizard. Email codes are entered only on the sign-in screen.');
}

export function validateStep(stepId, draft = {}) {
  const errors = [...secretErrors(draft)];
  const needs = Array.isArray(draft.needs) ? draft.needs : [];
  const team = Array.isArray(draft.team) ? draft.team : [];

  switch (stepId) {
    case 'admin-account':
      if (!String(draft.adminName || '').trim()) errors.push('Admin name is required.');
      if (!EMAIL_PATTERN.test(String(draft.adminEmail || '').trim())) {
        errors.push('A valid admin email is required for email-code sign-in.');
      }
      if (draft.signInMethod && draft.signInMethod !== 'email-code') {
        errors.push('Sign-in is email-code first; phone and passkey routes are never assumed.');
      }
      break;
    case 'company-profile':
      if (!String(draft.companyName || '').trim()) errors.push('Company name is required.');
      if (!COMPANY_TYPES.some((type) => type.id === draft.companyType)) {
        errors.push('Choose a company type so folders and setup fit this company.');
      }
      needs.forEach((need) => {
        if (!COMPANY_NEEDS.some((item) => item.id === need)) errors.push(`Unknown company need: ${need}.`);
      });
      break;
    case 'team-roles': {
      const roleIds = new Set(TEAM_ROLES.map((role) => role.id));
      team.forEach((member, index) => {
        if (!EMAIL_PATTERN.test(String(member?.email || '').trim())) {
          errors.push(`Team member ${index + 1} needs a valid email.`);
        }
        if (!roleIds.has(member?.role)) errors.push(`Team member ${index + 1} needs a role: viewer, member, admin, or owner.`);
      });
      const emails = team.map((member) => String(member?.email || '').trim().toLowerCase());
      if (new Set(emails).size !== emails.length) errors.push('Each team email may appear only once.');
      if (team.length > 0 && !team.some((member) => member.role === 'owner')) {
        errors.push('The team needs exactly the owner accountable: add an owner role (the admin above counts once added).');
      }
      if (team.filter((member) => member.role === 'owner').length > 1) {
        errors.push('Only one owner approves everything; extra owners should be admins.');
      }
      break;
    }
    case 'mfa-policy': {
      const policy = MFA_POLICIES.find((item) => item.id === draft.mfaPolicy);
      if (!policy) {
        errors.push('Choose an MFA policy. Email-code is the base route; SMS/phone-only policies are not offered.');
      } else if (policy.requiresPhone || policy.requiresPasskey) {
        errors.push('MFA policy must not require a phone or passkey.');
      }
      break;
    }
    case 'folders':
      if (!String(draft.companyName || '').trim()) {
        errors.push('Add the company name first so its own folders can be named for it.');
      }
      if (buildFolderMap(draft).length === 0) errors.push('This company needs at least one folder of its own.');
      break;
    case 'bot-templates': {
      const known = new Set(BOT_TEMPLATES.map((bot) => bot.id));
      (Array.isArray(draft.selectedBotTemplateIds) ? draft.selectedBotTemplateIds : []).forEach((id) => {
        if (!known.has(id)) errors.push(`Unknown bot template: ${id}.`);
      });
      break;
    }
    case 'security-baseline': {
      const acknowledged = new Set(Array.isArray(draft.acknowledgedBaselineIds) ? draft.acknowledgedBaselineIds : []);
      SECURITY_BASELINE.forEach((item) => {
        if (!acknowledged.has(item.id)) errors.push(`Acknowledge the baseline item: ${item.label}.`);
      });
      break;
    }
    case 'review':
      ONBOARDING_STEPS.filter((step) => step.id !== 'review').forEach((step) => {
        errors.push(...validateStep(step.id, draft).errors);
      });
      break;
    default:
      errors.push(`Unknown onboarding step: ${stepId}.`);
  }
  return { stepId, valid: errors.length === 0, errors: [...new Set(errors)] };
}

export function validateDraft(draft = {}) {
  const steps = ONBOARDING_STEPS.map((step) => validateStep(step.id, draft));
  return { valid: steps.every((step) => step.valid), steps };
}

export function onboardingProgress(draft = {}) {
  const completable = ONBOARDING_STEPS.filter((step) => step.id !== 'review');
  const completedStepIds = completable
    .filter((step) => validateStep(step.id, draft).valid)
    .map((step) => step.id);
  const next = completable.find((step) => !completedStepIds.includes(step.id));
  return {
    completedStepIds,
    completedCount: completedStepIds.length,
    totalSteps: completable.length,
    percent: completable.length === 0 ? 100 : Math.round((completedStepIds.length / completable.length) * 100),
    nextStepId: next ? next.id : 'review',
    readyForReview: !next,
  };
}

export function buildOnboardingSummary(draft = {}) {
  const progress = onboardingProgress(draft);
  const folders = buildFolderMap(draft);
  const selectedBots = BOT_TEMPLATES.filter((bot) =>
    (Array.isArray(draft.selectedBotTemplateIds) ? draft.selectedBotTemplateIds : []).includes(bot.id));
  return {
    status: ONBOARDING_STATUS,
    createsNothing: true,
    savedNowhere: true,
    requiresTwoCompanyDenialProof: true,
    requiresOwnerApproval: true,
    approvalGate:
      'Draft/preview only: nothing is created or saved. Real setup waits for the two-company denial proof to pass and for the owner to approve the exact setup.',
    admin: {
      name: String(draft.adminName || '').trim(),
      email: String(draft.adminEmail || '').trim(),
      signInMethod: 'email-code',
    },
    company: {
      name: String(draft.companyName || '').trim(),
      slug: slugifyCompanyName(draft.companyName),
      type: draft.companyType || 'other',
      description: String(draft.companyDescription || '').trim(),
      needs: Array.isArray(draft.needs) ? [...draft.needs] : [],
    },
    team: (Array.isArray(draft.team) ? draft.team : []).map((member) => ({
      email: String(member?.email || '').trim(),
      role: member?.role || 'viewer',
    })),
    mfaPolicy: draft.mfaPolicy || 'email-code',
    folders,
    folderRule:
      "These folders belong to this company alone, shaped by its type and needs. Integrity Rising's folders stay Christina's and are never copied to another company.",
    botTemplates: selectedBots.map((bot) => ({
      id: bot.id,
      label: bot.label,
      status: bot.status,
      enabled: false,
      requiresOwnerApproval: true,
      canPublish: false,
      canSpend: false,
      canChangeSecurity: false,
      canDelete: false,
    })),
    securityBaseline: SECURITY_BASELINE.map((item) => ({
      id: item.id,
      label: item.label,
      acknowledged: (Array.isArray(draft.acknowledgedBaselineIds) ? draft.acknowledgedBaselineIds : []).includes(item.id),
    })),
    progress,
    readyForOwnerReview: progress.readyForReview,
  };
}
