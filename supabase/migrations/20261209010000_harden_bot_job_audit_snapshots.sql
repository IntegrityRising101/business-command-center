-- Harden the existing bot-job audit trigger so it records allowlisted metadata only.
-- Historical audit rows are preserved. This does not touch bot_jobs or document storage.
-- The private owner-scoped audit table remains the source of truth for lifecycle events.

create or replace function public.audit_bot_job_execution()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_event text;
  v_actor_type text := 'system';
  v_actor_id uuid;
  v_before jsonb;
  v_after jsonb;
  v_failure_code text;
  v_old_failure_code text;
begin
  if new.job_kind <> 'action' then
    return new;
  end if;

  if pg_catalog.current_setting('request.jwt.claim.role', true) = 'authenticated' then
    v_actor_type := 'owner';
  elsif pg_catalog.current_setting('request.jwt.claim.role', true) = 'service_role' then
    v_actor_type := 'worker';
  end if;
  v_actor_id := auth.uid();

  -- Only retain machine-readable failure codes. Never copy free-form error text.
  v_failure_code := case
    when new.failure_code ~ '^[A-Z][A-Z0-9_]{0,39}$' then new.failure_code
    else null
  end;

  v_after := pg_catalog.jsonb_build_object(
    'status', new.status,
    'job_kind', new.job_kind,
    'action_type', new.action_type,
    'approval_required', new.approval_required,
    'approval_status', new.approval_status,
    'attempt_count', new.attempt_count,
    'max_attempts', new.max_attempts,
    'worker_id', new.worker_id,
    'failure_code', v_failure_code,
    'next_attempt_at', new.next_attempt_at,
    'claimed_at', new.claimed_at,
    'started_at', new.started_at,
    'completed_at', new.completed_at,
    'lease_expires_at', new.lease_expires_at
  );

  if tg_op = 'INSERT' then
    v_event := 'assignment_requested';
  else
    v_old_failure_code := case
      when old.failure_code ~ '^[A-Z][A-Z0-9_]{0,39}$' then old.failure_code
      else null
    end;

    if old.status is distinct from new.status then
      v_event := case new.status
        when 'working' then 'worker_claimed'
        when 'completed' then 'execution_succeeded'
        when 'failed' then 'execution_failed'
        when 'cancelled' then 'execution_cancelled'
        when 'blocked' then 'execution_blocked'
        when 'retry_wait' then 'execution_retry_scheduled'
        else 'job_status_changed'
      end;
    elsif old.approval_status is distinct from new.approval_status
       or old.approval_required is distinct from new.approval_required then
      v_event := 'approval_status_changed';
    elsif old.attempt_count is distinct from new.attempt_count then
      v_event := 'attempt_count_changed';
    elsif old.failure_code is distinct from new.failure_code then
      v_event := 'failure_code_changed';
    else
      return new;
    end if;

    v_before := pg_catalog.jsonb_build_object(
      'status', old.status,
      'job_kind', old.job_kind,
      'action_type', old.action_type,
      'approval_required', old.approval_required,
      'approval_status', old.approval_status,
      'attempt_count', old.attempt_count,
      'max_attempts', old.max_attempts,
      'worker_id', old.worker_id,
      'failure_code', v_old_failure_code,
      'next_attempt_at', old.next_attempt_at,
      'claimed_at', old.claimed_at,
      'started_at', old.started_at,
      'completed_at', old.completed_at,
      'lease_expires_at', old.lease_expires_at
    );
  end if;

  insert into public.bot_job_audit (
    job_id, user_id, event_type, actor_type, actor_id,
    before_snapshot, after_snapshot, metadata
  ) values (
    new.id, new.user_id, v_event, v_actor_type, v_actor_id,
    v_before, v_after,
    pg_catalog.jsonb_build_object(
      'job_kind', new.job_kind,
      'action_type', new.action_type,
      'approval_required', new.approval_required,
      'approval_status', new.approval_status,
      'attempt_count', new.attempt_count,
      'worker_id', new.worker_id,
      'failure_code', v_failure_code
    )
  );

  return new;
end;
$function$;

revoke all on function public.audit_bot_job_execution() from public, anon, authenticated, service_role;

comment on function public.audit_bot_job_execution() is
  'Writes allowlisted bot action lifecycle metadata only; never snapshots claim tokens, payloads, instructions, result text, or free-form errors.';
