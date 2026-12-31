-- Host-confirmed settlement for approved manual awakening requests.
-- This records that the host has resolved the requested effect outside the
-- automatic effect engine, then consumes exactly one use in the same transaction.
create or replace function public.ww_settle_awakening_use_request_atomic(
  p_room_id uuid,
  p_request_record_id uuid,
  p_note text,
  p_host_label text
) returns jsonb
language plpgsql security definer set search_path=public
as $$
declare
  v_room public.ww_rooms%rowtype;
  v_request public.ww_awakening_use_requests%rowtype;
  v_match public.ww_awakening_matches%rowtype;
  v_player public.ww_players%rowtype;
  v_grant public.ww_player_awakenings%rowtype;
  v_remaining integer;
  v_grant_status text;
  v_uses_consumed boolean := false;
begin
  select * into v_room from public.ww_rooms
    where id=p_room_id and deleted_at is null for update;
  if not found or v_room.status <> 'in_game' then raise exception 'ROOM_NOT_IN_GAME'; end if;

  select * into v_request from public.ww_awakening_use_requests
    where id=p_request_record_id and room_id=p_room_id for update;
  if not found then raise exception 'AWAKENING_USE_REQUEST_NOT_FOUND'; end if;
  if v_request.status='applied' then
    return jsonb_build_object('request',to_jsonb(v_request),'duplicateSettlement',true,
      'usesConsumed',coalesce((v_request.host_decision->>'usesConsumed')::boolean,false),'effectApplied',false);
  end if;
  if v_request.status <> 'approved' or v_request.host_decision->>'decision' <> 'approve' then
    raise exception 'AWAKENING_USE_REQUEST_NOT_APPROVED';
  end if;

  select * into v_match from public.ww_awakening_matches
    where id=v_request.match_id and room_id=p_room_id and status='active' for update;
  if not found then raise exception 'AWAKENING_MATCH_NOT_ACTIVE'; end if;
  select * into v_player from public.ww_players
    where id=v_request.player_id and room_id=p_room_id for update;
  if not found or v_player.is_alive is false then raise exception 'PLAYER_NOT_ACTIVE'; end if;
  select * into v_grant from public.ww_player_awakenings
    where id=v_request.awakening_id and room_id=p_room_id
      and match_id=v_request.match_id and player_id=v_request.player_id for update;
  if not found or v_grant.status <> 'active' then raise exception 'AWAKENING_NOT_ACTIVE'; end if;
  if v_grant.remaining_uses is not null and v_grant.remaining_uses <= 0 then
    raise exception 'AWAKENING_USES_DEPLETED';
  end if;

  v_remaining := case when v_grant.remaining_uses is null then null else v_grant.remaining_uses-1 end;
  v_grant_status := case when v_remaining=0 then 'depleted' else 'active' end;
  v_uses_consumed := v_grant.remaining_uses is not null;
  update public.ww_player_awakenings
    set remaining_uses=v_remaining,status=v_grant_status
    where id=v_grant.id;

  update public.ww_awakening_use_requests
    set status='applied',
        host_decision=coalesce(host_decision,'{}'::jsonb) ||
          jsonb_build_object('settledAt',now(),'settledBy',coalesce(p_host_label,'主持人'),
            'settlementNote',coalesce(p_note,''),'resolutionMode','host_confirmed_manual','usesConsumed',v_uses_consumed)
    where id=v_request.id returning * into v_request;

  insert into public.ww_awakening_usage_logs(
    awakening_id,match_id,room_id,room_code_snapshot,player_id,player_name_snapshot,
    player_seat_snapshot,action,game_phase,outcome,details
  ) values (
    v_grant.id,v_match.id,p_room_id,v_room.room_code,v_player.id,
    coalesce(v_player.display_name,'未知玩家'),v_player.seat,
    'use_settled',v_request.game_phase,'applied',
    jsonb_build_object('requestRecordId',v_request.id,'requestId',v_request.request_id,
      'remainingUses',v_remaining,'grantStatus',v_grant_status,
      'resolutionMode','host_confirmed_manual','effectApplied',false,'usesConsumed',v_uses_consumed,
      'note',coalesce(p_note,''),'hostLabel',coalesce(p_host_label,'主持人'))
  );
  insert into public.ww_awakening_event_logs(
    match_id,awakening_id,room_id,room_code_snapshot,actor_type,actor_label,event_type,payload
  ) values (
    v_match.id,v_grant.id,p_room_id,v_room.room_code,'host',
    coalesce(p_host_label,'主持人'),'awakening_use_settled',
    jsonb_build_object('requestRecordId',v_request.id,'playerId',v_player.id,
      'remainingUses',v_remaining,'grantStatus',v_grant_status,
      'resolutionMode','host_confirmed_manual','effectApplied',false,'usesConsumed',v_uses_consumed)
  );
  return jsonb_build_object('request',to_jsonb(v_request),'duplicateSettlement',false,
    'remainingUses',v_remaining,'grantStatus',v_grant_status,
    'resolutionMode','host_confirmed_manual','effectApplied',false,'usesConsumed',v_uses_consumed);
end;
$$;
revoke all on function public.ww_settle_awakening_use_request_atomic(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.ww_settle_awakening_use_request_atomic(uuid,uuid,text,text) to service_role;
