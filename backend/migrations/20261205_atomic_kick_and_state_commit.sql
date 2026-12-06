create or replace function public.ww_kick_and_commit_game_state(
  p_room_id uuid,
  p_expected_version bigint,
  p_removed_player_id uuid,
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
begin
  if jsonb_typeof(coalesce(p_player_updates,'[]'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_events,'[]'::jsonb)) <> 'array' then
    raise exception 'INVALID_BATCH';
  end if;

  update public.ww_rooms
     set engine_state = coalesce(p_engine_state, '{}'::jsonb),
         public_state = coalesce(p_public_state, '{}'::jsonb),
         host_state = coalesce(p_host_state, '{}'::jsonb),
         status = p_status,
         phase = p_phase,
         version = version + 1,
         updated_at = now(),
         expires_at = now() + interval '24 hours'
   where id = p_room_id and version = p_expected_version
   returning version into v;
  if v is null then
    raise exception 'ROOM_VERSION_CONFLICT' using errcode = '40001';
  end if;

  set constraints ww_players_room_id_seat_key deferred;
  delete from public.ww_players
   where id = p_removed_player_id and room_id = p_room_id;
  if not found then raise exception 'PLAYER_NOT_FOUND'; end if;

  with ranked as (
    select id, row_number() over (order by seat,id)::integer as new_seat
      from public.ww_players where room_id = p_room_id
  )
  update public.ww_players p
     set seat = ranked.new_seat, updated_at = now()
    from ranked where p.id = ranked.id;

  for item in select value from jsonb_array_elements(coalesce(p_player_updates,'[]'::jsonb))
  loop
    update public.ww_players
       set role = case when item ? 'role' then item->>'role' else role end,
           is_alive = case when item ? 'is_alive' then (item->>'is_alive')::boolean else is_alive end,
           is_online = case when item ? 'is_online' then (item->>'is_online')::boolean else is_online end,
           private_state = case when item ? 'private_state' then item->'private_state' else private_state end,
           updated_at = now()
     where id = (item->>'player_id')::uuid and room_id = p_room_id;
  end loop;

  for item in select value from jsonb_array_elements(coalesce(p_events,'[]'::jsonb))
  loop
    insert into public.ww_events(room_id,audience,recipient_player_id,event_type,payload)
    values (p_room_id,item->>'audience',nullif(item->>'recipient_player_id','')::uuid,
            item->>'event_type',coalesce(item->'payload','{}'::jsonb));
  end loop;
  return v;
end;
$function$;
