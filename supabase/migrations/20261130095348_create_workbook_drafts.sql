-- Provenance: recovered verbatim from the applied production migration ledger.
-- Original migration version: 20261130095348

create table if not exists public.workbook_drafts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  bot_name text not null,
  title text not null,
  topic text not null,
  audience text,
  content text not null,
  status text not null default 'draft'
    check (status in ('draft', 'approved', 'rejected')),
  created_at timestamptz not null default now()
);

alter table public.workbook_drafts enable row level security;

create policy "owner reads own workbook drafts"
  on public.workbook_drafts for select
  using (auth.uid() = user_id);

create policy "owner creates own draft workbooks"
  on public.workbook_drafts for insert
  with check (auth.uid() = user_id and status = 'draft');

create policy "owner updates own workbook drafts"
  on public.workbook_drafts for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
