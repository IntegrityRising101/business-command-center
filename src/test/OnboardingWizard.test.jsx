import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import OnboardingWizard from '../components/OnboardingWizard';

afterEach(() => cleanup());

describe('OnboardingWizard preview', () => {
  it('walks every step, validates, and ends at a draft-only approval gate', { timeout: 20000 }, async () => {
    const user = userEvent.setup();
    render(<OnboardingWizard />);
    expect(screen.getByRole('heading', { name: 'Onboarding Wizard' })).toBeTruthy();
    expect(screen.getByText(/Preview — nothing is created or saved/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /create company/i })).toBeNull();

    // Invalid admin step blocks Next and shows errors.
    await user.click(screen.getByRole('button', { name: /Next: Company profile/ }));
    expect(screen.getByRole('alert')).toBeTruthy();
    await user.type(screen.getByLabelText(/Admin name/), 'Test Owner');
    await user.type(screen.getByLabelText(/Admin email/), 'owner@example.com');
    await user.click(screen.getByRole('button', { name: /Next: Company profile/ }));

    await user.type(screen.getByLabelText(/Company name/), 'Example Wellness');
    await user.selectOptions(screen.getByLabelText(/Company type/), 'wellness-coaching');
    await user.type(screen.getByLabelText(/What does this company do/), 'Coaching');
    await user.click(screen.getByLabelText(/Client \/ customer records/));
    await user.click(screen.getByLabelText(/Client \/ customer records/));
    await user.click(screen.getByLabelText(/Marketing content pipeline/));
    await user.click(screen.getByRole('button', { name: /Next: Team & roles/ }));

    // Empty add is a no-op; a real member can be added and removed.
    await user.click(screen.getByRole('button', { name: 'Add to draft team' }));
    await user.type(screen.getByLabelText(/Team member email/), 'helper@example.com');
    await user.selectOptions(screen.getByLabelText(/^Role$/), 'admin');
    await user.click(screen.getByRole('button', { name: 'Add to draft team' }));
    expect(screen.getByText(/helper@example\.com — admin/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Remove helper@example\.com/ }));
    expect(screen.queryByText(/helper@example\.com — admin/)).toBeNull();
    await user.type(screen.getByLabelText(/Team member email/), 'owner@example.com');
    await user.selectOptions(screen.getByLabelText(/^Role$/), 'owner');
    await user.click(screen.getByRole('button', { name: 'Add to draft team' }));
    await user.click(screen.getByRole('button', { name: /Next: Sign-in security/ }));

    await user.click(screen.getByLabelText(/Email code \+ optional authenticator app/));
    expect(screen.getAllByText(/No option requires a phone or a passkey/).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: /Next: Company folders/ }));
    expect(screen.getByLabelText('Draft folder map')).toBeTruthy();
    expect(screen.getAllByText(/never copied to another company/).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: /Next: Bot templates/ }));

    const boss = screen.getByLabelText(/Boss \(overseer\)/);
    await user.click(boss);
    await user.click(boss);
    await user.click(screen.getByLabelText(/Tasky \(tasks\)/));
    await user.click(screen.getByRole('button', { name: /Next: Security baseline/ }));

    for (const box of screen.getAllByRole('checkbox')) {
      if (!box.checked) await user.click(box);
    }
    await user.click(screen.getByRole('button', { name: /Next: Review & approval gate/ }));
    expect(screen.getByText(/Approval gate:/)).toBeTruthy();
    expect(screen.getByText(/draft-preview \(creates nothing, saved nowhere\)/)).toBeTruthy();
    expect(screen.getAllByText(/Example Wellness/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /create company/i })).toBeNull();

    // Back + step nav still work from review.
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: 'Security baseline' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /1\. Admin account/ }));
    expect(screen.getByRole('heading', { name: 'Admin account' })).toBeTruthy();
  });
});
