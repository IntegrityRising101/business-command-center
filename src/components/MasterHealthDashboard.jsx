import { useMemo } from 'react';
import { buildMasterHealth } from '../lib/masterHealth';

// Pillar 3 — cross-project master health dashboard.
//
// Read-only by design: this panel only aggregates the tasks and logs the app
// already loaded, across every project area at once. It never edits,
// assigns, deletes, publishes, or spends. The only buttons navigate to the
// existing Tasks / Owner Office tabs, where the owner approves and acts.
// Owner Office and Boss Briefing keep their own panels; this view is the
// side-by-side comparison they do not provide.

const HEALTH_LABELS = {
  ok: 'OK',
  watch: 'Watch',
  'at-risk': 'At risk',
};

function SummaryCard({ label, value, detail }) {
  return (
    <li className="panel" style={{ listStyle: 'none', margin: 0 }}>
      <small>{label}</small>
      <strong style={{ display: 'block', fontSize: '1.6rem' }}>{value}</strong>
      {detail ? <span className="muted">{detail}</span> : null}
    </li>
  );
}

export default function MasterHealthDashboard({
  tasks = [],
  logs = [],
  today,
  onOpenTasks,
  onOpenOwnerOffice,
}) {
  const health = useMemo(
    () => buildMasterHealth(tasks, logs, { today }),
    [tasks, logs, today],
  );
  const { totals, projects, bottlenecks, recentCompletions, budget } = health;

  return (
    <section className="panel" aria-labelledby="master-health-heading">
      <h2 id="master-health-heading">Master Health Dashboard</h2>
      <p className="muted">
        Every project area side by side, as of {health.generatedForDate}. This
        view is read-only — nothing here edits, assigns, or approves work.
        Act on what you see from Tasks or Owner Office.
      </p>
      <p>
        Overall health:{' '}
        <strong>{HEALTH_LABELS[totals.health]}</strong>
        {' — '}
        {totals.reasons.join('; ')}.
      </p>

      {(onOpenTasks || onOpenOwnerOffice) && (
        <p>
          {onOpenTasks && (
            <button type="button" className="gold" onClick={onOpenTasks}>
              Open Tasks
            </button>
          )}{' '}
          {onOpenOwnerOffice && (
            <button type="button" onClick={onOpenOwnerOffice}>
              Open Owner Office
            </button>
          )}
        </p>
      )}

      <ul
        aria-label="Cross-project totals"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: '0.75rem',
          padding: 0,
          margin: '1rem 0',
        }}
      >
        <SummaryCard
          label="Open tasks"
          value={totals.open}
          detail={`${totals.done} done of ${totals.total} (${totals.completionPercent}% complete)`}
        />
        <SummaryCard
          label="Overdue"
          value={totals.overdue}
          detail={totals.overdueHigh ? `${totals.overdueHigh} high-priority` : 'None high-priority'}
        />
        <SummaryCard label="Blocked" value={totals.blocked} detail="Waiting or on hold" />
        <SummaryCard
          label="Waiting on approval"
          value={totals.approvalPending}
          detail="Owner approval pending"
        />
        <SummaryCard label="Unassigned" value={totals.unassigned} detail="Open, no assignee" />
        <SummaryCard label="Undated" value={totals.undated} detail="Open, no due date" />
        <SummaryCard
          label="Project areas"
          value={totals.projectCount}
          detail={totals.latestLogDate ? `Latest log ${totals.latestLogDate}` : 'No logs yet'}
        />
      </ul>

      <h3>Health by project area</h3>
      {projects.length === 0 ? (
        <p className="muted">No tasks yet, so there is no project health to compare.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table>
            <caption className="muted">
              Open, done, overdue, and stuck-work counts for each project area,
              worst health first.
            </caption>
            <thead>
              <tr>
                <th scope="col">Project area</th>
                <th scope="col">Health</th>
                <th scope="col">Open</th>
                <th scope="col">Done</th>
                <th scope="col">Complete</th>
                <th scope="col">Overdue</th>
                <th scope="col">High priority</th>
                <th scope="col">Blocked</th>
                <th scope="col">Approval pending</th>
                <th scope="col">Unassigned</th>
                <th scope="col">Undated</th>
                <th scope="col">Why</th>
              </tr>
            </thead>
            <tbody>
              {projects.map((project) => (
                <tr key={project.category}>
                  <th scope="row">{project.category}</th>
                  <td>{HEALTH_LABELS[project.health]}</td>
                  <td>{project.open}</td>
                  <td>{project.done}</td>
                  <td>{project.completionPercent}%</td>
                  <td>{project.overdue}</td>
                  <td>{project.high}</td>
                  <td>{project.blocked}</td>
                  <td>{project.approvalPending}</td>
                  <td>{project.unassigned}</td>
                  <td>{project.undated}</td>
                  <td>{project.reasons.join('; ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3>Bottlenecks</h3>
      {bottlenecks.length === 0 ? (
        <p className="muted">No bottlenecks right now — nothing overdue, blocked, unassigned, or waiting on approval.</p>
      ) : (
        <ul>
          {bottlenecks.map((entry) => (
            <li key={`${entry.category}-${entry.type}`}>
              <strong>{HEALTH_LABELS[entry.severity]}:</strong> {entry.message}
            </li>
          ))}
        </ul>
      )}

      <h3>Recent completions</h3>
      {recentCompletions.length === 0 ? (
        <p className="muted">No completed tasks yet.</p>
      ) : (
        <ul>
          {recentCompletions.map((task, index) => (
            <li key={task.id ?? `${task.title}-${index}`}>
              {task.title} <span className="muted">({task.category}{task.completedAt ? `, ${task.completedAt}` : ''})</span>
            </li>
          ))}
        </ul>
      )}

      <h3>Budget</h3>
      <p className="muted">{budget.note}</p>
    </section>
  );
}
