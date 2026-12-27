import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import BotDeliveries from '../components/BotDeliveries';

vi.mock('../lib/supabase', () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            order: () => ({
              limit: async () => ({
                data: [{
                  id: 'job-1',
                  bot_name: 'Scout',
                  title: 'Research Resilience',
                  status: 'completed',
                  action_type: 'scout_web_research',
                  result: '10 cited findings. Nothing published.',
                  approval_required: false,
                  approval_status: 'not_required',
                  verified_by: 'Boss Bot',
                  verified_at: '2026-12-20T22:25:00Z',
                  completed_at: '2026-12-20T22:23:00Z',
                  created_at: '2026-12-20T22:21:00Z',
                }],
                error: null,
              }),
            }),
          }),
        }),
      }),
    }),
  },
}));

describe('Bot Deliveries panel tap targets', () => {
  it('opens and closes the heading, bot folder, and delivery entry', async () => {
    const user = userEvent.setup();
    render(<BotDeliveries />);

    const entry = await screen.findByRole('button', {
      name: /Tap anywhere on this delivery to open/i,
    });
    expect(screen.queryByText('10 cited findings. Nothing published.')).not.toBeInTheDocument();

    await user.click(entry);
    expect(entry).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('10 cited findings. Nothing published.')).toBeInTheDocument();

    await user.click(entry);
    expect(entry).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('10 cited findings. Nothing published.')).not.toBeInTheDocument();

    const folder = screen.getByRole('button', {
      name: /Scout — Close/i,
    });
    await user.click(folder);
    expect(folder).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', {
      name: /Tap anywhere on this delivery/i,
    })).not.toBeInTheDocument();

    const heading = screen.getByRole('button', {
      name: /Close Bot Deliveries/i,
    });
    await user.click(heading);
    expect(heading).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: /Scout/i })).not.toBeInTheDocument();
  });
});
