import { useMemo, useState } from 'react';
import {
  groupDraftsByDay, weeklySummary, isApprovalCurrent,
} from '../lib/socialDrafts';

// Social Media Bot draft queue + weekly schedule (Phase 1, draft-only).
// Nothing publishes from this screen. Approved means the exact version is
// ready for the owner to post herself. The bot cannot write emails.
export default function SocialDraftQueue({ drafts = [], onApprove, onReject }) {
  const [openDay, setOpenDay] = useState(null);
  const groups = useMemo(() => groupDraftsByDay(drafts), [drafts]);
  const summary = useMemo(() => weeklySummary(drafts), [drafts]);

  return (
    <section aria-label="Social Media Bot draft queue">
      <h2>Social Media Bot — Draft Queue</h2>
      <p>
        {summary.total} draft(s) this week · {summary.awaitingApproval} waiting
        for your approval · {summary.approvedReadyForOwner} approved and ready
        for you to post. Nothing posts automatically.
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
                  {' '}({draft.kind}, {draft.status}
                  {draft.ai_content ? ', AI content — set the AI label when posting' : ''})
                  <p>{draft.text}</p>
                  {draft.media_note && <p>Media: {draft.media_note}</p>}
                  {draft.status === 'pending_approval' && (
                    <>
                      <button type="button" onClick={() => onApprove?.(draft)}>Approve exact text</button>
                      {' '}
                      <button type="button" onClick={() => onReject?.(draft)}>Reject</button>
                    </>
                  )}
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
