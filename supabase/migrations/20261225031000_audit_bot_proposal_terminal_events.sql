-- Preserve cancellation and expiration decisions in the append-only proposal audit.
-- Approval/rejection behavior remains unchanged. Expiration is recorded as a system event;
-- cancellation is attributed to the authenticated owner when the owner performs it.

create or replace function public.audit_bot_proposal_decision()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_type text := 'system';
  v_actor_id uuid;
begin
  if new.status not in ('approved', 'rejected', 'cancelled', 'expired') then
    return new;
  end if;

  if new.status in ('approved', 'rejected') then
    -- Preserve the existing owner-decision audit semantics.
    v_actor_type := 'owner';
    v_actor_id := new.decided_by;
  elsif new.status = 'cancelled'
        and auth.uid() is not null
        and auth.uid() = new.user_id then
    v_actor_type := 'owner';
    v_actor_id := auth.uid();
  end if;
  -- Expiration and non-owner cancellations remain system-attributed.

  insert into public.bot_proposal_audit
    (proposal_id, user_id, event_type, actor_type, actor_id,
     before_snapshot, after_snapshot, metadata)
  values
    (new.id, new.user_id, new.status, v_actor_type, v_actor_id,
     to_jsonb(old), to_jsonb(new),
     jsonb_build_object('decision_reason', new.decision_reason));

  return new;
end;
$function$;

revoke all on function public.audit_bot_proposal_decision()
  from public, anon, authenticated, service_role;
