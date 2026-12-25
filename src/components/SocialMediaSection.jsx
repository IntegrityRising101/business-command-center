import { useEffect, useMemo, useState } from 'react';
import SocialAccountRegistry from './SocialAccountRegistry';
import SocialDraftQueue from './SocialDraftQueue';
import SocialMediaAnalytics from './SocialMediaAnalytics';
import SocialMediaCalculator from './SocialMediaCalculator';
import { SOCIAL_PLATFORMS } from '../lib/socialAccounts';
import {
  PLATFORM_TEXT_LIMITS, SOCIAL_DRAFT_KINDS, approveDraft, editDraft,
  markPostedManually, normalizeSocialDraft, rejectDraft, submitForApproval,
  validateSocialDraft, weeklySummary,
} from '../lib/socialDrafts';
import './social-media-section.css';

// Finished Social Media section (Phase 1, draft-only).
// Accounts and drafts are kept in this browser until Christina approves the
// exact social_accounts / social_post_drafts SQL. Nothing here connects to a
// platform, publishes, schedules on a platform, sends email, comments, DMs,
// moderates, or spends. The Social Media Bot cannot write emails.
const VIEWS = ['Overview', 'Accounts', 'Drafts & Schedule', 'Calculator', 'Analytics'];

function storageKey(userId) {
  return `bcc_social_section_v1_${userId || 'local'}`;
}

function loadState(userId) {
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
      drafts: Array.isArray(parsed.drafts) ? parsed.drafts : [],
    };
  } catch {
    return { accounts: [], drafts: [] };
  }
}

