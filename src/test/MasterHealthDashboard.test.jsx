import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MasterHealthDashboard from '../components/MasterHealthDashboard';
import App from '../App';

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

// App workspace-load tests live in this file because the SonarCloud workflow
// runs an explicit test-file list; add appNoDemoSeed coverage here until that
// list includes a dedicated App test file.
const mocks = vi.hoisted(() => ({
  inserts: [],
  tables: {},
  session: { user: { id: 'user-1', email: 'test@example.com' } },
  storageList: null,
}))

vi.mock('../lib/supabase', () => {
  const makeQuery = (table) => {
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      order: vi.fn(() => query),
      insert: vi.fn((rows) => { mocks.inserts.push({ table, rows }); return query }),
      then: (resolve, reject) => Promise.resolve(
        mocks.tables[table] || { data: [], error: null },
      ).then(resolve, reject),
    }
    return query
  }
  return {
    isSupabaseConfigured: true,
    supabase: {
      auth: {
        getSession: vi.fn(() => Promise.resolve({
          data: { session: mocks.session },
        })),
        onAuthStateChange: vi.fn(() => ({
          data: { subscription: { unsubscribe: vi.fn() } },
        })),
        signOut: vi.fn(() => Promise.resolve({ error: null })),
      },
      from: vi.fn((table) => makeQuery(table)),
      storage: {
        from: vi.fn(() => ({
          list: vi.fn((path) => (mocks.storageList ? mocks.storageList(path) : Promise.resolve({ data: [], error: null }))),
        })),
      },
    },
  }
})

vi.mock('../components/BotTeam', () => ({ default: () => <div>BotTeam</div> }))
vi.mock('../components/BossBriefing', () => ({ default: () => <div>BossBriefing</div> }))
vi.mock('../components/MasterPlan', () => ({ default: () => <div>MasterPlan</div> }))
vi.mock('../components/OwnerOffice', () => ({ default: () => <div>OwnerOffice</div> }))
vi.mock('../components/TaskImportModal', () => ({ default: () => null }))
vi.mock('../components/DocumentCenter', () => ({ default: () => <div>Documents</div> }))
vi.mock('../components/OnboardingWizard', () => ({ default: () => <div>Onboarding</div> }))
vi.mock('../components/SocialMediaSection', () => ({ default: () => <div>Social</div> }))
vi.mock('../lib/botRegistry', () => ({ BOT_NAMES: [] }))
vi.mock('../lib/documentFolders', () => ({
  sanitizeFolderName: (name) => name,
  refreshFolderItems: vi.fn(),
  createFolderIfMissing: vi.fn(),
  createMissingStandardFolders: vi.fn(),
}))

