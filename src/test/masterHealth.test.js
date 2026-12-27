import { describe, expect, it } from 'vitest';
import {
  NO_BUDGET_NOTE,
  UNCATEGORIZED,
  buildMasterHealth,
  healthFor,
  isApprovalPending,
  isOverdue,
  isUndated,
  normalizeTaskStatus,
  toDayString,
} from '../lib/masterHealth';

const TODAY = '2026-12-25';

const task = (overrides = {}) => ({
  id: 't1',
  title: 'A task',
  category: 'Books',
  status: 'Planned',
  priority: 'medium',
  due_date: '2026-12-31',
  assigned_to: 'Christina',
  approval_required: false,
  approval_status: 'not_required',
  completed_at: null,
  ...overrides,
});

describe('normalizeTaskStatus', () => {
  it('matches the app status vocabulary, case-insensitively', () => {
    expect(normalizeTaskStatus('Done')).toBe('Done');
    expect(normalizeTaskStatus(' completed ')).toBe('Done');
    expect(normalizeTaskStatus('In Progress')).toBe('In Progress');
    expect(normalizeTaskStatus('doing')).toBe('In Progress');
    expect(normalizeTaskStatus('Blocked')).toBe('Blocked');
    expect(normalizeTaskStatus('on hold')).toBe('Blocked');
    expect(normalizeTaskStatus('Planned')).toBe('Planned');
  });

  it('treats missing or unknown statuses as Planned, never Done', () => {
    expect(normalizeTaskStatus(undefined)).toBe('Planned');
    expect(normalizeTaskStatus(null)).toBe('Planned');
    expect(normalizeTaskStatus('')).toBe('Planned');
    expect(normalizeTaskStatus('whatever')).toBe('Planned');
  });
});

describe('toDayString', () => {
  it('accepts date-only strings, timestamps, and Date objects', () => {
    expect(toDayString('2026-12-25')).toBe('2026-12-25');
    expect(toDayString('2026-12-25T10:30:00Z')).toBe('2026-12-25');
    expect(toDayString(new Date(Date.UTC(2026, 11, 25)))).toBe('2026-12-25');
  });

  it('rejects missing, malformed, and impossible dates', () => {
    expect(toDayString(null)).toBeNull();
    expect(toDayString('')).toBeNull();
    expect(toDayString('next Friday')).toBeNull();
    expect(toDayString('2026-02-31')).toBeNull();
    expect(toDayString('2026-13-01')).toBeNull();
    expect(toDayString(new Date('nope'))).toBeNull();
  });
});

describe('task predicates', () => {
  it('counts only open tasks past their due date as overdue', () => {
    expect(isOverdue(task({ due_date: '2026-12-24' }), TODAY)).toBe(true);
    expect(isOverdue(task({ due_date: TODAY }), TODAY)).toBe(false);
    expect(isOverdue(task({ due_date: '2026-12-26' }), TODAY)).toBe(false);
    expect(isOverdue(task({ status: 'Done', due_date: '2026-12-01' }), TODAY)).toBe(false);
  });

  it('treats missing or invalid due dates as undated, not overdue', () => {
    expect(isOverdue(task({ due_date: null }), TODAY)).toBe(false);
    expect(isOverdue(task({ due_date: 'garbage' }), TODAY)).toBe(false);
    expect(isUndated(task({ due_date: null }))).toBe(true);
    expect(isUndated(task({ due_date: '2026-02-31' }))).toBe(true);
    expect(isUndated(task({ status: 'Done', due_date: null }))).toBe(false);
  });

  it('flags approval only while it is required and still pending', () => {
    expect(isApprovalPending(task({ approval_required: true, approval_status: 'pending' }))).toBe(true);
    expect(isApprovalPending(task({ approval_required: true, approval_status: null }))).toBe(true);
    expect(isApprovalPending(task({ approval_required: true, approval_status: 'approved' }))).toBe(false);
    expect(isApprovalPending(task({ approval_required: true, approval_status: 'rejected' }))).toBe(false);
    expect(isApprovalPending(task({ approval_required: false, approval_status: 'pending' }))).toBe(false);
    expect(isApprovalPending(task({ status: 'Done', approval_required: true, approval_status: 'pending' }))).toBe(false);
  });
});

