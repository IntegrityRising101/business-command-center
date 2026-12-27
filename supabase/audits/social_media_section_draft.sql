-- Social Media section database draft -- DO NOT RUN without Christina
-- approving this exact file by name.
-- Destination when approved: BCC Supabase -> SQL Editor
-- (Business Command Center project, not Wellness, not Edge Functions)
-- This file deliberately lives outside supabase/migrations/ so merging the
-- draft PR cannot apply it. Settle the migration ledger (#208) first.
--
-- Creates/updates, in one transaction:
--   1. social_accounts with company_id + Slice 2 membership RLS.
--   2. social_post_drafts with exact-version approval fields + RLS.
-- Hard limits stay in the schema: draft-only, publishing disabled, owner
-- approval required, no password/token/cookie columns anywhere.

begin;

do $$
begin
  if to_regprocedure('public.is_company_member(uuid,text)') is null then
    raise exception 'Social draft stopped: is_company_member(uuid,text) is missing.';
  end if;
  if to_regprocedure('public.stamp_company_id_from_membership()') is null then
    raise exception 'Social draft stopped: stamp_company_id_from_membership() is missing.';
  end if;
end $$;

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
  publishing_enabled boolean not null default false check (publishing_enabled = false),
  draft_only boolean not null default true check (draft_only = true),
  owner_approval_required boolean not null default true check (owner_approval_required = true),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (handle <> '' or profile_url is not null)
);

alter table public.social_accounts
  add column if not exists company_id uuid references public.companies(id);

create index if not exists social_accounts_company_idx
  on public.social_accounts (company_id);
create unique index if not exists social_accounts_company_platform_handle_uidx
  on public.social_accounts (company_id, platform, lower(handle))
  where company_id is not null;

create table if not exists public.social_post_drafts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  company_id uuid references public.companies(id),
  social_account_id uuid references public.social_accounts(id) on delete set null,
  platform text not null check (platform in
    ('Facebook','Instagram','LinkedIn','TikTok','YouTube','X','WordPress','Pinterest','Threads','Other')),
  account_label text not null check (char_length(trim(account_label)) between 1 and 200),
  kind text not null default 'post'
    check (kind in ('post','reel','story','video','link')),
  text text not null check (char_length(trim(text)) > 0),
  media_note text not null default '',
  ai_content boolean not null default false,
  scheduled_for timestamptz,
  timezone text not null default 'America/Chicago',
  status text not null default 'draft'
    check (status in ('draft','pending_approval','approved','rejected','posted_manually')),
  approved_fingerprint text,
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  posted_at timestamptz,
  post_url text check (post_url is null or post_url like 'https://%'),
  publishing_enabled boolean not null default false check (publishing_enabled = false),
  owner_approval_required boolean not null default true check (owner_approval_required = true),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (platform <> 'Facebook' or char_length(text) <= 1024),
  check (status <> 'approved' or approved_fingerprint is not null),
  check (status <> 'posted_manually' or approved_fingerprint is not null)
);

create index if not exists social_post_drafts_company_status_idx
  on public.social_post_drafts (company_id, status, scheduled_for);

alter table public.social_accounts enable row level security;
alter table public.social_post_drafts enable row level security;

drop trigger if exists stamp_company_id_from_membership on public.social_accounts;
create trigger stamp_company_id_from_membership
  before insert or update on public.social_accounts
  for each row execute function public.stamp_company_id_from_membership();

drop trigger if exists stamp_company_id_from_membership on public.social_post_drafts;
create trigger stamp_company_id_from_membership
  before insert or update on public.social_post_drafts
  for each row execute function public.stamp_company_id_from_membership();

drop policy if exists social_accounts_owner_all on public.social_accounts;
drop policy if exists social_accounts_company_select on public.social_accounts;
drop policy if exists social_accounts_company_insert on public.social_accounts;
drop policy if exists social_accounts_company_update on public.social_accounts;
drop policy if exists social_accounts_company_delete on public.social_accounts;
create policy social_accounts_company_select on public.social_accounts
  for select to authenticated
  using (public.is_company_member(company_id, 'viewer'));
create policy social_accounts_company_insert on public.social_accounts
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and public.is_company_member(company_id, 'member')
  );
create policy social_accounts_company_update on public.social_accounts
  for update to authenticated
  using (public.is_company_member(company_id, 'member'))
  with check (public.is_company_member(company_id, 'member'));
create policy social_accounts_company_delete on public.social_accounts
  for delete to authenticated
  using (public.is_company_member(company_id, 'admin'));

drop policy if exists social_post_drafts_company_select on public.social_post_drafts;
drop policy if exists social_post_drafts_company_insert on public.social_post_drafts;
drop policy if exists social_post_drafts_company_update on public.social_post_drafts;
drop policy if exists social_post_drafts_company_delete on public.social_post_drafts;
create policy social_post_drafts_company_select on public.social_post_drafts
  for select to authenticated
  using (public.is_company_member(company_id, 'viewer'));
create policy social_post_drafts_company_insert on public.social_post_drafts
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and public.is_company_member(company_id, 'member')
  );
create policy social_post_drafts_company_update on public.social_post_drafts
  for update to authenticated
  using (public.is_company_member(company_id, 'member'))
  with check (public.is_company_member(company_id, 'member'));
create policy social_post_drafts_company_delete on public.social_post_drafts
  for delete to authenticated
  using (public.is_company_member(company_id, 'admin'));

revoke all on public.social_accounts from anon, public;
revoke all on public.social_post_drafts from anon, public;
grant select, insert, update, delete on public.social_accounts to authenticated;
grant select, insert, update, delete on public.social_post_drafts to authenticated;
grant select, insert, update, delete on public.social_accounts to service_role;
grant select, insert, update, delete on public.social_post_drafts to service_role;

select
  (select count(*) from pg_policies
    where schemaname = 'public'
      and tablename in ('social_accounts', 'social_post_drafts')) as social_policy_count,
  (select count(*) from pg_trigger
    where tgname = 'stamp_company_id_from_membership'
      and tgrelid in ('public.social_accounts'::regclass,
                      'public.social_post_drafts'::regclass)
      and not tgisinternal) as social_stamp_trigger_count;

commit;
