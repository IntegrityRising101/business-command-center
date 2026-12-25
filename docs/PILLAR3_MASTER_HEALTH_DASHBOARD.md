# Pillar 3 — Cross-Project Master Health Dashboard

A read-only **Health** tab that puts every project area side by side, so the
owner can see at a glance which areas are healthy, which need watching, and
where work is stuck — without opening each area one at a time.

## What it shows

- **Overall health** for the whole command center, with the reasons behind it.
- **Summary cards**: open tasks (with done/total and completion %), overdue
  (and how many are high-priority), blocked, waiting on owner approval,
  unassigned, undated, and project-area count with the latest log date.
- **Health by project area**: one table row per task category — open, done,
  completion %, overdue, high-priority, blocked, approval-pending,
  unassigned, undated, the health flag, and why it got that flag. Worst
  health sorts first.
- **Bottlenecks**: the cross-project "where is work stuck" list, worst first.
- **Recent completions**: the five most recently completed tasks.
- **Budget**: an honest note that no budget data is connected (see below).

## Read-only by design

This dashboard never edits, assigns, deletes, publishes, or spends. Its only
buttons navigate to the existing **Tasks** and **Owner Office** tabs, where
the owner approves and acts. Owner Office and Boss Briefing keep their own
panels; this view adds the cross-project comparison they do not provide.

## No invented money data

Tasks carry `category`, `status`, `priority`, `due_date`, `assigned_to`, and
approval fields (`approval_required`, `approval_status`) — no money or
budget fields. The dashboard therefore says **"No budget data connected"**
instead of showing made-up figures. If budget fields are ever added to tasks
(or a finance source is connected), `buildMasterHealth` is the one place to
aggregate them.

## Health rules (plain and explainable)

Every flag carries its reasons; the rules in `src/lib/masterHealth.js` are:

- **At risk** — an overdue high-priority task, 3+ overdue, 2+ blocked, or
  3+ tasks waiting on owner approval.
- **Watch** — any overdue, blocked, approval-pending, or unassigned open
  task, or 3+ undated open tasks.
- **OK** — none of the above (including all-done or no tasks yet).

Definitions match the rest of the app: done = Done/Completed/Complete,
blocked = Blocked/Waiting/On hold, approval-pending = approval required and
still pending. A missing or invalid due date counts as **undated**, never
overdue, so a bad date cannot look like a missed deadline. Tasks with no
category group under **Uncategorized**.

Bottlenecks surface anything overdue, blocked, approval-pending, or
unassigned, plus undated or high-priority pile-ups of 3+ in one area.

## Files

- `src/lib/masterHealth.js` — pure aggregation over tasks + logs. `today` is
  injectable (`{ today: 'YYYY-MM-DD' }` or a `Date`) for deterministic tests.
- `src/components/MasterHealthDashboard.jsx` — accessible rendering
  (headed section, captioned table with scoped headers, `type="button"`
  navigation buttons only when handlers are provided, health shown as text,
  never color alone).
- `src/test/masterHealth.test.js` — unit tests for the aggregation.
- `src/App.jsx` — minimal wiring: one import, a **Health** tab after
  **Master Plan**, and one render line passing `tasks`/`logs` plus navigation
  callbacks.

## Testing note

The Sonar workflow's coverage run currently covers only the
documentFolders / DocumentCenter / botDeliveriesPanel / botDeliveries tests,
so `masterHealth.test.js` may not count toward Sonar coverage until that
workflow list is updated (a separate, owner-approved change — this PR does
not edit workflows). The tests still run under the normal `npm test`
(vitest) suite.

## Merge-order note

This PR and the Pillar 2 PR both touch `src/App.jsx` (import + tab list +
render line). Whichever merges second should expect a small, mechanical
conflict in those three spots; resolve by keeping both imports, both tabs,
and both render lines.
