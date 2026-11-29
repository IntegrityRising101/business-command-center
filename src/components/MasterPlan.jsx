and Center', category: 'Operations', note: 'Core dashboard, document center, and business operations.' },
  { name: 'Wellness & Growth App', category: 'Wellness App', note: 'Wellness tools, community, Academy, authentication, and privacy checks.' },
  { name: 'Books & Publishing', category: 'Books', note: 'Legacy Within and The Architecture Is Yours.' },
  { name: 'Integrity Rising Academy', category: 'Academy', note: 'Courses, modules, workbooks, and product listings.' },
  { name: 'Website & Storefronts', category: 'Website', note: 'WordPress, Gumroad, Stan Store, Google Site, and Fourthwall.' },
  { name: 'Marketing & Content', category: 'Marketing', note: 'Social content calendar, free creator resources, and campaigns.' },
  { name: 'Merchandise', category: 'Merch', note: 'Branded products, designs, and storefront listings.' },
];

const localDateKey = () => {
  const now = new Date();
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
};

export default function MasterPlan({ tasks = [], onOpenTasks }) {
  const today = localDateKey();
  const nextWeek = new Date();
  nextWeek.setDate(nextWeek.getDate() + 7);
  const nextWeekKey = [nextWeek.getFullYear(), String(nextWeek.getMonth() + 1).padStart(2, '0'), String(nextWeek.getDate()).padStart(2, '0')].join('-');
  const open = tasks.filter(task => task.status !== 'Done');
  const done = tasks.filter(task => task.status === 'Done');
  const inProgress = open.filter(task => task.status === 'In Progress');
  const overdue = open.filter(task => task.due_date && task.due_date < today);
  const dueSoon = open.filter(task => task.due_date && task.due_date >= today && task.due_date <= nextWeekKey);
  const approvals = open.filter(task => task.approval_required && task.approval_status !== 'approved');
  const unassigned = open.filter(task => !task.assigned_to);
  const completion = tasks.length ? Math.round(done.length / tasks.length * 100) : 0;
  const attentionItems = [
    ...overdue.map(task => ({ ...task, reason: 'Overdue', urgency: 0 })),
    ...approvals.map(task => ({ ...task, reason: 'Owner approval needed', urgency: 1 })),
    ...dueSoon.filter(task => !overdue.some(item => item.id === task.id)).map(task => ({ ...task, reason: 'Due in 7 days', urgency: 2 })),
    ...unassigned.filter(task => !overdue.some(item => item.id === task.id) && !approvals.some(item => item.id === task.id) && !dueSoon.some(item => item.id === task.id)).map(task => ({ ...task, reason: 'Unassigned', urgency: 3 })),
  ].sort((a, b) => a.urgency - b.urgency || String(a.due_date || '9999-12-31').localeCompare(String(b.due_date || '9999-12-31'))).slice(0, 6);

  const attentionCounts = [
    [overdue.length, 'Overdue'],
    [approvals.length, 'Awaiting approval'],
    [dueSoon.length, 'Due in 7 days'],
    [unassigned.length, 'Unassigned'],
  ];

  return (
    <section className="panel master-plan">
      <div className="paneltop">
        <div>
          <p className="eyebrow">OWNER OVERVIEW</p>
          <h2>Integrity Rising Master Plan</h2>
          <p className="muted">A live overview of saved work across your business projects.</p>
        </div>
        <button className="gold" onClick={() => onOpenTasks()}>Open Task Board →</button>
      </div>

      <div className="stats">
        <div><small>Overall completion</small><strong>{completion}%</strong></div>
        <div><small>Open tasks</small><strong>{open.length}</strong></div>
        <div><small>In progress</small><strong>{inProgress.length}</strong></div>
        <div><small>Completed</small><strong>{done.length}</strong></div>
      </div>

      <section className="master-plan-attention" aria-label="Work needing attention">
        <div className="master-plan-attention-head">
          <div><p className="eyebrow">NEXT ACTIONS</p><h3>What needs attention</h3></div>
          <span>{overdue.length + approvals.length + dueSoon.length + unassigned.length} flags</span>
        </div>
        <div className="master-plan-attention-counts">
          {attentionCounts.map(([count, label]) => (
            <div key={label} className={count ? 'has-items' : 'is-zero'}><strong>{count}</strong><small>{label}</small></div>
          ))}
        </div>
        {attentionItems.length ? attentionItems.map(task => (
          <button className="master-plan-attention-row" key={task.id + task.reason} onClick={() => onOpenTasks(task.category)}>
            <span>
              <b>{task.title}</b>
              <small><span className="cat-pill">{task.category || 'General'}</span> {task.reason}{task.due_date ? ' · ' + task.due_date : ''}</small>
            </span>
            <span className="row-arrow">→</span>
          </button>
        )) : <p className="muted">No overdue, approval, upcoming-deadline, or unassigned work is currently flagged.</p>}
        <button className="master-plan-attention-link" onClick={() => onOpenTasks()}>Review all tasks →</button>
      </section>

      <div className="master-plan-grid">
        {groups.map(group => {
          const items = tasks.filter(task => task.category === group.category);
          const completed = items.filter(task => task.status === 'Done').length;
          const active = items.filter(task => task.status !== 'Done');
          const highPriority = active.filter(task => task.priority === 'high').length;
          const pct = items.length ? Math.round(completed / items.length * 100) : 0;
          return (
            <article className="master-plan-card" key={group.name}>
              <div className="master-plan-card-head">
                <h3>{group.name}</h3>
                <span>{completed}/{items.length} done</span>
              </div>
              <p>{group.note}</p>
              <div className="master-plan-track" role="progressbar" aria-label={group.name + ' completion'} aria-valuemin="0" aria-valuemax="100" aria-valuenow={pct}><span style={{ width: pct + '%' }} /></div>
              <small>{pct}% complete · {active.length} open · {highPriority} high priority</small>
              <button onClick={() => onOpenTasks(group.category)}>View project tasks →</button>
            </article>
          );
        })}
      const groups = [
  { name: 'Business Command Center', category: 'Operations', note: 'Core dashboard, document center, and business operations.' },
  { name: 'Wellness & Growth App', category: 'Wellness App', note: 'Wellness tools, community, Academy, authentication, and privacy checks.' },
  { name: 'Books & Publishing', category: 'Books', note: 'Legacy Within and The Architecture Is Yours.' },
  { name: 'Integrity Rising Academy', category: 'Academy', note: 'Courses, modules, workbooks, and product listings.' },
  { name: 'Website & Storefronts', category: 'Website', note: 'WordPress, Gumroad, Stan Store, Google Site, and Fourthwall.' },
  { name: 'Marketing & Content', category: 'Marketing', note: 'Social content calendar, free creator resources, and campaigns.' },
  { name: 'Merchandise', category: 'Merch', note: 'Branded products, designs, and storefront listings.' },
];

const localDateKey = () => {
  const now = new Date();
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
};

export default function MasterPlan({ tasks = [], onOpenTasks }) {
  const today = localDateKey();
  const nextWeek = new Date();
  nextWeek.setDate(nextWeek.getDate() + 7);
  const nextWeekKey = [nextWeek.getFullYear(), String(nextWeek.getMonth() + 1).padStart(2, '0'), String(nextWeek.getDate()).padStart(2, '0')].join('-');
  const open = tasks.filter(task => task.status !== 'Done');
  const done = tasks.filter(task => task.status === 'Done');
  const inProgress = open.filter(task => task.status === 'In Progress');
  const overdue = open.filter(task => task.due_date && task.due_date < today);
  const dueSoon = open.filter(task => task.due_date && task.due_date >= today && task.due_date <= nextWeekKey);
  const approvals = open.filter(task => task.approval_required && task.approval_status !== 'approved');
  const unassigned = open.filter(task => !task.assigned_to);
  const completion = tasks.length ? Math.round(done.length / tasks.length * 100) : 0;
  const attentionItems = [
    ...overdue.map(task => ({ ...task, reason: 'Overdue', urgency: 0 })),
    ...approvals.map(task => ({ ...task, reason: 'Owner approval needed', urgency: 1 })),
    ...dueSoon.filter(task => !overdue.some(item => item.id === task.id)).map(task => ({ ...task, reason: 'Due in 7 days', urgency: 2 })),
    ...unassigned.filter(task => !overdue.some(item => item.id === task.id) && !approvals.some(item => item.id === task.id) && !dueSoon.some(item => item.id === task.id)).map(task => ({ ...task, reason: 'Unassigned', urgency: 3 })),
  ].sort((a, b) => a.urgency - b.urgency || String(a.due_date || '9999-12-31').localeCompare(String(b.due_date || '9999-12-31'))).slice(0, 6);

  const attentionCounts = [
    [overdue.length, 'Overdue'],
    [approvals.length, 'Awaiting approval'],
    [dueSoon.length, 'Due in 7 days'],
    [unassigned.length, 'Unassigned'],
  ];

  return (
    <section className="panel master-plan">
      <div className="paneltop">
        <div>
          <p className="eyebrow">OWNER OVERVIEW</p>
          <h2>Integrity Rising Master Plan</h2>
          <p className="muted">A live overview of saved work across your business projects.</p>
        </div>
        <button className="gold" onClick={() => onOpenTasks()}>Open Task Board →</button>
      </div>

      <div className="stats">
        <div><small>Overall completion</small><strong>{completion}%</strong></div>
        <div><small>Open tasks</small><strong>{open.length}</strong></div>
        <div><small>In progress</small><strong>{inProgress.length}</strong></div>
        <div><small>Completed</small><strong>{done.length}</strong></div>
      </div>

      <section className="master-plan-attention" aria-label="Work needing attention">
        <div className="master-plan-attention-head">
          <div><p className="eyebrow">NEXT ACTIONS</p><h3>What needs attention</h3></div>
          <span>{overdue.length + approvals.length + dueSoon.length + unassigned.length} flags</span>
        </div>
        <div className="master-plan-attention-counts">
          {attentionCounts.map(([count, label]) => (
            <div key={label} className={count ? 'has-items' : 'is-zero'}><strong>{count}</strong><small>{label}</small></div>
          ))}
        </div>
        {attentionItems.length ? attentionItems.map(task => (
          <button className="master-plan-attention-row" key={task.id + task.reason} onClick={() => onOpenTasks(task.category)}>
            <span>
              <b>{task.title}</b>
              <small><span className="cat-pill">{task.category || 'General'}</span> {task.reason}{task.due_date ? ' · ' + task.due_date : ''}</small>
            </span>
            <span className="row-arrow">→</span>
          </button>
        )) : <p className="muted">No overdue, approval, upcoming-deadline, or unassigned work is currently flagged.</p>}
        <button className="master-plan-attention-link" onClick={() => onOpenTasks()}>Review all tasks →</button>
      </section>

      <div className="master-plan-grid">
        {groups.map(group => {
          const items = tasks.filter(task => task.category === group.category);
          const completed = items.filter(task => task.status === 'Done').length;
          const active = items.filter(task => task.status !== 'Done');
          const highPriority = active.filter(task => task.priority === 'high').length;
          const pct = items.length ? Math.round(completed / items.length * 100) : 0;
          return (
            <article className="master-plan-card" key={group.name}>
              </div>
      <div className="master-plan-links">
        <a href="https://github.com/IntegrityRising101/business-command-center/blob/main/docs/MASTER_TASK_LIST.md" target="_blank" rel="noreferrer">Full Master Business Task List ↗</a>
        <a href="https://github.com/IntegrityRising101/business-command-center/blob/main/docs/PROJECT_PROGRESS.md" target="_blank" rel="noreferrer">Detailed Project Progress ↗</a>
      </div>
      <p className="muted master-plan-note">All counts reflect task records currently saved in your signed-in workspace. Owner Office remains the place for Secretary reports and detailed owner oversight.</p>
    </section>
  );
}
