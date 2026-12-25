// Pillar 1 (multi-tenant isolation): pure, defense-in-depth company scoping.
//
// This module is NOT the security boundary. The boundary is Postgres RLS
// (Slice 2 company-membership policies, live Dec. 25, 2026) plus the
// service_role worker filters that are still an open gate. These helpers
// exist so app/worker code fails closed and loudly instead of silently
// mixing companies if a query ever forgets its company filter.
//
// No I/O, no Supabase client, no globals: every function is pure so it can
// be unit-tested and reused from the app and (later) the bot worker.

export const COMPANY_ROLES = Object.freeze(['viewer', 'member', 'admin', 'owner']);

const ROLE_RANK = Object.freeze({ viewer: 1, member: 2, admin: 3, owner: 4 });

// UUID shape only (any version/variant). Company ids are uuids in Postgres;
// rejecting anything else here catches slugs, numbers, and injection-shaped
// strings before they reach a query.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Normalize a company id to its canonical lowercase UUID string.
 * Returns null for anything that is not a UUID-shaped string.
 */
export function normalizeCompanyId(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  return UUID_RE.test(trimmed) ? trimmed : null;
}

/** True when value is a valid company id. */
export function isCompanyId(value) {
  return normalizeCompanyId(value) !== null;
}

/**
 * Normalize and require a company id, throwing on anything invalid.
 * Use at trust boundaries (active-company selection, payload stamping).
 */
export function requireCompanyId(value, label = 'company_id') {
  const normalized = normalizeCompanyId(value);
  if (!normalized) {
    throw new TypeError(`${label} must be a valid company UUID`);
  }
  return normalized;
}

/** Normalize a membership role; returns null for unknown roles. */
export function normalizeCompanyRole(value) {
  if (typeof value !== 'string') return null;
  const role = value.trim().toLowerCase();
  return COMPANY_ROLES.includes(role) ? role : null;
}

/**
 * True when `role` meets or exceeds `minimumRole`
 * (viewer < member < admin < owner). Unknown roles never pass.
 */
export function hasCompanyRole(role, minimumRole = 'viewer') {
  const actual = ROLE_RANK[normalizeCompanyRole(role)];
  const required = ROLE_RANK[normalizeCompanyRole(minimumRole)];
  if (!actual || !required) return false;
  return actual >= required;
}

/**
 * Find the membership for one company in a membership list
 * ([{ company_id, role }, ...] as loaded from company_members).
 * Returns { company_id, role } normalized, or null when not a member.
 */
export function findMembership(memberships, companyId) {
  const target = normalizeCompanyId(companyId);
  if (!target || !Array.isArray(memberships)) return null;
  for (const membership of memberships) {
    if (!membership || typeof membership !== 'object') continue;
    if (normalizeCompanyId(membership.company_id) !== target) continue;
    const role = normalizeCompanyRole(membership.role);
    if (!role) return null;
    return { company_id: target, role };
  }
  return null;
}

/**
 * True when the membership list grants at least `minimumRole` in the
 * company. This mirrors public.is_company_member(uuid, text) in RLS;
 * it never replaces it.
 */
export function isCompanyMember(memberships, companyId, minimumRole = 'viewer') {
  const membership = findMembership(memberships, companyId);
  return membership !== null && hasCompanyRole(membership.role, minimumRole);
}

/**
 * Throw unless the membership list grants at least `minimumRole` in the
 * company. Returns the normalized membership on success.
 */
export function assertCompanyMembership(memberships, companyId, minimumRole = 'viewer') {
  const target = requireCompanyId(companyId);
  const membership = findMembership(memberships, target);
  if (!membership || !hasCompanyRole(membership.role, minimumRole)) {
    throw new Error(`not a ${minimumRole} of company ${target}`);
  }
  return membership;
}

/**
 * Does one row belong to the active company scope?
 *
 * - Row with a company_id: belongs only when it matches the active company.
 * - Legacy row with company_id null (append-only audit history that predates
 *   Slice 1c): belongs only when it is the signed-in user's own row
 *   (row.user_id === userId), mirroring the RLS legacy fallback. Without a
 *   userId, legacy-null rows never belong.
 * - Anything malformed (non-object row, invalid company_id) never belongs.
 */
export function rowBelongsToCompany(row, companyId, { userId = null } = {}) {
  const target = normalizeCompanyId(companyId);
  if (!target || !row || typeof row !== 'object') return false;
  if (row.company_id === null || row.company_id === undefined) {
    return typeof userId === 'string' && userId !== '' && row.user_id === userId;
  }
  return normalizeCompanyId(row.company_id) === target;
}

/**
 * Filter rows down to the active company scope. Fail-closed: an invalid
 * active company id yields no rows rather than every row.
 */
export function filterRowsToCompany(rows, companyId, options = {}) {
  if (!Array.isArray(rows)) return [];
  return rows.filter((row) => rowBelongsToCompany(row, companyId, options));
}

/**
 * Throw unless the row belongs to the active company scope.
 * Returns the row on success so calls can be chained.
 */
export function assertRowBelongsToCompany(row, companyId, options = {}) {
  const target = requireCompanyId(companyId);
  if (!rowBelongsToCompany(row, target, options)) {
    throw new Error(`row does not belong to company ${target}`);
  }
  return row;
}

/**
 * Return a copy of `payload` stamped with the active company_id.
 *
 * - Missing/null company_id in the payload is filled with the active company.
 * - A matching company_id (any UUID casing) is normalized and kept.
 * - A different company_id is rejected: silently restamping would move a
 *   write into another tenant, and silently keeping it would write across
 *   tenants. Both must be loud errors.
 * The input payload is never mutated.
 */
export function stampCompanyId(payload, companyId) {
  const target = requireCompanyId(companyId);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new TypeError('payload must be an object');
  }
  const existing = payload.company_id;
  if (existing !== null && existing !== undefined) {
    const normalizedExisting = normalizeCompanyId(existing);
    if (!normalizedExisting) {
      throw new TypeError('payload company_id must be a valid company UUID');
    }
    if (normalizedExisting !== target) {
      throw new Error(
        `payload company_id ${normalizedExisting} does not match active company ${target}`,
      );
    }
  }
  return { ...payload, company_id: target };
}
