// Role-based access control for the Business Command Center.
//
// This is the app-side permission matrix. It does NOT replace database
// Row-Level Security: Slice 2 company RLS (live Dec. 25, 2026) is the
// enforcement layer for signed-in users, and the bot worker must keep
// filtering by company_id because service_role bypasses RLS. This module
// exists so the UI, bot registry, and future member-management screens all
// ask the same question the same way, and fail closed on anything unknown.
//
// Human company roles live in public.company_members.role. Today the
// database allows owner/admin/member/viewer; "manager" is added by the
// draft SQL in supabase/audits/rbac_manager_role_draft.sql, which is not
// run until Christina approves that exact file. Until then no live row can
// hold "manager", and this module simply never sees it from the database.
//
// "bot" is an actor type, not a company_members role. Bots never sign in
// as company members; they execute pre-approved jobs through the worker.

export const HUMAN_ROLES = ['owner', 'admin', 'manager', 'member', 'viewer'];

export const ROLE_RANK = Object.freeze({
  viewer: 1,
  member: 2,
  manager: 3,
  admin: 4,
  owner: 5,
});

export const ROLE_LABELS = Object.freeze({
  owner: 'Owner',
  admin: 'Admin',
  manager: 'Manager',
  member: 'Member',
  viewer: 'Viewer',
  bot: 'Autonomous Bot',
});

// Every action the matrix knows about. Anything not listed here is denied
// for every role, including owner: new powers must be added deliberately.
export const ACTIONS = Object.freeze([
  'company.read',
  'tasks.read',
  'tasks.create',
  'tasks.update_own',
  'tasks.update_assigned',
  'tasks.update_any',
  'tasks.assign',
  'tasks.review',
  'tasks.delete',
  'docs.read',
  'docs.create',
  'docs.update_own',
  'docs.upload_assigned',
  'docs.update_any',
  'docs.organize',
  'docs.delete',
  'daily_logs.create',
  'daily_logs.update_own',
  'bots.view',
  'bots.propose',
  'bots.trigger_approved',
  'bots.review_logs',
  'bots.configure',
  'bots.execute_preapproved',
  'approvals.review',
  'approvals.decide',
  'audit.read',
  'audit.log_result',
  'members.view',
  'members.invite',
  'members.change_role',
  'members.remove',
  'settings.view',
  'settings.manage',
  'security.manage',
  'billing.manage',
  'company.transfer',
  'publish.approve',
  'spend.approve',
]);

const viewer = [
  'company.read',
  'tasks.read',
  'docs.read',
  'bots.view',
];

const member = [
  ...viewer,
  'tasks.create',
  'tasks.update_own',
  'tasks.update_assigned',
  'docs.create',
  'docs.update_own',
  'docs.upload_assigned',
  'daily_logs.create',
  'daily_logs.update_own',
  'bots.propose',
];

// Manager coordinates work and reviews it, but does not delete, decide
// final approvals, change membership, or touch security/billing.
const manager = [
  ...member,
  'tasks.update_any',
  'tasks.assign',
  'tasks.review',
  'docs.update_any',
  'docs.organize',
  'bots.trigger_approved',
  'bots.review_logs',
  'approvals.review',
  'members.view',
  'settings.view',
];

// Admin matches the live Slice 2 RLS line: delete, audit read, and
// proposal decisions start here.
const admin = [
  ...manager,
  'tasks.delete',
  'docs.delete',
  'approvals.decide',
  'audit.read',
  'members.invite',
  'members.change_role',
  'settings.manage',
  'bots.configure',
];

// Owner-only: removing members, security, billing, transferring the
// company, and final publish/spend approval.
const owner = [
  ...admin,
  'members.remove',
  'security.manage',
  'billing.manage',
  'company.transfer',
  'publish.approve',
  'spend.approve',
];

