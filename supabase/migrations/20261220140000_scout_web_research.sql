-- Scout real research slice: scout_web_research + boss_verify_scout_research.
-- Tavily basic search only (1 credit/search), owner-approved Scout task
-- only, caps: 3 searches/task, 2 tasks/day (America/Chicago), 800
-- credits/month ceiling. Findings are cited snippets in job evidence;
-- off-list domains flagged; nothing published/sent. TAVILY_API_KEY lives
-- only in Edge Function secrets (Christina added it 2026-12-20); never
-- in SQL/GitHub/chat. Pay-as-you-go stays off in Christina's Tavily
-- account: if free credits run out, Tavily errors and Scout stops.
-- Daily queue scan (scout_research_queue_scan) unchanged, still honest
-- web_accessed=false. Allowlist 22 -> 24 in handler/claim/complete/reaper.
-- No new tables. Emergency Stop blocks enqueue/claim/complete.

grant select on public.tasks to service_role;
grant select on public.bot_jobs to service_role;

-- Usage for caps: tasks today (Chicago) + credits this month.
-- Queued/working research jobs reserve 3 credits each so parallel
-- enqueues cannot overshoot the monthly ceiling.
create or replace function public.scout_research_usage(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_today int;
  v_credits int;
begin
  select pg_catalog.count(*) into v_today
    from public.bot_jobs
    where user_id = p_user_id and action_type = 'scout_web_research'
      and (created_at at time zone 'America/Chicago')::date =
          (pg_catalog.now() at time zone 'America/Chicago')::date
      and status <> 'cancelled';
  select coalesce(pg_catalog.sum(case
           when status = 'completed'
             then coalesce((output_payload ->> 'credits_used')::int, 3)
           when status in ('queued','working','retry_wait') then 3
           else 0 end), 0) into v_credits
    from public.bot_jobs
    where user_id = p_user_id and action_type = 'scout_web_research'
      and pg_catalog.date_trunc('month', created_at at time zone 'America/Chicago') =
          pg_catalog.date_trunc('month', pg_catalog.now() at time zone 'America/Chicago');
  return pg_catalog.jsonb_build_object(
    'tasks_today', v_today, 'max_tasks_per_day', 2,
    'credits_this_month', v_credits, 'max_credits_per_month', 800);
end;
$function$;

create or replace function public.scout_research_task_check(
  p_user_id uuid, p_task_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare v_task public.tasks%rowtype;
begin
  select * into v_task from public.tasks
    where id = p_task_id and user_id = p_user_id;
  if not found then raise exception 'Task not found for this owner'; end if;
  return pg_catalog.jsonb_build_object(
    'id', v_task.id, 'title', v_task.title, 'category', v_task.category,
    'assigned_to', v_task.assigned_to,
    'approval_required', v_task.approval_required,
    'approval_status', v_task.approval_status,
    'owner_approved_at', v_task.owner_approved_at,
    'owner_approved_by', v_task.owner_approved_by);
end;
$function$;

create or replace function public.enqueue_scout_research(
  p_user_id uuid, p_task_id uuid, p_requested_by text default 'Boss Bot')
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_key text := 'scout-research:' || p_task_id::text;
  v_job public.bot_jobs%rowtype;
  v_task public.tasks%rowtype;
  v_usage jsonb;
begin
  if p_user_id is null or p_task_id is null then
    raise exception 'Owner and task are required';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 0));
  if exists (select 1 from public.bot_execution_control
             where user_id = p_user_id and is_stopped) then
    raise exception 'Bot execution is stopped for this owner';
  end if;
  select * into v_task from public.tasks
    where id = p_task_id and user_id = p_user_id for update;
  if not found then raise exception 'Task not found for this owner'; end if;
  if not exists (
    select 1 from pg_catalog.regexp_split_to_table(coalesce(v_task.assigned_to,''), ',') t
    where pg_catalog.lower(pg_catalog.trim(t)) in ('scout','scout bot')
  ) then
    raise exception 'Task is not assigned to Scout';
  end if;
  if v_task.approval_required and not (
       v_task.approval_status = 'approved'
       and v_task.owner_approved_by = p_user_id
       and v_task.owner_approved_at is not null) then
    raise exception 'Task requires owner approval before Scout can research it';
  end if;
  -- Idempotent re-enqueue returns existing job without consuming caps.
  select * into v_job from public.bot_jobs where idempotency_key = v_key;
  if v_job.id is not null then
    return pg_catalog.jsonb_build_object('job_id', v_job.id,
      'job_status', v_job.status, 'created', false, 'idempotency_key', v_key);
  end if;
  v_usage := public.scout_research_usage(p_user_id);
  if (v_usage ->> 'tasks_today')::int >= 2 then
    raise exception 'Scout daily cap reached (2 research tasks/day)';
  end if;
  if (v_usage ->> 'credits_this_month')::int + 3 > 800 then
    raise exception 'Scout monthly credit cap reached (800); stopping, not spending';
  end if;
  insert into public.bot_jobs (
    user_id, bot_name, title, instructions, status, priority, job_kind,
    action_type, input_payload, approval_required, approval_status,
    max_attempts, idempotency_key, requested_by_bot, next_attempt_at,
    attempt_count, created_at, updated_at, task_id
  ) values (
    p_user_id, 'Scout',
    'Scout research: ' || pg_catalog.left(v_task.title, 160),
    'Tavily basic search (max 3) on this owner-approved task only. ' ||
    'Store cited snippets with source URLs; flag off-list domains; ' ||
    'publish nothing.',
    'queued', 'medium', 'action', 'scout_web_research',
    pg_catalog.jsonb_build_object('task_id', p_task_id),
    false, 'not_required', 3, v_key,
    coalesce(p_requested_by, 'Boss Bot'), pg_catalog.now(),
    0, pg_catalog.now(), pg_catalog.now(), p_task_id
  )
  on conflict (idempotency_key) where idempotency_key is not null do nothing
  returning * into v_job;
  if v_job.id is null then
    select * into v_job from public.bot_jobs where idempotency_key = v_key;
    return pg_catalog.jsonb_build_object('job_id', v_job.id,
      'job_status', v_job.status, 'created', false, 'idempotency_key', v_key);
  end if;
  return pg_catalog.jsonb_build_object('job_id', v_job.id,
    'job_status', v_job.status, 'created', true, 'idempotency_key', v_key,
    'usage', v_usage);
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
      and j.action_type in ('deadline_scan', 'boss_verify_deadline_scan', 'tasky_execute_task', 'boss_verify_tasky_task', 'brainy_analysis_scan', 'boss_verify_brainy_scan', 'secretary_daily_report', 'boss_verify_secretary_report', 'pm_delivery_scan', 'boss_verify_pm_scan', 'build_records_scan', 'boss_verify_build_scan', 'security_board_scan', 'boss_verify_security_scan', 'cheer_wins_verify', 'boss_verify_cheer_wins', 'doc_metadata_scan', 'boss_verify_doc_scan', 'maily_draft', 'boss_verify_maily_draft', 'scout_research_queue_scan', 'boss_verify_scout_scan', 'scout_web_research', 'boss_verify_scout_research')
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
      and action_type in ('deadline_scan', 'boss_verify_deadline_scan', 'tasky_execute_task', 'boss_verify_tasky_task', 'brainy_analysis_scan', 'boss_verify_brainy_scan', 'secretary_daily_report', 'boss_verify_secretary_report', 'pm_delivery_scan', 'boss_verify_pm_scan', 'build_records_scan', 'boss_verify_build_scan', 'security_board_scan', 'boss_verify_security_scan', 'cheer_wins_verify', 'boss_verify_cheer_wins', 'doc_metadata_scan', 'boss_verify_doc_scan', 'maily_draft', 'boss_verify_maily_draft', 'scout_research_queue_scan', 'boss_verify_scout_scan', 'scout_web_research', 'boss_verify_scout_research')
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


  if v_job.action_type = 'scout_web_research' then
    -- Structural caps/citation enforcement: completion REFUSED unless
    -- cited findings, basic-search credits within cap, published=false.
    if p_output ->> 'action' is distinct from 'scout_web_research'
       or p_output ->> 'task_id' is distinct from (v_job.input_payload ->> 'task_id')
       or p_output ->> 'provider' is distinct from 'tavily'
       or coalesce((p_output ->> 'web_accessed')::boolean, false) is not true
       or coalesce((p_output ->> 'published')::boolean, true)
       or coalesce(p_output ->> 'searches_used', '') !~ '^[1-3]$'
       or coalesce(p_output ->> 'credits_used', '') is distinct from (p_output ->> 'searches_used')
       or coalesce(p_output ->> 'findings_count', '') !~ '^[1-9][0-9]*$'
       or (p_output ->> 'findings_count')::int > 10
       or pg_catalog.jsonb_typeof(p_output -> 'findings') <> 'array'
       or pg_catalog.jsonb_array_length(p_output -> 'findings') <> (p_output ->> 'findings_count')::int
       or exists (
         select 1 from pg_catalog.jsonb_array_elements(p_output -> 'findings') f
         where coalesce(f ->> 'url', '') !~ '^https?://'
            or coalesce(f ->> 'snippet', '') = ''
            or coalesce(f ->> 'domain', '') = ''
            or coalesce(f ->> 'accessed_at', '') = ''
       )
       or p_output -> 'researched_at' is null then
      raise exception 'scout_web_research evidence must include action, matching task_id, provider=tavily, web_accessed=true, published=false, 1-3 searches/credits, 1-10 cited findings with url/snippet/domain/accessed_at, researched_at';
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


  if v_job.action_type = 'scout_web_research' then
    insert into public.bot_jobs (
      user_id, bot_name, title, instructions, status, priority, job_kind,
      action_type, input_payload, approval_required, approval_status,
      max_attempts, idempotency_key, parent_job_id, requested_by_bot, next_attempt_at,
      attempt_count, created_at, updated_at
    ) values (
      v_job.user_id, 'Boss Bot',
      'Verify Scout research ' || v_job.id::text,
      'Check Scout findings are cited, domains/flags correct, caps and ' ||
      'owner-approval gate respected, published=false. Do not re-search. ' ||
      'Record verified=true only on an exact match.',
      'queued', 'medium', 'action',
      'boss_verify_scout_research',
      pg_catalog.jsonb_build_object('parent_job_id', v_job.id,
                                    'task_id', p_output -> 'task_id'),
      false, 'not_required', 3,
      'boss-verify-scout-research:' || v_job.id::text,
      v_job.id, 'Scout', pg_catalog.now(),
      0, pg_catalog.now(), pg_catalog.now()
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id into v_child_id;
    if v_child_id is null then
      select id into v_child_id from public.bot_jobs
        where idempotency_key = 'boss-verify-scout-research:' || v_job.id::text;
    end if;
  end if;

  if v_job.action_type in ('boss_verify_deadline_scan', 'boss_verify_tasky_task', 'boss_verify_brainy_scan', 'boss_verify_secretary_report', 'boss_verify_pm_scan', 'boss_verify_build_scan', 'boss_verify_security_scan', 'boss_verify_cheer_wins', 'boss_verify_doc_scan', 'boss_verify_maily_draft', 'boss_verify_scout_scan', 'scout_web_research', 'boss_verify_scout_research')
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
      and action_type in ('deadline_scan', 'boss_verify_deadline_scan', 'tasky_execute_task', 'boss_verify_tasky_task', 'brainy_analysis_scan', 'boss_verify_brainy_scan', 'secretary_daily_report', 'boss_verify_secretary_report', 'pm_delivery_scan', 'boss_verify_pm_scan', 'build_records_scan', 'boss_verify_build_scan', 'security_board_scan', 'boss_verify_security_scan', 'cheer_wins_verify', 'boss_verify_cheer_wins', 'doc_metadata_scan', 'boss_verify_doc_scan', 'maily_draft', 'boss_verify_maily_draft', 'scout_research_queue_scan', 'boss_verify_scout_scan', 'scout_web_research', 'boss_verify_scout_research')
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

revoke all on function public.enqueue_scout_research(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.scout_research_task_check(uuid, uuid) from public, anon, authenticated;
revoke all on function public.scout_research_usage(uuid) from public, anon, authenticated;
revoke all on function public.claim_next_bot_worker_job(text) from public, anon, authenticated;
revoke all on function public.complete_bot_worker_job(uuid, uuid, text, jsonb, text) from public, anon, authenticated;
revoke all on function public.reap_expired_bot_jobs() from public, anon, authenticated;
grant execute on function public.enqueue_scout_research(uuid, uuid, text) to service_role;
grant execute on function public.scout_research_task_check(uuid, uuid) to service_role;
grant execute on function public.scout_research_usage(uuid) to service_role;
grant execute on function public.claim_next_bot_worker_job(text) to service_role;
grant execute on function public.complete_bot_worker_job(uuid, uuid, text, jsonb, text) to service_role;
grant execute on function public.reap_expired_bot_jobs() to service_role;