function newId() {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  window.crypto.getRandomValues(bytes);
  return `social-${Date.now()}-${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

const emptyForm = {
  company_id: 'Integrity Rising',
  platform: 'Facebook',
  account_label: '',
  kind: 'post',
  text: '',
  media_note: '',
  ai_answer: '',
  scheduled_for: '',
  timezone: 'America/Chicago',
};

export default function SocialMediaSection({ userId, ownerLabel }) {
  const [view, setView] = useState('Overview');
  const [state, setState] = useState(() => loadState(userId));
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState(null);
  const [errors, setErrors] = useState([]);
  const [message, setMessage] = useState('');

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey(userId), JSON.stringify(state));
    } catch {
      setMessage('This browser could not save the social drafts locally.');
    }
  }, [state, userId]);

  const summary = useMemo(() => weeklySummary(state.drafts), [state.drafts]);
  const textLimit = PLATFORM_TEXT_LIMITS[form.platform] || PLATFORM_TEXT_LIMITS.Other;
  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });

  function replaceDraft(next) {
    setState((current) => ({
      ...current,
      drafts: current.drafts.map((draft) => (draft.id === next.id ? next : draft)),
    }));
  }

  function saveDraft(sendForApproval) {
    const input = {
      ...form,
      ai_content: form.ai_answer === 'yes' ? true : form.ai_answer === 'no' ? false : undefined,
      scheduled_for: form.scheduled_for || null,
    };
    const validation = validateSocialDraft(input);
    setErrors(validation);
    if (validation.length) return;

    let draft;
    if (editingId) {
      const existing = state.drafts.find((item) => item.id === editingId);
      if (!existing) return;
      draft = editDraft(existing, {
        ...normalizeSocialDraft(input),
        id: existing.id,
        status: existing.status,
        approved_snapshot: existing.approved_snapshot,
      });
      replaceDraft(draft);
    } else {
      draft = { ...normalizeSocialDraft(input), id: newId() };
      setState((current) => ({ ...current, drafts: [draft, ...current.drafts] }));
    }

    if (sendForApproval && draft.status !== 'pending_approval') {
      const submitted = submitForApproval(draft);
      if (submitted.ok) {
        if (editingId) replaceDraft(submitted.draft);
        else {
          setState((current) => ({
            ...current,
            drafts: current.drafts.map((item) => (
              item.id === draft.id ? submitted.draft : item
            )),
          }));
        }
      }
    }
    setEditingId(null);
    setForm({ ...emptyForm, company_id: form.company_id, platform: form.platform });
    setMessage(sendForApproval
      ? 'Draft saved and waiting for your exact-text approval.'
      : 'Draft saved in this browser. Nothing was posted.');
  }

  function startEdit(draft) {
    setEditingId(draft.id);
    setForm({
      company_id: draft.company_id || '',
      platform: draft.platform || 'Facebook',
      account_label: draft.account_label || '',
      kind: draft.kind || 'post',
      text: draft.text || '',
      media_note: draft.media_note || '',
      ai_answer: draft.ai_content ? 'yes' : 'no',
      scheduled_for: draft.scheduled_for ? String(draft.scheduled_for).slice(0, 16) : '',
      timezone: draft.timezone || 'America/Chicago',
    });
    setView('Drafts & Schedule');
    setMessage(draft.status === 'approved'
      ? 'Editing an approved draft sends it back for approval.'
      : 'Editing draft.');
  }

  async function copyDraft(draft) {
    try {
      await navigator.clipboard.writeText(draft.text);
      setMessage('Exact text copied. Paste it into the platform yourself when ready.');
    } catch {
      setMessage('Copy did not work in this browser. Select the draft text and copy it manually.');
    }
  }

  return (
    <section className="panel social-media-section" aria-label="Social Media">
      <div className="social-section-head">
        <div>
          <small>SOCIAL MEDIA BOT</small>
          <h2>Social Media</h2>
          <p>
            Accounts, drafts, weekly schedule, calculator, and analytics in one place.
            Draft-only: you approve exact text per account before anything is posted.
          </p>
        </div>
        <strong>Not connected · Publishing off</strong>
      </div>

      <nav className="social-section-tabs" aria-label="Social Media views">
        {VIEWS.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={view === name}
            className={view === name ? 'active' : ''}
            onClick={() => setView(name)}
          >
            {name}
          </button>
        ))}
      </nav>

      {message && <p role="status">{message}</p>}

      {view === 'Overview' && (
        <div>
          <div className="social-summary-grid">
            <article><strong>{state.accounts.length}</strong><span>Accounts listed</span></article>
            <article><strong>{summary.total}</strong><span>Drafts</span></article>
            <article><strong>{summary.awaitingApproval}</strong><span>Waiting for approval</span></article>
            <article><strong>{summary.approvedReadyForOwner}</strong><span>Approved to post yourself</span></article>
            <article><strong>{summary.postedManually}</strong><span>Posted by you</span></article>
          </div>
          <h3>Owner rules</h3>
          <ul>
            <li>Each company adds its own accounts; the bot oversees accounts, posting plans, and weekly schedules.</li>
            <li>Everything is approved by the owner before posting. No blanket approval.</li>
            <li>Editing approved text, account, media, or time sends it back for approval.</li>
            <li>Reels and videos declare AI content so the AI label can be set when posting.</li>
            <li>The Social Media Bot cannot write emails. It may read email and report to the owner in a separate read-only slice.</li>
            <li>No passwords or tokens here. Platform connections come later through official sign-in, separately approved.</li>
            <li>Accounts and drafts currently save in this browser only, until the exact database SQL is approved.</li>
          </ul>
          <button type="button" onClick={() => setView('Drafts & Schedule')}>
            Open draft queue
          </button>
        </div>
      )}

      {view === 'Accounts' && (
        <SocialAccountRegistry
          accounts={state.accounts}
          onAdd={(account) => {
            setState((current) => ({
              ...current,
              accounts: [{ ...account, id: newId() }, ...current.accounts],
            }));
            setMessage('Account listed as draft-only. It is not connected.');
          }}
        />
      )}

      {view === 'Drafts & Schedule' && (
        <div>
          <form
            className="social-draft-form"
            onSubmit={(event) => { event.preventDefault(); saveDraft(false); }}
          >
            <h3>{editingId ? 'Edit draft' : 'New draft'}</h3>
            <label>Company
              <input value={form.company_id} onChange={set('company_id')} required />
            </label>
            <label>Platform
              <select value={form.platform} onChange={set('platform')}>
                {SOCIAL_PLATFORMS.map((platform) => <option key={platform}>{platform}</option>)}
              </select>
            </label>
            <label>Exact account
              <input
                value={form.account_label}
                onChange={set('account_label')}
                list="social-account-options"
                placeholder="Integrity RIsing"
                required
              />
              <datalist id="social-account-options">
                {state.accounts
                  .filter((account) => account.platform === form.platform)
                  .map((account) => (
                    <option
                      key={account.id}
                      value={account.handle || account.company_name}
                    />
                  ))}
              </datalist>
            </label>
            <label>Kind
              <select value={form.kind} onChange={set('kind')}>
                {SOCIAL_DRAFT_KINDS.map((kind) => <option key={kind}>{kind}</option>)}
              </select>
            </label>
            <label className="social-wide">Exact text
              <textarea value={form.text} onChange={set('text')} rows={6} required />
              <small>{form.text.length} / {textLimit} characters</small>
            </label>
            <label className="social-wide">Media note
              <input
                value={form.media_note}
                onChange={set('media_note')}
                placeholder="Photo, reel file, or link to use"
              />
            </label>
            {(form.kind === 'reel' || form.kind === 'video') && (
              <label>AI content?
                <select value={form.ai_answer} onChange={set('ai_answer')} required>
                  <option value="">Choose</option>
                  <option value="yes">Yes — set AI label</option>
                  <option value="no">No</option>
                </select>
              </label>
            )}
            <label>Planned date and time
              <input type="datetime-local" value={form.scheduled_for} onChange={set('scheduled_for')} />
            </label>
            <label>Timezone
              <select value={form.timezone} onChange={set('timezone')}>
                <option>America/Chicago</option>
                <option>America/New_York</option>
                <option>America/Denver</option>
                <option>America/Los_Angeles</option>
                <option>UTC</option>
              </select>
            </label>
            {errors.map((error) => <p key={error} role="alert">{error}</p>)}
            <div className="social-draft-actions social-wide">
              <button type="submit">Save draft</button>
              <button type="button" onClick={() => saveDraft(true)}>
                Save &amp; send for approval
              </button>
              {editingId && (
                <button
                  type="button"
                  onClick={() => { setEditingId(null); setForm(emptyForm); }}
                >
                  Cancel edit
                </button>
              )}
            </div>
          </form>

          <SocialDraftQueue
            drafts={state.drafts}
            onSubmit={(draft) => {
              const result = submitForApproval(draft);
              if (result.ok) replaceDraft(result.draft);
              else setErrors(result.errors);
            }}
            onApprove={(draft) => {
              const result = approveDraft(draft, {
                approvedBy: ownerLabel || userId || 'owner',
                approvedAt: new Date().toISOString(),
              });
              if (result.ok) {
                replaceDraft(result.draft);
                setMessage('Approved exact version. Copy it and post it yourself when ready.');
              } else setErrors(result.errors);
            }}
            onReject={(draft) => {
              const result = rejectDraft(draft);
              if (result.ok) replaceDraft(result.draft);
            }}
            onEdit={startEdit}
            onCopy={copyDraft}
            onMarkPosted={(draft) => {
              const result = markPostedManually(draft, {
                postedAt: new Date().toISOString(),
              });
              if (result.ok) {
                replaceDraft(result.draft);
                setMessage('Marked posted by you. The bot did not publish it.');
              } else setErrors(result.errors);
            }}
          />
        </div>
      )}

      {view === 'Calculator' && <SocialMediaCalculator userId={userId} />}
      {view === 'Analytics' && <SocialMediaAnalytics userId={userId} />}
    </section>
  );
}
