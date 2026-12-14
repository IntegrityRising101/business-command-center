# Archived migration snapshots (December 2026) — DO NOT RE-APPLY

These 12 SQL files were moved out of `supabase/migrations/` on 2026-12-13.
They are kept for history only. **Do not re-apply them, do not paste them into
the SQL Editor, and do not move them back into `supabase/migrations/`.**

## Why they were archived

The live Business Command Center database and this repo had two different
migration histories for the same database:

- **Live database:** 27 applied migrations, all with full 14-digit timestamps
  (`20261128175513` → `20261210183459`), mostly applied through the Supabase
  dashboard/MCP with descriptive names.
- **This repo:** these 12 files, none of whose version numbers match any live
  version. Several describe the same changes already applied live under
  different names/timestamps. The first six use short date-only prefixes, with
  duplicate version prefixes (`20261121` ×2, `20261124` ×2).

When Supabase's GitHub integration tried to apply the repo migrations to the
live (main) database, it saw 12 "new" migrations whose objects largely already
existed, with duplicate/short version IDs that also sort before the live
history. That divergence is the `MIGRATIONS_FAILED` status. The live database
itself is not necessarily broken — its history simply did not match the repo.
Some of these snapshots are also older than the live definitions, so
re-applying them could overwrite newer live functions and policies.

The live migration history is the source of truth. See `supabase/README.md`
for the going-forward migration rule.

## Mapping: archived file → likely live equivalent

| Archived file | Likely live equivalent | Notes |
|---|---|---|
| `20261121_private_document_storage.sql` | Partially `20261128175513 restore_private_document_update_policy` | Bucket/policies already existed live before Nov 28. Re-applying would overwrite live policy definitions. |
| `20261121_task_due_dates.sql` | No same-name live migration | `tasks.due_date` almost certainly added live before the recorded history begins. |
| `20261124_phase2_task_assignment.sql` | `20261128175559 enforce_owner_approval_for_tasks`, `20261128175635 use_invoker_rights_for_task_approval`, `20261129220517 atomic_bot_task_assignment` | Comments/flags may not match later live semantics. |
| `20261124_task_completion_history.sql` | No same-name live migration | `tasks.completed_at` likely added live pre-history. |
| `20261125_bot_chat_team_memory.sql` | **No live migration mentions bot chat/memory tables** | **Unverified / possibly missing.** Pending Christina's read-only checks for `bot_conversations`, `bot_messages`, `bot_memories`. Do not apply as-is; if genuinely missing and still wanted, write one fresh timestamped migration with only the reviewed pieces. |
| `20261128_daily_log_entry_types.sql` | `20261128212301 daily_log_entry_types` | Exact name match, later live timestamp. Re-applying would replace the check constraint. |
| `20261201090000_task_steps.sql` | `20261201141158 add_task_steps_dependencies_and_audit` | Same day, live ~5h later. Re-applying could regress live functions/triggers/policies. |
| `20261201143000_restrict_task_step_audit_function.sql` | `20261201141217 restrict_task_step_audit_function` | Live 18 min earlier. |
| `20261201150000_preserve_task_step_audit_history.sql` | `20261201141324 preserve_task_step_audit_history` | Live 47 min earlier. |
| `20261204040000_bot_execution_emergency_stop.sql` | `20261204080333 bot_execution_emergency_stop` | Same day, live ~4h later; claim/assignment functions also touched by Nov 29–30 and Dec 7 live migrations. **Highest regression risk if re-applied:** create-or-replace would overwrite newer live function definitions with this older snapshot. |
| `20261207110000_bot_job_execution_audit.sql` | Dec 7 live series `20261207055951`…`20261207060634` and `20261210183459 strengthen_execution_audit_integrity` | `bot_job_audit` shape unverified live. Re-applying risks replacing newer audit logic. |
| `20261208110000_reconcile_bot_job_execution_audit.sql` | No live equivalent by name; possibly superseded by `20261210183459 strengthen_execution_audit_integrity` | **Unverified / possibly not fully in live DB.** Pending Christina's read-only checks of `bot_job_audit` columns and audit functions. Do not apply as-is. |

## Still unverified (pending read-only checks)

- `20261125_bot_chat_team_memory.sql` — whether `bot_conversations`,
  `bot_messages`, and `bot_memories` exist in the live database.
- `20261208110000_reconcile_bot_job_execution_audit.sql` — the live shape of
  `bot_job_audit` (legacy snapshot columns vs lifecycle columns) and which
  audit functions exist.

Until those checks are done, treat both as unknown — neither applied nor
safely applicable in their archived form.
