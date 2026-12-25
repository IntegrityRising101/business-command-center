import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  BOT_NEVER,
  BOT_ONLY_ACTIONS,
  HUMAN_ROLES,
  PERMISSIONS,
  can,
  explainDenial,
  hasAtLeastRole,
  isHumanRole,
  minimumHumanRoleFor,
  permissionsFor,
} from '../lib/rbac.js';

describe('rbac roles', () => {
  it('knows the five human roles and rejects others', () => {
    expect(HUMAN_ROLES).toEqual(['owner', 'admin', 'manager', 'member', 'viewer']);
    expect(isHumanRole('owner')).toBe(true);
    expect(isHumanRole(' Manager ')).toBe(true);
    expect(isHumanRole('bot')).toBe(false);
    expect(isHumanRole('superuser')).toBe(false);
    expect(isHumanRole(null)).toBe(false);
  });

  it('ranks human roles and fails closed for bot/unknown', () => {
    expect(hasAtLeastRole('owner', 'admin')).toBe(true);
    expect(hasAtLeastRole('manager', 'member')).toBe(true);
    expect(hasAtLeastRole('member', 'manager')).toBe(false);
    expect(hasAtLeastRole('bot', 'viewer')).toBe(false);
    expect(hasAtLeastRole('owner', 'bot')).toBe(false);
    expect(hasAtLeastRole('nope', 'viewer')).toBe(false);
  });

  it('each higher human role keeps every lower permission', () => {
    const ladder = ['viewer', 'member', 'manager', 'admin', 'owner'];
    for (let i = 1; i < ladder.length; i += 1) {
      for (const action of PERMISSIONS[ladder[i - 1]]) {
        expect(PERMISSIONS[ladder[i]]).toContain(action);
      }
    }
  });
});

describe('rbac matrix', () => {
  it('viewer is read-only', () => {
    expect(can('viewer', 'tasks.read')).toBe(true);
    expect(can('viewer', 'docs.read')).toBe(true);
    expect(can('viewer', 'tasks.create')).toBe(false);
    expect(can('viewer', 'settings.view')).toBe(false);
  });

  it('member creates and updates own/assigned work only', () => {
    expect(can('member', 'tasks.create')).toBe(true);
    expect(can('member', 'tasks.update_assigned')).toBe(true);
    expect(can('member', 'tasks.update_any')).toBe(false);
    expect(can('member', 'tasks.assign')).toBe(false);
    expect(can('member', 'tasks.delete')).toBe(false);
    expect(can('member', 'bots.propose')).toBe(true);
    expect(can('member', 'bots.trigger_approved')).toBe(false);
  });

  it('manager coordinates and reviews but cannot delete or decide', () => {
    expect(can('manager', 'tasks.assign')).toBe(true);
    expect(can('manager', 'tasks.review')).toBe(true);
    expect(can('manager', 'docs.organize')).toBe(true);
    expect(can('manager', 'bots.trigger_approved')).toBe(true);
    expect(can('manager', 'approvals.review')).toBe(true);
    expect(can('manager', 'approvals.decide')).toBe(false);
    expect(can('manager', 'tasks.delete')).toBe(false);
    expect(can('manager', 'docs.delete')).toBe(false);
    expect(can('manager', 'members.change_role')).toBe(false);
    expect(can('manager', 'settings.view')).toBe(true);
    expect(can('manager', 'settings.manage')).toBe(false);
  });

  it('admin deletes, reads audit, and decides approvals (Slice 2 line)', () => {
    expect(can('admin', 'tasks.delete')).toBe(true);
    expect(can('admin', 'audit.read')).toBe(true);
    expect(can('admin', 'approvals.decide')).toBe(true);
    expect(can('admin', 'members.invite')).toBe(true);
    expect(can('admin', 'members.remove')).toBe(false);
    expect(can('admin', 'billing.manage')).toBe(false);
    expect(can('admin', 'security.manage')).toBe(false);
    expect(can('admin', 'publish.approve')).toBe(false);
  });

  it('owner holds every human action, but not bot-only actions', () => {
    for (const action of ACTIONS) {
      expect(can('owner', action)).toBe(!BOT_ONLY_ACTIONS.includes(action));
    }
  });

  it('unknown role or action fails closed, even for owner', () => {
    expect(can('superuser', 'tasks.read')).toBe(false);
    expect(can('owner', 'tasks.explode')).toBe(false);
    expect(can('', 'tasks.read')).toBe(false);
    expect(can(null, 'tasks.read')).toBe(false);
    expect(permissionsFor('superuser')).toEqual([]);
  });
});

describe('rbac bot actor', () => {
  it('bot executes pre-approved work and logs results', () => {
    expect(can('bot', 'bots.execute_preapproved')).toBe(true);
    expect(can('bot', 'audit.log_result')).toBe(true);
    expect(can('bot', 'docs.organize')).toBe(true);
    expect(can('bot', 'tasks.create')).toBe(false);
    expect(can('bot', 'approvals.review')).toBe(false);
  });

  it('bot can never approve, publish, spend, or change security/members', () => {
    for (const action of BOT_NEVER) {
      expect(can('bot', action)).toBe(false);
      expect(can('bot', action, { ownerApproved: true, explicitDeletePermission: true })).toBe(false);
    }
  });

  it('bot delete needs explicit permission AND owner approval', () => {
    expect(can('bot', 'tasks.delete')).toBe(false);
    expect(can('bot', 'tasks.delete', { ownerApproved: true })).toBe(false);
    expect(can('bot', 'docs.delete', { explicitDeletePermission: true })).toBe(false);
    expect(can('bot', 'tasks.delete', { ownerApproved: true, explicitDeletePermission: true })).toBe(true);
    expect(can('bot', 'docs.delete', { ownerApproved: true, explicitDeletePermission: true })).toBe(true);
  });
});

describe('rbac helpers', () => {
  it('minimumHumanRoleFor matches the Slice 2 RLS minimums', () => {
    expect(minimumHumanRoleFor('tasks.read')).toBe('viewer');
    expect(minimumHumanRoleFor('tasks.create')).toBe('member');
    expect(minimumHumanRoleFor('tasks.assign')).toBe('manager');
    expect(minimumHumanRoleFor('tasks.delete')).toBe('admin');
    expect(minimumHumanRoleFor('audit.read')).toBe('admin');
    expect(minimumHumanRoleFor('approvals.decide')).toBe('admin');
    expect(minimumHumanRoleFor('billing.manage')).toBe('owner');
    expect(minimumHumanRoleFor('bots.execute_preapproved')).toBeNull();
    expect(minimumHumanRoleFor('tasks.explode')).toBeNull();
  });

  it('explainDenial is empty when allowed and plain when denied', () => {
    expect(explainDenial('owner', 'tasks.delete')).toBe('');
    expect(explainDenial('member', 'tasks.delete')).toContain('Member');
    expect(explainDenial('bot', 'publish.approve')).toContain('never');
    expect(explainDenial('bot', 'docs.delete')).toContain('explicit delete permission');
    expect(explainDenial('owner', 'tasks.explode')).toContain('Unknown action');
  });
});
