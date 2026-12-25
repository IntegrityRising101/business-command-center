-- Social account registry, Phase 1 (draft-only).
-- Companies register accounts the Social Media Bot may draft for.
-- NO passwords, tokens, cookies, or API keys are stored in this table.
-- Real connections come later via official OAuth, server-side token store.
-- Draft PR only: do not apply live without owner approval of exact SQL.

create table if not exists public.social_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  company_name text not null check (char_length(trim(company_name)) between 1 and 200),
  platform text not null check (platform in
    ('Facebook','Instagram','LinkedIn','TikTok','YouTube','X','WordPress','Pinterest','Threads','Other')),
  handle text not null default '' check (handle !~ '\s'),
  profile_url text check (profile_url is null or profile_url like 'https://%'),
  account_type text not null default 'page'
    check (account_type in ('page','profile','organization','channel','group')),
  connection_status text not null default 'not_connected'
    check (connection_status in ('not_connected','pending_oauth','connected','blocked','disconnected')),
  -- Hard limits, Phase 1. Publishing cannot be enabled by this registry.
  publishing_enabled boolean not null default false check (publishing_enabled = false),
  draft_only boolean not null default true check (draft_only = true),
  owner_approval_required boolean not null default true check (owner_approval_required = true),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (handle <> '' or profile_url is not null),
  unique (user_id, company_name, platform, handle)
);

alter table public.social_accounts enable row level security;

drop policy if exists social_accounts_owner_all on public.social_accounts;
create policy social_accounts_owner_all on public.social_accounts
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

revoke all on public.social_accounts from anon;
grant select, insert, update, delete on public.social_accounts to authenticated;
grant select, insert, update, delete on public.social_accounts to service_role;
