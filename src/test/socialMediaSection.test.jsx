import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SocialMediaSection from '../components/SocialMediaSection';

describe('Social Media section', () => {
  beforeEach(() => window.localStorage.clear());

  it('shows draft-only owner rules and no publishing', () => {
    render(<SocialMediaSection userId="owner-1" ownerLabel="owner@example.com" />);
    expect(screen.getByRole('heading', { name: 'Social Media' })).toBeTruthy();
    expect(screen.getByText(/Not connected · Publishing off/)).toBeTruthy();
    expect(screen.getByText(/cannot write emails/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /publish now/i })).toBeNull();
  });

  it('saves a draft, sends it for approval, and approves exact text', async () => {
    const user = userEvent.setup();
    render(<SocialMediaSection userId="owner-1" ownerLabel="owner@example.com" />);
    await user.click(screen.getByRole('button', { name: 'Drafts & Schedule' }));
    await user.type(screen.getByLabelText(/Exact account/), 'Integrity RIsing');
    await user.type(screen.getByLabelText(/Exact text/), 'One small promise today.');
    await user.click(screen.getByRole('button', { name: /Save & send for approval/ }));
    expect(await screen.findByText(/waiting for your exact-text approval/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Unscheduled/ }));
    await user.click(screen.getByRole('button', { name: 'Approve exact text' }));
    expect(await screen.findByText(/Approved exact version/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'I posted this myself' })).toBeTruthy();
  });
});
