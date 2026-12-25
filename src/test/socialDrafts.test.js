import { describe, it, expect } from 'vitest';
import {
  validateSocialDraft, normalizeSocialDraft, submitForApproval, approveDraft,
  rejectDraft, editDraft, isApprovalCurrent, canBotPublish,
  groupDraftsByDay, weeklySummary, markPostedManually,
} from '../lib/socialDrafts';

const base = {
  company_id: 'company-1', platform: 'Facebook', account_label: 'Integrity RIsing',
  kind: 'post', text: 'Good morning. One small promise today.',
  scheduled_for: '2026-12-28T07:00:00', timezone: 'America/Chicago',
};

describe('social draft queue hard limits', () => {
  it('rejects email drafting and secret fields', () => {
    expect(validateSocialDraft({ ...base, kind: 'email' }).join(' ')).toMatch(/cannot write emails/);
    expect(validateSocialDraft({ ...base, token: 'x' }).join(' ')).toMatch(/Never enter/);
  });

  it('enforces the 1,024-character Facebook limit', () => {
    expect(validateSocialDraft({ ...base, text: 'a'.repeat(1025) }).join(' ')).toMatch(/1024/);
    expect(validateSocialDraft({ ...base, text: 'a'.repeat(1024) })).toEqual([]);
  });

  it('requires the AI-content answer for reels', () => {
    expect(validateSocialDraft({ ...base, kind: 'reel' }).join(' ')).toMatch(/AI content/);
    expect(validateSocialDraft({ ...base, kind: 'reel', ai_content: true })).toEqual([]);
  });

  it('normalizes to draft-only with publishing disabled', () => {
    const draft = normalizeSocialDraft(base);
    expect(draft.status).toBe('draft');
    expect(draft.publishing_enabled).toBe(false);
    expect(draft.owner_approval_required).toBe(true);
    expect(canBotPublish(draft)).toBe(false);
  });

  it('approval binds to the exact version; editing voids it', () => {
    const pending = submitForApproval(normalizeSocialDraft(base)).draft;
    const approved = approveDraft(pending, { approvedBy: 'owner-1' }).draft;
    expect(isApprovalCurrent(approved)).toBe(true);
    expect(approved.publishing_enabled).toBe(false);
    const edited = editDraft(approved, { text: 'Changed after approval.' });
    expect(edited.status).toBe('pending_approval');
    expect(edited.approved_snapshot).toBeNull();
    expect(isApprovalCurrent(edited)).toBe(false);
  });

  it('cannot approve a draft that is not waiting, and can reject a waiting one', () => {
    const draft = normalizeSocialDraft(base);
    expect(approveDraft(draft, { approvedBy: 'owner-1' }).ok).toBe(false);
    const pending = submitForApproval(draft).draft;
    expect(rejectDraft(pending).draft.status).toBe('rejected');
  });

  it('marks only an approved exact version as posted manually', () => {
    const pending = submitForApproval(normalizeSocialDraft(base)).draft;
    expect(markPostedManually(pending).ok).toBe(false);
    const approved = approveDraft(pending, { approvedBy: 'owner-1' }).draft;
    const posted = markPostedManually(approved, { postUrl: 'https://example.com/post' });
    expect(posted.ok).toBe(true);
    expect(posted.draft.status).toBe('posted_manually');
    expect(posted.draft.publishing_enabled).toBe(false);
  });

  it('groups the weekly schedule by day, unscheduled last', () => {
    const drafts = [
      normalizeSocialDraft({ ...base, scheduled_for: '2026-12-29T07:00:00' }),
      normalizeSocialDraft({ ...base, scheduled_for: null }),
      normalizeSocialDraft(base),
    ];
    expect(groupDraftsByDay(drafts).map((g) => g.day)).toEqual(['2026-12-28', '2026-12-29', 'Unscheduled']);
    expect(weeklySummary(drafts).total).toBe(3);
  });
});
