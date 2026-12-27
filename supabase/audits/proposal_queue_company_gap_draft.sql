-- BCC proposal queue gap draft (clean rebuild of #114)
-- Destination, only after Christina approves this exact file by name:
-- BCC Supabase -> SQL Editor (not Wellness, not Edge Functions)
--
-- DRAFT ONLY. Lives in supabase/audits/, not supabase/migrations/, so
-- merging the draft PR cannot apply it. Nothing here has been run live.
--
-- Gap-only vs the live foundation (20261207055951, 20261207060238,
-- 20261225031000): never recreates bot_proposals / bot_proposal_audit.
-- Adds company scoping (Slice 2), membership RLS for the queue, and one
-- decide RPC. Execution stays with the existing worker / Emergency Stop;
-- approving only records the decision (audit trigger from #203 fires).
-- No delete path. Manager may review (select); decide is admin/owner.

begin;

do $$
begin
  if to_regclass('public.bot_proposals') is null
     or to_regclass('public.bot_proposal_audit') is null then
    raise exception 'Proposal queue draft stopped: foundation tables missing.';
  end if;
  if to_regprocedure('public.is_company_member(uuid,text)') is null then
    raise exception 'Proposal queue draft stopped: is_company_member(uuid,text) missing.';
  end if;
end $$;

alter table public.bot_proposals
  add column if not exists company_id uuid references public.companies(id);
alter table public.bot_proposal_audit
  add column if not exists company_id uuid references public.companies(id);

-- Backfill only where the owner belongs to exactly one company.
update public.bot_proposals p
set company_id = m.company_id
from public.company_members m
where p.company_id is null and m.user_id = p.user_id
  and (select count(*) from public.company_members x where x.user_id = p.user_id) = 1;

create index if not exists bot_proposals_company_status_idx
  on public.bot_proposals (company_id, status, created_at);

alter table public.bot_proposals enable row level security;

drop policy if exists bot_proposals_company_select on public.bot_proposals;
create policy bot_proposals_company_select
  on public.bot_proposals for select to authenticated
  using (public.is_company_member(company_id, 'viewer'));

-- No direct signed-in insert/update/delete: submission keeps its existing
-- RPC, decisions go through decide_bot_proposal below.

create or replace function public.decide_bot_proposal(
  p_proposal_id uuid,
  p_approve boolean,
  p_reason text default null
)
returns public.bot_proposals
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.bot_proposals;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required to decide a proposal.';
  end if;
  select * into v_row from public.bot_proposals
  where id = p_proposal_id for update;
  if not found then
    raise exception 'Proposal not found.';
  end if;
  if not public.is_company_member(v_row.company_id, 'admin') then
    raise exception 'Only a company admin or owner may decide proposals.';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'Proposal is %, not pending.', v_row.status;
  end if;
  update public.bot_proposals
  set status = case when p_approve then 'approved' else 'rejected' end,
      decided_by = (select auth.uid()),
      decision_reason = p_reason
  where id = p_proposal_id
  returning * into v_row;
  return v_row;
end;
$$;

revoke all on function public.decide_bot_proposal(uuid, boolean, text)
  from public, anon;
grant execute on function public.decide_bot_proposal(uuid, boolean, text)
  to authenticated;

commit;

-- Verify (read-only): expect company_id columns, the select policy, and
-- decide_bot_proposal present; pending count unchanged by this draft.
select count(*) as pending_proposals from public.bot_proposals
where status = 'pending';

-- Rollback, only with Christina's approval by name: drop the policy,
-- function, and index above. Keep company_id columns/data unless she
-- explicitly approves dropping them.