// Bots execute only pre-approved work and log the result. Delete is not
// in this list: it is handled as a special case in can() and requires
// both explicit delete permission and owner approval for that exact item.
const bot = [
  'company.read',
  'tasks.read',
  'docs.read',
  'docs.organize',
  'bots.view',
  'bots.execute_preapproved',
  'audit.log_result',
];

export const PERMISSIONS = Object.freeze({
  viewer: Object.freeze([...new Set(viewer)]),
  member: Object.freeze([...new Set(member)]),
  manager: Object.freeze([...new Set(manager)]),
  admin: Object.freeze([...new Set(admin)]),
  owner: Object.freeze([...new Set(owner)]),
  bot: Object.freeze([...new Set(bot)]),
});

// Actions only a bot actor holds. Humans trigger and verify bot work;
// they do not execute it as the bot or log results in the bot's name.
export const BOT_ONLY_ACTIONS = Object.freeze([
  'bots.execute_preapproved',
  'audit.log_result',
]);

// Powers no bot may ever hold, even with approval flags set. Approval
// gates decide whether a human-approved action runs; they never turn a
// bot into an approver, publisher, spender, or security admin.
export const BOT_NEVER = Object.freeze([
  'approvals.decide',
  'publish.approve',
  'spend.approve',
  'security.manage',
  'billing.manage',
  'company.transfer',
  'members.invite',
  'members.change_role',
  'members.remove',
  'settings.manage',
  'bots.configure',
]);

function normalizeRole(role) {
  return typeof role === 'string' ? role.trim().toLowerCase() : '';
}

export function isHumanRole(role) {
  return HUMAN_ROLES.includes(normalizeRole(role));
}

export function permissionsFor(role) {
  return PERMISSIONS[normalizeRole(role)] ?? [];
}

// Rank comparison for human roles only. Bots are not on the human ladder,
// so any comparison involving "bot" or an unknown role is false.
export function hasAtLeastRole(role, minimumRole) {
  const rank = ROLE_RANK[normalizeRole(role)];
  const minimum = ROLE_RANK[normalizeRole(minimumRole)];
  if (rank === undefined || minimum === undefined) return false;
  return rank >= minimum;
}

// can(role, action, context)
// context: { ownerApproved, explicitDeletePermission } — only used for
// the bot delete special case. Unknown role or action fails closed.
export function can(role, action, context = {}) {
  const normalized = normalizeRole(role);
  if (!ACTIONS.includes(action)) return false;
  const granted = PERMISSIONS[normalized];
  if (!granted) return false;

  if (normalized === 'bot') {
    if (BOT_NEVER.includes(action)) return false;
    if (action === 'tasks.delete' || action === 'docs.delete') {
      // Christina's rule: a bot cannot delete anything without
      // permission. Both flags must be set for the exact item.
      return context.ownerApproved === true
        && context.explicitDeletePermission === true;
    }
  }

  return granted.includes(action);
}

export function explainDenial(role, action, context = {}) {
  if (can(role, action, context)) return '';
  const normalized = normalizeRole(role);
  if (!ACTIONS.includes(action)) return `Unknown action "${action}" is denied.`;
  if (!PERMISSIONS[normalized]) return `Unknown role "${role}" is denied.`;
  if (normalized === 'bot' && BOT_NEVER.includes(action)) {
    return `Bots may never perform ${action}; a human owner/admin must do it.`;
  }
  if (normalized === 'bot' && (action === 'tasks.delete' || action === 'docs.delete')) {
    return 'Bots cannot delete without explicit delete permission and owner approval for that exact item.';
  }
  return `${ROLE_LABELS[normalized] ?? normalized} may not perform ${action}.`;
}

// Lowest human role that holds an action, or null if no human role does.
// Useful for UI copy ("Admin or above") and for checking that this matrix
// still lines up with the Slice 2 RLS minimums.
export function minimumHumanRoleFor(action) {
  for (const role of ['viewer', 'member', 'manager', 'admin', 'owner']) {
    if (PERMISSIONS[role].includes(action)) return role;
  }
  return null;
}
