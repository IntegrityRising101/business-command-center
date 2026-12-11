-- Extend the owner-scoped Emergency Stop to every bot job, including
-- report/workspace jobs and saved drafts. Existing enforcement covered action
-- jobs, but non-action jobs could still be inserted while the stop was active.
--
-- Stop/resume and job lifecycle transitions share the same per-owner advisory
-- lock. A successful stop therefore waits for an already-running transition,
-- and no new job or execution transition can pass after stop returns.

create or replace function public.enforce_bot_execution_stop()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_stopped boolean;
  v_requires_execution boolean;
begin
  if tg_op = 'INSERT' then
    v_requires_execution := true;
  elsif tg_op = 'UPDATE' then
    v_requires_execution :=
      (new.status is distinct from old.status
        and new.status in ('queued','retry_wait','working','completed'))
      or new.job_kind is distinct from old.job_kind;
  else
    v_requires_execution := false;
  end if;

  if v_requires_execution then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(new.user_id::text, 0)
    );

    select c.is_stopped
      into v_stopped
      from public.bot_execution_control c
      where c.user_id = new.user_id;

    if coalesce(v_stopped, false) then
      raise exception
        'Bot execution is stopped for this owner. Resume execution from the owner control panel.';
    end if;
  end if;

  return new;
end;
$function$;

revoke all on function public.enforce_bot_execution_stop()
  from public, anon, authenticated;

drop trigger if exists bot_jobs_enforce_execution_stop on public.bot_jobs;

create trigger bot_jobs_enforce_execution_stop
before insert or update of status, job_kind
on public.bot_jobs
for each row
execute function public.enforce_bot_execution_stop();
