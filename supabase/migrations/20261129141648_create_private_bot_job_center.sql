-- Provenance: recovered verbatim from the applied production migration ledger.
-- Original migration version: 20261129141648

create table if not exists public.bot_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  bot_name text not null,
  title text not null check (char_length(title) between 1 and 200),
  instructions text not null default '' check (char_length(instructions) <= 12000),
  task_id uuid null references public.tasks(id) on delete set null,
  status text not null default 'queued'
    check (status in ('queued','working','needs_approval','completed','blocked','failed')),
  priority text not null default 'medium'
    check (priority in ('high','medium','low')),
  approval_required boolean not null default false,
  approval_status text not null default 'not_required'
    check (approval_status in ('not_required','pending','approved','rejected')),
  result text null check (result is null or char_length(result) <= 12000),
  error text null check (error is null or char_length(error) <= 4000),
  created_at timestamptz not null default now(),
  started_at timestamptz null,
  completed_at timestamptz null,
  updated_at timestamptz not null default now()
);

create index if not exists bot_jobs_user_status_created_idx
  on public.bot_jobs (user_id, status, created_at desc);
create index if not exists bot_jobs_user_bot_created_idx
  on public.bot_jobs (user_id, bot_name, created_at desc);

alter table public.bot_jobs enable row level security;

drop policy if exists "Owners can view their bot jobs" on public.bot_jobs;
create policy "Owners can view their bot jobs"
  on public.bot_jobs for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Owners can create their bot jobs" on public.bot_jobs;
create policy "Owners can create their bot jobs"
  on public.bot_jobs for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Owners can update their bot jobs" on public.bot_jobs;
create policy "Owners can update their bot jobs"
  on public.bot_jobs for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Owners can delete their bot jobs" on public.bot_jobs;
create policy "Owners can delete their bot jobs"
  on public.bot_jobs for delete
  to authenticated
  using (auth.uid() = user_id);

comment on table public.bot_jobs is
  'Private owner-scoped work queue for Integrity Rising business command center bots. Job records track actual execution and approval state; a queued job is not proof of execution.';
