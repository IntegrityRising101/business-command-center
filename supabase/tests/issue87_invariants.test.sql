begin;

create extension if not exists pgtap with schema extensions;
select extensions.plan(20);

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
  exists(select 1 from pg_catalog.pg_constraint where conname='chk_proposal_rejected_metadata' and conrelid='public.bot_proposals'::regclass),
  'rejected proposals have separate rejection metadata constraints'
);
select extensions.ok(
  exists(select 1 from pg_catalog.pg_constraint where conname='bot_proposals_completed_evidence_check' and conrelid='public.bot_proposals'::regclass),
  'completed proposals require verified evidence fields'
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
  to_regprocedure('public.claim_bot_job_by_id(uuid,uuid,text)') is not null,
  'proposal-linked job claim RPC exists'
);
select extensions.ok(
  position('claim_token is distinct from p_claim_token' in pg_catalog.pg_get_functiondef('public.complete_proposal_task_assignment(uuid,uuid,text)'::regprocedure)) > 0
  and position('claim_token is distinct from p_claim_token' in pg_catalog.pg_get_functiondef('public.complete_proposal_task_assignment(uuid,uuid,text)'::regprocedure))
      < position('job_state_invalid' in pg_catalog.pg_get_functiondef('public.complete_proposal_task_assignment(uuid,uuid,text)'::regprocedure)),
  'claim-token mismatch is fenced before later job-state checks'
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

select * from extensions.finish();
rollback;
