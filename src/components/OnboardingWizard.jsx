import { useMemo, useState } from 'react';
import {
  BOT_TEMPLATES,
  COMPANY_NEEDS,
  COMPANY_TYPES,
  MFA_POLICIES,
  ONBOARDING_STEPS,
  SECURITY_BASELINE,
  TEAM_ROLES,
  buildFolderMap,
  buildOnboardingSummary,
  createOnboardingDraft,
  onboardingProgress,
  validateStep,
} from '../lib/onboardingWizard';

// Pillar 2 onboarding wizard: accessible multi-step PREVIEW.
// Local state only -- no fetch, no Supabase, nothing created or saved.
// Real setup stays gated on the two-company denial proof + owner approval.
export default function OnboardingWizard() {
  const [draft, setDraft] = useState(() => createOnboardingDraft());
  const [stepIndex, setStepIndex] = useState(0);
  const [showErrors, setShowErrors] = useState(false);
  const [newMemberEmail, setNewMemberEmail] = useState('');
  const [newMemberRole, setNewMemberRole] = useState('member');

  const step = ONBOARDING_STEPS[stepIndex];
  const progress = useMemo(() => onboardingProgress(draft), [draft]);
  const stepResult = useMemo(() => validateStep(step.id, draft), [step.id, draft]);
  const folders = useMemo(() => buildFolderMap(draft), [draft]);
  const summary = useMemo(() => buildOnboardingSummary(draft), [draft]);

  const update = (patch) => setDraft((current) => ({ ...current, ...patch }));
  const toggleListValue = (key, value) => {
    const list = Array.isArray(draft[key]) ? draft[key] : [];
    update({ [key]: list.includes(value) ? list.filter((item) => item !== value) : [...list, value] });
  };

  const goToStep = (index) => {
    setStepIndex(Math.min(Math.max(index, 0), ONBOARDING_STEPS.length - 1));
    setShowErrors(false);
  };
  const goNext = () => {
    if (!stepResult.valid && step.id !== 'review') {
      setShowErrors(true);
      return;
    }
    goToStep(stepIndex + 1);
  };

  const addTeamMember = () => {
    const email = newMemberEmail.trim();
    if (!email) return;
    update({ team: [...draft.team, { email, role: newMemberRole }] });
    setNewMemberEmail('');
    setNewMemberRole('member');
  };
  const removeTeamMember = (email) => update({ team: draft.team.filter((member) => member.email !== email) });

  return (
    <section className="panel" aria-labelledby="onboarding-wizard-title">
      <div className="paneltop">
        <div>
          <h2 id="onboarding-wizard-title">Onboarding Wizard</h2>
          <p className="muted">
            Plug-and-play compliance &amp; onboarding for a new company, shaped to that company.
          </p>
        </div>
      </div>

      <p role="status" className="email-notice">
        <strong>Preview — nothing is created or saved.</strong>{' '}
        This wizard only builds a draft summary in this tab. Real setup stays draft/preview until the
        two-company denial proof passes and the owner approves the exact setup. The owner/manager
        approves everything; no bot deletes without permission; nothing publishes, spends, or changes
        security without owner approval.
      </p>

      <div
        role="progressbar"
        aria-label="Onboarding draft progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress.percent}
      >
        <p className="muted">
          Draft progress: {progress.completedCount} of {progress.totalSteps} steps complete ({progress.percent}%)
        </p>
      </div>

      <nav aria-label="Onboarding steps">
        <ol>
          {ONBOARDING_STEPS.map((item, index) => (
            <li key={item.id}>
              <button
                type="button"
                aria-current={index === stepIndex ? 'step' : undefined}
                className={index === stepIndex ? 'active' : ''}
                onClick={() => goToStep(index)}
              >
                {index + 1}. {item.label}
                {progress.completedStepIds.includes(item.id) ? ' ✓' : ''}
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <h3>{step.label}</h3>
      <p className="muted">{step.description}</p>

      {showErrors && !stepResult.valid && (
        <div role="alert">
          <p><strong>Before continuing:</strong></p>
          <ul>
            {stepResult.errors.map((error) => <li key={error}>{error}</li>)}
          </ul>
        </div>
      )}

      {step.id === 'admin-account' && (
        <div>
          <p>
            The first owner/admin signs in with a <strong>code sent to email</strong>. No phone or
            passkey is assumed. Never type a password or sign-in code into this wizard or into chat —
            codes go only on the sign-in screen.
          </p>
          <label htmlFor="onboarding-admin-name">Admin name</label>
          <input
            id="onboarding-admin-name"
            type="text"
            autoComplete="name"
            value={draft.adminName}
            onChange={(event) => update({ adminName: event.target.value })}
          />
          <label htmlFor="onboarding-admin-email">Admin email (for email-code sign-in)</label>
          <input
            id="onboarding-admin-email"
            type="email"
            autoComplete="email"
            value={draft.adminEmail}
            onChange={(event) => update({ adminEmail: event.target.value })}
          />
        </div>
      )}

      {step.id === 'company-profile' && (
        <div>
          <label htmlFor="onboarding-company-name">Company name</label>
          <input
            id="onboarding-company-name"
            type="text"
            autoComplete="organization"
            value={draft.companyName}
            onChange={(event) => update({ companyName: event.target.value })}
          />
          <label htmlFor="onboarding-company-type">Company type</label>
          <select
            id="onboarding-company-type"
            value={draft.companyType}
            onChange={(event) => update({ companyType: event.target.value })}
          >
            {COMPANY_TYPES.map((type) => (
              <option key={type.id} value={type.id}>{type.label}</option>
            ))}
          </select>
          <label htmlFor="onboarding-company-description">What does this company do? (optional)</label>
          <textarea
            id="onboarding-company-description"
            value={draft.companyDescription}
            onChange={(event) => update({ companyDescription: event.target.value })}
          />
          <fieldset>
            <legend>What does this company need?</legend>
            {COMPANY_NEEDS.map((need) => (
              <label key={need.id} htmlFor={`onboarding-need-${need.id}`}>
                <input
                  id={`onboarding-need-${need.id}`}
                  type="checkbox"
                  checked={draft.needs.includes(need.id)}
                  onChange={() => toggleListValue('needs', need.id)}
                />{' '}
                {need.label}
              </label>
            ))}
          </fieldset>
        </div>
      )}

      {step.id === 'team-roles' && (
        <div>
          <ul>
            {TEAM_ROLES.map((role) => (
              <li key={role.id}><strong>{role.label}:</strong> {role.description}</li>
            ))}
          </ul>
          <label htmlFor="onboarding-member-email">Team member email</label>
          <input
            id="onboarding-member-email"
            type="email"
            value={newMemberEmail}
            onChange={(event) => setNewMemberEmail(event.target.value)}
          />
          <label htmlFor="onboarding-member-role">Role</label>
          <select
            id="onboarding-member-role"
            value={newMemberRole}
            onChange={(event) => setNewMemberRole(event.target.value)}
          >
            {TEAM_ROLES.map((role) => (
              <option key={role.id} value={role.id}>{role.label}</option>
            ))}
          </select>
          <button type="button" onClick={addTeamMember}>Add to draft team</button>
          {draft.team.length > 0 && (
            <ul aria-label="Draft team">
              {draft.team.map((member) => (
                <li key={member.email}>
                  {member.email} — {member.role}{' '}
                  <button type="button" onClick={() => removeTeamMember(member.email)}>
                    Remove {member.email} from draft
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="muted">Draft only: nobody is invited or emailed from this preview.</p>
        </div>
      )}

      {step.id === 'mfa-policy' && (
        <fieldset>
          <legend>Sign-in security policy (email code is always the base route)</legend>
          {MFA_POLICIES.map((policy) => (
            <label key={policy.id} htmlFor={`onboarding-mfa-${policy.id}`}>
              <input
                id={`onboarding-mfa-${policy.id}`}
                type="radio"
                name="onboarding-mfa-policy"
                value={policy.id}
                checked={draft.mfaPolicy === policy.id}
                onChange={() => update({ mfaPolicy: policy.id })}
              />{' '}
              <strong>{policy.label}</strong> — {policy.description}
            </label>
          ))}
          <p className="muted">
            No option requires a phone or a passkey, and no SMS-only policy is offered.
          </p>
        </fieldset>
      )}

      {step.id === 'folders' && (
        <div>
          <p>
            These folders belong to <strong>{draft.companyName.trim() || 'this company'}</strong> alone,
            built from its type and needs. Integrity Rising&apos;s folders are Christina&apos;s and are
            never copied to another company.
          </p>
          <ul aria-label="Draft folder map">
            {folders.map((folder) => (
              <li key={folder.path}>
                <strong>{folder.path}</strong> — {folder.purpose}
              </li>
            ))}
          </ul>
          <p className="muted">Preview only: no folders are created.</p>
        </div>
      )}

      {step.id === 'bot-templates' && (
        <fieldset>
          <legend>Bot templates to include in the draft (all start disabled/draft)</legend>
          {BOT_TEMPLATES.map((bot) => (
            <label key={bot.id} htmlFor={`onboarding-bot-${bot.id}`}>
              <input
                id={`onboarding-bot-${bot.id}`}
                type="checkbox"
                checked={draft.selectedBotTemplateIds.includes(bot.id)}
                onChange={() => toggleListValue('selectedBotTemplateIds', bot.id)}
              />{' '}
              <strong>{bot.label}</strong> — {bot.role} Starts disabled/draft; activation needs owner
              approval. No bot publishes, spends, changes security, or deletes without permission.
            </label>
          ))}
        </fieldset>
      )}

      {step.id === 'security-baseline' && (
        <fieldset>
          <legend>Security baseline — acknowledge each item</legend>
          {SECURITY_BASELINE.map((item) => (
            <label key={item.id} htmlFor={`onboarding-baseline-${item.id}`}>
              <input
                id={`onboarding-baseline-${item.id}`}
                type="checkbox"
                checked={draft.acknowledgedBaselineIds.includes(item.id)}
                onChange={() => toggleListValue('acknowledgedBaselineIds', item.id)}
              />{' '}
              <strong>{item.label}</strong> — {item.description}
            </label>
          ))}
        </fieldset>
      )}

      {step.id === 'review' && (
        <div>
          <p role="status">
            <strong>Approval gate:</strong> {summary.approvalGate}
          </p>
          {!summary.readyForOwnerReview && (
            <div role="alert">
              <p><strong>Still incomplete:</strong></p>
              <ul>
                {stepResult.errors.map((error) => <li key={error}>{error}</li>)}
              </ul>
            </div>
          )}
          <dl>
            <dt>Status</dt>
            <dd>{summary.status} (creates nothing, saved nowhere)</dd>
            <dt>Admin</dt>
            <dd>{summary.admin.name || '—'} ({summary.admin.email || 'no email yet'}), sign-in: email code</dd>
            <dt>Company</dt>
            <dd>{summary.company.name || '—'} ({summary.company.type})</dd>
            <dt>Team</dt>
            <dd>
              {summary.team.length === 0
                ? 'No team members in the draft yet'
                : summary.team.map((member) => `${member.email} (${member.role})`).join(', ')}
            </dd>
            <dt>MFA policy</dt>
            <dd>{summary.mfaPolicy}</dd>
            <dt>Folders</dt>
            <dd>{summary.folders.map((folder) => folder.path).join('; ')}</dd>
            <dt>Bot templates</dt>
            <dd>
              {summary.botTemplates.length === 0
                ? 'None selected'
                : summary.botTemplates.map((bot) => `${bot.label} (${bot.status})`).join(', ')}
            </dd>
            <dt>Folder rule</dt>
            <dd>{summary.folderRule}</dd>
          </dl>
          <p className="muted">
            There is deliberately no “Create company” button in this preview. Going live is a separate,
            owner-approved step after the two-company denial proof passes.
          </p>
        </div>
      )}

      <div>
        <button type="button" onClick={() => goToStep(stepIndex - 1)} disabled={stepIndex === 0}>
          Back
        </button>{' '}
        {stepIndex < ONBOARDING_STEPS.length - 1 && (
          <button type="button" className="gold" onClick={goNext}>
            Next: {ONBOARDING_STEPS[stepIndex + 1].label}
          </button>
        )}
      </div>
    </section>
  );
}
