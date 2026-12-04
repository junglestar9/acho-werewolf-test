-- Prevent the same room/event key from being reopened after confirmation or execution.
-- A cancelled pending event may be registered again; all other lifecycle states
-- are returned as the existing event so the host cannot create duplicate rulings.

create or replace function public.ww_open_host_arbitration(
  p_room_id uuid,
  p_event_key text,
  p_phase text,
  p_trigger_reason text,
  p_issue text,
  p_affected_scopes text[],
  p_involved_player_ids uuid[],
  p_event_snapshot jsonb,
  p_candidate_results jsonb
)
returns table(arbitration_id uuid, event_number bigint, existing boolean)
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_room_version bigint;
  v_id uuid;
  v_event_number bigint;
begin
  if p_event_key is null or length(btrim(p_event_key))=0 or length(p_event_key)>180 then
    raise exception 'INVALID_EVENT_KEY';
  end if;
  if p_issue is null or length(btrim(p_issue))=0 or length(p_issue)>3000 then
    raise exception 'INVALID_ISSUE';
  end if;
  if coalesce(cardinality(p_affected_scopes),0)=0 then
    raise exception 'AFFECTED_SCOPE_REQUIRED';
  end if;
  if jsonb_typeof(coalesce(p_candidate_results,'[]'::jsonb))<>'array' then
    raise exception 'INVALID_CANDIDATES';
  end if;

  -- Serialize event registration for a room.
  select version into v_room_version
    from public.ww_rooms
   where id=p_room_id and deleted_at is null
   for update;
  if v_room_version is null then
    raise exception 'ROOM_NOT_FOUND';
  end if;

  -- Event keys are unique for the room across the full non-cancelled lifecycle.
  -- Cancelled entries may be intentionally reopened as a fresh arbitration.
  select id,event_number into v_id,v_event_number
    from public.ww_host_arbitrations
   where room_id=p_room_id
     and event_key=p_event_key
     and status in ('pending','confirmed','applied','failed')
   order by created_at desc
   limit 1
   for update;
  if v_id is not null then
    return query select v_id,v_event_number,true;
    return;
  end if;

  insert into public.ww_host_arbitrations(
    room_id,event_key,phase,trigger_reason,issue,affected_scopes,
    involved_player_ids,event_snapshot,candidate_results
  ) values (
    p_room_id,p_event_key,p_phase,p_trigger_reason,p_issue,
    coalesce(p_affected_scopes,'{}'::text[]),
    coalesce(p_involved_player_ids,'{}'::uuid[]),
    coalesce(p_event_snapshot,'{}'::jsonb),
    coalesce(p_candidate_results,'[]'::jsonb)
  ) returning id,event_number into v_id,v_event_number;

  insert into public.ww_host_arbitration_logs(arbitration_id,room_id,action,details)
  values (v_id,p_room_id,'opened',jsonb_build_object(
    'eventKey',p_event_key,'triggerReason',p_trigger_reason,
    'affectedScopes',p_affected_scopes
  ));

  -- Version fence: any game action that started before this arbitration
  -- either commits first or fails its expected-version check.
  update public.ww_rooms
     set version=version+1,updated_at=now()
   where id=p_room_id;

  return query select v_id,v_event_number,false;
end
$function$;
