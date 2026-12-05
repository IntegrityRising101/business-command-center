begin;

create extension if not exists pgtap with schema extensions;
select extensions.plan(63);

select extensions.ok(
  exists(select 1 from information_schema.columns where table_schema='public' and table_name='task_steps' and column_name='user_id'),
  'task_steps stores its owner user_id'
);
select extensions.ok(
  exists(select 1 from information_schema.columns where table_schema='public' and table_name='task_step_activity' and column_name='user_id'),
  'task_step_activity stores user_id independently of its parent task'
);
select extensions.ok(
  exists(
    select 1 from pg_catalog.pg_policies
     where schemaname='public' and tablename='task_step_activity'
       and policyname='Users can view activity for their own task steps'
       and coalesce(qual,'') ilike '%user_id%'
       and coalesce(qual,'') ilike '%auth.uid%'
  ),
  'task-step audit SELECT policy uses the stored owner id'
);
select extensions.ok(
  exists(
    select 1 from pg_catalog.pg_trigger
     where tgrelid='public.bot_proposal_audit'::regclass
       and tgname='trg_bot_proposal_audit_no_truncate'
       and (tgtype & 32)=32 and (tgtype & 2)=2 and (tgtype & 1)=0
       and not tgisinternal
  ),
  'proposal audit has a statement-level BEFORE TRUNCATE trigger'
);
select extensions.ok(
  exists(
    select 1 from pg_catalog.pg_trigger
     where tgrelid='public.bot_proposal_audit'::regclass
       and tgname='bot_proposal_audit_append_only'
       and (tgtype & 16)=16 and (tgtype & 8)=8 and (tgtype & 2)=2
       and not tgisinternal
  ),
  'proposal audit blocks UPDATE and DELETE'
);

select extensions.ok(
  exists(
    select 1 from pg_catalog.pg_trigger
     where tgrelid='public.bot_jobs'::regclass
       and tgname='trg_bot_jobs_safe_mode_claim'
       and not tgisinternal
  ),
  'Safe Mode database trigger guards action-job claims'
);
select extensions.ok(
  exists(
    select 1 from pg_catalog.pg_trigger
     where tgrelid='public.tasks'::regclass
       and tgname='trg_tasks_safe_mode_bot_assignment'
       and not tgisinternal
  )
  and position('global_safe_mode' in pg_catalog.pg_get_functiondef('public.guard_bot_execution_safe_mode()'::regprocedure)) > 0,
  'Safe Mode database trigger guards already-claimed task assignment completion'
);
select extensions.ok(
  not has_table_privilege('anon','public.bot_proposal_audit','TRUNCATE'),
  'anon has no TRUNCATE privilege on proposal audit'
);
select extensions.ok(
  not has_table_privilege('authenticated','public.bot_proposal_audit','TRUNCATE'),
  'authenticated has no TRUNCATE privilege on proposal audit'
);
select extensions.ok(
  not has_table_privilege('service_role','public.bot_proposal_audit','TRUNCATE'),
  'service_role has no TRUNCATE privilege on proposal audit'
);
select extensions.ok(
  exists(
    select 1 from pg_catalog.pg_constraint
     where conname='chk_proposal_rejected_metadata'
       and conrelid='public.bot_proposals'::regclass
       and pg_catalog.pg_get_constraintdef(oid) ilike '%rejected_by IS NULL%'
       and pg_catalog.pg_get_constraintdef(oid) ilike '%rejected_at IS NULL%'
       and pg_catalog.pg_get_constraintdef(oid) ilike '%rejection_reason IS NULL%'
  ),
  'rejection metadata is required only for rejected proposals and cleared otherwise'
);
select extensions.ok(
  exists(select 1 from pg_catalog.pg_constraint where conname='bot_proposals_completed_evidence_check' and conrelid='public.bot_proposals'::regclass),
  'completed proposals require verified evidence fields'
);
select extensions.ok(
  exists(select 1 from information_schema.columns where table_schema='public' and table_name='bot_proposals' and column_name='target_id' and is_nullable='YES'),
  'proposal target reference is nullable so proposal history survives task deletion'
);
select extensions.ok(
  exists(select 1 from pg_catalog.pg_constraint where conname='bot_proposals_target_id_fkey' and conrelid='public.bot_proposals'::regclass and confdeltype='n'),
  'deleting a task sets proposal target_id to NULL instead of cascading proposal deletion'
);
select extensions.ok(
  to_regprocedure('public.request_bot_task_assignment(uuid,uuid,text)') is null,
  'legacy request_bot_task_assignment RPC is removed'
);
select extensions.ok(
  to_regprocedure('public.complete_bot_task_assignment(uuid,uuid,text)') is null,
  'legacy complete_bot_task_assignment RPC is removed'
);
select extensions.ok(
  position('where bot_name=v_assignee and enabled' in pg_catalog.pg_get_functiondef('public.approve_and_queue_task_assignment_proposal(uuid,uuid,text,text)'::regprocedure)) > 0,
  'owner approval rechecks that the proposed assignee is enabled'
);
select extensions.ok(
  position('where bot_name=v_assignee and enabled' in pg_catalog.pg_get_functiondef('public.complete_proposal_task_assignment(uuid,uuid,text)'::regprocedure)) > 0,
  'worker execution rechecks that the assigned bot is enabled'
);
select extensions.ok(
  to_regprocedure('public.claim_bot_job_by_id(uuid,uuid,text)') is not null,
  'proposal-linked job claim RPC exists'
);
select extensions.ok(
  position('claim_token is distinct from p_claim_token' in pg_catalog.pg_get_functiondef('public.complete_proposal_task_assignment(uuid,uuid,text)'::regprocedure)) > 0
  and position('claim_token is distinct from p_claim_token' in pg_catalog.pg_get_functiondef('public.complete_proposal_task_assignment(uuid,uuid,text)'::regprocedure))
      < position('job_state_invalid' in pg_catalog.pg_get_functiondef('public.complete_proposal_task_assignment(uuid,uuid,text)'::regprocedure)),
  'claim-token mismatch is fenced before later job-state checks'
);

