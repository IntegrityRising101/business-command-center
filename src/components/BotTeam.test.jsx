import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import BotTeam from './BotTeam';

vi.mock('./BotChat', () => ({
  default: () => <div data-testid="bot-chat-placeholder" />
}));

vi.mock('../lib/supabase', () => ({
  supabase: {
    functions: { invoke: vi.fn() },
    from: vi.fn()
  }
}));

describe('BotTeam workspace', () => {
  it('renders the owner controls, dashboard summary, and bot roster', () => {
    render(
      <BotTeam
        tasks={[
          { id: 'task-1', title: 'Prepare workbook', status: 'In Progress', priority: 'high' },
          { id: 'task-2', title: 'Review launch plan', status: 'Done', completed_at: '2026-12-08T12:00:00Z' }
        ]}
        logs={[]}
        userId={null}
        onOpenTasks={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: /Bot Execution Emergency Stop/ })).toBeInTheDocument();
    expect(screen.getByText('Open tasks')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Meet your assistants' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Boss Bot workspace' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Tasky workspace' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Security & Policy Monitor workspace' })).toBeInTheDocument();
  });

  it('opens a bot workspace and displays its responsibilities', () => {
    render(
      <BotTeam
        tasks={[]}
        logs={[]}
        userId={null}
        onOpenTasks={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open Boss Bot workspace' }));

    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByRole('heading', { name: 'Boss Bot' })).toBeInTheDocument();
    expect(within(dialog).getByText('Team Manager & Job Distributor')).toBeInTheDocument();
    expect(within(dialog).getByText(/Leads the bot team.*does not bypass owner approval/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Escalate security, privacy, spending/)).toBeInTheDocument();
    expect(within(dialog).getByTestId('bot-chat-placeholder')).toBeInTheDocument();
  });

  it('closes the selected workspace without changing task records', () => {
    const tasks = [{ id: 'task-1', title: 'Write a plan', status: 'In Progress' }];
    render(
      <BotTeam
        tasks={tasks}
        logs={[]}
        userId={null}
        onOpenTasks={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open Tasky workspace' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close workspace' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(tasks[0].status).toBe('In Progress');
  });
});
