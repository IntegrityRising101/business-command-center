import { describe, it, expect } from 'vitest';
import { validateSocialAccount, normalizeSocialAccount, canBotPublish } from '../lib/socialAccounts';

describe('social account registry', () => {
  it('accepts a company account and forces draft-only hard limits', () => {
    const a = normalizeSocialAccount({ company_name: 'Integrity Rising', platform: 'Facebook', handle: '@IntegrityRising' });
    expect(a.handle).toBe('IntegrityRising');
    expect(a.connection_status).toBe('not_connected');
    expect(a.publishing_enabled).toBe(false);
    expect(a.draft_only).toBe(true);
    expect(a.owner_approval_required).toBe(true);
    expect(canBotPublish(a)).toBe(false);
  });
  it('rejects passwords and tokens outright', () => {
    expect(validateSocialAccount({ company_name: 'X Co', platform: 'X', handle: 'x', password: 'no' }).ok).toBe(false);
    expect(validateSocialAccount({ company_name: 'X Co', platform: 'X', handle: 'x', access_token: 'no' }).ok).toBe(false);
  });
  it('requires company, known platform, handle or https URL', () => {
    expect(validateSocialAccount({ platform: 'Facebook', handle: 'a' }).ok).toBe(false);
    expect(validateSocialAccount({ company_name: 'A', platform: 'MySpace', handle: 'a' }).ok).toBe(false);
    expect(validateSocialAccount({ company_name: 'A', platform: 'Facebook' }).ok).toBe(false);
    expect(validateSocialAccount({ company_name: 'A', platform: 'Facebook', profile_url: 'http://x.test' }).ok).toBe(false);
    expect(validateSocialAccount({ company_name: 'A', platform: 'Facebook', profile_url: 'https://facebook.com/a' }).ok).toBe(true);
  });
});
