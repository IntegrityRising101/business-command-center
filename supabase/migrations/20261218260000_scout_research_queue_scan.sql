-- Bot Execution Engine, Scout slice: `scout_research_queue_scan`
-- + Boss verification `boss_verify_scout_scan`.
--
-- Approved by Christina 2026-12-18 after Deadline, Tasky, Brainy,
-- Secretary, Program Manager, Build Secretary, Security Monitor,
-- Cheer, Doc, and Maily proofs -- the last of the twelve bots.
-- Honest research QUEUE report only. Research tasks are identified by
-- assignee: a comma-separated assigned_to token equal
-- (case-insensitive) to 'Scout' (canonical name in BotTeam.jsx /
-- App.jsx) or 'Scout Bot' (live value: Christina's 2026-12-18 check
-- showed 8 tasks assigned 'Scout Bot', plus 'Scout' inside
-- multi-assignee strings). Counts: total/open/done/blocked/overdue/
-- undated, lacking source evidence (stated heuristic: no URL in
-- notes/expected_outcome), by status, open by category, oldest open
-- capped 25.
-- HARD LINES: no web access, no findings, nothing invented --
-- evidence carries web_accessed=false and findings_count=0, enforced
-- below. Real research is a later slice needing a search tool, a
-- citations store (Christina decides), and source-per-claim rules.
-- No new tables.
--
-- Approval policy: read-only, approval_required=false,
-- approval_status='not_required'. Enqueue by secret holder / Boss.
-- Emergency Stop blocks enqueue, claim, and completion. Audit via the
-- existing bot_jobs_execution_audit trigger. Allowlist grows from
-- twenty types to twenty-two in all four places (handler.ts, claim,
-- complete, reaper). Grants included up front. pg_cron stays off.
-- SCHEMA CHECK BEFORE PASTING: Christina runs the read-only queries in
-- docs/BOT_EXECUTION_ENGINE.md (Scout section) and Sunny reconciles
-- any assignee/category difference before this migration is pasted.

grant select on public.tasks to service_role;
grant select on public.bot_jobs to service_role;

-- Enqueue a Scout research queue scan (idempotent per owner per day)
create or replace function public.enqueue_scout_scan(
  p_user_id uuid,
  p_scan_date date default null,
  p_requested_by text default 'Boss Bot'
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_date date := coalesce(p_scan_date, current_date);
  v_key text := 'scout-scan:' || p_user_id::text || ':' || v_date::text;
  v_job public.bot_jobs%rowtype;
  v_stopped boolean;
begin
  if p_user_id is null then
    raise exception 'Owner is required';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 0));
  select is_stopped into v_stopped from public.bot_execution_control where user_id = p_user_id;
  if coalesce(v_stopped, false) then
    raise exception 'Bot execution is stopped for this owner';
  end if;

  insert into public.bot_jobs (
    user_id, bot_name, title, instructions, status, priority, job_kind,
    action_type, input_payload, approval_required, approval_status,
    max_attempts, idempotency_key, requested_by_bot, next_attempt_at,
    attempt_count, created_at, updated_at
  ) values (
    p_user_id, 'Scout',
    'Scout research queue scan ' || v_date::text,
    'Report the research queue honestly: tasks whose assigned_to token ' ||
    'is Scout or Scout Bot, counts, missing source URLs, oldest open. ' ||
    'No web access, no findings, nothing invented.',
    'queued', 'medium', 'action',
    'scout_research_queue_scan',
    pg_catalog.jsonb_build_object('scan_date', v_date),
    false, 'not_required', 3, v_key,
    coalesce(p_requested_by, 'Boss Bot'), pg_catalog.now(),
    0, pg_catalog.now(), pg_catalog.now()
  )
  on conflict (idempotency_key) where idempotency_key is not null do nothing
  returning * into v_job;

  if v_job.id is null then
    select * into v_job from public.bot_jobs where idempotency_key = v_key;
    return pg_catalog.jsonb_build_object(
      'job_id', v_job.id, 'job_status', v_job.status, 'created', false,
      'idempotency_key', v_key);
  end if;
  return pg_catalog.jsonb_build_object(
    'job_id', v_job.id, 'job_status', v_job.status, 'created', true,
    'idempotency_key', v_key);
end;
$function$;

