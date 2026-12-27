import { describe, it, expect } from 'vitest';
import {
  COMPANY_ROLES,
  normalizeCompanyId,
  isCompanyId,
  requireCompanyId,
  normalizeCompanyRole,
  hasCompanyRole,
  findMembership,
  isCompanyMember,
  assertCompanyMembership,
  rowBelongsToCompany,
  filterRowsToCompany,
  assertRowBelongsToCompany,
  stampCompanyId,
} from '../lib/companyScope.js';

const COMPANY_A = '11111111-1111-4111-8111-111111111111';
const COMPANY_B = '22222222-2222-4222-8222-222222222222';
const USER_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('normalizeCompanyId / isCompanyId / requireCompanyId', () => {
  it('accepts and lowercases a UUID', () => {
    expect(normalizeCompanyId(COMPANY_A.toUpperCase())).toBe(COMPANY_A);
    expect(normalizeCompanyId(`  ${COMPANY_A}  `)).toBe(COMPANY_A);
    expect(isCompanyId(COMPANY_A)).toBe(true);
  });

  it('rejects slugs, numbers, null, and malformed strings', () => {
    for (const bad of ['integrity-rising', 42, null, undefined, '', {}, [], '11111111-1111-4111-8111']) {
      expect(normalizeCompanyId(bad)).toBeNull();
      expect(isCompanyId(bad)).toBe(false);
    }
  });

  it('requireCompanyId returns the normalized id or throws', () => {
    expect(requireCompanyId(COMPANY_B.toUpperCase())).toBe(COMPANY_B);
    expect(() => requireCompanyId('nope')).toThrow(TypeError);
    expect(() => requireCompanyId(null, 'active company')).toThrow(/active company/);
  });
});

describe('roles', () => {
  it('exposes viewer < member < admin < owner', () => {
    expect(COMPANY_ROLES).toEqual(['viewer', 'member', 'admin', 'owner']);
    expect(hasCompanyRole('viewer', 'viewer')).toBe(true);
    expect(hasCompanyRole('viewer', 'member')).toBe(false);
    expect(hasCompanyRole('member', 'viewer')).toBe(true);
    expect(hasCompanyRole('member', 'admin')).toBe(false);
    expect(hasCompanyRole('admin', 'member')).toBe(true);
    expect(hasCompanyRole('admin', 'owner')).toBe(false);
    expect(hasCompanyRole('owner', 'owner')).toBe(true);
    expect(hasCompanyRole(' OWNER ', 'admin')).toBe(true);
  });

  it('unknown roles never pass, on either side', () => {
    expect(normalizeCompanyRole('superuser')).toBeNull();
    expect(normalizeCompanyRole(null)).toBeNull();
    expect(hasCompanyRole('superuser', 'viewer')).toBe(false);
    expect(hasCompanyRole('owner', 'superuser')).toBe(false);
    expect(hasCompanyRole(null)).toBe(false);
  });
});

describe('membership checks', () => {
  const memberships = [
    { company_id: COMPANY_A, role: 'owner' },
    { company_id: COMPANY_B.toUpperCase(), role: 'viewer' },
    { company_id: 'not-a-uuid', role: 'owner' },
    null,
    'junk',
  ];

  it('finds and normalizes a membership', () => {
    expect(findMembership(memberships, COMPANY_A)).toEqual({ company_id: COMPANY_A, role: 'owner' });
    expect(findMembership(memberships, COMPANY_B)).toEqual({ company_id: COMPANY_B, role: 'viewer' });
  });

  it('returns null for non-members and bad input', () => {
    expect(findMembership(memberships, '33333333-3333-4333-8333-333333333333')).toBeNull();
    expect(findMembership(memberships, 'nope')).toBeNull();
    expect(findMembership(null, COMPANY_A)).toBeNull();
    expect(findMembership([{ company_id: COMPANY_A, role: 'superuser' }], COMPANY_A)).toBeNull();
  });

  it('isCompanyMember enforces the minimum role', () => {
    expect(isCompanyMember(memberships, COMPANY_A, 'owner')).toBe(true);
    expect(isCompanyMember(memberships, COMPANY_B, 'viewer')).toBe(true);
    expect(isCompanyMember(memberships, COMPANY_B, 'member')).toBe(false);
    expect(isCompanyMember(memberships, COMPANY_B, 'admin')).toBe(false);
  });

  it('assertCompanyMembership returns membership or throws', () => {
    expect(assertCompanyMembership(memberships, COMPANY_A, 'admin').role).toBe('owner');
    expect(() => assertCompanyMembership(memberships, COMPANY_B, 'member')).toThrow(/not a member/);
    expect(() => assertCompanyMembership([], COMPANY_A)).toThrow(/not a viewer/);
    expect(() => assertCompanyMembership(memberships, 'nope')).toThrow(TypeError);
  });
});

