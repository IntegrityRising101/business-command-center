-- Pillar 1 tenant-isolation preflight audit (READ-ONLY).
-- Destination: BCC Supabase -> SQL Editor
-- (Business Command Center project, not Wellness, not Edge Functions).
--
-- Run only after Christina approves this exact file by name.
-- This file contains SELECT statements and comments only: it creates,
-- updates, and deletes nothing, and changes no policy, grant, or trigger.
--
-- Expected live state (Slice 2, verified Dec. 25, 2026):
--   41 company policies, 0 unexpected policies, 0 public/anon policies,
--   0 RLS-disabled scoped tables, 16 stamp triggers.
-- Null company_id counts are reported, not judged: append-only legacy
-- audit rows (bot_job_audit, bot_proposal_audit) may legitimately be
-- null under the own-user legacy fallback. Any other table with nulls
-- blocks the company_id NOT NULL gate until backfilled.

-- 1) Null company_id counts for the 16 company-scoped tables.
select 'action_log' as table_name, count(*) as total_rows,
       count(*) filter (where company_id is null) as null_company_id
from public.action_log
union all
select 'activity_audit', count(*), count(*) filter (where company_id is null)
from public.activity_audit
union all
select 'bot_conversations', count(*), count(*) filter (where company_id is null)
from public.bot_conversations
union all
select 'bot_execution_control', count(*), count(*) filter (where company_id is null)
from public.bot_execution_control
union all
select 'bot_execution_control_audit', count(*), count(*) filter (where company_id is null)
from public.bot_execution_control_audit
union all
select 'bot_job_audit', count(*), count(*) filter (where company_id is null)
from public.bot_job_audit
union all
select 'bot_jobs', count(*), count(*) filter (where company_id is null)
from public.bot_jobs
union all
select 'bot_memories', count(*), count(*) filter (where company_id is null)
from public.bot_memories
union all
select 'bot_messages', count(*), count(*) filter (where company_id is null)
from public.bot_messages
union all
select 'bot_proposal_audit', count(*), count(*) filter (where company_id is null)
from public.bot_proposal_audit
union all
select 'bot_proposals', count(*), count(*) filter (where company_id is null)
from public.bot_proposals
union all
select 'bot_task_edit_proposals', count(*), count(*) filter (where company_id is null)
from public.bot_task_edit_proposals
union all
select 'daily_logs', count(*), count(*) filter (where company_id is null)
from public.daily_logs
union all
select 'tasks', count(*), count(*) filter (where company_id is null)
from public.tasks
union all
select 'workbook_drafts', count(*), count(*) filter (where company_id is null)
from public.workbook_drafts
union all
select 'workbooks', count(*), count(*) filter (where company_id is null)
from public.workbooks
order by table_name;

-- 2) Policy counts on the 16 scoped tables plus companies/company_members.
--    Expect 41 company policies across the scoped tables; companies and
--    company_members keep their own pre-existing policies.
select tablename, count(*) as policy_count
from pg_policies
where schemaname = 'public'
  and tablename in (
    'action_log', 'activity_audit', 'bot_conversations',
    'bot_execution_control', 'bot_execution_control_audit',
    'bot_job_audit', 'bot_jobs', 'bot_memories', 'bot_messages',
    'bot_proposal_audit', 'bot_proposals', 'bot_task_edit_proposals',
    'daily_logs', 'tasks', 'workbook_drafts', 'workbooks',
    'companies', 'company_members'
  )
group by tablename
order by tablename;

-- 3) Any policy open to public/anon on those tables. Expect 0 rows.
select tablename, policyname, roles, cmd
from pg_policies
where schemaname = 'public'
  and tablename in (
    'action_log', 'activity_audit', 'bot_conversations',
    'bot_execution_control', 'bot_execution_control_audit',
    'bot_job_audit', 'bot_jobs', 'bot_memories', 'bot_messages',
    'bot_proposal_audit', 'bot_proposals', 'bot_task_edit_proposals',
    'daily_logs', 'tasks', 'workbook_drafts', 'workbooks',
    'companies', 'company_members'
  )
  and (roles @> array['public']::name[] or roles @> array['anon']::name[])
order by tablename, policyname;

-- 4) RLS enabled on every scoped table. Expect relrowsecurity = true
--    for all 18 rows (16 scoped tables + companies + company_members).
select c.relname as table_name, c.relrowsecurity as rls_enabled
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in (
    'action_log', 'activity_audit', 'bot_conversations',
    'bot_execution_control', 'bot_execution_control_audit',
    'bot_job_audit', 'bot_jobs', 'bot_memories', 'bot_messages',
    'bot_proposal_audit', 'bot_proposals', 'bot_task_edit_proposals',
    'daily_logs', 'tasks', 'workbook_drafts', 'workbooks',
    'companies', 'company_members'
  )
order by c.relname;

-- 5) Stamp triggers on the 16 scoped tables. Expect 16 rows, one per table.
select event_object_table as table_name, trigger_name
from information_schema.triggers
where trigger_schema = 'public'
  and trigger_name = 'stamp_company_id_from_membership'
order by event_object_table;

-- 6) Companies and memberships summary (counts only, no personal data).
select
  (select count(*) from public.companies) as companies,
  (select count(*) from public.company_members) as memberships;