-- Allowlist updates: claim / complete / reaper now include the Scout types.
create or replace function public.claim_next_bot_worker_job(p_worker_id text)
returns setof public.bot_jobs
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_job public.bot_jobs%rowtype;
begin
  if p_worker_id is distinct from 'integrity-bot-worker' then
    raise exception 'Unrecognized worker';
  end if;

  select j.* into v_job
    from public.bot_jobs j
    where j.job_kind = 'action'
      and j.action_type in ('deadline_scan', 'boss_verify_deadline_scan', 'tasky_execute_task', 'boss_verify_tasky_task', 'brainy_analysis_scan', 'boss_verify_brainy_scan', 'secretary_daily_report', 'boss_verify_secretary_report', 'pm_delivery_scan', 'boss_verify_pm_scan', 'build_records_scan', 'boss_verify_build_scan', 'security_board_scan', 'boss_verify_security_scan', 'cheer_wins_verify', 'boss_verify_cheer_wins', 'doc_metadata_scan', 'boss_verify_doc_scan', 'maily_draft', 'boss_verify_maily_draft', 'scout_research_queue_scan', 'boss_verify_scout_scan')
      and j.status in ('queued', 'retry_wait')
      and j.next_attempt_at <= pg_catalog.now()
      and j.attempt_count < j.max_attempts
      and (not j.approval_required or j.approval_status = 'approved')
      and not exists (
        select 1 from public.bot_execution_control c
        where c.user_id = j.user_id and c.is_stopped
      )
    order by case j.priority when 'high' then 0 when 'medium' then 1 else 2 end,
             j.created_at
    limit 1
    for update of j skip locked;

  if v_job.id is null then return; end if;

  -- Serialize with stop/resume for this owner, then re-check the stop.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_job.user_id::text, 0));
  if exists (select 1 from public.bot_execution_control c
             where c.user_id = v_job.user_id and c.is_stopped) then
    return;
  end if;

  return query update public.bot_jobs j
    set status = 'working',
        attempt_count = j.attempt_count + 1,
        claimed_at = pg_catalog.now(),
        lease_expires_at = pg_catalog.now() + interval '5 minutes',
        worker_id = p_worker_id,
        claim_token = pg_catalog.gen_random_uuid(),
        started_at = coalesce(j.started_at, pg_catalog.now()),
        updated_at = pg_catalog.now()
    where j.id = v_job.id
      and j.status in ('queued', 'retry_wait')
    returning j.*;
end;
$function$;

