-- BCC RBAC draft: add the "manager" company role
-- Destination, only after Christina approves this exact file by name:
-- BCC Supabase -> SQL Editor (not Wellness, not Edge Functions)
--
-- DRAFT ONLY. This file lives in supabase/audits/ on purpose, not in
-- supabase/migrations/, so merging the RBAC draft PR cannot apply it.
-- Nothing here has been run live.
--
-- What it changes, in one transaction:
-- 1. company_members.role may also be 'manager'
--    (owner > admin > manager > member > viewer).
-- 2. is_company_member() learns the manager tier: manager passes
--    'member' and 'viewer' checks (so Slice 2 write policies and the
--    stamp trigger keep working for managers) but does NOT pass
--    'admin' or 'owner' checks (delete, audit read, and proposal
--    decisions stay admin-and-above, exactly as Slice 2 set them).
-- 3. is_company_member() fails closed on an unknown p_min_role.
--    The current function ends in "else true", so a typo'd minimum
--    role would pass any member. This draft replaces that with
--    explicit viewer/manager cases and "else false".
--
-- It does not add member-management writes: companies/company_members
-- writes stay service_role only until the invite/member slice is
-- approved. No existing row changes role.

begin;

-- Replace whatever check constraint currently limits role values,
-- without assuming its auto-generated name.
do $$
declare
  constraint_name text;
begin
  for constraint_name in
    select conname
    from pg_constraint
    where conrelid = 'public.company_members'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%role%'
  loop
    execute format(
      'alter table public.company_members drop constraint %I',
      constraint_name
    );
  end loop;
end $$;

alter table public.company_members
  add constraint company_members_role_check
  check (role in ('owner', 'admin', 'manager', 'member', 'viewer'));

create or replace function public.is_company_member(
  p_company_id uuid,
  p_min_role text default 'viewer'
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.company_members m
    where m.company_id = p_company_id
      and m.user_id = (select auth.uid())
      and case p_min_role
            when 'owner' then m.role = 'owner'
            when 'admin' then m.role in ('owner', 'admin')
            when 'manager' then m.role in ('owner', 'admin', 'manager')
            when 'member' then m.role in ('owner', 'admin', 'manager', 'member')
            when 'viewer' then m.role in ('owner', 'admin', 'manager', 'member', 'viewer')
            else false
          end
  );
$$;

revoke all on function public.is_company_member(uuid, text) from public, anon;
grant execute on function public.is_company_member(uuid, text) to authenticated, service_role;

commit;

-- Verify (read-only). Expect the constraint to list all five roles,
-- and Christina's row to still read owner.
select pg_get_constraintdef(oid) as role_constraint
from pg_constraint
where conrelid = 'public.company_members'::regclass
  and conname = 'company_members_role_check';

select c.name as company_name, m.role, count(*) as members
from public.companies c
join public.company_members m on m.company_id = c.id
group by c.name, m.role
order by c.name, m.role;

-- Rollback, only if this draft was applied, no row holds 'manager',
-- and Christina approves the rollback by name: restore the four-role
-- check and the Slice 1b is_company_member body, keeping the
-- fail-closed "else false" instead of the old "else true".
