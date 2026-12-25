import { describe, expect, it } from 'vitest';
import {
  BOT_TEMPLATES,
  COMPANY_NEEDS,
  COMPANY_TYPES,
  MFA_POLICIES,
  ONBOARDING_STEPS,
  SECURITY_BASELINE,
  TEAM_ROLES,
  buildFolderMap,
  buildOnboardingSummary,
  createOnboardingDraft,
  onboardingProgress,
  slugifyCompanyName,
  validateDraft,
  validateStep,
} from '../lib/onboardingWizard';

const completeDraft = (overrides = {}) => createOnboardingDraft({
  adminName: 'Ada Owner',
  adminEmail: 'ada@example.com',
  companyName: 'Harbor Coaching',
  companyType: 'wellness-coaching',
  needs: ['client-records', 'events'],
  team: [
    { email: 'ada@example.com', role: 'owner' },
    { email: 'sam@example.com', role: 'member' },
    { email: 'vic@example.com', role: 'viewer' },
  ],
  mfaPolicy: 'email-code',
  selectedBotTemplateIds: ['boss', 'tasky'],
  acknowledgedBaselineIds: SECURITY_BASELINE.map((item) => item.id),
  ...overrides,
});

describe('onboarding steps', () => {
  it('covers admin, company, team, MFA, folders, bots, baseline, and review in order', () => {
    expect(ONBOARDING_STEPS.map((step) => step.id)).toEqual([
      'admin-account',
      'company-profile',
      'team-roles',
      'mfa-policy',
      'folders',
      'bot-templates',
      'security-baseline',
      'review',
    ]);
  });

  it('states the preview/approval gate in the review step', () => {
    const review = ONBOARDING_STEPS.find((step) => step.id === 'review');
    expect(review.description).toMatch(/two-company denial proof/);
    expect(review.description).toMatch(/owner approves/);
  });
});

describe('admin account step', () => {
  it('accepts a name plus email for email-code sign-in', () => {
    expect(validateStep('admin-account', completeDraft()).valid).toBe(true);
  });

  it('requires a name and a valid email', () => {
    const result = validateStep('admin-account', createOnboardingDraft({ adminEmail: 'not-an-email' }));
    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toMatch(/Admin name/);
    expect(result.errors.join(' ')).toMatch(/valid admin email/);
  });

  it('rejects non-email-code sign-in methods (no phone/passkey assumption)', () => {
    const result = validateStep('admin-account', completeDraft({ signInMethod: 'sms' }));
    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toMatch(/email-code first/);
  });

  it('rejects secrets typed into the wizard', () => {
    for (const key of ['password', 'code', 'otp', 'token', 'secret']) {
      const result = validateStep('admin-account', { ...completeDraft(), [key]: 'hunter2' });
      expect(result.valid).toBe(false);
      expect(result.errors.join(' ')).toMatch(/Never enter a password/);
    }
  });
});

describe('company profile step', () => {
  it('requires a company name and a known type', () => {
    expect(validateStep('company-profile', createOnboardingDraft({ companyType: 'nope' })).valid).toBe(false);
    expect(validateStep('company-profile', completeDraft()).valid).toBe(true);
  });

  it('rejects unknown needs', () => {
    const result = validateStep('company-profile', completeDraft({ needs: ['teleportation'] }));
    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toMatch(/Unknown company need/);
  });

  it('offers a type and need catalog without Integrity Rising areas', () => {
    const labels = [...COMPANY_TYPES, ...COMPANY_NEEDS].map((item) => item.label).join(' ');
    expect(labels).not.toMatch(/Integrity Rising|Wellness App|Academy|Merch/);
  });
});