-- Server-only RPC boundary: authenticated clients cannot invoke privileged
-- proposal/worker functions directly; the trusted Edge Function uses service_role.
select extensions.ok(
  not has_function_privilege('authenticated','public.initialize_bot_bridge_owner(uuid)'::regprocedure,'EXECUTE')
  and has_function_privilege('service_role','public.initialize_bot_bridge_owner(uuid)'::regprocedure,'EXECUTE'),
  'bridge initialization is service-role-only'
);
select extensions.ok(
  not has_function_privilege('authenticated','public.set_bot_bridge_safe_mode(uuid,boolean)'::regprocedure,'EXECUTE')
  and has_function_privilege('service_role','public.set_bot_bridge_safe_mode(uuid,boolean)'::regprocedure,'EXECUTE'),
  'Safe Mode changes are service-role-only'
);
select extensions.ok(
  not has_function_privilege('authenticated','public.create_task_assignment_proposal(uuid,text,uuid,text,jsonb,text,text,text)'::regprocedure,'EXECUTE')
  and has_function_privilege('service_role','public.create_task_assignment_proposal(uuid,text,uuid,text,jsonb,text,text,text)'::regprocedure,'EXECUTE'),
  'proposal creation is service-role-only'
);
select extensions.ok(
  not has_function_privilege('authenticated','public.approve_and_queue_task_assignment_proposal(uuid,uuid,text,text)'::regprocedure,'EXECUTE')
  and has_function_privilege('service_role','public.approve_and_queue_task_assignment_proposal(uuid,uuid,text,text)'::regprocedure,'EXECUTE'),
  'proposal approval and queueing are service-role-only'
);
select extensions.ok(
  not has_function_privilege('authenticated','public.reject_task_assignment_proposal(uuid,uuid)'::regprocedure,'EXECUTE')
  and has_function_privilege('service_role','public.reject_task_assignment_proposal(uuid,uuid)'::regprocedure,'EXECUTE'),
  'proposal rejection is service-role-only'
);
select extensions.ok(
  not has_function_privilege('authenticated','public.claim_bot_job_by_id(uuid,uuid,text)'::regprocedure,'EXECUTE')
  and has_function_privilege('service_role','public.claim_bot_job_by_id(uuid,uuid,text)'::regprocedure,'EXECUTE'),
  'job claiming is service-role-only'
);
select extensions.ok(
  not has_function_privilege('authenticated','public.claim_next_bot_job(text)'::regprocedure,'EXECUTE')
  and has_function_privilege('service_role','public.claim_next_bot_job(text)'::regprocedure,'EXECUTE'),
  'next-job claiming is service-role-only'
);
select extensions.ok(
  not has_function_privilege('authenticated','public.complete_proposal_task_assignment(uuid,uuid,text)'::regprocedure,'EXECUTE')
  and has_function_privilege('service_role','public.complete_proposal_task_assignment(uuid,uuid,text)'::regprocedure,'EXECUTE'),
  'task-assignment completion is service-role-only'
);

