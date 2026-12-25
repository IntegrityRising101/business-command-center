-- Additional task-planning fields. Existing tasks remain intact.
alter table public.tasks
  add column if not exists start_date date,
  add column if not exists expected_outcome text;

comment on column public.tasks.start_date is 'Optional planned start date for the task.';
comment on column public.tasks.expected_outcome is 'Owner-defined outcome or definition of done for the task.';

-- Add Blocked to the parent task workflow without changing existing task rows.
alter table public.tasks drop constraint if exists tasks_status_check;
alter table public.tasks add constraint tasks_status_check
  check (status in ('Planned', 'In Progress', 'Blocked', 'Done'));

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

alter table public.task_steps
  add column if not exists depends_on_step_id uuid
  references public.task_steps(id) on delete set null;

create index if not exists task_steps_dependency_idx
  on public.task_steps (depends_on_step_id)
  where depends_on_step_id is not null;

-- Dependencies must point to another step in the same task, must not form a
-- cycle, and must be complete before the dependent step can be completed.
create or replace function public.validate_task_step_dependency()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  dependency_task_id uuid;
  dependency_status text;
  creates_cycle boolean;
begin
  if new.depends_on_step_id is null then
    return new;
  end if;

  if new.depends_on_step_id = new.id then
    raise exception 'A task step cannot depend on itself.'
      using errcode = '23514';
  end if;

  select s.task_id, s.status
    into dependency_task_id, dependency_status
  from public.task_steps s
  where s.id = new.depends_on_step_id;

  if dependency_task_id is null or dependency_task_id <> new.task_id then
    raise exception 'A step dependency must belong to the same parent task.'
      using errcode = '23514';
  end if;

  if new.status = 'Done' and dependency_status <> 'Done' then
    raise exception 'Complete the prerequisite step before completing this step.'
      using errcode = '23514';
  end if;

  with recursive dependency_chain(id, depends_on_step_id) as (
    select s.id, s.depends_on_step_id
    from public.task_steps s
    where s.id = new.depends_on_step_id
    union all
    select s.id, s.depends_on_step_id
    from public.task_steps s
    join dependency_chain chain on s.id = chain.depends_on_step_id
    where chain.depends_on_step_id is not null
  )
  select exists(select 1 from dependency_chain where id = new.id)
    into creates_cycle;

  if creates_cycle then
    raise exception 'Task step dependencies cannot contain a cycle.'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

drop trigger if exists task_steps_validate_dependency on public.task_steps;
create trigger task_steps_validate_dependency
  before insert or update of task_id, status, depends_on_step_id
  on public.task_steps
  for each row
  execute function public.validate_task_step_dependency();

create or replace function public.prevent_reopening_completed_prerequisite()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'Done'
     and new.status <> 'Done'
     and exists (
       select 1
       from public.task_steps dependent
       where dependent.depends_on_step_id = old.id
         and dependent.status = 'Done'
     ) then
    raise exception 'A prerequisite cannot be reopened while a dependent step is Done.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists task_steps_prevent_reopen_prerequisite on public.task_steps;
create trigger task_steps_prevent_reopen_prerequisite
  before update of status on public.task_steps
  for each row
  execute function public.prevent_reopening_completed_prerequisite();

create index if not exists task_steps_task_order_idx
  on public.task_steps (task_id, sort_order, created_at);

alter table public.task_steps enable row level security;
grant select, insert, update, delete on public.task_steps to authenticated;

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
  before insert or update of status on public.tasks
  for each row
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

-- Immutable activity history for task-step changes.
create table if not exists public.task_step_activity (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null, -- Historical identifier; deliberately no cascading FK.
  step_id uuid,
  actor_id uuid,
  action text not null check (action in ('created', 'updated', 'deleted')),
  old_values jsonb,
  new_values jsonb,
  created_at timestamptz not null default now()
);
create index if not exists task_step_activity_task_created_idx
  on public.task_step_activity (task_id, created_at desc);
alter table public.task_step_activity enable row level security;
grant select on public.task_step_activity to authenticated;
drop policy if exists "Users can view activity for their own task steps" on public.task_step_activity;
create policy "Users can view activity for their own task steps"
  on public.task_step_activity for select to authenticated
  using (exists (
    select 1 from public.tasks t
    where t.id = task_step_activity.task_id
      and t.user_id = (select auth.uid())
  ));

create or replace function public.log_task_step_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_task_id uuid;
  target_step_id uuid;
  event_action text;
  previous_values jsonb;
  current_values jsonb;
begin
  if tg_op = 'DELETE' then
    target_task_id := old.task_id;
    target_step_id := old.id;
    event_action := 'deleted';
    previous_values := to_jsonb(old);
  elsif tg_op = 'INSERT' then
    target_task_id := new.task_id;
    target_step_id := new.id;
    event_action := 'created';
    current_values := to_jsonb(new);
  else
    target_task_id := new.task_id;
    target_step_id := new.id;
    event_action := 'updated';
    previous_values := to_jsonb(old);
    current_values := to_jsonb(new);
  end if;
  insert into public.task_step_activity
    (task_id, step_id, actor_id, action, old_values, new_values)
  values
    (target_task_id, target_step_id, auth.uid(), event_action, previous_values, current_values);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
drop trigger if exists task_steps_activity_audit on public.task_steps;
create trigger task_steps_activity_audit
  after insert or update or delete on public.task_steps
  for each row execute function public.log_task_step_activity();
