-- Preserve owner access to task-step audit history after a parent task is deleted.
-- Existing orphaned audit rows cannot be safely attributed; they remain user_id NULL.
begin;

alter table public.task_steps
  add column if not exists user_id uuid;

update public.task_steps s
   set user_id = t.user_id
  from public.tasks t
 where t.id = s.task_id
   and s.user_id is null;

alter table public.task_steps
  alter column user_id set not null;

create or replace function public.set_task_step_user_id()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
begin
  select t.user_id
    into v_user_id
    from public.tasks t
   where t.id = new.task_id;

  if v_user_id is null then
    raise exception 'A task step must belong to an existing owned task.'
      using errcode = '23503';
  end if;

  new.user_id := v_user_id;
  return new;
end;
$$;

revoke all on function public.set_task_step_user_id() from public, anon, authenticated;

drop trigger if exists task_steps_set_user_id on public.task_steps;
create trigger task_steps_set_user_id
  before insert or update of task_id, user_id
  on public.task_steps
  for each row
  execute function public.set_task_step_user_id();

alter table public.task_step_activity
  add column if not exists user_id uuid;

update public.task_step_activity a
   set user_id = t.user_id
  from public.tasks t
 where t.id = a.task_id
   and a.user_id is null;

create index if not exists task_step_activity_owner_created_idx
  on public.task_step_activity (user_id, created_at desc)
  where user_id is not null;

drop policy if exists "Users can view activity for their own task steps"
  on public.task_step_activity;
create policy "Users can view activity for their own task steps"
  on public.task_step_activity
  for select to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.log_task_step_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_task_id uuid;
  target_step_id uuid;
  target_user_id uuid;
  event_action text;
  previous_values jsonb;
  current_values jsonb;
begin
  if tg_op = 'DELETE' then
    target_task_id := old.task_id;
    target_step_id := old.id;
    target_user_id := old.user_id;
    event_action := 'deleted';
    previous_values := to_jsonb(old);
  elsif tg_op = 'INSERT' then
    target_task_id := new.task_id;
    target_step_id := new.id;
    target_user_id := new.user_id;
    event_action := 'created';
    current_values := to_jsonb(new);
  else
    target_task_id := new.task_id;
    target_step_id := new.id;
    target_user_id := new.user_id;
    event_action := 'updated';
    previous_values := to_jsonb(old);
    current_values := to_jsonb(new);
  end if;

  insert into public.task_step_activity
    (task_id, step_id, user_id, actor_id, action, old_values, new_values)
  values
    (target_task_id, target_step_id, target_user_id, auth.uid(),
     event_action, previous_values, current_values);

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function public.log_task_step_activity() from public, anon, authenticated;

commit;