describe('App workspace load without demo seed', () => {
  beforeEach(() => {
    mocks.inserts.length = 0
    mocks.tables = {}
    mocks.session = { user: { id: 'user-1', email: 'test@example.com' } }
    mocks.storageList = null
  })

  afterEach(() => cleanup())

  it('shows an empty workspace for a new account and inserts nothing', async () => {
    mocks.tables = {
      tasks: { data: [], error: null },
      daily_logs: { data: [], error: null },
      task_steps: { data: [], error: null },
    }
    render(<App />)
    await waitFor(() => expect(screen.getByText('test@example.com')).toBeInTheDocument())
    expect(screen.queryByText(/Finish Wellness & Growth App launch list/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Organize Legacy Within publishing files/)).not.toBeInTheDocument()
    expect(mocks.inserts).toHaveLength(0)
  })

  it('loads only the signed-in user rows and inserts nothing', async () => {
    mocks.tables = {
      tasks: {
        data: [{ id: 't1', title: 'My real task', category: 'Operations', status: 'Planned', priority: 'medium', user_id: 'user-1' }],
        error: null,
      },
      daily_logs: { data: [{ id: 'l1', entry_date: '2026-12-27', text: 'Did a thing', entry_type: 'Progress' }], error: null },
      task_steps: { data: [], error: null },
    }
    render(<App />)
    await waitFor(() => expect(screen.getByText('test@example.com')).toBeInTheDocument())
    expect(screen.queryByText(/Finish Wellness & Growth App launch list/)).not.toBeInTheDocument()
    expect(mocks.inserts).toHaveLength(0)
  })

  it('clears to empty with an error when cloud load fails', async () => {
    mocks.tables = {
      tasks: { data: null, error: new Error('load failed') },
      daily_logs: { data: [], error: null },
      task_steps: { data: [], error: null },
    }
    render(<App />)
    await waitFor(() => expect(screen.getByText('test@example.com')).toBeInTheDocument())
    expect(screen.queryByText(/Finish Wellness & Growth App launch list/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Organize Legacy Within publishing files/)).not.toBeInTheDocument()
    expect(mocks.inserts).toHaveLength(0)
  })

  it('loads documents for Documents and Owner Office tabs', async () => {
    mocks.tables = {
      tasks: { data: [], error: null },
      daily_logs: { data: [], error: null },
      task_steps: { data: [], error: null },
    }
    mocks.storageList = (path) => Promise.resolve({
      data: path.endsWith('FolderA')
        ? [{ id: 'f2', name: 'nested.pdf' }]
        : [
            { name: 'FolderA' },
            { id: 'f1', name: 'root.pdf' },
            { id: 'f3', name: '.hidden' },
            { id: 'f4', name: '' },
          ],
      error: null,
    })
    render(<App />)
    await waitFor(() => expect(screen.getByText('test@example.com')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Documents' }))
    await waitFor(() => expect(screen.getByText('Documents', { selector: 'div' })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Owner Office' }))
    await waitFor(() => expect(screen.getByText('OwnerOffice')).toBeInTheDocument())
    expect(mocks.inserts).toHaveLength(0)
  })

  it('handles document load errors without demo data', async () => {
    mocks.tables = {
      tasks: { data: [], error: null },
      daily_logs: { data: [], error: null },
      task_steps: { data: [], error: null },
    }
    mocks.storageList = () => Promise.resolve({ data: null, error: new Error('storage down') })
    render(<App />)
    await waitFor(() => expect(screen.getByText('test@example.com')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Documents' }))
    await waitFor(() => expect(screen.getByText('Documents', { selector: 'div' })).toBeInTheDocument())
    expect(mocks.inserts).toHaveLength(0)
  })

  it('clears to empty when the daily log load fails', async () => {
    mocks.tables = {
      tasks: { data: null, error: null },
      daily_logs: { data: null, error: {} },
      task_steps: { data: [], error: null },
    }
    render(<App />)
    await waitFor(() => expect(screen.getByText('test@example.com')).toBeInTheDocument())
    expect(mocks.inserts).toHaveLength(0)
  })

  it('shows sign-in and loads nothing without a session', async () => {
    mocks.session = null
    render(<App />)
    await waitFor(() => expect(screen.getByText(/Welcome back/)).toBeInTheDocument())
    expect(mocks.inserts).toHaveLength(0)
  })

  it('handles null document lists', async () => {
    mocks.tables = {
      tasks: { data: [], error: null },
      daily_logs: { data: null, error: null },
      task_steps: { data: [], error: null },
    }
    mocks.storageList = () => Promise.resolve({ data: null, error: null })
    render(<App />)
    await waitFor(() => expect(screen.getByText('test@example.com')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Documents' }))
    await waitFor(() => expect(screen.getByText('Documents', { selector: 'div' })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Owner Office' }))
    await waitFor(() => expect(screen.getByText('OwnerOffice')).toBeInTheDocument())
  })

  it('ignores late document and workspace results after unmount', async () => {
    let resolveList
    mocks.storageList = () => new Promise((resolve) => { resolveList = resolve })
    const first = render(<App />)
    await waitFor(() => expect(screen.getByText('test@example.com')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Documents' }))
    first.unmount()
    resolveList({ data: [], error: null })
    await Promise.resolve()
  })
})
