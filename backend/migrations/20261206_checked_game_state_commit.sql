-- Checked wrapper for ww_commit_game_state.
-- Branch artifact only. Apply only after reviewing the complete deployment chain.
-- Prevents silent partial player updates when an update references a missing
-- player or a player from another room. The underlying commit remains atomic.

create or replace function public.ww_commit_game_state_checked(
  p_room_id uuid,
  p_expected_version bigint,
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
set search_path=public
as $function$
declare
  v_room public.ww_rooms%rowtype;
  v_expected_players integer := 0;
  v_locked_players integer := 0;
  v_version bigint;
  v_item jsonb;
  v_player_id uuid;
  v_seen uuid[] := '{}'::uuid[];
begin
  if p_room_id is null or p_expected_version is null then
    raise exception 'ROOM_COMMIT_INPUT_REQUIRED';
  end if;
  if jsonb_typeof(coalesce(p_player_updates,'[]'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_events,'[]'::jsonb)) <> 'array' then
    raise exception 'INVALID_BATCH';
  end if;

  select * into v_room
    from public.ww_rooms
   where id=p_room_id
   for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if v_room.version <> p_expected_version then
    raise exception 'ROOM_VERSION_CONFLICT' using errcode='40001';
  end if;

  -- Validate every player reference before any state mutation. Duplicate IDs
  -- are rejected because multiple updates to one player are order-dependent.
  for v_item in
    select value from jsonb_array_elements(coalesce(p_player_updates,'[]'::jsonb))
  loop
    if jsonb_typeof(v_item) <> 'object'
       or coalesce(v_item->>'player_id','') = '' then
      raise exception 'INVALID_PLAYER_UPDATE';
    end if;
    begin
      v_player_id := (v_item->>'player_id')::uuid;
    exception when others then
      raise exception 'INVALID_PLAYER_UPDATE';
    end;
    if v_player_id = any(v_seen) then
      raise exception 'DUPLICATE_PLAYER_UPDATE';
    end if;
    v_seen := array_append(v_seen,v_player_id);
    v_expected_players := v_expected_players+1;
  end loop;

  if v_expected_players > 0 then
    perform p.id
      from public.ww_players p
     where p.room_id=p_room_id and p.id=any(v_seen)
     order by p.id
     for update;
    get diagnostics v_locked_players = row_count;
    if v_locked_players <> v_expected_players then
      raise exception 'PLAYER_UPDATE_REFERENCE_MISMATCH';
    end if;
  end if;

  -- The established function performs the version-checked room update,
  -- player updates and event inserts in this same transaction.
  v_version := public.ww_commit_game_state(
    p_room_id,
    p_expected_version,
    p_engine_state,
    p_public_state,
    p_host_state,
    p_status,
    p_phase,
    coalesce(p_player_updates,'[]'::jsonb),
    coalesce(p_events,'[]'::jsonb)
  );
  return v_version;
end
$function$;

revoke all on function public.ww_commit_game_state_checked(
  uuid,bigint,jsonb,jsonb,jsonb,text,text,jsonb,jsonb
) from public,anon,authenticated;
grant execute on function public.ww_commit_game_state_checked(
  uuid,bigint,jsonb,jsonb,jsonb,text,text,jsonb,jsonb
) to service_role;
