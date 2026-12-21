// Company profile: the smallest safe step toward multi-company BCC.
//
// Today BCC is single-owner: every row is scoped by user_id and RLS, and
// Integrity Rising branding is hardcoded in components. This module does
// NOT add tenant isolation and must not be treated as security. It only
// centralizes company identity (name, owner label, timezone, tagline) so
// UI/bot copy can read it from one place, defaulting to Integrity Rising
// so current behavior is unchanged. Real multi-company isolation
// (companies + memberships tables, company_id on tenant rows, RLS,
// storage prefixes, worker scoping) is a later, separately approved slice.
// See docs/MULTI_COMPANY_AUDIT_AND_PLAN.md.

export const DEFAULT_COMPANY_PROFILE = Object.freeze({
  id: 'integrity-rising',
  name: 'Integrity Rising',
  ownerLabel: 'Owner',
  timezone: 'America/Chicago',
  tagline: 'United by Truth, Driven by Purpose',
});

const TIMEZONE_RE = /^[A-Za-z_]+\/[A-Za-z_]+(?:\/[A-Za-z_]+)?$/;

export function normalizeCompanyProfile(input) {
  if (!input || typeof input !== 'object') return { ...DEFAULT_COMPANY_PROFILE };
  const clean = (v, fallback) => {
    const s = typeof v === 'string' ? v.trim() : '';
    return s ? s.slice(0, 120) : fallback;
  };
  const timezone = clean(input.timezone, DEFAULT_COMPANY_PROFILE.timezone);
  return {
    id: clean(input.id, DEFAULT_COMPANY_PROFILE.id).toLowerCase().replace(/[^a-z0-9-]/g, '-'),
    name: clean(input.name, DEFAULT_COMPANY_PROFILE.name),
    ownerLabel: clean(input.ownerLabel, DEFAULT_COMPANY_PROFILE.ownerLabel),
    timezone: TIMEZONE_RE.test(timezone) ? timezone : DEFAULT_COMPANY_PROFILE.timezone,
    tagline: clean(input.tagline, DEFAULT_COMPANY_PROFILE.tagline),
  };
}

// Env override for a future second deployment; unset = Integrity Rising.
export function companyProfileFromEnv(env = {}) {
  return normalizeCompanyProfile({
    id: env.VITE_COMPANY_ID,
    name: env.VITE_COMPANY_NAME,
    ownerLabel: env.VITE_COMPANY_OWNER_LABEL,
    timezone: env.VITE_COMPANY_TIMEZONE,
    tagline: env.VITE_COMPANY_TAGLINE,
  });
}
