-- Additional task-planning fields. Existing tasks remain intact.
alter table public.tasks
  add column if not exists start_date date,
  add column if not exists expected_outcome text;

comment on column public.tasks.start_date is 'Optional planned start date for the task.';
comment on column public.tasks.expected_outcome is 'Owner-defined outcome or definition of done for the task.';

-- Structured task steps for the Business Command Center.
-- Existing task rows remain unchanged; steps are stored separately and cascade
-- only when their parent task is intentionally deleted.

create table if not exists public.task_steps (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  title text not null check (length(btrim(title)) > 0),
  status text not null default 'Planned'
    check (status in ('Planned', 'In Progress', 'Done')),
  sort_order integer not null default 0,
  due_date date,
  assigned_to text,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.task_steps drop constraint if exists task_steps_status_check;
alter table public.task_steps add constraint task_steps_status_check
  check (status in ('Planned', 'In Progress', 'Blocked', 'Done'));

create index if not exists task_steps_task_order_idx
  on public.task_steps (task_id, sort_order, created_at);

alter table public.task_steps enable row level security;

drop policy if exists "Users can view steps for their own tasks" on public.task_steps;
create policy "Users can view steps for their own tasks"
  on public.task_steps for select to authenticated
  using (
    exists (
      select 1 from public.tasks t
      where t.id = task_steps.task_id
        and t.user_id = (select auth.uid())
    )
  );

drop policy if exists "Users can add steps to their own tasks" on public.task_steps;
create policy "Users can add steps to their own tasks"
  on public.task_steps for insert to authenticated
  with check (
    exists (
      select 1 from public.tasks t
      where t.id = task_steps.task_id
        and t.user_id = (select auth.uid())
    )
  );

drop policy if exists "Users can update steps for their own tasks" on public.task_steps;
create policy "Users can update steps for their own tasks"
  on public.task_steps for update to authenticated
  using (
    exists (
      select 1 from public.tasks t
      where t.id = task_steps.task_id
        and t.user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.tasks t
      where t.id = task_steps.task_id
        and t.user_id = (select auth.uid())
    )
  );

drop policy if exists "Users can delete steps for their own tasks" on public.task_steps;
create policy "Users can delete steps for their own tasks"
  on public.task_steps for delete to authenticated
  using (
    exists (
      select 1 from public.tasks t
      where t.id = task_steps.task_id
        and t.user_id = (select auth.uid())
    )
  );

create or replace function public.prevent_task_completion_with_open_steps()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if lower(coalesce(new.status, '')) in ('done', 'completed', 'complete')
     and exists (
       select 1
       from public.task_steps s
       where s.task_id = new.id
         and s.status <> 'Done'
     ) then
    raise exception 'Complete all task steps before marking this task Done.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists tasks_prevent_completion_with_open_steps on public.tasks;
create trigger tasks_prevent_completion_with_open_steps
  before update of status on public.tasks
  for each row
  when (new.status is distinct from old.status)
  execute function public.prevent_task_completion_with_open_steps();

-- Do not allow incomplete steps to be attached to a task already marked Done.
create or replace function public.prevent_open_step_for_completed_task()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status <> 'Done'
     and exists (
       select 1
       from public.tasks t
       where t.id = new.task_id
         and lower(coalesce(t.status, '')) in ('done', 'completed', 'complete')
     ) then
    raise exception 'A completed task cannot receive an incomplete step.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists task_steps_prevent_open_step_on_done_task on public.task_steps;
create trigger task_steps_prevent_open_step_on_done_task
  before insert or update of status, task_id on public.task_steps
  for each row
  execute function public.prevent_open_step_for_completed_task();
