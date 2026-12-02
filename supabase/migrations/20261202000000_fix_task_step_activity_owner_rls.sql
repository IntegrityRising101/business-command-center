-- Denormalize task ownership into step/audit rows so history remains owner-readable after parent deletion.
begin;
alter table public.task_steps add column if not exists user_id uuid;
update public.task_steps s set user_id=t.user_id from public.tasks t where t.id=s.task_id and s.user_id is null;
do $$ begin if exists(select 1 from public.task_steps where user_id is null) then raise exception 'Cannot establish owner for existing task steps'; end if; end; $$;
alter table public.task_steps alter column user_id set not null;
create or replace function public.set_task_step_owner() returns trigger language plpgsql security definer set search_path='' as $$
declare v_owner_id uuid;
begin
 select t.user_id into v_owner_id from public.tasks t where t.id=new.task_id;
 if v_owner_id is null then raise exception 'Task step parent task does not exist'; end if;
 if new.user_id is not null and new.user_id is distinct from v_owner_id then raise exception 'Task step owner must match its parent task owner'; end if;
 new.user_id:=v_owner_id; return new;
end; $$;
revoke all on function public.set_task_step_owner() from public,anon,authenticated;
drop trigger if exists task_steps_set_owner on public.task_steps;
create trigger task_steps_set_owner before insert or update of task_id,user_id on public.task_steps for each row execute function public.set_task_step_owner();
alter table public.task_step_activity add column if not exists user_id uuid;
update public.task_step_activity a set user_id=t.user_id from public.tasks t where t.id=a.task_id and a.user_id is null;
create index if not exists task_step_activity_owner_created_idx on public.task_step_activity(user_id,created_at desc);
create or replace function public.log_task_step_activity() returns trigger language plpgsql security definer set search_path='' as $$
declare target_task_id uuid; target_step_id uuid; target_user_id uuid; event_action text; previous_values jsonb; current_values jsonb;
begin
 if tg_op='DELETE' then target_task_id:=old.task_id; target_step_id:=old.id; target_user_id:=old.user_id; event_action:='deleted'; previous_values:=to_jsonb(old);
 elsif tg_op='INSERT' then target_task_id:=new.task_id; target_step_id:=new.id; target_user_id:=new.user_id; event_action:='created'; current_values:=to_jsonb(new);
 else target_task_id:=new.task_id; target_step_id:=new.id; target_user_id:=new.user_id; event_action:='updated'; previous_values:=to_jsonb(old); current_values:=to_jsonb(new); end if;
 insert into public.task_step_activity(task_id,step_id,user_id,actor_id,action,old_values,new_values) values(target_task_id,target_step_id,target_user_id,auth.uid(),event_action,previous_values,current_values);
 if tg_op='DELETE' then return old; end if; return new;
end; $$;
revoke all on function public.log_task_step_activity() from public,anon,authenticated;
drop policy if exists "Users can view activity for their own task steps" on public.task_step_activity;
create policy "Users can view activity for their own task steps" on public.task_step_activity for select to authenticated using(user_id=(select auth.uid()));
commit;