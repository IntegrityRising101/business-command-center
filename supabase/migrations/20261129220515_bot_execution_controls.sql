-- Provenance: recovered verbatim from the applied production migration ledger.
-- Original migration version: 20261129220515

-- Bot execution controls: additive, owner-scoped, and worker-only for action jobs.
-- Existing browser-generated workspace reviews remain owner-managed.
-- Real action jobs can only be claimed/updated by the trusted service-role worker.

alter table public.bot_jobs
  add column if not exists job_kind text not null default 'workspace_review',
  add column if not exists action_type text,
  add column if not exists input_payload jsonb not null default '{}'::jsonb,
  add column if not exists output_payload jsonb,
  add column if not exists attempt_count integer not null default 0,
  add column if not exists max_attempts integer not null default 3,
  add column if not exists next_attempt_at timestamptz not null default now(),
  add column if not exists claimed_at timestamptz,
  add column if not exists lease_expires_at timestamptz,
  add column if not exists worker_id text,
  add column if not exists claim_token uuid,
  add column if not exists idempotency_key text,
  add column if not exists failure_code text;

alter table public.bot_jobs
  drop constraint if exists bot_jobs_status_check;
alter table public.bot_jobs
  add constraint bot_jobs_status_check
  check (status = any (array[
    'queued','working','needs_approval','retry_wait',
    'completed','blocked','failed','cancelled'
  ]));

alter table public.bot_jobs
  add constraint bot_jobs_job_kind_check
  check (job_kind in ('workspace_review','action')),
  add constraint bot_jobs_attempt_count_check
  check (attempt_count >= 0),
  add constraint bot_jobs_max_attempts_check
  check (max_attempts between 1 and 5),
  add constraint bot_jobs_idempotency_key_length_check
  check (idempotency_key is null or char_length(idempotency_key) between 8 and 160),
  add constraint bot_jobs_worker_id_length_check
  check (worker_id is null or char_length(worker_id) <= 120);

create unique index if not exists bot_jobs_owner_idempotency_uidx
  on public.bot_jobs(user_id, idempotency_key)
  where idempotency_key is not null;

create index if not exists bot_jobs_action_claim_idx
  on public.bot_jobs(status, next_attempt_at, created_at)
  where job_kind = 'action';

-- Browser-created workspace reports remain owner-managed. Executable action jobs
-- are never inserted, updated, or deleted by authenticated browser clients.
drop policy if exists "Owners can create their bot jobs" on public.bot_jobs;
create policy "Owners can create workspace review jobs"
  on public.bot_jobs for insert to authenticated
  with check (auth.uid() = user_id and job_kind = 'workspace_review');

drop policy if exists "Owners can update their bot jobs" on public.bot_jobs;
create policy "Owners can update workspace review jobs"
  on public.bot_jobs for update to authenticated
  using (auth.uid() = user_id and job_kind = 'workspace_review')
  with check (auth.uid() = user_id and job_kind = 'workspace_review');

drop policy if exists "Owners can delete their bot jobs" on public.bot_jobs;
create policy "Owners can delete workspace review jobs"
  on public.bot_jobs for delete to authenticated
  using (auth.uid() = user_id and job_kind = 'workspace_review');

-- Atomic single-job claim. Only the trusted service role may invoke this function.
create or replace function public.claim_next_bot_job(p_worker_id text)
returns setof public.bot_jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job_id uuid;
begin
  if p_worker_id is null or char_length(p_worker_id) < 1 or char_length(p_worker_id) > 120 then
    raise exception 'Invalid worker identifier';
  end if;

  select j.id
    into v_job_id
    from public.bot_jobs as j
   where j.job_kind = 'action'
     and j.status in ('queued', 'retry_wait')
     and j.next_attempt_at <= pg_catalog.now()
     and j.attempt_count < j.max_attempts
     and (not j.approval_required or j.approval_status = 'approved')
   order by case j.priority when 'high' then 0 when 'medium' then 1 else 2 end, j.created_at
   limit 1
   for update skip locked;

  if v_job_id is null then
    return;
  end if;

  return query
  update public.bot_jobs as j
     set status = 'working',
         attempt_count = j.attempt_count + 1,
         claimed_at = pg_catalog.now(),
         lease_expires_at = pg_catalog.now() + interval '5 minutes',
         worker_id = p_worker_id,
         claim_token = gen_random_uuid(),
         started_at = coalesce(j.started_at, pg_catalog.now()),
         updated_at = pg_catalog.now()
   where j.id = v_job_id
  returning j.*;
end;
$$;

revoke all on function public.claim_next_bot_job(text) from public, anon, authenticated;
grant execute on function public.claim_next_bot_job(text) to service_role;

comment on column public.bot_jobs.job_kind is
  'workspace_review is a saved read-only report; action is executable only by the trusted worker.';
comment on column public.bot_jobs.claim_token is
  'Worker lease token used to reject stale or duplicate completion attempts.';
comment on function public.claim_next_bot_job(text) is
  'Atomically claims one approved action job. Service-role only; no browser execution.';

