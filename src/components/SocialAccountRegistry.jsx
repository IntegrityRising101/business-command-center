import { useState } from 'react';
import { SOCIAL_PLATFORMS, normalizeSocialAccount, validateSocialAccount } from '../lib/socialAccounts';

// Phase 1 registry UI: companies add their social accounts so the Social
// Media Bot knows where it may DRAFT for. No password/token fields exist
// here by design — real connections come later through official OAuth,
// handled server-side. Nothing publishes from this screen.
export default function SocialAccountRegistry({ accounts = [], onAdd }) {
  const [form, setForm] = useState({ company_name: '', platform: 'Facebook', handle: '', profile_url: '', account_type: 'page' });
  const [errors, setErrors] = useState([]);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  function submit(e) {
    e.preventDefault();
    const { ok, errors: errs } = validateSocialAccount(form);
    setErrors(errs);
    if (!ok) return;
    onAdd?.(normalizeSocialAccount(form));
    setForm({ ...form, handle: '', profile_url: '' });
  }

  return (
    <section aria-label="Social media accounts">
      <h2>Social Media Accounts</h2>
      <p>
        Add each company account the Social Media Bot may draft for.
        Draft-only: the owner approves exact text per account before anything
        is posted. Never enter a password or token here — connections happen
        later through each platform's official sign-in.
      </p>
      <form onSubmit={submit}>
        <label>Company name <input value={form.company_name} onChange={set('company_name')} required /></label>
        <label>Platform
          <select value={form.platform} onChange={set('platform')}>
            {SOCIAL_PLATFORMS.map((p) => <option key={p}>{p}</option>)}
          </select>
        </label>
        <label>Handle <input value={form.handle} onChange={set('handle')} placeholder="@yourpage" /></label>
        <label>Public profile URL <input value={form.profile_url} onChange={set('profile_url')} placeholder="https://…" /></label>
        <label>Account type
          <select value={form.account_type} onChange={set('account_type')}>
            {['page', 'profile', 'organization', 'channel', 'group'].map((t) => <option key={t}>{t}</option>)}
          </select>
        </label>
        {errors.map((err) => <p key={err} role="alert">{err}</p>)}
        <button type="submit">Add account (draft-only)</button>
      </form>
      <ul>
        {accounts.map((a, i) => (
          <li key={a.id || i}>
            <strong>{a.company_name}</strong> — {a.platform} {a.handle ? `@${a.handle}` : ''}{' '}
            · {a.connection_status || 'not_connected'} · draft-only · owner approval required
          </li>
        ))}
      </ul>
    </section>
  );
}
