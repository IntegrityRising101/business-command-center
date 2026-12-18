// Canonical list of selectable assistant workspaces. These are not independent background agents.
export const BOT_REGISTRY = [
  { name: 'Boss Bot', role: 'Team manager', mode: 'gemini_chat', canExecute: false },
  { name: 'Tasky', role: 'Task coordinator', mode: 'workspace_review', canExecute: false },
  { name: 'Deadline Bot', role: 'Deadline watcher', mode: 'workspace_review', canExecute: false },
  { name: 'Doc Bot', role: 'Document organizer', mode: 'workspace_review', canExecute: false },
  { name: 'Scout', role: 'Opportunity researcher', mode: 'workspace_review', canExecute: false },
  { name: 'Brainy', role: 'Business analyst', mode: 'workspace_review', canExecute: false },
  { name: 'Maily', role: 'Outreach assistant', mode: 'draft_only', canExecute: false },
  { name: 'Cheer Bot', role: 'Celebration captain', mode: 'workspace_review', canExecute: false },
  { name: 'Program Manager Bot', role: 'Software project manager', mode: 'workspace_review', canExecute: false },
  { name: 'Build Secretary', role: 'Executive build secretary', mode: 'workspace_review', canExecute: false },
  { name: 'Secretary Bot', role: 'Verified reporting secretary', mode: 'workspace_review', canExecute: false },
  { name: 'Security & Policy Monitor', role: 'Read-only security and policy coordinator', mode: 'workspace_review', canExecute: false },
];
export const BOT_NAMES = BOT_REGISTRY.map((bot) => bot.name);
export const isRegisteredBot = (name) => BOT_NAMES.includes(name);
export const isExecutionAllowed = (controlReady, executionStopped) => Boolean(controlReady && !executionStopped);
