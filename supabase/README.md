# Supabase — Business Command Center

## Migration rule (going forward)

1. **Repo file first.** Every database change starts as a migration file in
   `supabase/migrations/` with a full, unique 14-digit timestamp prefix
   (e.g. `20261213180000_descriptive_name.sql`), committed to this repo
   *before* it is applied.
2. **Apply via CLI/integration only.** Migrations are applied with the
   Supabase CLI or the GitHub integration from the committed files.
3. **No dashboard-only migrations.** Do not apply schema changes through the
   Supabase dashboard/SQL Editor without a matching repo migration file.
   Dashboard-only changes are how the live and repo histories diverged in
   November–December 2026 (see `migrations-archive-2026-12/README.md`).
   The one recorded exception is the manual `rls_auto_enable` revoke of
   2026-12-13, which is recorded in
   `migrations/20261213180000_record_rls_auto_enable_revoke.sql`.
4. **Live history is the source of truth.** The applied migration history in
   the live database (`supabase_migrations.schema_migrations`) is authoritative.
   If repo files and live history disagree, stop and reconcile deliberately —
   never force-apply repo files to "catch up."
5. **Archived files must not be re-applied.** Everything in
   `supabase/migrations-archive-2026-12/` is a superseded snapshot kept for
   history only. Do not move it back into `supabase/migrations/`, paste it into
   the SQL Editor, or rename it to a live version.
6. **Never** delete live migration history rows to make histories "match,"
   and never reset the live database to repo state.
