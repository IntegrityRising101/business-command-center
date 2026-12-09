-- Rollback-only verification for execution audit, owner approval, Emergency Stop,
-- service-role RPC permissions, and private document storage policies.
-- Run only in a disposable/test database until separately approved for Production.
begin;

do $test$
declare
  v_owner uuid := gen_random_uuid();
  v_task_id uuid;
  v_blocked_task_id uuid;
  v_request jsonb;
  v_job_id uuid;
  v_claim_token uuid;
  v_result jsonb;
  v_events integer;
  v_sensitive boolean;
  v_stop jsonb;
  v_storage_policies integer;
  v_bucket_public boolean;
begin
  -- Confirm the execution RPCs are not callable by browser roles.
  if has_function_privilege('anon', 'public.request_bot_task_assignment(uuid,uuid,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.request_bot_task_assignment(uuid,uuid,text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.claim_bot_job_by_id(uuid,uuid,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.claim_bot_job_by_id(uuid,uuid,text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.complete_bot_task_assignment(uuid,uuid,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.complete_bot_task_assignment(uuid,uuid,text)', 'EXECUTE') then
    raise exception 'Execution RPCs are exposed to anon or authenticated roles';
  end if;

  if not has_function_privilege('service_role', 'public.request_bot_task_assignment(uuid,uuid,text)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.claim_bot_job_by_id(uuid,uuid,text)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.complete_bot_task_assignment(uuid,uuid,text)', 'EXECUTE') then
    raise exception 'Execution RPC service_role grants are missing';
  end if;

  if not (select relrowsecurity from pg_class where oid='public.bot_job_audit'::regclass) then
    raise exception 'RLS is not enabled on bot_job_audit';
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname='public' and tablename='bot_job_audit'
      and cmd='SELECT' and 'authenticated'=any(roles::text[])
      and qual ilike '%auth.uid()%' and qual ilike '%user_id%'
  ) then
    raise exception 'Owner-only audit SELECT policy is missing';
  end if;

  select public into v_bucket_public
  from storage.buckets where id='private-documents';
  if v_bucket_public is distinct from false then
    raise exception 'private-documents bucket is missing or public';
  end if;

  select count(*) into v_storage_policies
  from pg_policies
  where schemaname='storage' and tablename='objects'
    and qual ilike '%private-documents%'
    and qual ilike '%auth.uid()%'
    and qual ilike '%foldername%';
  if v_storage_policies < 2 then
    raise exception 'Private document read/update/delete policies are incomplete';
  end if;

  insert into auth.users (id) values (v_owner) on conflict (id) do nothing;

  insert into public.tasks (user_id, title, category, status, priority)
  values (v_owner, 'Rollback execution validation task', 'Testing', 'Planned', 'low')
  returning id into v_task_id;

  -- Full successful assignment lifecycle: request -> claim -> complete.
  v_request := public.request_bot_task_assignment(v_owner, v_task_id, 'Tasky');
  v_job_id := (v_request->>'job_id')::uuid;

  select claim_token into v_claim_token
  from public.claim_bot_job_by_id(v_job_id, v_owner, 'integrity-bot-action-worker');

  if v_claim_token is null then
    raise exception 'Approved job could not be claimed';
  end if;

  v_result := public.complete_bot_task_assignment(
    v_job_id, v_claim_token, 'integrity-bot-action-worker'
  );

  if v_result->>'job_status' <> 'completed'
     or v_result->>'assigned_to' <> 'Tasky' then
    raise exception 'Assignment did not complete as expected: %', v_result;
  end if;

  if not exists (
    select 1 from public.tasks
    where id=v_task_id and user_id=v_owner and assigned_to='Tasky'
  ) then
    raise exception 'Task assignment did not persist within test transaction';
  end if;

  select count(*) into v_events
  from public.bot_job_audit
  where job_id=v_job_id and user_id=v_owner
    and event_type in ('assignment_requested','worker_claimed','execution_succeeded');

  if v_events <> 3 then
    raise exception 'Expected request, claim, and success audit events; found %', v_events;
  end if;

  select exists (
    select 1 from public.bot_job_audit
    where job_id=v_job_id and user_id=v_owner
      and (
        coalesce(before_snapshot::text,'') ~* '(claim_token|input_payload|output_payload|instructions|result|error)'
        or coalesce(after_snapshot::text,'') ~* '(claim_token|input_payload|output_payload|instructions|result|error)'
        or coalesce(metadata::text,'') ~* '(claim_token|input_payload|output_payload|instructions|result|error)'
      )
  ) into v_sensitive;

  if v_sensitive then
    raise exception 'Audit snapshots contain a sensitive field';
  end if;

  -- Verify the emergency stop prevents new assignment requests.
  insert into public.tasks (user_id, title, category, status, priority)
  values (v_owner, 'Rollback emergency-stop validation task', 'Testing', 'Planned', 'low')
  returning id into v_blocked_task_id;

  perform public.set_bot_execution_stop(v_owner, true, 'Rollback-only execution safety test');
  v_stop := public.get_bot_execution_stop(v_owner);
  if coalesce((v_stop->>'is_stopped')::boolean, false) is not true then
    raise exception 'Emergency Stop did not report enabled';
  end if;

  begin
    perform public.request_bot_task_assignment(v_owner, v_blocked_task_id, 'Tasky');
    raise exception 'Emergency Stop test failed: assignment request unexpectedly succeeded';
  exception when others then
    if sqlerrm not ilike '%execution is stopped%' then
      raise;
    end if;
  end;
end;
$test$;

rollback;
