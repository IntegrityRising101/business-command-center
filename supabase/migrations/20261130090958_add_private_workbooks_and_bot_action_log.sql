-- Provenance: recovered verbatim from the applied production migration ledger.
-- Original migration version: 20261130090958

create table if not exists public.workbooks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) not null,
  title text not null,
  topic text,
  audience text,
  content text not null,
  status text not null default 'draft',
  created_at timestamptz not null default now()
);

create table if not exists public.action_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  bot text,
  action text not null,
  args jsonb,
  result text,
  created_at timestamptz not null default now()
);

alter table public.workbooks enable row level security;
alter table public.action_log enable row level security;

create policy "own workbooks" on public.workbooks
  for select using (auth.uid() = user_id);
create policy "own log" on public.action_log
  for select using (auth.uid() = user_id);
