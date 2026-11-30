-- Minimal PostgreSQL fixture for exercising the bot execution migrations without a paid Supabase branch.
create extension if not exists pgcrypto;
do $$ begin
  if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema if not exists auth;
create table auth.users(id uuid primary key);
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create table public.tasks(
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  title text not null,
  status text not null default 'Planned' check(status in ('Planned','In Progress','Done')),
  assigned_to text,
  approval_required boolean not null default false,
  approval_status text not null default 'not_required' check(approval_status in ('not_required','pending','approved','rejected')),
  owner_approved_at timestamptz,
  owner_approved_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);
create table public.bot_jobs(
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  bot_name text not null,
  title text not null,
  instructions text not null default '',
  status text not null check(status in ('queued','working','completed','failed')),
  priority text not null default 'medium',
  task_id uuid references public.tasks(id),
  result text,
  output_payload jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  started_at timestamptz,
  approval_required boolean not null default false,
  approval_status text not null default 'pending',
  error text
);
alter table public.bot_jobs enable row level security;
create policy "Owners can view their bot jobs" on public.bot_jobs for select to authenticated using(auth.uid()=user_id);
create policy "Owners can create their bot jobs" on public.bot_jobs for insert to authenticated with check(auth.uid()=user_id);
create policy "Owners can update their bot jobs" on public.bot_jobs for update to authenticated using(auth.uid()=user_id) with check(auth.uid()=user_id);
create policy "Owners can delete their bot jobs" on public.bot_jobs for delete to authenticated using(auth.uid()=user_id);
grant usage on schema public, auth to authenticated, service_role;
grant select,insert,update,delete on public.tasks,public.bot_jobs to authenticated,service_role;
grant select on auth.users to authenticated,service_role;
grant execute on function auth.uid() to authenticated,service_role;
