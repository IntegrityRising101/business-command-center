-- Provenance: recovered verbatim from the applied production migration ledger.
-- Original migration version: 20261128175559

alter table public.tasks
  add column if not exists approval_status text not null default 'not_required'
    check (approval_status in ('not_required','pending','approved','rejected')),
  add column if not exists owner_approved_at timestamptz,
  add column if not exists owner_approved_by uuid references auth.users(id);

update public.tasks
set approval_status = case when approval_required then 'pending' else 'not_required' end
where approval_status = 'not_required' and approval_required = true;

create or replace function public.enforce_task_owner_approval()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.approval_required and new.status is distinct from old.status
     and new.approval_status <> 'approved' then
    raise exception 'Owner approval is required before this task can move forward.';
  end if;
  if old.approval_required and not new.approval_required
     and auth.uid() is distinct from old.user_id then
    raise exception 'Only the task owner can remove the approval requirement.';
  end if;
  return new;
end;
$$;

drop trigger if exists tasks_require_owner_approval on public.tasks;
create trigger tasks_require_owner_approval
before update on public.tasks
for each row execute function public.enforce_task_owner_approval();

create or replace function public.approve_task(p_task_id uuid)
returns public.tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.tasks;
begin
  if auth.uid() is null then
    raise exception 'Sign in as the task owner to approve this task.';
  end if;
  update public.tasks
  set approval_status = 'approved',
      owner_approved_at = now(),
      owner_approved_by = auth.uid()
  where id = p_task_id
    and user_id = auth.uid()
    and approval_required = true
    and approval_status in ('pending','rejected')
  returning * into v_task;
  if not found then
    raise exception 'Task not found, not owned by you, or not awaiting approval.';
  end if;
  return v_task;
end;
$$;
revoke all on function public.approve_task(uuid) from public, anon;
grant execute on function public.approve_task(uuid) to authenticated;
revoke all on function public.enforce_task_owner_approval() from public, anon, authenticated;
