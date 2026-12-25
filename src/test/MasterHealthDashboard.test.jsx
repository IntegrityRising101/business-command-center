import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MasterHealthDashboard from '../components/MasterHealthDashboard';

afterEach(() => cleanup());

const tasks = [
  { id: '1', title: 'Overdue book task', category: 'Books', status: 'Planned', priority: 'high', due_date: '2026-12-20', assigned_to: '', approval_required: true, approval_status: 'pending' },
  { id: '2', title: 'Finished post', category: 'Books', status: 'Done', priority: 'medium', due_date: '2026-12-24', assigned_to: 'Christina', completed_at: '2026-12-24' },
  { id: '3', title: 'Blocked app task', category: 'App', status: 'Blocked', priority: 'high', due_date: null, assigned_to: 'Christina' },
];

describe('MasterHealthDashboard', () => {
  it('renders totals, project table, bottlenecks, completions, and honest budget note', async () => {
    const user = userEvent.setup();
    const onOpenTasks = vi.fn();
    const onOpenOwnerOffice = vi.fn();
    render(
      <MasterHealthDashboard
        tasks={tasks}
        logs={[{ created_at: '2026-12-25T10:00:00Z' }]}
        today="2026-12-25"
        onOpenTasks={onOpenTasks}
        onOpenOwnerOffice={onOpenOwnerOffice}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Master Health Dashboard' })).toBeTruthy();
    expect(screen.getByText(/read-only/i)).toBeTruthy();
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getByRole('rowheader', { name: 'Books' })).toBeTruthy();
    expect(screen.getByRole('rowheader', { name: 'App' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Bottlenecks' })).toBeTruthy();
    expect(screen.getByText(/Finished post/)).toBeTruthy();
    expect(screen.getByText(/No budget data connected/i)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Open Tasks' }));
    await user.click(screen.getByRole('button', { name: 'Open Owner Office' }));
    expect(onOpenTasks).toHaveBeenCalledTimes(1);
    expect(onOpenOwnerOffice).toHaveBeenCalledTimes(1);
  });

  it('renders empty states with no tasks and no navigation buttons', () => {
    render(<MasterHealthDashboard tasks={[]} logs={[]} today="2026-12-25" />);
    expect(screen.getByText(/No tasks yet, so there is no project health/)).toBeTruthy();
    expect(screen.getByText(/No bottlenecks right now/)).toBeTruthy();
    expect(screen.getByText(/No completed tasks yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open Tasks' })).toBeNull();
  });
});
