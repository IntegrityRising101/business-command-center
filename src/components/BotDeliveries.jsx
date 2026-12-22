import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import {
  BOT_DELIVERIES_FOLDER,
  deliveryLabel,
  groupDeliveriesByBot,
} from '../lib/botDeliveries';

// 📁 Bot Deliveries — the folder under the Owner where bots leave a
// finished assignment. Read-only: this panel only lists bot_jobs that
// are completed, approval-gate passed, and Boss-verified
// (verified_by='Boss Bot'). Queued, failed, unapproved, and unverified
// work never lands here, and Boss verification jobs are checks, not
// deliveries. Nothing here edits, deletes, publishes, or sends.
const DELIVERY_COLUMNS =
  'id,bot_name,title,status,action_type,result,approval_required,approval_status,verified_by,verified_at,created_at,completed_at';

const dateLabel = (value) => {
  if (!value) return 'Date not recorded';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? String(value)
    : d.toLocaleString('en-US', {
        timeZone: 'America/Chicago',
        dateStyle: 'medium',
        timeStyle: 'short',
      });
};

export default function BotDeliveries() {
  const [jobs, setJobs] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [openBots, setOpenBots] = useState({});
  const toggleBot = (bot) => setOpenBots((prev) => ({ ...prev, [bot]: !(prev[bot] ?? true) }));

  const load = useCallback(async () => {
    if (!supabase) return;
    setRefreshing(true);
    const { data, error } = await supabase
      .from('bot_jobs')
      .select(DELIVERY_COLUMNS)
      .eq('status', 'completed')
      .eq('verified_by', 'Boss Bot')
      .order('completed_at', { ascending: false })
      .limit(100);
    setRefreshing(false);
    if (error) {
      setLoadError(String(error.message || 'Bot deliveries could not be loaded.'));
      setJobs(null);
      return;
    }
    setLoadError('');
    setJobs(data ?? []);
  }, []);

  useEffect(() => { load(); }, [load]);

  const groups = jobs ? groupDeliveriesByBot(jobs) : [];
  const total = groups.reduce((sum, g) => sum + g.deliveries.length, 0);

  return (
    <section className="owner-office-panel" id="bot-deliveries" aria-label="Bot Deliveries folder">
      <div className="owner-office-heading">
        <div>
          <p className="bot-kicker">OWNER FOLDER · {BOT_DELIVERIES_FOLDER.toUpperCase()}</p>
          <h3>
            <button type="button" onClick={() => setPanelOpen((v) => !v)} aria-expanded={panelOpen}>
              📁 {panelOpen ? 'Close' : 'Open'} Bot Deliveries
            </button>
          </h3>
        </div>
        <span className="owner-office-status">{total} delivered</span>
      </div>
      {panelOpen && (<>
      <p>
        Where the bots leave a finished assignment for you. A delivery lands
        here only after it is completed, the approval gate has passed, and
        Boss verification passed. Unfinished, unapproved, failed, or
        unverified work never appears in this folder.
      </p>
      <button type="button" onClick={load} disabled={refreshing}>
        {refreshing ? 'Checking…' : 'Refresh deliveries'}
      </button>
      {loadError && (
        <p className="owner-office-notice" role="alert">
          Bot deliveries could not be loaded ({loadError}), so this folder may
          be hiding finished work. Re-check before assuming nothing was delivered.
        </p>
      )}
      {!loadError && jobs === null && !refreshing && (
        <p className="muted">Tap Refresh deliveries to check this folder.</p>
      )}
      {!loadError && jobs !== null && !total && (
        <p className="muted">
          📭 This folder is empty — no Boss-verified deliveries yet. When a bot
          assignment completes, passes approval, and Boss verifies it, the
          delivery will appear here. (Documents → Owner → Bot Deliveries is a
          separate file folder; bots do not write files there yet, so empty
          there is expected.)
        </p>
      )}
      {groups.map(({ bot, deliveries }) => (
        <div key={bot}>
          <h4>
            <button type="button" onClick={() => toggleBot(bot)} aria-expanded={openBots[bot] ?? true}>
              📁 {bot} — {(openBots[bot] ?? true) ? 'Close' : 'Open'} <small>· {deliveries.length} deliver{deliveries.length === 1 ? 'y' : 'ies'} · tap to {(openBots[bot] ?? true) ? 'close' : 'open'}</small>
            </button>
          </h4>
          {(openBots[bot] ?? true) && deliveries.map((job) => (
            <details className="owner-office-list-row" key={job.id}>
              <summary>
                <b>{deliveryLabel(job)}</b> <span>— Tap to open</span>
                <small>
                  Completed {dateLabel(job.completed_at)} · Boss-verified
                  {job.verified_at ? ` ${dateLabel(job.verified_at)}` : ''}
                  {job.approval_required ? ' · owner-approved' : ''}
                </small>
              </summary>
              <p>{job.result || 'No result text was recorded for this delivery.'}</p>
            </details>
          ))}
        </div>
      ))}
      </>)}
    </section>
  );
}
