-- Provenance: recovered verbatim from the applied production migration ledger.
-- Original migration version: 20261128175635

create or replace function public.approve_task(p_task_id uuid)
returns public.tasks
language plpgsql
security invoker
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