-- Create an isolated owner/task/step. Deleting the task cascades the step,
-- but both audit events must remain and stay readable by the former owner.
insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values (
  '10000000-0000-4000-8000-000000000001',
  'authenticated','authenticated','issue87-pgtap-owner@example.invalid','',
  pg_catalog.now(),pg_catalog.now(),pg_catalog.now()
);
insert into public.tasks (id,user_id,title,category,status,priority,notes)
values (
  '20000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001',
  'Issue 87 audit visibility fixture','Operations','Planned','medium','pgtap'
);
insert into public.task_steps (id,task_id,title)
values (
  '30000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001',
  'Create then cascade-delete this step'
);
delete from public.tasks
 where id='20000000-0000-4000-8000-000000000001';

select extensions.ok(
  (select count(*)=2 from public.task_step_activity where task_id='20000000-0000-4000-8000-000000000001'),
  'step creation and cascade deletion audit events survive parent task deletion'
);
select extensions.ok(
  (select count(*)=2 from public.task_step_activity
    where task_id='20000000-0000-4000-8000-000000000001'
      and user_id='10000000-0000-4000-8000-000000000001'),
  'both preserved step audit events retain the original owner user_id'
);

set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select extensions.ok(
  (select count(*)=2 from public.task_step_activity where task_id='20000000-0000-4000-8000-000000000001'),
  'owner can read step audit history after parent task deletion'
);
reset role;

insert into public.bot_proposal_audit (user_id,event_type,details)
values ('10000000-0000-4000-8000-000000000001','created','{"source":"pgtap"}'::jsonb);

select extensions.throws_ok(
  $$update public.bot_proposal_audit set details='{"changed":true}'::jsonb where details->>'source'='pgtap'$$,
  'P0001',
  'bot_proposal_audit is append-only',
  'proposal audit UPDATE is rejected'
);
select extensions.throws_ok(
  $$delete from public.bot_proposal_audit where details->>'source'='pgtap'$$,
  'P0001',
  'bot_proposal_audit is append-only',
  'proposal audit DELETE is rejected'
);
select extensions.throws_ok(
  $$truncate table public.bot_proposal_audit$$,
  'P0001',
  'bot_proposal_audit is append-only',
  'proposal audit TRUNCATE is rejected'
);


-- Proposal lifecycle fixtures exercise the owner gate and worker fencing.
do $$
begin
  perform public.initialize_bot_bridge_owner('10000000-0000-4000-8000-000000000001');
end;
$$;

select extensions.ok(
  (select global_safe_mode from public.bridge_config where singleton=true),
  'Safe Mode defaults ON for the initialized bridge'
);

create temporary table issue87_test_proposals (
  label text primary key,
  proposal_id uuid,
  job_id uuid,
  claim_token uuid,
  retry_token uuid
) on commit drop;

create function pg_temp.issue87_snapshot(p_task_id uuid)
returns jsonb
language sql
stable
as $$
  select pg_catalog.jsonb_build_object(
    'id',t.id,'title',t.title,'status',t.status,
    'assigned_to',t.assigned_to,'approval_required',t.approval_required,
    'approval_status',t.approval_status,'owner_approved_by',t.owner_approved_by
  )
  from public.tasks t where t.id=p_task_id;