create or replace function public.complete_bot_worker_job(
  p_job_id uuid,
  p_claim_token uuid,
  p_worker_id text,
  p_output jsonb,
  p_result text
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_job public.bot_jobs%rowtype;
  v_child_id uuid;
begin
  if p_worker_id is distinct from 'integrity-bot-worker' then
    raise exception 'Unrecognized worker';
  end if;
  if p_output is null or pg_catalog.jsonb_typeof(p_output) <> 'object' then
    raise exception 'Evidence output_payload object is required';
  end if;
  select user_id into v_job.user_id from public.bot_jobs where id = p_job_id;
  if v_job.user_id is null then raise exception 'Job not found'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_job.user_id::text, 0));
  if exists (select 1 from public.bot_execution_control c
             where c.user_id = v_job.user_id and c.is_stopped) then
    raise exception 'Bot execution is stopped for this owner';
  end if;

  select * into v_job from public.bot_jobs
    where id = p_job_id and status = 'working'
      and claim_token = p_claim_token and worker_id = p_worker_id
      and action_type in ('deadline_scan', 'boss_verify_deadline_scan', 'tasky_execute_task', 'boss_verify_tasky_task', 'brainy_analysis_scan', 'boss_verify_brainy_scan', 'secretary_daily_report', 'boss_verify_secretary_report', 'pm_delivery_scan', 'boss_verify_pm_scan', 'build_records_scan', 'boss_verify_build_scan', 'security_board_scan', 'boss_verify_security_scan', 'cheer_wins_verify', 'boss_verify_cheer_wins', 'doc_metadata_scan', 'boss_verify_doc_scan', 'maily_draft', 'boss_verify_maily_draft', 'scout_research_queue_scan', 'boss_verify_scout_scan')
    for update;
  if not found then raise exception 'Job claim is stale or not allowlisted'; end if;

  if v_job.action_type = 'deadline_scan' then
    if p_output ->> 'action' is distinct from 'deadline_scan'
       or p_output -> 'scanned_at' is null
       or p_output -> 'counts' is null then
      raise exception 'deadline_scan evidence must include action, scanned_at, counts';
    end if;
  end if;

  if v_job.action_type = 'tasky_execute_task' then
    if p_output ->> 'action' is distinct from 'tasky_execute_task'
       or p_output ->> 'task_id' is null
       or p_output ->> 'before_status' is null
       or p_output ->> 'after_status' not in ('In Progress', 'Blocked', 'Done')
       or p_output -> 'steps' is null
       or p_output -> 'executed_at' is null then
      raise exception 'tasky_execute_task evidence must include action, task_id, before_status, after_status, steps, executed_at';
    end if;
  end if;

  if v_job.action_type = 'brainy_analysis_scan' then
    if p_output ->> 'action' is distinct from 'brainy_analysis_scan'
       or p_output -> 'scanned_at' is null
       or p_output -> 'counts' is null
       or p_output -> 'by_status' is null
       or p_output -> 'open_by_assignee' is null
       or p_output -> 'recommendations' is null then
      raise exception 'brainy_analysis_scan evidence must include action, scanned_at, counts, by_status, open_by_assignee, recommendations';
    end if;
  end if;

  if v_job.action_type = 'secretary_daily_report' then
    if p_output ->> 'action' is distinct from 'secretary_daily_report'
       or p_output -> 'scanned_at' is null
       or p_output ->> 'report_date' is distinct from (v_job.input_payload ->> 'report_date')
       or p_output -> 'counts' is null
       or pg_catalog.jsonb_typeof(p_output -> 'counts') <> 'object'
       or exists (
         select 1 from pg_catalog.jsonb_each_text(p_output -> 'counts') e
         where e.value !~ '^[0-9]+$'
       ) then
      raise exception 'secretary_daily_report evidence must include action, scanned_at, matching report_date, non-negative integer counts';
    end if;
  end if;

  if v_job.action_type = 'pm_delivery_scan' then
    if p_output ->> 'action' is distinct from 'pm_delivery_scan'
       or p_output -> 'scanned_at' is null
       or p_output ->> 'scan_date' is distinct from (v_job.input_payload ->> 'scan_date')
       or p_output -> 'lanes' is null
       or pg_catalog.jsonb_typeof(p_output -> 'lanes') <> 'object'
       or coalesce(p_output ->> 'total_open', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'risk_count', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'multi_assignee_count', '') !~ '^[0-9]+$' then
      raise exception 'pm_delivery_scan evidence must include action, scanned_at, matching scan_date, lanes object, non-negative integer counts';
    end if;
  end if;

  if v_job.action_type = 'build_records_scan' then
    if p_output ->> 'action' is distinct from 'build_records_scan'
       or p_output -> 'scanned_at' is null
       or p_output ->> 'scan_date' is distinct from (v_job.input_payload ->> 'scan_date')
       or p_output -> 'by_category' is null
       or pg_catalog.jsonb_typeof(p_output -> 'by_category') <> 'object'
       or coalesce(p_output ->> 'total_open', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'stale_count', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'missing_outcome_count', '') !~ '^[0-9]+$' then
      raise exception 'build_records_scan evidence must include action, scanned_at, matching scan_date, by_category object, non-negative integer counts';
    end if;
  end if;

  if v_job.action_type = 'security_board_scan' then
    if p_output ->> 'action' is distinct from 'security_board_scan'
       or p_output -> 'scanned_at' is null
       or p_output ->> 'scan_date' is distinct from (v_job.input_payload ->> 'scan_date')
       or p_output -> 'jobs_by_status' is null
       or pg_catalog.jsonb_typeof(p_output -> 'jobs_by_status') <> 'object'
       or p_output -> 'jobs_by_action_type' is null
       or pg_catalog.jsonb_typeof(p_output -> 'jobs_by_action_type') <> 'object'
       or coalesce(p_output ->> 'non_allowlisted_count', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'awaiting_approval_count', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'unverified_old_count', '') !~ '^[0-9]+$' then
      raise exception 'security_board_scan evidence must include action, scanned_at, matching scan_date, jobs_by_status/jobs_by_action_type objects, non-negative integer counts';
    end if;
  end if;

  if v_job.action_type = 'cheer_wins_verify' then
    if p_output ->> 'action' is distinct from 'cheer_wins_verify'
       or p_output -> 'scanned_at' is null
       or p_output ->> 'scan_date' is distinct from (v_job.input_payload ->> 'scan_date')
       or p_output ->> 'match_method' is distinct from 'normalized-title-containment'
       or coalesce((p_output ->> 'posted')::boolean, true)
       or coalesce(p_output ->> 'done_count', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'wins_count', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'missing_win_count', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'orphan_win_count', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'ambiguous_count', '') !~ '^[0-9]+$' then
      raise exception 'cheer_wins_verify evidence must include action, scanned_at, matching scan_date, match_method, posted=false, non-negative integer counts';
    end if;
  end if;

  if v_job.action_type = 'doc_metadata_scan' then
    if p_output ->> 'action' is distinct from 'doc_metadata_scan'
       or p_output -> 'scanned_at' is null
       or p_output ->> 'scan_date' is distinct from (v_job.input_payload ->> 'scan_date')
       or p_output ->> 'bucket' is distinct from 'private-documents'
       or coalesce((p_output ->> 'contents_read')::boolean, true)
       or coalesce((p_output ->> 'modified')::boolean, true)
       or p_output -> 'folders' is null
       or pg_catalog.jsonb_typeof(p_output -> 'folders') <> 'object'
       or coalesce(p_output ->> 'total_objects', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'total_bytes', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'needs_review_count', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'unfiled_count', '') !~ '^[0-9]+$' then
      raise exception 'doc_metadata_scan evidence must include action, scanned_at, matching scan_date, bucket, contents_read=false, modified=false, folders object, non-negative integer counts';
    end if;
  end if;

  if v_job.action_type = 'maily_draft' then
    -- Structural draft-only enforcement: completion is REFUSED unless the
    -- evidence is a pending draft with sent=false. There is no send
    -- action type to complete instead.
    if p_output ->> 'action' is distinct from 'maily_draft'
       or p_output ->> 'task_id' is distinct from (v_job.input_payload ->> 'task_id')
       or coalesce(p_output ->> 'draft_subject', '') = ''
       or coalesce(p_output ->> 'draft_body', '') = ''
       or p_output ->> 'draft_status' is distinct from 'pending_owner_approval'
       or coalesce((p_output ->> 'sent')::boolean, true)
       or p_output ->> 'template_version' is distinct from 'maily-template-v1'
       or p_output -> 'created_at' is null then
      raise exception 'maily_draft evidence must include action, matching task_id, draft_subject, draft_body, draft_status=pending_owner_approval, sent=false, template_version, created_at';
    end if;
  end if;

  if v_job.action_type = 'scout_research_queue_scan' then
    -- Structural honesty enforcement: completion is REFUSED unless the
    -- evidence is a queue report with web_accessed=false and
    -- findings_count=0. There is no web-research action to complete.
    if p_output ->> 'action' is distinct from 'scout_research_queue_scan'
       or p_output -> 'scanned_at' is null
       or p_output ->> 'scan_date' is distinct from (v_job.input_payload ->> 'scan_date')
       or coalesce(p_output ->> 'identification_rule', '') = ''
       or coalesce((p_output ->> 'web_accessed')::boolean, true)
       or coalesce(p_output ->> 'findings_count', '') <> '0'
       or coalesce(p_output ->> 'research_total', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'research_open', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'missing_evidence_count', '') !~ '^[0-9]+$'
       or coalesce(p_output ->> 'overdue_count', '') !~ '^[0-9]+$' then
      raise exception 'scout_research_queue_scan evidence must include action, scanned_at, matching scan_date, identification_rule, web_accessed=false, findings_count=0, non-negative integer counts';
    end if;
  end if;

  update public.bot_jobs
    set status = 'completed',
        output_payload = p_output,
        result = pg_catalog.left(coalesce(p_result, ''), 4000),
        completed_at = pg_catalog.now(),
        updated_at = pg_catalog.now()
    where id = v_job.id and claim_token = p_claim_token and worker_id = p_worker_id
    returning * into v_job;
  if not found then raise exception 'Job completion claim was lost'; end if;

  if v_job.action_type = 'deadline_scan' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify deadline scan ' || v_job.id::text,
      'Re-scan open tasks and check the Deadline Bot evidence counts match. ' ||
      'Record verified=true only on an exact match.',
      'queued', 'medium', 'action',
      'boss_verify_deadline_scan',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'scan_date', v_job.input_payload -> 'scan_date'),
      false, 'not_required', 3,
      'boss-verify:' || v_job.id::text,
      v_job.id, 'Deadline Bot', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type = 'tasky_execute_task' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify Tasky task ' || v_job.id::text,
      'Re-read the task and check Tasky evidence (assignment, after_status, ' ||
      'step counts) matches. Record verified=true only on an exact match.',
      'queued', 'medium', 'action',
      'boss_verify_tasky_task',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'task_id', p_output -> 'task_id'),
      false, 'not_required', 3,
      'boss-verify-tasky:' || v_job.id::text,
      v_job.id, 'Tasky', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-tasky:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type = 'brainy_analysis_scan' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify Brainy analysis ' || v_job.id::text,
      'Re-scan tasks and check the Brainy evidence counts and breakdowns match. ' ||
      'Record verified=true only on an exact match.',
      'queued', 'medium', 'action',
      'boss_verify_brainy_scan',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'scan_date', v_job.input_payload -> 'scan_date'),
      false, 'not_required', 3,
      'boss-verify-brainy:' || v_job.id::text,
      v_job.id, 'Brainy', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-brainy:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type = 'secretary_daily_report' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify Secretary report ' || v_job.id::text,
      'Recount the report windows and check the Secretary evidence counts ' ||
      'and title lists match. Record verified=true only on an exact match.',
      'queued', 'medium', 'action',
      'boss_verify_secretary_report',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'report_date', v_job.input_payload -> 'report_date'),
      false, 'not_required', 3,
      'boss-verify-secretary:' || v_job.id::text,
      v_job.id, 'Secretary', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-secretary:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type = 'pm_delivery_scan' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify Program Manager scan ' || v_job.id::text,
      'Recount lanes, risks, and multi-assignee flags and check the ' ||
      'Program Manager evidence matches. Record verified=true only on ' ||
      'an exact match.',
      'queued', 'medium', 'action',
      'boss_verify_pm_scan',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'scan_date', v_job.input_payload -> 'scan_date'),
      false, 'not_required', 3,
      'boss-verify-pm:' || v_job.id::text,
      v_job.id, 'Program Manager Bot', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-pm:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type = 'build_records_scan' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify Build Secretary scan ' || v_job.id::text,
      'Recount build records and check the Build Secretary evidence ' ||
      'counts and lists match. Record verified=true only on an exact match.',
      'queued', 'medium', 'action',
      'boss_verify_build_scan',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'scan_date', v_job.input_payload -> 'scan_date'),
      false, 'not_required', 3,
      'boss-verify-build:' || v_job.id::text,
      v_job.id, 'Build Secretary Bot', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-build:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type = 'security_board_scan' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify Security board scan ' || v_job.id::text,
      'Recount board and job log and check the Security Monitor ' ||
      'evidence counts and lists match. Record verified=true only on ' ||
      'an exact match.',
      'queued', 'medium', 'action',
      'boss_verify_security_scan',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'scan_date', v_job.input_payload -> 'scan_date'),
      false, 'not_required', 3,
      'boss-verify-security:' || v_job.id::text,
      v_job.id, 'Security & Policy Monitor', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-security:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type = 'cheer_wins_verify' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify Cheer wins ' || v_job.id::text,
      'Recount Done tasks and wins, rematch by normalized title, and ' ||
      'check the Cheer evidence counts and lists match. Record ' ||
      'verified=true only on an exact match. Never post anything.',
      'queued', 'medium', 'action',
      'boss_verify_cheer_wins',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'scan_date', v_job.input_payload -> 'scan_date'),
      false, 'not_required', 3,
      'boss-verify-cheer:' || v_job.id::text,
      v_job.id, 'Cheer Bot', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-cheer:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type = 'doc_metadata_scan' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify Doc metadata scan ' || v_job.id::text,
      'Re-list storage metadata and check the Doc evidence counts ' ||
      'and folders match. Record verified=true only on an exact ' ||
      'match. Never read contents or modify anything.',
      'queued', 'medium', 'action',
      'boss_verify_doc_scan',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'scan_date', v_job.input_payload -> 'scan_date'),
      false, 'not_required', 3,
      'boss-verify-doc:' || v_job.id::text,
      v_job.id, 'Doc Bot', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-doc:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type = 'maily_draft' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify Maily draft ' || v_job.id::text,
      'Re-read the task, rebuild the template draft, and check the ' ||
      'Maily evidence matches, is pending owner approval, sent=false, ' ||
      'and no send-type job exists. Record verified=true only on an ' ||
      'exact match. Never send anything.',
      'queued', 'medium', 'action',
      'boss_verify_maily_draft',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'task_id', p_output -> 'task_id'),
      false, 'not_required', 3,
      'boss-verify-maily:' || v_job.id::text,
      v_job.id, 'Maily', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-maily:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type = 'scout_research_queue_scan' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify Scout research queue scan ' || v_job.id::text,
      'Re-scan tasks with the same Scout identification rule and check ' ||
      'the queue counts and lists match, web_accessed=false, ' ||
      'findings_count=0. Record verified=true only on an exact match. ' ||
      'Never access the web or invent findings.',
      'queued', 'medium', 'action',
      'boss_verify_scout_scan',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'scan_date', v_job.input_payload -> 'scan_date'),
      false, 'not_required', 3,
      'boss-verify-scout:' || v_job.id::text,
      v_job.id, 'Scout', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-scout:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type in ('boss_verify_deadline_scan', 'boss_verify_tasky_task', 'boss_verify_brainy_scan', 'boss_verify_secretary_report', 'boss_verify_pm_scan', 'boss_verify_build_scan', 'boss_verify_security_scan', 'boss_verify_cheer_wins', 'boss_verify_doc_scan', 'boss_verify_maily_draft', 'boss_verify_scout_scan')
     and coalesce((p_output ->> 'verified')::boolean, false)
     and v_job.parent_job_id is not null then
    update public.bot_jobs
      set verified_by = 'Boss Bot',
          verified_at = pg_catalog.now(),
          verification_payload = p_output,
          updated_at = pg_catalog.now()
      where id = v_job.parent_job_id and user_id = v_job.user_id;
  end if;

  return pg_catalog.jsonb_build_object(
    'job_id', v_job.id, 'job_status', v_job.status,
    'action_type', v_job.action_type, 'verification_job_id', v_child_id);
