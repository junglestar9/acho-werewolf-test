create or replace function public.ww_swap_and_commit_game_state(
  p_room_id uuid,
  p_expected_version bigint,
  p_player_a uuid,
  p_player_b uuid,
  p_to_a integer,
  p_to_b integer,
  p_engine_state jsonb,
  p_public_state jsonb,
  p_host_state jsonb,
  p_status text,
  p_phase text,
  p_player_updates jsonb default '[]'::jsonb,
  p_events jsonb default '[]'::jsonb
) returns bigint
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v bigint;
  item jsonb;
  affected integer;
begin
  if p_player_a is null or p_to_a is null
     or (p_player_b is null) <> (p_to_b is null)
     or p_player_a=p_player_b
     or jsonb_typeof(coalesce(p_player_updates,'[]'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_events,'[]'::jsonb)) <> 'array' then
    raise exception 'INVALID_SWAP_BATCH';
  end if;

  update public.ww_rooms
     set engine_state=coalesce(p_engine_state,'{}'::jsonb),
         public_state=coalesce(p_public_state,'{}'::jsonb),
         host_state=coalesce(p_host_state,'{}'::jsonb),
         status=p_status,phase=p_phase,version=version+1,
         updated_at=now(),expires_at=now()+interval '24 hours'
   where id=p_room_id and version=p_expected_version
   returning version into v;
  if v is null then
    raise exception 'ROOM_VERSION_CONFLICT' using errcode='40001';
  end if;

  set constraints ww_players_room_id_seat_key deferred;
  if p_player_b is null then
    update public.ww_players set seat=p_to_a,updated_at=now()
     where id=p_player_a and room_id=p_room_id;
    get diagnostics affected=row_count;
    if affected<>1 then raise exception 'PLAYER_NOT_FOUND'; end if;
  else
    update public.ww_players
       set seat=case when id=p_player_a then p_to_a when id=p_player_b then p_to_b else seat end,
           updated_at=now()
     where room_id=p_room_id and id in (p_player_a,p_player_b);
    get diagnostics affected=row_count;
    if affected<>2 then raise exception 'PLAYER_NOT_FOUND'; end if;
  end if;

  for item in select value from jsonb_array_elements(coalesce(p_player_updates,'[]'::jsonb))
  loop
    update public.ww_players
       set role=case when item ? 'role' then item->>'role' else role end,
           is_alive=case when item ? 'is_alive' then (item->>'is_alive')::boolean else is_alive end,
           is_online=case when item ? 'is_online' then (item->>'is_online')::boolean else is_online end,
           private_state=case when item ? 'private_state' then item->'private_state' else private_state end,
           updated_at=now()
     where id=(item->>'player_id')::uuid and room_id=p_room_id;
  end loop;

  for item in select value from jsonb_array_elements(coalesce(p_events,'[]'::jsonb))
  loop
    insert into public.ww_events(room_id,audience,recipient_player_id,event_type,payload)
    values(p_room_id,item->>'audience',nullif(item->>'recipient_player_id','')::uuid,
           item->>'event_type',coalesce(item->'payload','{}'::jsonb));
  end loop;
  return v;
end;
$function$;
