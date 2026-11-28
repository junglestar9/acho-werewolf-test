-- Acho Werewolf: atomic game-state commit (isolated migration draft)
-- Apply only to the dedicated test project after code review.
create or replace function public.ww_commit_game_state(
  p_room_id uuid, p_expected_version bigint, p_engine_state jsonb,
  p_public_state jsonb, p_host_state jsonb, p_status text, p_phase text, p_players jsonb
)
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_version bigint;
  v_expected_players integer;
  v_updated_players integer;
begin
  if jsonb_typeof(p_players) <> 'array' then
    raise exception 'invalid_players_payload' using errcode = '22023';
  end if;

  select count(*) into v_expected_players
  from public.ww_players where room_id = p_room_id;

  if jsonb_array_length(p_players) <> v_expected_players then
    raise exception 'player_snapshot_incomplete' using errcode = '22023';
  end if;

  with incoming as (
    select * from jsonb_to_recordset(p_players) as x(
      id uuid, role text, is_alive boolean, private_state jsonb
    )
  ), updated as (
    update public.ww_players p
       set role = i.role, is_alive = i.is_alive,
           private_state = coalesce(i.private_state, '{}'::jsonb),
           updated_at = now()
      from incoming i
     where p.id = i.id and p.room_id = p_room_id
    returning p.id
  )
  select count(*) into v_updated_players from updated;

  if v_updated_players <> v_expected_players then
    raise exception 'player_snapshot_mismatch' using errcode = '22023';
  end if;

  update public.ww_rooms
     set engine_state = p_engine_state, public_state = p_public_state,
         host_state = p_host_state, status = p_status, phase = p_phase,
         version = version + 1, updated_at = now()
   where id = p_room_id and version = p_expected_version
  returning version into v_version;

  if v_version is null then
    raise exception 'room_version_conflict' using errcode = '40001';
  end if;
  return v_version;
end;
$function$;

revoke all on function public.ww_commit_game_state(uuid,bigint,jsonb,jsonb,jsonb,text,text,jsonb) from public;
revoke all on function public.ww_commit_game_state(uuid,bigint,jsonb,jsonb,jsonb,text,text,jsonb) from anon;
revoke all on function public.ww_commit_game_state(uuid,bigint,jsonb,jsonb,jsonb,text,text,jsonb) from authenticated;
grant execute on function public.ww_commit_game_state(uuid,bigint,jsonb,jsonb,jsonb,text,text,jsonb) to service_role;