$$;

select extensions.throws_ok(
  $select$select public.create_task_assignment_proposal(
      '10000000-0000-4000-8000-000000000001'::uuid,
      'Boss Bot',
      '21000000-0000-4000-8000-000000000001'::uuid,
      'Deadline Bot',
      pg_temp.issue87_snapshot('21000000-0000-4000-8000-000000000001'),
      repeat('c',64),repeat('d',64),'pgtap-disabled-assignee-01'
    )$select$,
  'P0001',
  'Assignee bot is not enabled',
  'disabled bots cannot be selected as task assignees'
);

insert into public.tasks (id,user_id,title,category,status,priority,notes)
values
 ('21000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','Reject proposal fixture','Operations','Planned','medium','pgtap'),
 ('22000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','Safe Mode proposal fixture','Operations','Planned','medium','pgtap'),
 ('23000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','Stale assignment fixture','Operations','Planned','medium','pgtap'),
 ('24000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','Expired lease fixture','Operations','Planned','medium','pgtap'),
 ('25000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','Retry and happy path fixture','Operations','Planned','medium','pgtap'),
 ('26000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','Deleted target fixture','Operations','Planned','medium','pgtap'),
 ('27000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','Safe Mode execution boundary fixture','Operations','Planned','medium','pgtap');

insert into issue87_test_proposals(label,proposal_id)
select 'reject',
  (public.create_task_assignment_proposal(
    '10000000-0000-4000-8000-000000000001','Boss Bot',
    '21000000-0000-4000-8000-000000000001','Tasky',
    pg_temp.issue87_snapshot('21000000-0000-4000-8000-000000000001'),
    repeat('a',64),repeat('b',64),'pgtap-reject-0001'
  )).id;

insert into issue87_test_proposals(label,proposal_id)
select 'safe',
  (public.create_task_assignment_proposal(
    '10000000-0000-4000-8000-000000000001','Boss Bot',
    '22000000-0000-4000-8000-000000000001','Tasky',
    pg_temp.issue87_snapshot('22000000-0000-4000-8000-000000000001'),
    repeat('a',64),repeat('b',64),'pgtap-safe-0001'
  )).id;

insert into issue87_test_proposals(label,proposal_id)
select 'safe_runtime',
  (public.create_task_assignment_proposal(
    '10000000-0000-4000-8000-000000000001','Boss Bot',
    '27000000-0000-4000-8000-000000000001','Tasky',
    pg_temp.issue87_snapshot('27000000-0000-4000-8000-000000000001'),
    repeat('a',64),repeat('b',64),'pgtap-safe-runtime-0001'
  )).id;

insert into issue87_test_proposals(label,proposal_id)
select 'stale',
  (public.create_task_assignment_proposal(
    '10000000-0000-4000-8000-000000000001','Boss Bot',
    '23000000-0000-4000-8000-000000000001','Tasky',
    pg_temp.issue87_snapshot('23000000-0000-4000-8000-000000000001'),
    repeat('a',64),repeat('b',64),'pgtap-stale-0001'
  )).id;

insert into issue87_test_proposals(label,proposal_id)
select 'expired',
  (public.create_task_assignment_proposal(
    '10000000-0000-4000-8000-000000000001','Boss Bot',
    '24000000-0000-4000-8000-000000000001','Tasky',
    pg_temp.issue87_snapshot('24000000-0000-4000-8000-000000000001'),
    repeat('a',64),repeat('b',64),'pgtap-expired-0001'
  )).id;

insert into issue87_test_proposals(label,proposal_id)
select 'retry',
  (public.create_task_assignment_proposal(
    '10000000-0000-4000-8000-000000000001','Boss Bot',
    '25000000-0000-4000-8000-000000000001','Tasky',
    pg_temp.issue87_snapshot('25000000-0000-4000-8000-000000000001'),
    repeat('a',64),repeat('b',64),'pgtap-retry-0001'
  )).id;