describe('team roles', () => {
  it('defines viewer, member, admin, owner with only the owner approving/deleting', () => {
    expect(TEAM_ROLES.map((role) => role.id)).toEqual(['viewer', 'member', 'admin', 'owner']);
    for (const role of TEAM_ROLES) {
      expect(role.canApprove).toBe(role.id === 'owner');
      expect(role.canDelete).toBe(role.id === 'owner');
    }
  });

  it('accepts a team with one owner', () => {
    expect(validateStep('team-roles', completeDraft()).valid).toBe(true);
  });

  it('allows an empty draft team (solo admin adds people later)', () => {
    expect(validateStep('team-roles', completeDraft({ team: [] })).valid).toBe(true);
  });

  it('requires an owner once a team exists, and only one owner', () => {
    expect(validateStep('team-roles', completeDraft({
      team: [{ email: 'sam@example.com', role: 'admin' }],
    })).valid).toBe(false);
    expect(validateStep('team-roles', completeDraft({
      team: [
        { email: 'ada@example.com', role: 'owner' },
        { email: 'sam@example.com', role: 'owner' },
      ],
    })).valid).toBe(false);
  });

  it('rejects duplicate emails, bad emails, and unknown roles', () => {
    const result = validateStep('team-roles', completeDraft({
      team: [
        { email: 'ada@example.com', role: 'owner' },
        { email: 'ADA@example.com', role: 'superuser' },
        { email: 'broken', role: 'viewer' },
      ],
    }));
    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toMatch(/only once/);
    expect(result.errors.join(' ')).toMatch(/viewer, member, admin, or owner/);
    expect(result.errors.join(' ')).toMatch(/valid email/);
  });
});

describe('MFA policy', () => {
  it('offers only email-code-based policies that require neither phone nor passkey', () => {
    expect(MFA_POLICIES.length).toBeGreaterThan(0);
    for (const policy of MFA_POLICIES) {
      expect(policy.id).toMatch(/^email-code/);
      expect(policy.requiresPhone).toBe(false);
      expect(policy.requiresPasskey).toBe(false);
    }
  });

  it('defaults to email-code and rejects SMS/phone-only policies', () => {
    expect(createOnboardingDraft().mfaPolicy).toBe('email-code');
    expect(validateStep('mfa-policy', completeDraft({ mfaPolicy: 'sms' })).valid).toBe(false);
    expect(validateStep('mfa-policy', completeDraft({ mfaPolicy: 'passkey-only' })).valid).toBe(false);
    expect(validateStep('mfa-policy', completeDraft()).valid).toBe(true);
  });
});

describe('per-company folder map', () => {
  it('builds folders under the company’s own name from its type and needs', () => {
    const folders = buildFolderMap(completeDraft());
    expect(folders.length).toBeGreaterThan(0);
    for (const folder of folders) {
      expect(folder.path.startsWith('Harbor Coaching/')).toBe(true);
      expect(folder.visibility).toBe('owner-approved');
      expect(folder.purpose.length).toBeGreaterThan(0);
    }
    expect(folders.map((folder) => folder.name)).toContain('Client Care');
    expect(folders.map((folder) => folder.name)).toContain('Private Records');
    expect(folders.map((folder) => folder.name)).toContain('Events & Appointments');
  });

  it('gives different company types different folders (not one copied template)', () => {
    const retail = buildFolderMap({ companyName: 'Shop Co', companyType: 'retail-products' })
      .map((folder) => folder.name);
    const nonprofit = buildFolderMap({ companyName: 'Help Co', companyType: 'nonprofit-community' })
      .map((folder) => folder.name);
    expect(retail).toContain('Orders & Fulfillment');
    expect(nonprofit).toContain('Donors & Grants');
    expect(retail).not.toEqual(nonprofit);
  });

  it('never copies Integrity Rising folders to another company', () => {
    for (const type of COMPANY_TYPES) {
      const folders = buildFolderMap({
        companyName: 'Some Other Company',
        companyType: type.id,
        needs: COMPANY_NEEDS.map((need) => need.id),
      });
      const paths = folders.map((folder) => folder.path).join(' ');
      expect(paths).not.toMatch(/Integrity Rising|Wellness App|Books|Academy|Merch/);
    }
  });

  it('falls back to a generic set for unknown types and dedupes paths', () => {
    const folders = buildFolderMap({ companyName: 'X Co', companyType: 'mystery', needs: ['events', 'events'] });
    const paths = folders.map((folder) => folder.path);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths).toContain('X Co/Operations');
  });

  it('folder step needs the company name first', () => {
    expect(validateStep('folders', createOnboardingDraft()).valid).toBe(false);
    expect(validateStep('folders', completeDraft()).valid).toBe(true);
  });
});