end;
$function$;

create or replace function public.reap_expired_bot_jobs()
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_count integer;
begin
  with expired as (
    select id from public.bot_jobs
    where status = 'working'
      and action_type in ('deadline_scan', 'boss_verify_deadline_scan', 'tasky_execute_task', 'boss_verify_tasky_task', 'brainy_analysis_scan', 'boss_verify_brainy_scan', 'secretary_daily_report', 'boss_verify_secretary_report', 'pm_delivery_scan', 'boss_verify_pm_scan', 'build_records_scan', 'boss_verify_build_scan', 'security_board_scan', 'boss_verify_security_scan', 'cheer_wins_verify', 'boss_verify_cheer_wins', 'doc_metadata_scan', 'boss_verify_doc_scan', 'maily_draft', 'boss_verify_maily_draft', 'scout_research_queue_scan', 'boss_verify_scout_scan')
      and lease_expires_at is not null
      and lease_expires_at < pg_catalog.now()
    for update skip locked
  )
  update public.bot_jobs j
    set status = case when j.attempt_count >= j.max_attempts then 'failed' else 'retry_wait' end,
        failure_code = case when j.attempt_count >= j.max_attempts
                            then 'dead_letter' else 'lease_expired' end,
        error = coalesce(j.error, 'Worker lease expired before completion.'),
        next_attempt_at = pg_catalog.now(),
        claim_token = null, lease_expires_at = null,
        completed_at = case when j.attempt_count >= j.max_attempts
                            then pg_catalog.now() else j.completed_at end,
        updated_at = pg_catalog.now()
    from expired e
    where j.id = e.id;
  get diagnostics v_count = row_count;
  return v_count;
end;
$function$;
-- Permissions: service_role only, like the existing execution RPCs.
revoke all on function public.enqueue_scout_scan(uuid, date, text) from public, anon, authenticated;
revoke all on function public.claim_next_bot_worker_job(text) from public, anon, authenticated;
revoke all on function public.complete_bot_worker_job(uuid, uuid, text, jsonb, text) from public, anon, authenticated;
revoke all on function public.reap_expired_bot_jobs() from public, anon, authenticated;
grant execute on function public.enqueue_scout_scan(uuid, date, text) to service_role;
grant execute on function public.claim_next_bot_worker_job(text) to service_role;
grant execute on function public.complete_bot_worker_job(uuid, uuid, text, jsonb, text) to service_role;
grant execute on function public.reap_expired_bot_jobs() to service_role;
