-- Enforce Safe Mode at the database write boundary, not only at the
-- approval endpoint. This protects both queued-job claims and already-claimed
-- task-assignment completions, including calls that bypass the Edge Function.
begin;

create or replace function public.guard_bot_execution_safe_mode()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_safe_mode boolean;
begin
  if tg_table_name = 'bot_jobs' then
    if new.job_kind is distinct from 'action'
       or new.status is distinct from 'working'
       or old.status is not distinct from 'working' then
      return new;
    end if;
  elsif tg_table_name = 'tasks' then
    if new.assigned_to is not distinct from old.assigned_to
       or not exists (
         select 1 from public.bot_jobs j
          where j.task_id = old.id
            and j.user_id = old.user_id
            and j.job_kind = 'action'
            and j.status = 'working'
            and j.claim_token is not null
       ) then
      return new;
    end if;
  else
    raise exception 'Unsupported Safe Mode guard target';
  end if;

  -- FOR SHARE serializes execution with the owner Safe Mode toggle. If the
  -- toggle wins first, this write is rejected. If execution wins first, the
  -- toggle waits until that atomic transaction commits.
  select c.global_safe_mode into v_safe_mode
    from public.bridge_config c
   where c.singleton = true
   for share;

  if not found or v_safe_mode is distinct from false then
    raise exception 'Global Safe Mode is enabled; bot execution is blocked';
  end if;

  return new;
end;
$$;

revoke all on function public.guard_bot_execution_safe_mode() from public, anon, authenticated;

drop trigger if exists trg_bot_jobs_safe_mode_claim on public.bot_jobs;
create trigger trg_bot_jobs_safe_mode_claim
before update on public.bot_jobs
for each row execute function public.guard_bot_execution_safe_mode();

drop trigger if exists trg_tasks_safe_mode_bot_assignment on public.tasks;
create trigger trg_tasks_safe_mode_bot_assignment
before update of assigned_to on public.tasks
for each row execute function public.guard_bot_execution_safe_mode();

comment on function public.guard_bot_execution_safe_mode() is
  'Fail-closed database guard: blocks action-job claims and in-flight bot task assignment writes while global Safe Mode is enabled.';

commit;
