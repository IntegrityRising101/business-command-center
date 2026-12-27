import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SocialMediaSection from '../components/SocialMediaSection';

describe('Social Media section', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => cleanup());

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
    expect((await screen.findAllByText(/Approved exact version/)).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'I posted this myself' })).toBeTruthy();
  });

  it('covers accounts, calculator, and analytics views without connecting', async () => {
    const user = userEvent.setup();
    render(<SocialMediaSection userId="owner-1" ownerLabel="owner@example.com" />);
    await user.click(screen.getByRole('button', { name: 'Accounts' }));
    expect(screen.getByRole('heading', { name: 'Social Media Accounts' })).toBeTruthy();
    await user.type(screen.getByLabelText(/Company name/), 'Integrity Rising');
    await user.type(screen.getByLabelText(/Handle/), 'IntegrityRising');
    await user.click(screen.getByRole('button', { name: /Add account \(draft-only\)/ }));
    expect(await screen.findByText(/Account listed as draft-only/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Calculator' }));
    expect(screen.getByRole('heading', { name: 'Engagement Calculator' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Analytics' }));
    expect(screen.getByRole('heading', { name: 'Analytics Dashboard' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Overview' }));
    await user.click(screen.getByRole('button', { name: 'Open draft queue' }));
    expect(screen.getByText(/No drafts yet/)).toBeTruthy();
  });

  it('validates, edits, rejects, copies, and marks posted only after approval', { timeout: 20000 }, async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText }, configurable: true,
    });
    render(<SocialMediaSection userId="owner-1" ownerLabel="owner@example.com" />);
    await user.click(screen.getByRole('button', { name: 'Drafts & Schedule' }));

    // Empty exact account/text is rejected by validation, nothing saved.
    await user.click(screen.getByRole('button', { name: /Save & send for approval/ }));
    expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
    expect(screen.getByText(/No drafts yet/)).toBeTruthy();

    // Reel draft declares AI content, saves as draft, then sends for approval.
    await user.type(screen.getByLabelText(/Exact account/), 'Integrity RIsing');
    await user.selectOptions(screen.getByLabelText(/Kind/), 'reel');
    await user.selectOptions(screen.getByLabelText(/AI content/), 'yes');
    await user.type(screen.getByLabelText(/Exact text/), 'AI content: voice narration created with AI.');
    await user.type(screen.getByLabelText(/Media note/), 'reel.mp4');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText(/Draft saved in this browser/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Unscheduled/ }));
    expect(screen.getByText(/AI content — set the AI label/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Send for approval' }));
    await user.click(screen.getByRole('button', { name: 'Reject' }));

    // Edit the rejected draft and resend; approval binds to the new exact text.
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    await user.clear(screen.getByLabelText(/Exact text/));
    await user.type(screen.getByLabelText(/Exact text/), 'Edited exact text.');
    await user.click(screen.getByRole('button', { name: /Save & send for approval/ }));
    expect(await screen.findByText(/waiting for your exact-text approval/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Approve exact text' }));
    expect((await screen.findAllByText(/Approved exact version/)).length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: 'Copy exact text' }));
    expect(writeText).toHaveBeenCalledWith('Edited exact text.');
    expect(await screen.findByText(/Exact text copied/)).toBeTruthy();

    // Editing an approved draft voids approval; cancel restores the form.
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByText(/Editing an approved draft sends it back for approval/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Cancel edit' }));

    await user.click(screen.getByRole('button', { name: 'I posted this myself' }));
    expect(await screen.findByText(/Marked posted by you/)).toBeTruthy();
  });
});
