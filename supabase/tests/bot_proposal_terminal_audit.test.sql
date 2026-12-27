-- Rollback-only integration test for proposal cancellation and expiration audit events.
begin;

do $test$
declare
  v_owner uuid := '11111111-1111-4111-8111-111111111111';
  v_cancelled_id uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_expired_id uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
begin
  insert into auth.users (id) values (v_owner) on conflict (id) do nothing;

  insert into public.bot_proposals (id, user_id, status, decided_by, decision_reason)
  values
    (v_cancelled_id, v_owner, 'pending', null, 'Owner cancelled test proposal'),
    (v_expired_id, v_owner, 'pending', null, 'Proposal expired during test');

  perform pg_catalog.set_config('request.jwt.claim.sub', v_owner::text, true);
  update public.bot_proposals
     set status = 'cancelled', decided_by = v_owner
   where id = v_cancelled_id and user_id = v_owner;

  -- Expiration is a system event, not an owner decision.
  perform pg_catalog.set_config('request.jwt.claim.sub', '', true);
  update public.bot_proposals
     set status = 'expired'
   where id = v_expired_id and user_id = v_owner;

  if not exists (
    select 1 from public.bot_proposal_audit
    where proposal_id = v_cancelled_id
      and event_type = 'cancelled'
      and actor_type = 'owner'
      and actor_id = v_owner
      and before_snapshot->>'status' = 'pending'
      and after_snapshot->>'status' = 'cancelled'
  ) then
    raise exception 'Owner cancellation was not recorded with correct actor and snapshots';
  end if;

  if not exists (
    select 1 from public.bot_proposal_audit
    where proposal_id = v_expired_id
      and event_type = 'expired'
      and actor_type = 'system'
      and actor_id is null
      and before_snapshot->>'status' = 'pending'
      and after_snapshot->>'status' = 'expired'
  ) then
    raise exception 'System expiration was not recorded with correct actor and snapshots';
  end if;

  if (select count(*) from public.bot_proposal_audit
      where proposal_id in (v_cancelled_id, v_expired_id)) <> 2 then
    raise exception 'Expected exactly two proposal audit events';
  end if;
end;
$test$;

rollback;
