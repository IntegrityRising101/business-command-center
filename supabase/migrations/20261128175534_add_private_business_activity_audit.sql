-- Provenance: recovered verbatim from the applied production migration ledger.
-- Original migration version: 20261128175534

create table if not exists public.activity_audit (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  entity_type text not null check (entity_type in ('task','daily_log')),
  entity_id uuid not null,
  action text not null check (action in ('INSERT','UPDATE','DELETE')),
  changed_fields text[] not null default '{}',
  created_at timestamptz not null default now()
);
alter table public.activity_audit enable row level security;
drop policy if exists "Users can view their own activity audit" on public.activity_audit;
create policy "Users can view their own activity audit"
on public.activity_audit for select to authenticated
using ((select auth.uid()) = user_id);
revoke insert, update, delete on public.activity_audit from anon, authenticated;
grant select on public.activity_audit to authenticated;

create or replace function public.log_business_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_entity_id uuid;
  v_action text;
  v_changed text[] := '{}';
  v_old jsonb;
  v_new jsonb;
begin
  if tg_op = 'DELETE' then
    v_user_id := old.user_id;
    v_entity_id := old.id;
    v_action := 'DELETE';
  elsif tg_op = 'INSERT' then
    v_user_id := new.user_id;
    v_entity_id := new.id;
    v_action := 'INSERT';
  else
    v_user_id := new.user_id;
    v_entity_id := new.id;
    v_action := 'UPDATE';
    v_old := to_jsonb(old);
    v_new := to_jsonb(new);
    select coalesce(array_agg(k), '{}') into v_changed
    from jsonb_object_keys(v_new) as keys(k)
    where v_old -> k is distinct from v_new -> k
      and k not in ('updated_at');
  end if;

  insert into public.activity_audit(user_id, entity_type, entity_id, action, changed_fields)
  values (
    v_user_id,
    case when tg_table_name = 'tasks' then 'task' else 'daily_log' end,
    v_entity_id,
    v_action,
    v_changed
  );

  if tg_op = 'DELETE' then return old; else return new; end if;
end;
$$;
revoke all on function public.log_business_activity() from public, anon, authenticated;

drop trigger if exists tasks_activity_audit on public.tasks;
create trigger tasks_activity_audit
after insert or update or delete on public.tasks
for each row execute function public.log_business_activity();

drop trigger if exists daily_logs_activity_audit on public.daily_logs;
create trigger daily_logs_activity_audit
after insert or update or delete on public.daily_logs
for each row execute function public.log_business_activity();
