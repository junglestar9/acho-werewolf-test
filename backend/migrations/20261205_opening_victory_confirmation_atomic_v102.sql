-- Atomically publish a host-confirmed opening-card victory and close the match.
create or replace function public.ww_confirm_opening_victory_atomic(
  p_room_id uuid,
  p_expected_room_version bigint,
  p_engine_state jsonb,
  p_public_state jsonb,
  p_host_state jsonb,
  p_winner text,
  p_win_reason text,
  p_events jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path=public
as $function$
declare
  r public.ww_rooms%rowtype;
  m public.ww_awakening_matches%rowtype;
  v bigint;
begin
  select * into r from public.ww_rooms where id=p_room_id for update;
  if not found then raise exception 'room_not_found'; end if;
  if r.version<>p_expected_room_version then raise exception 'room_version_conflict' using errcode='40001'; end if;
  if r.status<>'waiting' then raise exception 'opening_victory_window_closed'; end if;
  select * into m from public.ww_awakening_matches
   where room_id=r.id and status='active'
   order by created_at desc
   limit 1
   for update;
  if not found or m.game_started then raise exception 'active_opening_match_not_found'; end if;
  if p_winner not in ('好人阵营','狼人阵营') or coalesce(p_win_reason,'')='' then
    raise exception 'invalid_victory_result';
  end if;
  if coalesce(p_engine_state->>'winner','')<>p_winner
     or coalesce(p_engine_state->>'winReason','')<>p_win_reason
     or coalesce(p_engine_state->>'status','')<>'ended'
     or coalesce(p_engine_state->>'phase','')<>'ended'
     or coalesce(p_public_state->>'status','')<>'ended'
     or coalesce(p_host_state->>'screenScene','')<>'victory' then
    raise exception 'victory_state_payload_mismatch';
  end if;
  if jsonb_typeof(coalesce(p_events,'[]'::jsonb))<>'array' then
    raise exception 'invalid_victory_events';
  end if;

  v := public.ww_commit_game_state(
    r.id,p_expected_room_version,p_engine_state,p_public_state,p_host_state,
    'ended','ended','[]'::jsonb,p_events
  );

  update public.ww_awakening_matches
     set status='ended',ended_at=now()
   where id=m.id and status='active';

  return jsonb_build_object('ok',true,'status','ended','room_version',v,'match_id',m.id);
end
$function$;

revoke all on function public.ww_confirm_opening_victory_atomic(uuid,bigint,jsonb,jsonb,jsonb,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.ww_confirm_opening_victory_atomic(uuid,bigint,jsonb,jsonb,jsonb,text,text,jsonb) to service_role;