insert into issue87_test_proposals(label,proposal_id)
select 'deleted_target',
  (public.create_task_assignment_proposal(
    '10000000-0000-4000-8000-000000000001','Boss Bot',
    '26000000-0000-4000-8000-000000000001','Tasky',
    pg_temp.issue87_snapshot('26000000-0000-4000-8000-000000000001'),
    repeat('a',64),repeat('b',64),'pgtap-deleted-target-0001'
  )).id;

delete from public.tasks where id='26000000-0000-4000-8000-000000000001';
select extensions.ok(
  (select status='pending' and target_id is null
      and task_snapshot->>'id'='26000000-0000-4000-8000-000000000001'
     from public.bot_proposals where id=(select proposal_id from issue87_test_proposals where label='deleted_target')),
  'deleting a task preserves its proposal, snapshot, and pending state'
);

select extensions.ok(
  (select count(*)=7 from public.bot_proposals p
    join issue87_test_proposals t on t.proposal_id=p.id
    where p.status='pending'),
  'proposal creation is allowed while Safe Mode is ON'
);

select extensions.is(
  (public.reject_task_assignment_proposal(
    '10000000-0000-4000-8000-000000000001',
    (select proposal_id from issue87_test_proposals where label='reject')
  )->>'status'),
  'rejected',
  'owner rejection transitions a pending proposal to rejected'
);
select extensions.ok(
  (select rejected_by='10000000-0000-4000-8000-000000000001'::uuid
      and rejected_at is not null and approved_by is null and approved_at is null
      and consumed_at is null and bot_job_id is null
     from public.bot_proposals
    where id=(select proposal_id from issue87_test_proposals where label='reject')),
  'rejection fields are populated without contaminating approval metadata'
);

select extensions.throws_ok(
  $$select public.approve_and_queue_task_assignment_proposal(
      '10000000-0000-4000-8000-000000000001'::uuid,
      (select proposal_id from issue87_test_proposals where label='safe'),
      repeat('a',64),repeat('b',64)
    )$$,
  'P0001',
  'Global Safe Mode is enabled',
  'Safe Mode blocks approval and job queueing'
);
select extensions.is(
  (select status from public.bot_proposals
    where id=(select proposal_id from issue87_test_proposals where label='safe')),
  'pending',
  'Safe Mode leaves the proposal pending without creating a job'
);

do $$
begin
  perform public.set_bot_bridge_safe_mode('10000000-0000-4000-8000-000000000001',false);
end;
$$;

select extensions.ok(
  not (select global_safe_mode from public.bridge_config where singleton=true),
  'the verified owner can turn Safe Mode OFF explicitly'
);

-- Exercise the database triggers directly, bypassing the Edge Function.
-- The same approved job must be blocked at claim and completion boundaries.
update issue87_test_proposals
   set job_id=(public.approve_and_queue_task_assignment_proposal(
     '10000000-0000-4000-8000-000000000001',proposal_id,repeat('a',64),repeat('b',64)
   )->>'job_id')::uuid
 where label='safe_runtime';

do $$
begin
  perform public.set_bot_bridge_safe_mode('10000000-0000-4000-8000-000000000001',true);
end;
$$;

select extensions.throws_ok(
  $select$select * from public.claim_bot_job_by_id(
    (select job_id from issue87_test_proposals where label='safe_runtime'),
    '10000000-0000-4000-8000-000000000001',
    'integrity-bot-action-worker'
  )$select$,
  'P0001',
  'Global Safe Mode is enabled; bot execution is blocked',
  'database rejects a direct approved-job claim while Safe Mode is ON'
);
select extensions.ok(
  (select j.status='queued' and j.claim_token is null and p.status='queued'
     from public.bot_jobs j
     join public.bot_proposals p on p.id=j.proposal_id
    where j.id=(select job_id from issue87_test_proposals where label='safe_runtime')),
  'blocked claim leaves the job queued and proposal unchanged'
);

do $$
begin
  perform public.set_bot_bridge_safe_mode('10000000-0000-4000-8000-000000000001',false);
end;
$$;