describe('bot templates', () => {
  it('all start disabled/draft with owner approval and no publish/spend/security/delete', () => {
    expect(BOT_TEMPLATES.length).toBeGreaterThan(0);
    for (const bot of BOT_TEMPLATES) {
      expect(bot.status).toBe('disabled-draft');
      expect(bot.enabled).toBe(false);
      expect(bot.requiresOwnerApproval).toBe(true);
      expect(bot.canPublish).toBe(false);
      expect(bot.canSpend).toBe(false);
      expect(bot.canChangeSecurity).toBe(false);
      expect(bot.canDelete).toBe(false);
    }
  });

  it('rejects unknown bot template ids', () => {
    expect(validateStep('bot-templates', completeDraft({ selectedBotTemplateIds: ['rogue-bot'] })).valid).toBe(false);
    expect(validateStep('bot-templates', completeDraft({ selectedBotTemplateIds: [] })).valid).toBe(true);
  });
});

describe('security baseline', () => {
  it('includes owner approval, email-code, isolation, no-bot-deletes, and the denial proof', () => {
    const ids = SECURITY_BASELINE.map((item) => item.id);
    expect(ids).toContain('owner-approves-everything');
    expect(ids).toContain('email-code-first');
    expect(ids).toContain('per-company-isolation');
    expect(ids).toContain('no-bot-deletes');
    expect(ids).toContain('denial-proof-before-launch');
  });

  it('requires every item acknowledged', () => {
    expect(validateStep('security-baseline', completeDraft({ acknowledgedBaselineIds: [] })).valid).toBe(false);
    expect(validateStep('security-baseline', completeDraft()).valid).toBe(true);
  });
});

describe('progress and validation', () => {
  it('reports an empty draft as incomplete with admin-account next', () => {
    const progress = onboardingProgress(createOnboardingDraft());
    // Defaults (email-code MFA, empty team, no bots) already satisfy their
    // steps; the steps needing real input are still outstanding.
    expect(progress.percent).toBeLessThan(100);
    expect(progress.nextStepId).toBe('admin-account');
    expect(progress.readyForReview).toBe(false);
  });

  it('reports a complete draft as 100% and ready for review', () => {
    const progress = onboardingProgress(completeDraft());
    expect(progress.percent).toBe(100);
    expect(progress.nextStepId).toBe('review');
    expect(progress.readyForReview).toBe(true);
    expect(validateDraft(completeDraft()).valid).toBe(true);
  });

  it('review step aggregates errors from earlier steps', () => {
    const result = validateStep('review', createOnboardingDraft());
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(1);
  });

  it('rejects unknown steps', () => {
    expect(validateStep('teleport', completeDraft()).valid).toBe(false);
  });
});

describe('summary', () => {
  it('is always draft-preview, creates nothing, and carries the approval gate', () => {
    const summary = buildOnboardingSummary(completeDraft());
    expect(summary.status).toBe('draft-preview');
    expect(summary.createsNothing).toBe(true);
    expect(summary.savedNowhere).toBe(true);
    expect(summary.requiresTwoCompanyDenialProof).toBe(true);
    expect(summary.requiresOwnerApproval).toBe(true);
    expect(summary.approvalGate).toMatch(/nothing is created or saved/);
    expect(summary.approvalGate).toMatch(/denial proof/);
    expect(summary.readyForOwnerReview).toBe(true);
  });

  it('summarizes admin, company, team, MFA, folders, and disabled bots without secrets', () => {
    const summary = buildOnboardingSummary({ ...completeDraft(), password: 'hunter2' });
    expect(summary.admin).toEqual({ name: 'Ada Owner', email: 'ada@example.com', signInMethod: 'email-code' });
    expect(summary.company.slug).toBe('harbor-coaching');
    expect(summary.team).toHaveLength(3);
    expect(summary.mfaPolicy).toBe('email-code');
    expect(summary.folders.length).toBeGreaterThan(0);
    expect(summary.folderRule).toMatch(/never copied/);
    expect(summary.botTemplates.map((bot) => bot.id)).toEqual(['boss', 'tasky']);
    for (const bot of summary.botTemplates) {
      expect(bot.enabled).toBe(false);
      expect(bot.canDelete).toBe(false);
    }
    expect(JSON.stringify(summary)).not.toContain('hunter2');
    expect(summary.securityBaseline.every((item) => item.acknowledged)).toBe(true);
  });

  it('slugifies company names', () => {
    expect(slugifyCompanyName('  Harbor & Pine, LLC ')).toBe('harbor-pine-llc');
    expect(slugifyCompanyName('')).toBe('');
    expect(slugifyCompanyName(null)).toBe('');
  });
});
