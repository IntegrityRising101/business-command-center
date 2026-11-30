-- Integration checks for bot execution migrations. Run as database owner.
insert into auth.users(id) values
 ('11111111-1111-4111-8111-111111111111'),
 ('22222222-2222-4222-8222-222222222222');
insert into public.tasks(id,user_id,title,status,approval_required) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','11111111-1111-4111-8111-111111111111','Task eligible for assignment','Planned',false),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2','11111111-1111-4111-8111-111111111111','Task requiring approval','Planned',true),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3','11111111-1111-4111-8111-111111111111','Already assigned task','In Progress',false),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4','11111111-1111-4111-8111-111111111111','Completed task','Done',false),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1','22222222-2222-4222-8222-222222222222','Other owner task','Planned',false);
update public.tasks set assigned_to='Tasky' where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
insert into public.tasks(id,user_id,title,status,approval_required,approval_status,owner_approved_at,owner_approved_by)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6','11111111-1111-4111-8111-111111111111','Owner-approved task','Planned',true,'approved',now(),'11111111-1111-4111-8111-111111111111');


set role service_role;
select public.request_bot_task_assignment('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','Tasky');
select public.request_bot_task_assignment('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6','Brainy');
do $$ begin
  if (select assigned_to from public.tasks where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1') <> 'Tasky' then raise exception 'Eligible task was not assigned'; end if;
  if (select assigned_to from public.tasks where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6') <> 'Brainy' then raise exception 'Previously owner-approved task was not assigned'; end if;
  if not exists(select 1 from public.bot_jobs where idempotency_key='assign-task:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1:Tasky' and task_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1' and status='completed' and approval_status='approved') then raise exception 'Owner-approved assignment record or source-task link missing'; end if;
  begin
    perform public.request_bot_task_assignment('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2','Tasky');
    raise exception 'TEST FAILURE: approval-gated task was assigned';
  exception when others then
    if sqlerrm = 'TEST FAILURE: approval-gated task was assigned' then raise; end if;
    if position('approval' in lower(sqlerrm))=0 then raise; end if;
  end;
  begin
    perform public.request_bot_task_assignment('11111111-1111-4111-8111-111111111111','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1','Tasky');
    raise exception 'TEST FAILURE: cross-owner task was assigned';
  exception when others then
    if sqlerrm = 'TEST FAILURE: cross-owner task was assigned' then raise; end if;
    if position('not found' in lower(sqlerrm))=0 then raise; end if;
  end;
  begin
    perform public.request_bot_task_assignment('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4','Tasky');
    raise exception 'TEST FAILURE: completed task was assigned';
  exception when others then
    if sqlerrm = 'TEST FAILURE: completed task was assigned' then raise; end if;
    if position('open' in lower(sqlerrm))=0 then raise; end if;
  end;
end $$;

-- Exercise the separate queued worker path and its atomic completion RPC.
insert into public.bot_jobs(user_id,bot_name,title,instructions,status,priority,job_kind,action_type,input_payload,approval_required,approval_status,max_attempts,idempotency_key)
values ('11111111-1111-4111-8111-111111111111','Brainy','Worker integration test','Approved test assignment','queued','medium','action','assign_task',
 jsonb_build_object('task_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5','bot_name','Brainy'),true,'approved',1,'worker-test:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5');
insert into public.tasks(id,user_id,title,status,approval_required,approval_status,owner_approved_at,owner_approved_by)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5','11111111-1111-4111-8111-111111111111','Worker assigned task','Planned',true,'approved',now(),'11111111-1111-4111-8111-111111111111');
do $$ declare v_job public.bot_jobs%rowtype; v_result jsonb; begin
  select * into v_job from public.claim_next_bot_job('integrity-bot-action-worker');
  if v_job.id is null or v_job.status <> 'working' or v_job.claim_token is null then raise exception 'Worker failed to claim approved job'; end if;
  select public.complete_bot_task_assignment(v_job.id,v_job.claim_token,'integrity-bot-action-worker') into v_result;
  if v_result->>'assigned_to' <> 'Brainy' then raise exception 'Worker did not return assigned bot'; end if;
  if (select assigned_to from public.tasks where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5') <> 'Brainy' then raise exception 'Worker did not assign task'; end if;
  if (select status from public.bot_jobs where id=v_job.id) <> 'completed' then raise exception 'Worker job was not completed'; end if;
  begin
    perform public.complete_bot_task_assignment(v_job.id,v_job.claim_token,'integrity-bot-action-worker');
    raise exception 'TEST FAILURE: stale claim was accepted';
  exception when others then
    if sqlerrm = 'TEST FAILURE: stale claim was accepted' then raise; end if;
    if position('stale' in lower(sqlerrm))=0 then raise; end if;
  end;
end $$;

reset role;
do $$ begin
  if has_function_privilege('authenticated','public.request_bot_task_assignment(uuid,uuid,text)','EXECUTE') then raise exception 'Authenticated role can execute privileged assignment RPC'; end if;
  if has_function_privilege('authenticated','public.complete_bot_task_assignment(uuid,uuid,text)','EXECUTE') then raise exception 'Authenticated role can execute worker completion RPC'; end if;
  if not has_function_privilege('service_role','public.request_bot_task_assignment(uuid,uuid,text)','EXECUTE') then raise exception 'Service role lacks assignment RPC'; end if;
  if not exists(select 1 from pg_policies where schemaname='public' and tablename='bot_jobs' and policyname='Owners can create workspace review jobs' and with_check like '%workspace_review%') then raise exception 'Workspace-review insert policy missing'; end if;
end $$;
select 'BOT EXECUTION MIGRATION TESTS PASSED' as result;
