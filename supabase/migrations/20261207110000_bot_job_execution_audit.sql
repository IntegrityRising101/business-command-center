-- Append-only, owner-scoped lifecycle audit for bot jobs.
-- This records safe lifecycle metadata only; it never copies payloads, claim tokens, or free-form error text.

create table if not exists public.bot_job_audit (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null check (event_type in (
    'job_created',
    'claim_attempted',
    'retry_scheduled',
    'job_completed',
    'job_failed',
    'job_blocked',
    'job_cancelled',
    'status_changed',
    'lease_changed',
    'failure_recorded'
  )),
  actor_type text not null check (actor_type in ('owner','worker','system')),
  actor_id uuid,
  job_kind text,
  action_type text,
  old_status text,
  new_status text,
  old_attempt_count integer,
  new_attempt_count integer,
  worker_id text,
  failure_code text,
  before_state jsonb,
  after_state jsonb,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default pg_catalog.now()
);

comment on table public.bot_job_audit is
  'Append-only owner-scoped audit history for bot job lifecycle events. Does not store payloads, claim tokens, or free-form error text.';
comment on column public.bot_job_audit.job_id is
  'Job identifier retained as a value rather than a foreign key so audit history survives job-row cleanup.';
create index if not exists bot_job_audit_owner_time_idx
  on public.bot_job_audit(user_id, created_at desc);
create index if not exists bot_job_audit_job_time_idx
  on public.bot_job_audit(job_id, created_at desc);

alter table public.bot_job_audit enable row level security;
revoke all on public.bot_job_audit from public, anon, authenticated, service_role;
grant select on public.bot_job_audit to authenticated;

drop policy if exists "Owners can view their bot job audit" on public.bot_job_audit;
create policy "Owners can view their bot job audit"
  on public.bot_job_audit
  for select to authenticated
  using ((select auth.uid()) = user_id);

create or replace function public.prevent_bot_job_audit_mutation()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  raise exception 'Bot job audit history is append-only';
end;
$function$;

revoke all on function public.prevent_bot_job_audit_mutation() from public, anon, authenticated, service_role;

drop trigger if exists bot_job_audit_no_update_delete on public.bot_job_audit;
create trigger bot_job_audit_no_update_delete
  before update or delete on public.bot_job_audit
  for each row execute function public.prevent_bot_job_audit_mutation();

drop trigger if exists bot_job_audit_no_truncate on public.bot_job_audit;
create trigger bot_job_audit_no_truncate
  before truncate on public.bot_job_audit
  for each statement execute function public.prevent_bot_job_audit_mutation();

create or replace function public.audit_bot_job_lifecycle()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_event_type text;
  v_actor_type text;
  v_actor_id uuid;
  v_before jsonb;
  v_after jsonb;
  v_new_failure_code text;
  v_old_failure_code text;
