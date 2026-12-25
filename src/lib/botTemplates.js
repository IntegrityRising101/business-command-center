// Core bot templates for any company — slice 1 of "BCC for any company".
//
// Christina's plan (Dec. 21, 2026): every company gets the same safe core
// team, then picks industry-pack bots, and can make custom bots. This file
// is the core catalog ONLY: plain data + pure helpers. It enables nothing,
// writes nothing, and grants no access.
//
// Safety rules that never change, for every company:
// - No bot may publish, spend money, change security settings, or deploy
//   without that company's owner approval.
// - Boss verifies finished work; Emergency Stop works per company.
// - A template instance starts disabled/draft and must pass one harmless
//   proof task, Boss-verified, before it joins a company's team.
// - A second company must not be invited into the same Supabase project
//   until company separation (companies/memberships + company_id RLS) is
//   built and proven with cross-company denial tests. Templates do not
//   provide isolation.
//
// Each template maps to a bot already proven in BOT_REGISTRY, so its
// actionTypes are a subset of that bot's allowlisted actions. Renaming a
// bot for a company changes displayName only; registryBotName and limits
// cannot be widened by a template instance.

import { getBot } from './botRegistry.js';

export const CORE_TEMPLATE_SAFETY_RULES = Object.freeze([
  'No publishing, spending, security changes, or deploying without owner approval.',
  'Boss verifies finished work before it counts as done.',
  'Emergency Stop blocks the bot immediately.',
  'Starts disabled; one harmless Boss-verified proof task before joining the team.',
  'May look only at its own company data once company separation is proven.',
]);

const template = (t) => Object.freeze({
  ...t,
  mayLookAt: Object.freeze([...t.mayLookAt]),
  actionTypes: Object.freeze([...t.actionTypes]),
  limits: Object.freeze([...t.limits]),
});

export const CORE_BOT_TEMPLATES = Object.freeze([
  template({
    id: 'boss',
    displayName: 'Boss',
    registryBotName: 'Boss Bot',
    job: 'Oversees the team, assigns work, and verifies finished work before it counts as done.',
    mayLookAt: ['bot job log', 'task board summary'],
    actionTypes: [], // verifier actions are per-bot boss_verify_*; never assigned as work
    defaultSchedule: 'On every finished bot job',
    limits: ['Verifies by fresh re-read; never bypasses owner approval.', 'Cannot verify its own work into Bot Deliveries.'],
  }),
  template({
    id: 'tasky',
    displayName: 'Tasky',
    registryBotName: 'Tasky',
    job: 'Works approved tasks and deadlines; moves status only by step state.',
    mayLookAt: ['tasks assigned to exactly "Tasky"', 'task steps'],
    actionTypes: ['tasky_execute_task', 'task_edit_apply'],
    defaultSchedule: 'Owner-enqueued, one task at a time',
    limits: ['Approval gate rechecked at execution.', 'Applies a task edit only after owner approves that exact proposal; never deletes or clears a field.'],
  }),
  template({
    id: 'secretary',
    displayName: 'Secretary',
    registryBotName: 'Secretary Bot',
    job: 'Daily report for the owner: schedule, due and overdue work, and what needs attention.',
    mayLookAt: ['task board', 'bot job log'],
    actionTypes: ['secretary_daily_report'],
    defaultSchedule: 'Daily, company timezone',
    limits: ['Report in job output only; never sends or publishes.', 'Never writes daily logs directly.'],
  }),
  template({
    id: 'doc',
    displayName: 'Doc',
    registryBotName: 'Doc Bot',
    job: 'Keeps documents organized and reports what needs filing; deliveries land in the owner Bot Deliveries folder.',
    mayLookAt: ['document metadata (names, sizes, folders)', 'one owner-named text file at a time'],
    actionTypes: ['doc_metadata_scan', 'doc_read_file', 'doc_move_file'],
    defaultSchedule: 'Daily metadata scan, company timezone; read/move owner-approved only',
    limits: ['Reads one owner-named text file at a time, size/excerpt capped.', 'Moves only after owner approves that exact source to destination; same filename, never overwrite, rename, delete, share, or publish.', 'Folder map is per company, adjusted to that company.'],
  }),
  template({
    id: 'security-monitor',
    displayName: 'Security Monitor',
    registryBotName: 'Security & Policy Monitor',
    job: 'Watches the board and job log for risky or unapproved activity and reports it.',
    mayLookAt: ['task board', 'bot job log', 'Emergency Stop state'],
    actionTypes: ['security_board_scan'],
    defaultSchedule: 'Daily, company timezone',
    limits: ['Read-only scan; never changes security settings.', 'Never inspects live RLS, storage, or auth directly.'],
  }),
  template({
    id: 'maily',
    displayName: 'Maily',
    registryBotName: 'Maily',
    job: 'Drafts email and owner communications for approval.',
    mayLookAt: ['the one approved task it was assigned'],
    actionTypes: ['maily_draft'],
    defaultSchedule: 'Owner-enqueued per task',
    limits: ['Draft only, pending owner approval; cannot send.', 'No recipient is contacted without exact-text owner approval.'],
  }),
  template({
    id: 'scout',
    displayName: 'Scout',
    registryBotName: 'Scout',
    job: 'Research with cited sources for owner-approved research tasks.',
    mayLookAt: ['research task title and category', 'public web via approved search provider'],
    actionTypes: ['scout_research_queue_scan', 'scout_web_research'],
    defaultSchedule: 'Queue scan daily; web research owner-approved per task',
    limits: ['Capped searches per task/day/month; cited snippets only.', 'Nothing published; off-list domains flagged for owner review.'],
  }),
  template({
    id: 'cheer',
    displayName: 'Cheer',
    registryBotName: 'Cheer Bot',
    job: 'Notices wins and encourages the team.',
    mayLookAt: ['completed tasks', 'Wall of Wins'],
    actionTypes: ['cheer_wins_verify'],
    defaultSchedule: 'Daily, company timezone',
    limits: ['Never posts or publishes.', 'Encouragement stays inside the Command Center.'],
  }),
]);

