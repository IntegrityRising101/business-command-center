-- Record live manual grants run by Christina on 2026-12-16 during the
-- Deadline Bot proof. The bot-worker Edge Function runs as service_role;
-- it needs SELECT on tasks (deadline scan) and bot_jobs (Boss verification
-- reads the parent job). Both grants are already live; this migration
-- records them so repo history matches the live database. Idempotent.

grant select on public.tasks to service_role;
grant select on public.bot_jobs to service_role;