begin
  v_actor_type := case
    when pg_catalog.current_setting('request.jwt.claim.role', true) = 'authenticated' then 'owner'
    when pg_catalog.current_setting('request.jwt.claim.role', true) = 'service_role' then 'worker'
    else 'system'
  end;
  v_actor_id := auth.uid();
  v_new_failure_code := case when new.failure_code ~ '^[A-Z][A-Z0-9_]{0,39}

  if tg_op = 'INSERT' then
    v_event_type := 'job_created';
    v_before := null;
  else
    if old.attempt_count is distinct from new.attempt_count
       or (old.status is distinct from new.status and new.status = 'working') then
      v_event_type := 'claim_attempted';
    elsif old.status is distinct from new.status and new.status = 'retry_wait' then
      v_event_type := 'retry_scheduled';
    elsif old.status is distinct from new.status and new.status = 'completed' then
      v_event_type := 'job_completed';
    elsif old.status is distinct from new.status and new.status = 'failed' then
      v_event_type := 'job_failed';
    elsif old.status is distinct from new.status and new.status = 'blocked' then
      v_event_type := 'job_blocked';
    elsif old.status is distinct from new.status and new.status = 'cancelled' then
      v_event_type := 'job_cancelled';
    elsif old.status is distinct from new.status then
      v_event_type := 'status_changed';
    elsif old.failure_code is distinct from new.failure_code then
      v_event_type := 'failure_recorded';
    elsif old.worker_id is distinct from new.worker_id
       or old.claimed_at is distinct from new.claimed_at then
      v_event_type := 'lease_changed';
    elsif old.next_attempt_at is distinct from new.next_attempt_at then
      v_event_type := 'retry_scheduled';
    else
      return new;
    end if;

    v_before := pg_catalog.jsonb_build_object(
      'status', old.status,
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

  v_after := pg_catalog.jsonb_build_object(
    'status', new.status,
    'attempt_count', new.attempt_count,
    'max_attempts', new.max_attempts,
    'worker_id', new.worker_id,
    'failure_code', v_new_failure_code,
    'next_attempt_at', new.next_attempt_at,
    'claimed_at', new.claimed_at,
    'started_at', new.started_at,
    'completed_at', new.completed_at,
    'lease_expires_at', new.lease_expires_at
  );

  insert into public.bot_job_audit (
    job_id, user_id, event_type, actor_type, actor_id,
    job_kind, action_type, old_status, new_status,
    old_attempt_count, new_attempt_count, worker_id, failure_code,
    before_state, after_state, metadata
  ) values (
    new.id, new.user_id, v_event_type, v_actor_type, v_actor_id,
    new.job_kind, new.action_type,
    case when tg_op = 'INSERT' then null else old.status end,
    new.status,
    case when tg_op = 'INSERT' then null else old.attempt_count end,
    new.attempt_count, new.worker_id, v_new_failure_code,
    v_before, v_after,
    pg_catalog.jsonb_build_object(
      'approval_required', new.approval_required,
      'approval_status', new.approval_status
    )
  );

  return new;
end;
$function$;

revoke all on function public.audit_bot_job_lifecycle() from public, anon, authenticated, service_role;

drop trigger if exists bot_jobs_audit_lifecycle_insert on public.bot_jobs;
create trigger bot_jobs_audit_lifecycle_insert
  after insert on public.bot_jobs
  for each row execute function public.audit_bot_job_lifecycle();

drop trigger if exists bot_jobs_audit_lifecycle_update on public.bot_jobs;
create trigger bot_jobs_audit_lifecycle_update
  after update of status, attempt_count, worker_id, claimed_at, failure_code, next_attempt_at
  on public.bot_jobs
  for each row execute function public.audit_bot_job_lifecycle();
 then new.failure_code else null end;
  if tg_op <> 'INSERT' then
    v_old_failure_code := case when old.failure_code ~ '^[A-Z][A-Z0-9_]{0,39}

  if tg_op = 'INSERT' then
    v_event_type := 'job_created';
    v_before := null;
  else
    if old.attempt_count is distinct from new.attempt_count
       or (old.status is distinct from new.status and new.status = 'working') then
      v_event_type := 'claim_attempted';
    elsif old.status is distinct from new.status and new.status = 'retry_wait' then
      v_event_type := 'retry_scheduled';
    elsif old.status is distinct from new.status and new.status = 'completed' then
      v_event_type := 'job_completed';
    elsif old.status is distinct from new.status and new.status = 'failed' then
      v_event_type := 'job_failed';
    elsif old.status is distinct from new.status and new.status = 'blocked' then
      v_event_type := 'job_blocked';
    elsif old.status is distinct from new.status and new.status = 'cancelled' then
      v_event_type := 'job_cancelled';
    elsif old.status is distinct from new.status then
      v_event_type := 'status_changed';
    elsif old.failure_code is distinct from new.failure_code then
      v_event_type := 'failure_recorded';
    elsif old.worker_id is distinct from new.worker_id
       or old.claimed_at is distinct from new.claimed_at then
      v_event_type := 'lease_changed';
    elsif old.next_attempt_at is distinct from new.next_attempt_at then
      v_event_type := 'retry_scheduled';
    else
      return new;
    end if;

    v_before := pg_catalog.jsonb_build_object(
      'status', old.status,
      'attempt_count', old.attempt_count,
      'max_attempts', old.max_attempts,
      'worker_id', old.worker_id,
      'failure_code', old.failure_code,
      'next_attempt_at', old.next_attempt_at,
      'claimed_at', old.claimed_at,
      'started_at', old.started_at,
      'completed_at', old.completed_at,
      'lease_expires_at', old.lease_expires_at
    );
  end if;

  v_after := pg_catalog.jsonb_build_object(
    'status', new.status,
    'attempt_count', new.attempt_count,
    'max_attempts', new.max_attempts,
    'worker_id', new.worker_id,
    'failure_code', new.failure_code,
    'next_attempt_at', new.next_attempt_at,
    'claimed_at', new.claimed_at,
    'started_at', new.started_at,
    'completed_at', new.completed_at,
    'lease_expires_at', new.lease_expires_at
  );

  insert into public.bot_job_audit (
    job_id, user_id, event_type, actor_type, actor_id,
    job_kind, action_type, old_status, new_status,
    old_attempt_count, new_attempt_count, worker_id, failure_code,
    before_state, after_state, metadata
  ) values (
    new.id, new.user_id, v_event_type, v_actor_type, v_actor_id,
    new.job_kind, new.action_type,
    case when tg_op = 'INSERT' then null else old.status end,
    new.status,
    case when tg_op = 'INSERT' then null else old.attempt_count end,
    new.attempt_count, new.worker_id, new.failure_code,
    v_before, v_after,
    pg_catalog.jsonb_build_object(
      'approval_required', new.approval_required,
      'approval_status', new.approval_status
    )
  );

  return new;
end;
$function$;

revoke all on function public.audit_bot_job_lifecycle() from public, anon, authenticated, service_role;

drop trigger if exists bot_jobs_audit_lifecycle_insert on public.bot_jobs;
create trigger bot_jobs_audit_lifecycle_insert
  after insert on public.bot_jobs
  for each row execute function public.audit_bot_job_lifecycle();

drop trigger if exists bot_jobs_audit_lifecycle_update on public.bot_jobs;
create trigger bot_jobs_audit_lifecycle_update
  after update of status, attempt_count, worker_id, claimed_at, failure_code, next_attempt_at
  on public.bot_jobs
  for each row execute function public.audit_bot_job_lifecycle();
 then old.failure_code else null end;
  end if;

  if tg_op = 'INSERT' then
    v_event_type := 'job_created';
    v_before := null;
  else
    if old.attempt_count is distinct from new.attempt_count
       or (old.status is distinct from new.status and new.status = 'working') then
      v_event_type := 'claim_attempted';
    elsif old.status is distinct from new.status and new.status = 'retry_wait' then
      v_event_type := 'retry_scheduled';
    elsif old.status is distinct from new.status and new.status = 'completed' then
      v_event_type := 'job_completed';
    elsif old.status is distinct from new.status and new.status = 'failed' then
      v_event_type := 'job_failed';
    elsif old.status is distinct from new.status and new.status = 'blocked' then
      v_event_type := 'job_blocked';
    elsif old.status is distinct from new.status and new.status = 'cancelled' then
      v_event_type := 'job_cancelled';
    elsif old.status is distinct from new.status then
      v_event_type := 'status_changed';
    elsif old.failure_code is distinct from new.failure_code then
      v_event_type := 'failure_recorded';
    elsif old.worker_id is distinct from new.worker_id
       or old.claimed_at is distinct from new.claimed_at then
      v_event_type := 'lease_changed';
    elsif old.next_attempt_at is distinct from new.next_attempt_at then
      v_event_type := 'retry_scheduled';
    else
      return new;
    end if;

    v_before := pg_catalog.jsonb_build_object(
      'status', old.status,
      'attempt_count', old.attempt_count,
      'max_attempts', old.max_attempts,
      'worker_id', old.worker_id,
      'failure_code', old.failure_code,
      'next_attempt_at', old.next_attempt_at,
      'claimed_at', old.claimed_at,
      'started_at', old.started_at,
      'completed_at', old.completed_at,
      'lease_expires_at', old.lease_expires_at
    );
  end if;

  v_after := pg_catalog.jsonb_build_object(
    'status', new.status,
    'attempt_count', new.attempt_count,
    'max_attempts', new.max_attempts,
    'worker_id', new.worker_id,
    'failure_code', new.failure_code,
    'next_attempt_at', new.next_attempt_at,
    'claimed_at', new.claimed_at,
    'started_at', new.started_at,
    'completed_at', new.completed_at,
    'lease_expires_at', new.lease_expires_at
  );

  insert into public.bot_job_audit (
    job_id, user_id, event_type, actor_type, actor_id,
    job_kind, action_type, old_status, new_status,
    old_attempt_count, new_attempt_count, worker_id, failure_code,
    before_state, after_state, metadata
  ) values (
    new.id, new.user_id, v_event_type, v_actor_type, v_actor_id,
    new.job_kind, new.action_type,
    case when tg_op = 'INSERT' then null else old.status end,
    new.status,
    case when tg_op = 'INSERT' then null else old.attempt_count end,
    new.attempt_count, new.worker_id, new.failure_code,
    v_before, v_after,
    pg_catalog.jsonb_build_object(
      'approval_required', new.approval_required,
      'approval_status', new.approval_status
    )
  );

  return new;
end;
$function$;

revoke all on function public.audit_bot_job_lifecycle() from public, anon, authenticated, service_role;

drop trigger if exists bot_jobs_audit_lifecycle_insert on public.bot_jobs;
create trigger bot_jobs_audit_lifecycle_insert
  after insert on public.bot_jobs
  for each row execute function public.audit_bot_job_lifecycle();

drop trigger if exists bot_jobs_audit_lifecycle_update on public.bot_jobs;
create trigger bot_jobs_audit_lifecycle_update
  after update of status, attempt_count, worker_id, claimed_at, failure_code, next_attempt_at
  on public.bot_jobs
  for each row execute function public.audit_bot_job_lifecycle();
