import { useMemo, useState } from 'react';
import {
  groupDraftsByDay, weeklySummary, isApprovalCurrent,
} from '../lib/socialDrafts';

// Social Media Bot draft queue + weekly schedule (Phase 1, draft-only).
// Nothing publishes from this screen. Approved means the exact version is
// ready for the owner to post herself. The bot cannot write emails.
export default function SocialDraftQueue({
  drafts = [], onSubmit, onApprove, onReject, onEdit, onCopy, onMarkPosted,
}) {
  const [openDay, setOpenDay] = useState(null);
  const groups = useMemo(() => groupDraftsByDay(drafts), [drafts]);
  const summary = useMemo(() => weeklySummary(drafts), [drafts]);

  return (
    <section aria-label="Social Media Bot draft queue">
      <h2>Draft Queue &amp; Weekly Schedule</h2>
      <p>
        {summary.total} draft(s) · {summary.awaitingApproval} waiting
        for your approval · {summary.approvedReadyForOwner} approved and ready
        for you to post · {summary.postedManually} posted by you.
        Nothing posts automatically.
      </p>
      {groups.length === 0 && <p>No drafts yet. The bot drafts; you approve exact text before anything is posted.</p>}
      {groups.map(({ day, items }) => (
        <div key={day}>
          <h3>
            <button
              type="button"
              aria-expanded={openDay === day}
              onClick={() => setOpenDay(openDay === day ? null : day)}
            >
              {openDay === day ? '▾' : '▸'} {day} · {items.length} draft(s)
            </button>
          </h3>
          {openDay === day && (
            <ul>
              {items.map((draft, index) => (
                <li key={draft.id || `${day}-${index}`}>
                  <strong>{draft.platform} — {draft.account_label}</strong>
                  {' '}({draft.kind}, {draft.status.replaceAll('_', ' ')}
                  {draft.ai_content ? ', AI content — set the AI label when posting' : ''})
                  {draft.scheduled_for && (
                    <p>Planned: {String(draft.scheduled_for).replace('T', ' ')} {draft.timezone || 'America/Chicago'}</p>
                  )}
                  <p>{draft.text}</p>
                  <p>{String(draft.text || '').length} characters</p>
                  {draft.media_note && <p>Media: {draft.media_note}</p>}
                  {draft.post_url && (
                    <p>Posted: <a href={draft.post_url} target="_blank" rel="noreferrer">{draft.post_url}</a></p>
                  )}
                  <div className="social-draft-actions">
                    {draft.status === 'draft' && (
                      <button type="button" onClick={() => onSubmit?.(draft)}>Send for approval</button>
                    )}
                    {draft.status === 'pending_approval' && (
                      <>
                        <button type="button" onClick={() => onApprove?.(draft)}>Approve exact text</button>
                        <button type="button" onClick={() => onReject?.(draft)}>Reject</button>
                      </>
                    )}
                    {draft.status !== 'posted_manually' && (
                      <button type="button" onClick={() => onEdit?.(draft)}>Edit</button>
                    )}
                    <button type="button" onClick={() => onCopy?.(draft)}>Copy exact text</button>
                    {isApprovalCurrent(draft) && (
                      <button type="button" onClick={() => onMarkPosted?.(draft)}>
                        I posted this myself
                      </button>
                    )}
                  </div>
                  {isApprovalCurrent(draft) && <p>Approved exact version — ready for you to post.</p>}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </section>
  );
}