update issue87_test_proposals p
   set claim_token=(
     select j.claim_token
       from public.claim_bot_job_by_id(p.job_id,'10000000-0000-4000-8000-000000000001','integrity-bot-action-worker') j
      limit 1
   )
 where label='safe_runtime';

do $$
begin
  perform public.set_bot_bridge_safe_mode('10000000-0000-4000-8000-000000000001',true);
end;
$$;

select extensions.throws_ok(
  $select$select public.complete_proposal_task_assignment(
    (select job_id from issue87_test_proposals where label='safe_runtime'),
    (select claim_token from issue87_test_proposals where label='safe_runtime'),
    'integrity-bot-action-worker'
  )$select$,
  'P0001',
  'Global Safe Mode is enabled; bot execution is blocked',
  'database rejects direct completion of an already-claimed job while Safe Mode is ON'
);
select extensions.ok(
  (select j.status='working' and p.status='queued' and t.assigned_to is null
     from public.bot_jobs j
     join public.bot_proposals p on p.id=j.proposal_id
     join public.tasks t on t.id=j.task_id
    where j.id=(select job_id from issue87_test_proposals where label='safe_runtime')),
  'blocked completion preserves working job, queued proposal, and unassigned task'
);

do $$
begin
  perform public.set_bot_bridge_safe_mode('10000000-0000-4000-8000-000000000001',false);
end;
$$;
select extensions.is(
  (public.complete_proposal_task_assignment(
    (select job_id from issue87_test_proposals where label='safe_runtime'),
    (select claim_token from issue87_test_proposals where label='safe_runtime'),
    'integrity-bot-action-worker'
  )->>'ok'),
  'true',
  'execution resumes only after the owner explicitly turns Safe Mode OFF'
);
select extensions.is(
  (public.approve_and_queue_task_assignment_proposal(
    '10000000-0000-4000-8000-000000000001',
    (select proposal_id from issue87_test_proposals where label='deleted_target'),
    repeat('0',64),repeat('0',64)
  )->>'code'),
  'stale_invalidated',
  'a proposal whose task was deleted cannot be approved or queued'
);
select extensions.ok(
  (select status='stale_invalidated' and target_id is null
     from public.bot_proposals where id=(select proposal_id from issue87_test_proposals where label='deleted_target'))
  and exists(select 1 from public.bot_proposal_audit
    where proposal_id=(select proposal_id from issue87_test_proposals where label='deleted_target')
      and event_type='stale_invalidated' and details->>'reason'='target_missing'),
  'deleted-target proposal remains auditable after safe invalidation'
);

update public.tasks
   set assigned_to='Christina (Owner)'
 where id='23000000-0000-4000-8000-000000000001';

select extensions.is(
  (public.approve_and_queue_task_assignment_proposal(
    '10000000-0000-4000-8000-000000000001',
    (select proposal_id from issue87_test_proposals where label='stale'),
    repeat('a',64),repeat('b',64)
  )->>'code'),
  'stale_invalidated',
  'a manual assignment change invalidates the stale proposal'
);
select extensions.is(
  (select status from public.bot_proposals
    where id=(select proposal_id from issue87_test_proposals where label='stale')),
  'stale_invalidated',
  'stale proposal is permanently invalidated'
);

update issue87_test_proposals
   set job_id=(public.approve_and_queue_task_assignment_proposal(
     '10000000-0000-4000-8000-000000000001',proposal_id,repeat('a',64),repeat('b',64)
   )->>'job_id')::uuid
 where label='expired';

update issue87_test_proposals p
   set claim_token=(
     select j.claim_token
       from public.claim_bot_job_by_id(p.job_id,'10000000-0000-4000-8000-000000000001','integrity-bot-action-worker') j
      limit 1
   )
 where label='expired';

select extensions.ok(
  (select max_attempts=3 from public.bot_jobs
    where id=(select job_id from issue87_test_proposals where label='expired')),
  'approved proposal jobs have a bounded retry budget'
);
update public.bot_jobs
   set lease_expires_at=pg_catalog.now()-interval '1 second'
 where id=(select job_id from issue87_test_proposals where label='expired');
