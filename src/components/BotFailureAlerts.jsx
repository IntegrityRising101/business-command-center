import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { deriveBotAlerts } from '../lib/botAlerts';

// Owner-visible Boss failure alerts. Read-only: this panel only reads saved
// bot_jobs rows. It never sends email/SMS/push, never retries a job, and
// never changes a record. Alerts clear when a later run of the same bot +
// action succeeds (see src/lib/botAlerts.js).
const JOB_COLUMNS =
  'id,bot_name,title,status,job_kind,action_type,result,error,failure_code,output_payload,parent_job_id,verified_by,attempt_count,max_attempts,created_at,updated_at,completed_at';

export default function BotFailureAlerts({ userId, executionStopped = false }) {
  const [jobs, setJobs] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!userId) return;
    setRefreshing(true);
    try {
      const { data, error } = await supabase
        .from('bot_jobs')
        .select(JOB_COLUMNS)
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) throw error;
      setJobs(data || []);
      setLoadError('');
    } catch (error) {
      setLoadError(String(error?.message || 'Bot job history could not be loaded.'));
    } finally {
      setRefreshing(false);
    }
  }, [userId]);

  useEffect(() => {
    load();
  }, [load]);

  if (!userId) return null;

  const alerts = jobs ? deriveBotAlerts(jobs, { executionStopped }) : [];

  return (
    <section
      className="bot-failure-alerts"
      role={alerts.length || loadError ? 'alert' : undefined}
      aria-label="Boss failure alerts"
      style={{
        border: `2px solid ${alerts.length || loadError ? '#b3261e' : '#2e7d6b'}`,
        borderRadius: 14,
        padding: 16,
        margin: '16px 0',
        background: alerts.length || loadError ? '#fdf0ef' : '#eef7f3',
        color: '#183b3b',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <p className="bot-kicker" style={{ margin: '0 0 4px' }}>BOSS FAILURE ALERTS</p>
          <h3 style={{ margin: 0 }}>
            {loadError
              ? '⚠️ Bot failure status unknown'
              : alerts.length
                ? `⚠️ ${alerts.length} bot failure${alerts.length === 1 ? '' : 's'} need${alerts.length === 1 ? 's' : ''} your review`
                : '✅ No failed or unverified bot jobs'}
          </h3>
        </div>
        <button type="button" onClick={load} disabled={refreshing}>
          {refreshing ? 'Checking…' : 'Re-check bot jobs'}
        </button>
      </div>

      {loadError && (
        <p style={{ margin: '8px 0 0' }}>
          Recent bot jobs could not be loaded ({loadError}), so a failed Boss verification could be
          hidden. Next step: re-check, and do not assume the morning bot run passed until this loads.
        </p>
      )}

      {!loadError && jobs === null && <p style={{ margin: '8px 0 0' }}>Checking recent bot jobs…</p>}

      {!loadError && jobs !== null && alerts.length === 0 && (
        <p style={{ margin: '8px 0 0' }}>
          The last {jobs.length} saved bot job{jobs.length === 1 ? '' : 's'} show no failure, dead-letter,
          stuck job, or failed Boss verification. This panel is in-app only — nothing is emailed or texted.
        </p>
      )}

      {alerts.length > 0 && (
        <ul style={{ margin: '12px 0 0', paddingLeft: 20 }}>
          {alerts.map((alert) => (
            <li key={alert.id} style={{ marginBottom: 12 }}>
              <strong>{alert.headline}</strong>{' '}
              <small>
                {alert.actionType} · {new Date(alert.at).toLocaleString()}
                {alert.title ? ` · ${alert.title}` : ''}
              </small>
              <div>{alert.detail}</div>
              <div>
                <strong>Next step:</strong> {alert.nextStep}
              </div>
            </li>
          ))}
        </ul>
      )}

      {executionStopped && alerts.length > 0 && (
        <small style={{ display: 'block', marginTop: 8 }}>
          Emergency Stop is active: failures above still need review, and no bot job will retry until you
          resume execution below.
        </small>
      )}
    </section>
  );
}
