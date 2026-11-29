-- BotSpot job tracking and owner-reviewed adaptive learning foundation.
-- Apply only after reviewing this migration against the live database schema.
create table if not exists public.bot_jobs (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 bot_name text not null,
 title text not null check (char_length(title) between 1 and 240),
 instructions text not null check (char_length(instructions) between 1 and 12000),
 expected_result text,
 linked_task_id uuid,
 linked_task_title text,
 status text not null default 'queued' check (status in ('queued','running','completed','failed','blocked')),
 created_at timestamptz not null default now(),
 started_at timestamptz,
 finished_at timestamptz,
 result_summary text,
 evidence jsonb not null default '[]'::jsonb,
 blocker text,
 failure_reason text,
 attempt_count integer not null default 0 check (attempt_count >= 0),
 reviewed_at timestamptz
);
create index if not exists bot_jobs_owner_created_idx on public.bot_jobs(user_id, created_at desc);
create index if not exists bot_jobs_owner_status_idx on public.bot_jobs(user_id, status, created_at desc);
create index if not exists bot_jobs_owner_bot_idx on public.bot_jobs(user_id, bot_name, created_at desc);

create table if not exists public.bot_skill_lessons (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 bot_name text not null,
 job_id uuid references public.bot_jobs(id) on delete set null,
 skill_name text not null check (char_length(skill_name) between 1 and 160),
 lesson text not null check (char_length(lesson) between 1 and 4000),
 evidence_summary text,
 confidence text not null default 'low' check (confidence in ('low','medium','high')),
 status text not null default 'pending' check (status in ('pending','approved','rejected')),
 reusable boolean not null default false,
 created_at timestamptz not null default now(),
 reviewed_at timestamptz
);
create index if not exists bot_skill_lessons_owner_bot_idx on public.bot_skill_lessons(user_id, bot_name, status, created_at desc);
create index if not exists bot_skill_lessons_job_idx on public.bot_skill_lessons(job_id);

alter table public.bot_jobs enable row level security;
alter table public.bot_skill_lessons enable row level security;

drop policy if exists "Owners manage their bot jobs" on public.bot_jobs;
create policy "Owners manage their bot jobs" on public.bot_jobs
 for all to authenticated
 using ((select auth.uid()) = user_id)
 with check ((select auth.uid()) = user_id);

drop policy if exists "Owners manage their bot skill lessons" on public.bot_skill_lessons;
create policy "Owners manage their bot skill lessons" on public.bot_skill_lessons
 for all to authenticated
 using ((select auth.uid()) = user_id)
 with check (
  (select auth.uid()) = user_id
  and (job_id is null or exists (
   select 1 from public.bot_jobs j
   where j.id = job_id and j.user_id = (select auth.uid())
  ))
 );

grant select, insert, update, delete on public.bot_jobs to authenticated;
grant select, insert, update, delete on public.bot_skill_lessons to authenticated;
