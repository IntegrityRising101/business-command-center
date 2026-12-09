-- Compatibility bridge for installations that already applied the legacy
-- bot_proposals / bot_proposal_audit schema before Issue #87.
-- Runs before 20261202010000_issue87_proposal_gate.sql.
-- Preserves legacy rows as non-executable history; never promotes old approvals.

begin;

-- Remove legacy triggers that write the old proposal/audit shape.
drop trigger if exists bot_proposals_audit_decision on public.bot_proposals;
drop trigger if exists bot_proposals_audit_submission on public.bot_proposals;
drop trigger if exists bot_proposals_create_job_after_approval on public.bot_proposals;
drop trigger if exists bot_jobs_sync_proposal_result on public.bot_jobs;
drop trigger if exists bot_proposal_audit_no_update_delete on public.bot_proposal_audit;

-- Normalize legacy proposal columns to the Issue #87 contract.
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema='public' and table_name='bot_proposals' and column_name='requesting_bot')
     and not exists (select 1 from information_schema.columns where table_schema='public' and table_name='bot_proposals' and column_name='bot_name') then
    alter table public.bot_proposals rename column requesting_bot to bot_name;
  end if;
  if exists (select 1 from information_schema.columns where table_schema='public' and table_name='bot_proposals' and column_name='target_task_id')
     and not exists (select 1 from information_schema.columns where table_schema='public' and table_name='bot_proposals' and column_name='target_id') then
    alter table public.bot_proposals rename column target_task_id to target_id;
  end if;
  if exists (select 1 from information_schema.columns where table_schema='public' and table_name='bot_proposals' and column_name='payload')
     and not exists (select 1 from information_schema.columns where table_schema='public' and table_name='bot_proposals' and column_name='input_payload') then
    alter table public.bot_proposals rename column payload to input_payload;
  end if;
  if exists (select 1 from information_schema.columns where table_schema='public' and table_name='bot_proposals' and column_name='binding_hash')
     and not exists (select 1 from information_schema.columns where table_schema='public' and table_name='bot_proposals' and column_name='approval_binding_hash') then
    alter table public.bot_proposals rename column binding_hash to approval_binding_hash;
  end if;
  if exists (select 1 from information_schema.columns where table_schema='public' and table_name='bot_proposals' and column_name='job_id')
     and not exists (select 1 from information_schema.columns where table_schema='public' and table_name='bot_proposals' and column_name='bot_job_id') then
    alter table public.bot_proposals rename column job_id to bot_job_id;
  end if;
  if exists (select 1 from information_schema.columns where table_schema='public' and table_name='bot_proposals' and column_name='decided_at')
     and not exists (select 1 from information_schema.columns where table_schema='public' and table_name='bot_proposals' and column_name='approved_at') then
    alter table public.bot_proposals rename column decided_at to approved_at;
  end if;
  if exists (select 1 from information_schema.columns where table_schema='public' and table_name='bot_proposals' and column_name='decided_by')
     and not exists (select 1 from information_schema.columns where table_schema='public' and table_name='bot_proposals' and column_name='approved_by') then
    alter table public.bot_proposals rename column decided_by to approved_by;
  end if;
end $$;

alter table public.bot_proposals
  drop constraint if exists bot_proposals_action_type_check,
  drop constraint if exists bot_proposals_status_check,
  drop constraint if exists bot_proposals_payload_check,
  drop constraint if exists bot_proposals_binding_hash_check,
  drop constraint if exists bot_proposals_target_task_id_fkey;

-- Retain legacy audit metadata and snapshots while supporting the new writer.
alter table public.bot_proposal_audit
  drop constraint if exists bot_proposal_audit_event_type_check,
  drop constraint if exists bot_proposal_audit_proposal_id_fkey;
alter table public.bot_proposal_audit
  add column if not exists details jsonb not null default '{}'::jsonb;
alter table public.bot_proposal_audit
  alter column actor_type set default 'system';
alter table public.bot_proposal_audit
  add constraint bot_proposal_audit_event_type_check
  check (event_type in (
    'created','approved','rejected','queued','completed','failed',
    'expired','stale_invalidated','safe_mode_changed',
    'submitted','cancelled','job_created','executed'
  ));
alter table public.bot_proposal_audit
  add constraint bot_proposal_audit_proposal_id_fkey
  foreign key (proposal_id) references public.bot_proposals(id) on delete set null;

-- Legacy descriptive columns remain for historical records, but are optional
-- for new rows written using the proposal-gate schema.
alter table public.bot_proposals
  alter column title drop not null,
  alter column explanation drop not null,
  alter column risk_level drop not null;

alter table public.bot_proposals
  add column if not exists target_type text,
  add column if not exists task_snapshot jsonb,
  add column if not exists target_version_hash text,
  add column if not exists rejected_at timestamptz,
  add column if not exists rejected_by uuid references auth.users(id),
  add column if not exists rejection_reason text,
  add column if not exists consumed_at timestamptz,
  add column if not exists evidence jsonb,
  add column if not exists evidence_verified_at timestamptz,
  add column if not exists result jsonb,
  add column if not exists failure_code text;

-- Old approvals/jobs were created under a different execution contract.
-- Expire every pre-existing proposal and clear approval/consumption state so
-- none can be mistaken for a newly bound, owner-approved proposal.
update public.bot_proposals
   set target_type = coalesce(target_type,'task'),
       task_snapshot = coalesce(task_snapshot,'{}'::jsonb),
       target_version_hash = coalesce(target_version_hash,repeat('0',64)),
       status = 'expired',
       approved_at = null,
       approved_by = null,
       rejected_at = null,
       rejected_by = null,
       rejection_reason = null,
       consumed_at = null,
       expires_at = coalesce(expires_at, pg_catalog.now()),
       failure_code = coalesce(failure_code,'legacy_proposal_invalidated')
 where true;

alter table public.bot_proposals
  alter column target_type set default 'task',
  alter column target_type set not null,
  alter column task_snapshot set default '{}'::jsonb,
  alter column task_snapshot set not null,
  alter column target_version_hash set default repeat('0',64),
  alter column target_version_hash set not null,
  alter column expires_at set default (pg_catalog.now() + interval '24 hours'),
  alter column expires_at set not null;

alter table public.bot_proposals
  add constraint bot_proposals_action_type_check
    check (action_type in ('task.assign','assign_task')),
  add constraint bot_proposals_status_check
    check (status in ('pending','approved','rejected','queued','completed','failed','expired','stale_invalidated')),
  add constraint bot_proposals_input_payload_object_check
    check (pg_catalog.jsonb_typeof(input_payload) = 'object'),
  add constraint bot_proposals_approval_binding_hash_check
    check (char_length(approval_binding_hash) = 64),
  add constraint bot_proposals_target_version_hash_check
    check (char_length(target_version_hash) = 64),
  add constraint bot_proposals_task_snapshot_object_check
    check (pg_catalog.jsonb_typeof(task_snapshot) = 'object');

commit;