describe('buildMasterHealth', () => {
  it('aggregates per-category and total counts across projects', () => {
    const health = buildMasterHealth([
      task({ id: '1', category: 'Books', status: 'Done', completed_at: '2026-12-20T12:00:00Z' }),
      task({ id: '2', category: 'Books', due_date: '2026-12-20', priority: 'high' }),
      task({ id: '3', category: 'Books', status: 'Blocked', assigned_to: null, due_date: null }),
      task({
        id: '4', category: 'Website', approval_required: true, approval_status: 'pending',
      }),
      task({ id: '5', category: 'Website', status: 'In Progress', priority: 'urgent' }),
    ], [{ id: 'l1', date: '2026-12-24' }, { id: 'l2', created_at: '2026-12-25T09:00:00Z' }], { today: TODAY });

    expect(health.generatedForDate).toBe(TODAY);
    expect(health.totals).toMatchObject({
      total: 5, open: 4, done: 1, overdue: 1, overdueHigh: 1, high: 2,
      unassigned: 1, undated: 1, blocked: 1, approvalPending: 1,
      completionPercent: 20, projectCount: 2, logCount: 2, latestLogDate: '2026-12-25',
    });

    const books = health.projects.find((p) => p.category === 'Books');
    expect(books).toMatchObject({
      total: 3, open: 2, done: 1, overdue: 1, blocked: 1,
      unassigned: 1, undated: 1, completionPercent: 33, health: 'at-risk',
    });
    expect(books.reasons.join(' ')).toMatch(/overdue high-priority/);

    const website = health.projects.find((p) => p.category === 'Website');
    expect(website).toMatchObject({ open: 2, approvalPending: 1, health: 'watch' });

    // Worst health first.
    expect(health.projects.map((p) => p.category)).toEqual(['Books', 'Website']);
  });

  it('reports bottlenecks worst-first with plain messages', () => {
    const health = buildMasterHealth([
      task({ id: '1', category: 'Books', due_date: '2026-12-20', priority: 'high' }),
      task({ id: '2', category: 'Website', assigned_to: '' }),
      task({ id: '3', category: 'Website', assigned_to: null }),
    ], [], { today: TODAY });

    expect(health.bottlenecks[0]).toMatchObject({
      category: 'Books', type: 'overdue', severity: 'at-risk', count: 1,
    });
    expect(health.bottlenecks[0].message).toMatch(/Books: 1 overdue task \(1 high-priority\)/);
    expect(health.bottlenecks).toContainEqual(expect.objectContaining({
      category: 'Website', type: 'unassigned', count: 2,
    }));
  });

  it('only surfaces undated and high-priority pile-ups at 3+', () => {
    const two = buildMasterHealth([
      task({ id: '1', due_date: null, priority: 'high' }),
      task({ id: '2', due_date: null, priority: 'high' }),
    ], [], { today: TODAY });
    expect(two.bottlenecks.map((b) => b.type)).not.toContain('undated');
    expect(two.bottlenecks.map((b) => b.type)).not.toContain('high-priority');
    expect(two.projects[0].health).toBe('ok');

    const three = buildMasterHealth([
      task({ id: '1', due_date: null, priority: 'high' }),
      task({ id: '2', due_date: null, priority: 'high' }),
      task({ id: '3', due_date: null, priority: 'high' }),
    ], [], { today: TODAY });
    expect(three.bottlenecks.map((b) => b.type)).toEqual(
      expect.arrayContaining(['undated', 'high-priority']),
    );
    expect(three.projects[0].health).toBe('watch');
  });

  it('lists recent completions newest first, undated completions last', () => {
    const health = buildMasterHealth([
      task({ id: 'a', title: 'Older', status: 'Done', completed_at: '2026-12-10T00:00:00Z' }),
      task({ id: 'b', title: 'Newer', status: 'completed', completed_at: '2026-12-24T00:00:00Z' }),
      task({ id: 'c', title: 'No date', status: 'Done', completed_at: null }),
      task({ id: 'd', title: 'Still open' }),
    ], [], { today: TODAY });

    expect(health.recentCompletions.map((c) => c.title)).toEqual(['Newer', 'Older', 'No date']);
    expect(health.recentCompletions[0]).toMatchObject({ category: 'Books', completedAt: '2026-12-24' });
    expect(health.recentCompletions[2].completedAt).toBeNull();
  });

  it('respects the recent-completions limit', () => {
    const done = Array.from({ length: 8 }, (_, i) => task({
      id: `d${i}`, status: 'Done', completed_at: `2026-12-${String(10 + i)}T00:00:00Z`,
    }));
    expect(buildMasterHealth(done, [], { today: TODAY }).recentCompletions).toHaveLength(5);
    expect(buildMasterHealth(done, [], { today: TODAY, recentLimit: 2 }).recentCompletions).toHaveLength(2);
  });

  it('handles empty, null, and sparse input safely', () => {
    for (const input of [[], null, undefined]) {
      const health = buildMasterHealth(input, null, { today: TODAY });
      expect(health.totals).toMatchObject({
        total: 0, open: 0, done: 0, completionPercent: 0, projectCount: 0,
        health: 'ok', logCount: 0, latestLogDate: null,
      });
      expect(health.projects).toEqual([]);
      expect(health.bottlenecks).toEqual([]);
      expect(health.recentCompletions).toEqual([]);
    }

    const sparse = buildMasterHealth([{}, null, { title: 'Only a title' }], [null, {}], { today: TODAY });
    expect(sparse.projects).toHaveLength(1);
    expect(sparse.projects[0].category).toBe(UNCATEGORIZED);
    expect(sparse.totals).toMatchObject({ total: 2, open: 2, unassigned: 2, undated: 2 });
    expect(sparse.totals.logCount).toBe(1);
  });

  it('groups blank categories under Uncategorized and trims names', () => {
    const health = buildMasterHealth([
      task({ id: '1', category: '  Books  ' }),
      task({ id: '2', category: '' }),
      task({ id: '3', category: null }),
    ], [], { today: TODAY });
    expect(health.projects.map((p) => p.category).sort()).toEqual(['Books', UNCATEGORIZED]);
    expect(health.projects.find((p) => p.category === UNCATEGORIZED).total).toBe(2);
  });

  it('never invents budget data', () => {
    const health = buildMasterHealth([task()], [], { today: TODAY });
    expect(health.budget.connected).toBe(false);
    expect(health.budget.note).toBe(NO_BUDGET_NOTE);
    expect(JSON.stringify(health)).not.toMatch(/\$\d/);
  });

  it('does not mutate its inputs and accepts a Date for today', () => {
    const tasks = [task({ due_date: '2026-12-20' }), task({ id: '2', status: 'Done' })];
    const snapshot = JSON.stringify(tasks);
    const health = buildMasterHealth(tasks, [], { today: new Date(Date.UTC(2026, 11, 25)) });
    expect(JSON.stringify(tasks)).toBe(snapshot);
    expect(health.generatedForDate).toBe(TODAY);
    expect(health.totals.overdue).toBe(1);
  });

  it('falls back to the real today when the injected date is invalid', () => {
    const health = buildMasterHealth([], [], { today: 'not-a-date' });
    expect(health.generatedForDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('healthFor thresholds', () => {
  const counts = (overrides = {}) => ({
    total: 10, open: 10, done: 0, overdue: 0, overdueHigh: 0, high: 0,
    unassigned: 0, undated: 0, blocked: 0, approvalPending: 0,
    ...overrides,
  });

  it('is ok when nothing is stuck, and says why', () => {
    expect(healthFor(counts()).health).toBe('ok');
    expect(healthFor(counts({ open: 0, done: 10 })).reasons).toEqual(['All tasks complete']);
    expect(healthFor(counts({ total: 0, open: 0 })).reasons).toEqual(['No tasks yet']);
  });

  it('is watch for a single overdue, blocked, pending, or unassigned task', () => {
    expect(healthFor(counts({ overdue: 1 })).health).toBe('watch');
    expect(healthFor(counts({ blocked: 1 })).health).toBe('watch');
    expect(healthFor(counts({ approvalPending: 1 })).health).toBe('watch');
    expect(healthFor(counts({ unassigned: 1 })).health).toBe('watch');
  });

  it('is at-risk for pile-ups or an overdue high-priority task', () => {
    expect(healthFor(counts({ overdue: 1, overdueHigh: 1 })).health).toBe('at-risk');
    expect(healthFor(counts({ overdue: 3 })).health).toBe('at-risk');
    expect(healthFor(counts({ blocked: 2 })).health).toBe('at-risk');
    expect(healthFor(counts({ approvalPending: 3 })).health).toBe('at-risk');
  });

  it('explains every non-ok flag with its reasons', () => {
    const { health, reasons } = healthFor(counts({ overdue: 2, blocked: 1, unassigned: 4 }));
    expect(health).toBe('watch');
    expect(reasons).toEqual([
      '2 overdue tasks',
      '1 blocked task',
      '4 open tasks with no assignee',
    ]);
  });
});
