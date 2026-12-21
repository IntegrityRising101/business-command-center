import { describe, it, expect } from 'vitest';
import { DEFAULT_COMPANY_PROFILE, normalizeCompanyProfile, companyProfileFromEnv } from '../lib/companyProfile.js';

describe('companyProfile', () => {
  it('defaults to Integrity Rising (current behavior unchanged)', () => {
    expect(normalizeCompanyProfile()).toEqual(DEFAULT_COMPANY_PROFILE);
    expect(companyProfileFromEnv({}).name).toBe('Integrity Rising');
    expect(companyProfileFromEnv({}).timezone).toBe('America/Chicago');
  });
  it('accepts another company identity', () => {
    const p = normalizeCompanyProfile({ id: 'Acme Co', name: 'Acme Co', timezone: 'America/New_York' });
    expect(p.id).toBe('acme-co');
    expect(p.name).toBe('Acme Co');
    expect(p.timezone).toBe('America/New_York');
  });
  it('rejects blank/invalid values back to defaults', () => {
    const p = normalizeCompanyProfile({ name: '  ', timezone: 'not a zone' });
    expect(p.name).toBe('Integrity Rising');
    expect(p.timezone).toBe('America/Chicago');
  });
});