select extensions.is(
  (public.complete_proposal_task_assignment(
    (select job_id from issue87_test_proposals where label='expired'),
    (select claim_token from issue87_test_proposals where label='expired'),
    'integrity-bot-action-worker'
  )->>'code'),
  'lease_expired',
  'a matching expired worker lease is failed safely'
);
select extensions.ok(
  (select j.status='failed' and p.status='failed'
     from public.bot_jobs j
     join public.bot_proposals p on p.id=j.proposal_id
    where j.id=(select job_id from issue87_test_proposals where label='expired')),
  'expired lease failure is recorded on both job and proposal'
);
select extensions.is(
  (public.complete_proposal_task_assignment(
    (select job_id from issue87_test_proposals where label='expired'),
    (select claim_token from issue87_test_proposals where label='expired'),
    'integrity-bot-action-worker'
  )->>'code'),
  'job_not_working',
  'replaying an expired completion cannot revive a failed job'
);

update issue87_test_proposals
   set job_id=(public.approve_and_queue_task_assignment_proposal(
     '10000000-0000-4000-8000-000000000001',proposal_id,repeat('a',64),repeat('b',64)
   )->>'job_id')::uuid
 where label='retry';

update issue87_test_proposals p
   set claim_token=(
     select j.claim_token
       from public.claim_bot_job_by_id(p.job_id,'10000000-0000-4000-8000-000000000001','integrity-bot-action-worker') j
      limit 1
   )
 where label='retry';

update public.bot_jobs
   set lease_expires_at=pg_catalog.now()-interval '1 second'
 where id=(select job_id from issue87_test_proposals where label='retry');

update issue87_test_proposals p
   set retry_token=(
     select j.claim_token
       from public.claim_bot_job_by_id(p.job_id,'10000000-0000-4000-8000-000000000001','integrity-bot-action-worker') j
      limit 1
   )
 where label='retry';

select extensions.ok(
  (select retry_token is not null and retry_token is distinct from claim_token
     from issue87_test_proposals where label='retry'),
  'an expired job can be reclaimed with a fresh fencing token'
);
select extensions.is(
  (public.complete_proposal_task_assignment(
    (select job_id from issue87_test_proposals where label='retry'),
    (select claim_token from issue87_test_proposals where label='retry'),
    'integrity-bot-action-worker'
  )->>'code'),
  'claim_mismatch',
  'the old worker token cannot complete after a newer claim'
);
select extensions.ok(
  (select j.status='working' and p.status='queued'
     from public.bot_jobs j
     join public.bot_proposals p on p.id=j.proposal_id
    where j.id=(select job_id from issue87_test_proposals where label='retry')),
  'claim mismatch leaves the newer job and proposal unchanged'
);
select extensions.is(
  (public.complete_proposal_task_assignment(
    (select job_id from issue87_test_proposals where label='retry'),
    (select retry_token from issue87_test_proposals where label='retry'),
    'integrity-bot-action-worker'
  )->>'ok'),
  'true',
  'the current valid claim completes the happy path'
);
select extensions.ok(
  (select t.assigned_to='Tasky' and p.status='completed'
     from public.tasks t
     join public.bot_proposals p on p.target_id=t.id
    where t.id='25000000-0000-4000-8000-000000000001'),
  'happy path assigns the task and completes its proposal'
);
select extensions.ok(
  (select pg_catalog.jsonb_typeof(evidence->'type')='string'
      and pg_catalog.length(pg_catalog.btrim(evidence->>'type'))>0
      and pg_catalog.jsonb_typeof(evidence->'ref_id')='string'
      and pg_catalog.length(pg_catalog.btrim(evidence->>'ref_id'))>0
     from public.bot_proposals
    where id=(select proposal_id from issue87_test_proposals where label='retry')),
  'happy path records non-empty typed completion evidence'
);
select extensions.is(
  (public.complete_proposal_task_assignment(
    (select job_id from issue87_test_proposals where label='retry'),
    (select retry_token from issue87_test_proposals where label='retry'),
    'integrity-bot-action-worker'
  )->>'code'),
  'job_not_working',
  'replaying a successful completion is rejected'
);

select * from extensions.finish();
rollback;
