-- Record of an already-applied manual security fix (issue #147).
--
-- On 2026-12-13 Christina manually ran these revoke statements in the
-- Business Command Center Supabase project and verified the result:
--   select proname, proacl from pg_proc where proname = 'rls_auto_enable';
--   -- rls_auto_enable | {postgres=X/postgres,service_role=X/postgres}
-- i.e. anon/authenticated/public EXECUTE is removed, while the function
-- remains available internally to postgres/service_role so the auto-RLS
-- event trigger behavior is preserved.
--
-- This file exists so repo history reflects reality. The statements are
-- idempotent (revoking an already-revoked privilege is a no-op), so applying
-- this migration through the normal CLI/integration flow is safe.
revoke execute on function public.rls_auto_enable() from public;
revoke execute on function public.rls_auto_enable() from anon;
revoke execute on function public.rls_auto_enable() from authenticated;