describe('rowBelongsToCompany / filterRowsToCompany', () => {
  const rows = [
    { id: 1, company_id: COMPANY_A, user_id: USER_1 },
    { id: 2, company_id: COMPANY_B, user_id: USER_1 },
    { id: 3, company_id: COMPANY_A.toUpperCase(), user_id: USER_2 },
    { id: 4, company_id: null, user_id: USER_1 },
    { id: 5, company_id: null, user_id: USER_2 },
    { id: 6, user_id: USER_1 },
    { id: 7, company_id: 'garbage', user_id: USER_1 },
    null,
    'junk',
  ];

  it('keeps only the active company rows', () => {
    expect(filterRowsToCompany(rows, COMPANY_A).map((r) => r.id)).toEqual([1, 3]);
    expect(filterRowsToCompany(rows, COMPANY_B).map((r) => r.id)).toEqual([2]);
  });

  it('legacy null company_id rows belong only to their own user', () => {
    expect(filterRowsToCompany(rows, COMPANY_A, { userId: USER_1 }).map((r) => r.id)).toEqual([1, 3, 4, 6]);
    expect(filterRowsToCompany(rows, COMPANY_A, { userId: USER_2 }).map((r) => r.id)).toEqual([1, 3, 5]);
    expect(rowBelongsToCompany({ company_id: null, user_id: USER_1 }, COMPANY_A)).toBe(false);
    expect(rowBelongsToCompany({ company_id: null, user_id: USER_1 }, COMPANY_A, { userId: '' })).toBe(false);
  });

  it('fails closed on invalid company id or non-array rows', () => {
    expect(filterRowsToCompany(rows, 'nope', { userId: USER_1 })).toEqual([]);
    expect(filterRowsToCompany(null, COMPANY_A)).toEqual([]);
    expect(rowBelongsToCompany({ company_id: COMPANY_A }, 'nope')).toBe(false);
    expect(rowBelongsToCompany(null, COMPANY_A)).toBe(false);
  });

  it('assertRowBelongsToCompany returns the row or throws', () => {
    const row = { id: 1, company_id: COMPANY_A };
    expect(assertRowBelongsToCompany(row, COMPANY_A)).toBe(row);
    expect(() => assertRowBelongsToCompany(row, COMPANY_B)).toThrow(/does not belong/);
    expect(() => assertRowBelongsToCompany({ company_id: null, user_id: USER_2 }, COMPANY_A, { userId: USER_1 }))
      .toThrow(/does not belong/);
  });
});

describe('stampCompanyId', () => {
  it('fills a missing or null company_id without mutating the payload', () => {
    const payload = { title: 'Task' };
    expect(stampCompanyId(payload, COMPANY_A)).toEqual({ title: 'Task', company_id: COMPANY_A });
    expect(payload).toEqual({ title: 'Task' });
    expect(stampCompanyId({ title: 'Task', company_id: null }, COMPANY_A).company_id).toBe(COMPANY_A);
  });

  it('keeps and normalizes a matching company_id', () => {
    expect(stampCompanyId({ company_id: COMPANY_A.toUpperCase() }, COMPANY_A).company_id).toBe(COMPANY_A);
  });

  it('rejects a mismatched or invalid company_id instead of restamping', () => {
    expect(() => stampCompanyId({ company_id: COMPANY_B }, COMPANY_A)).toThrow(/does not match/);
    expect(() => stampCompanyId({ company_id: 'garbage' }, COMPANY_A)).toThrow(TypeError);
    expect(() => stampCompanyId({}, 'nope')).toThrow(TypeError);
    expect(() => stampCompanyId(null, COMPANY_A)).toThrow(TypeError);
    expect(() => stampCompanyId([], COMPANY_A)).toThrow(TypeError);
  });
});