export const CORE_TEMPLATE_IDS = Object.freeze(CORE_BOT_TEMPLATES.map((t) => t.id));

export const getCoreBotTemplate = (id) =>
  CORE_BOT_TEMPLATES.find((t) => t.id === id) ?? null;

// Build draft per-company instances from templates. Everything starts
// disabled and unproven; enabling is a later, separately approved slice
// (per-company on/off + proof task). Unknown ids and duplicate ids are
// rejected, not silently dropped. A rename changes displayName only —
// registryBotName, actionTypes, and limits always come from the template.
export function instantiateCoreBotTemplates(companyId, selections) {
  const company = typeof companyId === 'string' ? companyId.trim() : '';
  if (!company) throw new Error('companyId is required');
  const picks = selections ?? CORE_TEMPLATE_IDS.map((id) => ({ id }));
  if (!Array.isArray(picks) || picks.length === 0) {
    throw new Error('select at least one core bot template');
  }
  const seen = new Set();
  return picks.map((pick) => {
    const id = typeof pick === 'string' ? pick : pick?.id;
    const base = getCoreBotTemplate(id);
    if (!base) throw new Error(`unknown core bot template: ${id}`);
    if (seen.has(id)) throw new Error(`duplicate core bot template: ${id}`);
    seen.add(id);
    const rename = typeof pick === 'object' && typeof pick.displayName === 'string'
      ? pick.displayName.trim().slice(0, 60)
      : '';
    return {
      companyId: company,
      templateId: base.id,
      displayName: rename || base.displayName,
      registryBotName: base.registryBotName,
      job: base.job,
      mayLookAt: [...base.mayLookAt],
      actionTypes: [...base.actionTypes],
      schedule: base.defaultSchedule,
      limits: [...base.limits],
      safetyRules: [...CORE_TEMPLATE_SAFETY_RULES],
      enabled: false,
      status: 'draft',
      proof: { required: true, bossVerified: false },
      ownerApprovalRequired: true,
    };
  });
}

// Guard: every template must map to a proven registry bot, and may claim
// only action types that bot is already allowlisted for. Boss claims none
// (its boss_verify_* actions are checks, not assignable work).
export function validateCoreBotTemplates(templates = CORE_BOT_TEMPLATES) {
  const problems = [];
  const ids = new Set();
  for (const t of templates) {
    if (ids.has(t.id)) problems.push(`duplicate template id: ${t.id}`);
    ids.add(t.id);
    const bot = getBot(t.registryBotName);
    if (!bot) {
      problems.push(`${t.id}: registry bot not found: ${t.registryBotName}`);
      continue;
    }
    for (const action of t.actionTypes) {
      if (!bot.actionTypes.includes(action)) {
        problems.push(`${t.id}: action ${action} not allowlisted for ${t.registryBotName}`);
      }
    }
  }
  return problems;
}
