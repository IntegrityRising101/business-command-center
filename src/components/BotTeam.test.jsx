import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import BotTeam from './BotTeam';
import { supabase } from '../lib/supabase';

vi.mock('./BotChat', () => ({
  default: () => <div data-testid="bot-chat-placeholder" />
}));

vi.mock('../lib/supabase', () => ({
  supabase: {
    functions: { invoke: vi.fn() },
    from: vi.fn()
  }
}));

const makeBotJobsQuery = () => ({
  insert: vi.fn(() => ({
    select: vi.fn(() => ({
      single: vi.fn().mockResolvedValue({ data: { id: 'job-1' }, error: null })
    }))
  })),
  update: vi.fn(() => ({
    eq: vi.fn(() => ({
      eq: vi.fn().mockResolvedValue({ error: null })
    }))
  })),
  select: vi.fn(() => ({
    eq: vi.fn(() => ({
      order: vi.fn(() => ({
        limit: vi.fn().mockResolvedValue({ data: [], error: null })
      }))
    }))
  }))
});

const sampleTasks = [
  {
    id: 'software-1',
    title: 'Fix software bug and test release',
    category: 'Software',
    notes: 'GitHub workflow verification',
    status: 'In Progress',
    priority: 'high',
    due_date: '2026-12-09',
    assigned_to: 'Program Manager Bot'
  },
  {
    id: 'security-1',
    title: 'Review security policy and database access',
    category: 'Security',
    status: 'In Progress',
    priority: 'high',
    due_date: '2026-12-08',
    approval_required: true
  },
  {
    id: 'document-1',
    title: 'Prepare workbook document',
    category: 'Academy',
    status: 'In Progress',
    priority: 'medium'
  },
  {
    id: 'research-1',
    title: 'Research funding and partner resources',
    category: 'Growth',
    status: 'In Progress',
    priority: 'low',
    due_date: '2026-12-15'
  },
  {
    id: 'email-1',
    title: 'Prepare email outreach',
    category: 'Marketing',
    status: 'In Progress',
    priority: 'medium'
  },
  {
    id: 'build-1',
    title: 'Build meeting agenda and release notes',
    category: 'Build',
    status: 'In Progress',
    priority: 'medium'
  },
  {
    id: 'done-1',
    title: 'Complete launch plan',
    category: 'General',
    status: 'Done',
    completed_at: '2026-12-09T12:00:00Z'
  },
  {
    id: 'unverified-done',
    title: 'Review finished workbook',
    category: 'Academy',
    status: 'Done'
  }
];

const botNames = [
  'Boss Bot',
  'Tasky',
  'Deadline Bot',
  'Doc Bot',
  'Scout',
  'Brainy',
  'Maily',
  'Cheer Bot',
  'Program Manager Bot',
  'Build Secretary',
  'Secretary Bot',
  'Security & Policy Monitor'
];

beforeEach(() => {
  vi.clearAllMocks();
  supabase.functions.invoke.mockResolvedValue({
    data: { control: { is_stopped: false } },
    error: null
  });
  supabase.from.mockImplementation(() => makeBotJobsQuery());
});

