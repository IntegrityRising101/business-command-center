// Canonical Bot Team registry — rebuilt fresh from current main (replaces
// PR #167, whose base predated Brainy→Scout and marked every bot
// non-executing).
//
// Reality as of 2026-12-18: all eleven specialist bots execute through the
// bot_worker Edge Function (allowlist of 26 action types in
// supabase/functions/bot-worker/handler.ts) and Boss Bot verifies each
// result (verified_by='Boss Bot') before it counts as proven.
//
// Executing does NOT mean autonomous: every job is owner-enqueued or
// owner-approved, Emergency Stop blocks enqueue/claim/complete, and no bot
// may publish, spend, change security settings, or deploy without owner
// approval. Hard limits per bot are recorded in `limits`.
export const BOT_REGISTRY = [
  {
    name: 'Boss Bot',
    role: 'Team manager and verifier',
    mode: 'verifier',
    canExecute: true,
    actionTypes: [
      'boss_verify_deadline_scan',
      'boss_verify_tasky_task',
      'boss_verify_brainy_scan',
      'boss_verify_secretary_report',
      'boss_verify_pm_scan',
      'boss_verify_build_scan',
      'boss_verify_security_scan',
      'boss_verify_cheer_wins',
      'boss_verify_doc_scan',
      'boss_verify_doc_read',
      'boss_verify_doc_move',
      'boss_verify_maily_draft',
      'boss_verify_scout_scan',
      'boss_verify_scout_research',
      'boss_verify_task_edit',
    ],
    limits: 'Verifies evidence by fresh re-read; stamps verified_by only on exact match. Does not bypass owner approval.',
  },
  {
    name: 'Tasky',
    role: 'Task executor',
    mode: 'executing',
    canExecute: true,
    actionTypes: ['tasky_execute_task', 'task_edit_apply'],
    limits: 'Only tasks assigned to exactly "Tasky" passing the owner-approval gate; status moves by step state. Applies a task edit ONLY after Christina approves that exact proposal; never deletes or clears a field.',
  },
  {
    name: 'Deadline Bot',
    role: 'Deadline watcher',
    mode: 'read_only_scan',
    canExecute: true,
    actionTypes: ['deadline_scan'],
    limits: 'Read-only deadline evidence; never reschedules tasks.',
  },
  {
    name: 'Brainy',
    role: 'Business analyst',
    mode: 'read_only_scan',
    canExecute: true,
    actionTypes: ['brainy_analysis_scan'],
    limits: 'Read-only analysis and recommendations; never changes tasks.',
  },
  {
    name: 'Secretary Bot',
    role: 'Verified reporting secretary',
    mode: 'read_only_scan',
    canExecute: true,
    actionTypes: ['secretary_daily_report'],
    limits: 'Report in job output only; never writes daily_logs, never sends or publishes.',
  },
  {
    name: 'Program Manager Bot',
    role: 'Software project manager',
    mode: 'read_only_scan',
    canExecute: true,
    actionTypes: ['pm_delivery_scan'],
    limits: 'Read-only delivery lanes/risk report; never reassigns or reschedules.',
  },
  {
    name: 'Build Secretary',
    role: 'Executive build secretary',
    mode: 'read_only_scan',
    canExecute: true,
    actionTypes: ['build_records_scan'],
    limits: 'Read-only build-records scan; no GitHub access; never merges or deploys.',
  },
  {
    name: 'Security & Policy Monitor',
    role: 'Read-only security and policy coordinator',
    mode: 'read_only_scan',
    canExecute: true,
    actionTypes: ['security_board_scan'],
    limits: 'Board/job-log scan only; never inspects live RLS/storage/auth or changes security settings.',
  },
  {
    name: 'Cheer Bot',
    role: 'Celebration captain',
    mode: 'read_only_scan',
    canExecute: true,
    actionTypes: ['cheer_wins_verify'],
    limits: 'Verifies Done-vs-wins; never posts or publishes (posted:false enforced).',
  },
  {
    name: 'Doc Bot',
    role: 'Document organizer',
    mode: 'approval_gated',
    canExecute: true,
    actionTypes: ['doc_metadata_scan', 'doc_read_file', 'doc_move_file'],
    limits: 'Metadata scan daily; reads one owner-named text file at a time (size/excerpt capped); moves only after owner approves that exact source to destination, same filename, never overwrite, rename, delete, share, or publish.',
  },
  {
    name: 'Maily',
    role: 'Outreach assistant',
    mode: 'draft_only',
    canExecute: true,
    actionTypes: ['maily_draft'],
    limits: 'Draft only, pending owner approval; cannot send (sent:false enforced).',
  },
  {
    name: 'Scout',
    role: 'Opportunity researcher',
    mode: 'read_only_scan',
    canExecute: true,
    actionTypes: ['scout_research_queue_scan', 'scout_web_research'],
    limits: 'Queue report, plus owner-approved Tavily research only: max 3 basic searches/task, 2 tasks/day, 800 credits/month, cited snippets stored, off-list domains flagged, nothing published.',
  },
];

export const BOT_NAMES = BOT_REGISTRY.map((bot) => bot.name);

export const isRegisteredBot = (name) => BOT_NAMES.includes(name);

export const getBot = (name) => BOT_REGISTRY.find((bot) => bot.name === name) ?? null;

// Every allowlisted worker action type, exactly once. Must stay in sync
// with ALLOWED_ACTION_TYPES in supabase/functions/bot-worker/handler.ts
// (26 types: 13 specialist actions + 13 Boss verify actions).
export const REGISTERED_ACTION_TYPES = BOT_REGISTRY.flatMap((bot) => bot.actionTypes);

// Fail-closed Emergency Stop gate (kept from PR #167): execution is
// allowed only when the server control state has been verified AND the
// stop is off. Unknown/unavailable status blocks, never allows.
export const isExecutionAllowed = (controlReady, executionStopped) =>
  Boolean(controlReady && !executionStopped);
