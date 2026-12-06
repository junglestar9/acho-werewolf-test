-- v109 support: validate every durable player update before the room commit.
-- This wrapper is intentionally service-role only and delegates the actual
-- atomic write to the established ww_commit_game_state transaction.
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
  v_expected_count integer := 0;
  v_locked_count integer := 0;
  v_new_version bigint;
begin
  if p_room_id is null or p_expected_version is null then
    raise exception 'CHECKED_COMMIT_ROOM_AND_VERSION_REQUIRED';
  end if;
  if jsonb_typeof(coalesce(p_player_updates,'[]'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_events,'[]'::jsonb)) <> 'array' then
    raise exception 'CHECKED_COMMIT_BATCH_MUST_BE_ARRAY';
  end if;

  -- Every update must be an object with a valid player_id. Reject duplicate
  -- IDs so a single player cannot receive order-dependent partial updates.
  if exists (
    select 1
      from jsonb_array_elements(coalesce(p_player_updates,'[]'::jsonb)) u(value)
     where jsonb_typeof(value) <> 'object'
        or not (value ? 'player_id')
        or coalesce(value->>'player_id','') !~
          '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  ) then
    raise exception 'CHECKED_COMMIT_PLAYER_ID_INVALID';
  end if;

  if exists (
    select 1
      from (
        select value->>'player_id' as player_id, count(*) as n
          from jsonb_array_elements(coalesce(p_player_updates,'[]'::jsonb)) u(value)
         group by value->>'player_id'
        having count(*) > 1
      ) duplicates
  ) then
    raise exception 'CHECKED_COMMIT_DUPLICATE_PLAYER_UPDATE';
  end if;

  select count(*) into v_expected_count
    from jsonb_array_elements(coalesce(p_player_updates,'[]'::jsonb));

  -- The caller holds the room lock. Lock all affected player rows in UUID
  -- order, then require an exact match before delegating to the base commit.
  perform p.id
    from public.ww_players p
   where p.room_id=p_room_id
     and p.id in (
       select (value->>'player_id')::uuid
         from jsonb_array_elements(coalesce(p_player_updates,'[]'::jsonb)) u(value)
     )
   order by p.id
   for update of p;

  get diagnostics v_locked_count = row_count;
  if v_locked_count <> v_expected_count then
    raise exception 'CHECKED_COMMIT_PLAYER_UPDATE_ROW_COUNT_MISMATCH'
      using detail=format('expected=%s locked=%s',v_expected_count,v_locked_count);
  end if;

  v_new_version := public.ww_commit_game_state(
    p_room_id,p_expected_version,p_engine_state,p_public_state,p_host_state,
    p_status,p_phase,p_player_updates,p_events
  );
  return v_new_version;
end
$function$;

revoke all on function public.ww_commit_game_state_checked(
  uuid,bigint,jsonb,jsonb,jsonb,text,text,jsonb,jsonb
) from public,anon,authenticated;
grant execute on function public.ww_commit_game_state_checked(
  uuid,bigint,jsonb,jsonb,jsonb,text,text,jsonb,jsonb
) to service_role;
