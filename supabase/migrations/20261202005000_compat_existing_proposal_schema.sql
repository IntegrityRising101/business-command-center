-- Compatibility bridge for installations that already applied the legacy
-- bot_proposals / bot_proposal_audit schema before Issue #87.
-- This migration runs before 20261202010000_issue87_proposal_gate.sql.
-- It preserves existing rows and audit snapshots; it does not execute jobs.

begin;

-- Remove legacy triggers whose functions write the old proposal/audit shape.
drop trigger if exists bot_proposals_audit_decision on public.bot_proposals;
drop trigger if exists bot_proposals_audit_submission on public.bot_proposals;
drop trigger if exists bot_proposals_create_job_after_approval on public.bot_proposals;
drop trigger if exists bot_jobs_sync_proposal_result on public.bot_jobs;
drop trigger if exists bot_proposal_audit_no_update_delete on public.bot_proposal_audit;

-- Normalize legacy proposal column names to the Issue #87 contract.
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

-- Remove legacy checks that conflict with the new action/status vocabulary.
alter table public.bot_proposals
  drop constraint if exists bot_proposals_action_type_check,
  drop constraint if exists bot_proposals_status_check,
  drop constraint if exists bot_proposals_payload_check,
  drop constraint if exists bot_proposals_binding_hash_check,
  drop constraint if exists bot_proposals_target_task_id_fkey;

-- The old audit table has a different event vocabulary and mandatory actor_type.
-- Keep its historical snapshots and actor_type column, while adding the new
-- details field used by the proposal-gated audit writer.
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

-- Legacy-only descriptive columns remain available for historical compatibility,
-- but new proposal inserts do not have to populate them.
alter table public.bot_proposals
  alter column title drop not null,
  alter column explanation drop not null,
  alter column risk_level drop not null;

-- Add the fields required by the new proposal contract. Existing records receive
-- inert defaults; no old approval is promoted into a new executable proposal.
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

update public.bot_proposals
   set target_type = coalesce(target_type,'task'),
       task_snapshot = coalesce(task_snapshot,'{}'::jsonb),
       target_version_hash = coalesce(target_version_hash,repeat('0',64)),
       status = case status
         when 'executed' then 'completed'
         when 'cancelled' then 'rejected'
         else status
       end
 where target_type is null or task_snapshot is null
    or target_version_hash is null or status in ('executed','cancelled');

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