describe('BotTeam workspace', () => {
  it('renders the owner controls, dashboard summary, and complete bot roster', () => {
    render(
      <BotTeam
        tasks={sampleTasks}
        logs={[{ id: 'win-1', text: '🏆 Finished the first milestone', date: '2026-12-09' }]}
        userId={null}
        onOpenTasks={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: /Bot Execution Emergency Stop/ })).toBeInTheDocument();
    expect(screen.getByText('Open tasks')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Meet your assistants' })).toBeInTheDocument();
    expect(screen.getByText('1', { selector: '.bot-summary strong' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Boss Bot workspace' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Tasky workspace' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Security & Policy Monitor workspace' })).toBeInTheDocument();
    expect(screen.getByText(/Finished the first milestone/)).toBeInTheDocument();
  });

  it('opens a workspace, shows its responsibilities, and closes without mutating task records', () => {
    const tasks = [{ id: 'task-1', title: 'Write a plan', status: 'In Progress' }];
    render(<BotTeam tasks={tasks} logs={[]} userId={null} onOpenTasks={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Open Boss Bot workspace' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Boss Bot' })).toBeInTheDocument();
    expect(within(dialog).getByText('Team Manager & Job Distributor')).toBeInTheDocument();
    expect(within(dialog).getByText(/Leads the bot team.*does not bypass owner approval/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Escalate security, privacy, spending/)).toBeInTheDocument();
    expect(within(dialog).getByTestId('bot-chat-placeholder')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close workspace' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(tasks[0].status).toBe('In Progress');
  });

  it('builds and saves the read-only report for every specialist workspace', async () => {
    for (const botName of botNames) {
      const { unmount } = render(
        <BotTeam
          tasks={sampleTasks}
          logs={[{ id: 'win-1', text: '🏆 Finished the first milestone', date: '2026-12-09' }]}
          userId="owner-1"
          onOpenTasks={vi.fn()}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: `Open ${botName} workspace` }));
      fireEvent.click(screen.getByRole('button', { name: 'Run workspace test' }));

      await waitFor(() => {
        expect(screen.getByText(new RegExp(`${botName} completed its workspace review`))).toBeInTheDocument();
      });
      expect(screen.getByText(`${botName} report`)).toBeInTheDocument();
      expect(supabase.from).toHaveBeenCalledWith('bot_jobs');
      unmount();
      vi.clearAllMocks();
      supabase.functions.invoke.mockResolvedValue({
        data: { control: { is_stopped: false } },
        error: null
      });
      supabase.from.mockImplementation(() => makeBotJobsQuery());
    }
  });

  it('holds sensitive Boss Bot recommendations for owner review and applies only eligible routine work', async () => {
    const onApplyAssignments = vi.fn().mockResolvedValue([{ ok: true }]);
    const tasks = [
      { id: 'routine', title: 'Organize routine notes', status: 'In Progress' },
      { id: 'sensitive', title: 'Change database permissions', status: 'In Progress' },
      { id: 'approval', title: 'Prepare a workbook', status: 'In Progress', approval_required: true }
    ];
    render(
      <BotTeam
        tasks={tasks}
        logs={[]}
        userId={null}
        onOpenTasks={vi.fn()}
        onApplyAssignments={onApplyAssignments}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open Boss Bot workspace' }));
    expect(screen.getByText('1 eligible')).toBeInTheDocument();
    expect(screen.getByText(/Owner review required/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Assign all 1 eligible routine tasks' }));
    await waitFor(() => expect(onApplyAssignments).toHaveBeenCalledTimes(1));
    expect(onApplyAssignments.mock.calls[0][0]).toHaveLength(1);
    expect(onApplyAssignments.mock.calls[0][0][0].task.id).toBe('routine');
    expect(await screen.findByText(/1 routine task assignment\(s\) saved/)).toBeInTheDocument();
  });

  it('creates an editable Maily email draft without sending it', () => {
    render(<BotTeam tasks={[]} logs={[]} userId={null} onOpenTasks={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open Maily workspace' }));

    fireEvent.change(screen.getByLabelText('Recipient name (optional)'), { target: { value: 'Community Partner' } });
    fireEvent.change(screen.getByLabelText('Purpose'), { target: { value: 'Explore a community partnership.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create email draft' }));

    expect(screen.getByLabelText('Editable draft')).toHaveValue(expect.stringContaining('Hello Community Partner'));
    expect(screen.getByLabelText('Editable draft')).toHaveValue(expect.stringContaining('Explore a community partnership.'));
    expect(screen.getByText('Maily prepared an editable draft. Nothing was sent.')).toBeInTheDocument();
  });

  it('blocks workspace jobs when the owner has not signed in', () => {
    render(<BotTeam tasks={[]} logs={[]} userId={null} onOpenTasks={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open Tasky workspace' }));
    fireEvent.click(screen.getByRole('button', { name: 'Run workspace test' }));
    expect(screen.getByText('Sign in before running and saving bot jobs.')).toBeInTheDocument();
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('respects the server-side emergency stop state', async () => {
    supabase.functions.invoke.mockResolvedValue({
      data: { control: { is_stopped: true } },
      error: null
    });
    render(<BotTeam tasks={[]} logs={[]} userId="owner-1" onOpenTasks={vi.fn()} />);

    await waitFor(() => expect(screen.getByText(/STOPPED — new bot jobs/)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Open Tasky workspace' }));
    expect(screen.getByRole('button', { name: 'Run workspace test' })).toBeDisabled();
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('shows the poster fallback when the artwork asset cannot load', () => {
    render(<BotTeam tasks={[]} logs={[]} userId={null} onOpenTasks={vi.fn()} />);
    fireEvent.error(screen.getByAltText(/Integrity Rising AI Bot Squad/));
    expect(screen.getByText('Our original AI Bot Team artwork')).toBeInTheDocument();
    expect(screen.getByText(/All current bot workspaces remain available/)).toBeInTheDocument();
  });

  it('opens the task board from the accomplishment wall', () => {
    const onOpenTasks = vi.fn();
    render(
      <BotTeam
        tasks={[]}
        logs={[{ id: 'win-1', text: '🏆 First verified win', date: '2026-12-09' }]}
        userId={null}
        onOpenTasks={onOpenTasks}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'View tasks' }));
    expect(onOpenTasks).toHaveBeenCalledTimes(1);
  });
});
