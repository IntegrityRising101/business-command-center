# Migration baseline reconciliation — 2026-12-25

## Why this exists

Supabase refused migration pushes with "Remote migration versions not found
in local migrations directory": the live ledger
(`supabase_migrations.schema_migrations`) and `supabase/migrations/` in this
repo disagreed. Christina pasted the live ledger on 2026-12-25. Compared
against `main` that day:

- **28 remote-only versions** (20261128175513–20261216102951): recorded
  applied live, no repo file. This change adds one comment-only baseline
  stub per version, named `<version>_<ledger name>.sql`.
- **18 local-only files** (20261213180000–20261220190000): in the repo, not
  in the live ledger (most were applied by pasting SQL in the SQL Editor,
  which does not record a ledger row).
- **0 exact version overlaps** between the two lists.

The stubs are comment-only on purpose: those versions are already recorded
applied, so the CLI/GitHub integration will not execute them live. They make
the repo match the ledger; they do **not** reconstruct the original schema
changes, so a fresh-database replay from repo files alone is still not
possible for the pre-2026-12-13 schema.

## Do not merge this alone and expect pushes to work

Merging these stubs removes the "remote versions not found" error, but the
next `db push`/integration run would then try to apply the 18 local-only
files. Most are already live, so re-applying them can fail or duplicate
work. Before merging, each local-only file needs a verified disposition and,
where it is already live, a ledger repair (`migration repair --status
applied`) approved by Christina naming the versions. Known exceptions:

- `20261220010000_social_account_registry.sql` is **not** applied live
  (owner approval for its exact SQL is still pending) — do not mark it
  applied; it should apply for real when approved.
- `20261215180000_fix_enqueue_deadline_scan_current_date.sql` duplicates the
  fix recorded live as `20261216102951` under a different version — verify
  content equivalence before deciding its disposition.
- `20261213180000_record_rls_auto_enable_revoke.sql` and
  `20261216213000_record_bot_worker_service_role_grants.sql` are idempotent
  record files, but still need a deliberate disposition.

Also not covered by either list: manual SQL run after 2026-12-20 (for
example the 2026-12-22 companies/`company_id` Slice 1b/1c work and the
table-grants revoke) has neither a repo migration file nor a ledger row.
Record migrations for those before relying on repo replay.

## Remote-only versions stubbed by this change (28)

| Version | Ledger name |
|---|---|
| `20261128175513` | `restore_private_document_update_policy` |
| `20261128175534` | `add_private_business_activity_audit` |
| `20261128175559` | `enforce_owner_approval_for_tasks` |
| `20261128175635` | `use_invoker_rights_for_task_approval` |
| `20261128212301` | `daily_log_entry_types` |
| `20261129141648` | `create_private_bot_job_center` |
| `20261129142542` | `grant_authenticated_owner_access_to_bot_jobs` |
| `20261129220515` | `bot_execution_controls` |
| `20261129220517` | `atomic_bot_task_assignment` |
| `20261130090958` | `add_private_workbooks_and_bot_action_log` |
| `20261130095348` | `create_workbook_drafts` |
| `20261130095351` | `restrict_workbook_draft_updates_to_status` |
| `20261130193645` | `queue_owner_approved_bot_task_execution` |
| `20261201141158` | `add_task_steps_dependencies_and_audit` |
| `20261201141217` | `restrict_task_step_audit_function` |
| `20261201141324` | `preserve_task_step_audit_history` |
| `20261204080333` | `bot_execution_emergency_stop` |
| `20261207055951` | `create_bot_proposal_approval_audit_foundation` |
| `20261207060022` | `tighten_proposal_privileges_and_audit_submissions` |
| `20261207060044` | `secure_owner_proposal_decision_and_audit` |
| `20261207060207` | `connect_approved_proposals_to_assignment_jobs` |
| `20261207060238` | `add_authenticated_bot_proposal_submission_rpc` |
| `20261207060300` | `reduce_proposal_submission_function_privileges` |
| `20261207060351` | `sync_proposal_status_and_audit_from_job_result` |
| `20261207060634` | `correct_system_result_audit_and_expired_rejection` |
| `20261210010504` | `revoke_api_execute_on_rls_auto_enable` |
| `20261210183459` | `strengthen_execution_audit_integrity` |
| `20261216102951` | `fix_enqueue_deadline_scan_current_date` |

## Local-only files on main, 2026-12-25 (18) — disposition still needed

| File |
|---|
| `20261213180000_record_rls_auto_enable_revoke.sql` |
| `20261215130000_bot_execution_engine_deadline_scan.sql` |
| `20261215180000_fix_enqueue_deadline_scan_current_date.sql` |
| `20261216213000_record_bot_worker_service_role_grants.sql` |
| `20261217040000_tasky_execute_task.sql` |
| `20261218170000_brainy_analysis_scan.sql` |
| `20261218190000_secretary_daily_report.sql` |
| `20261218200000_pm_delivery_scan.sql` |
| `20261218210000_build_records_scan.sql` |
| `20261218220000_security_board_scan.sql` |
| `20261218230000_cheer_wins_verify.sql` |
| `20261218240000_doc_metadata_scan.sql` |
| `20261218250000_maily_draft.sql` |
| `20261218260000_scout_research_queue_scan.sql` |
| `20261219230000_daily_bot_schedule.sql` |
| `20261220010000_social_account_registry.sql` |
| `20261220140000_scout_web_research.sql` |
| `20261220190000_approval_gated_task_edits.sql` |

## Rules that still apply

See `supabase/README.md`: repo file first, apply via CLI/integration only,
no dashboard-only migrations, never delete live ledger rows to force a
match, never reset the live database to repo state.
