-- Align awakening grants/revocations with room-first mutation locking.
-- Lock order: room -> match -> player -> awakening records.
create or replace function public.ww_awaken_grant_atomic(
  p_match_id uuid,p_room_id uuid,p_room_code_snapshot text,p_player_id uuid,
  p_player_name_snapshot text,p_player_seat_snapshot integer,p_ability_id uuid,
  p_ability_snapshot jsonb,p_grant_request_id uuid,p_granted_uses integer,
  p_visibility text,p_presentation_mode text,p_stacking_decision text,p_allow_duplicate boolean
) returns jsonb language plpgsql security definer set search_path=public as $$
declare
  r public.ww_rooms%rowtype;
  m public.ww_awakening_matches%rowtype;
  p public.ww_players%rowtype;
  v_prior public.ww_player_awakenings%rowtype;
  v_grant public.ww_player_awakenings%rowtype;
  v_replaced_ids uuid[] := array[]::uuid[];
  v_now timestamptz := now();
begin
  select * into r from public.ww_rooms where id=p_room_id and deleted_at is null for update;
  if not found then raise exception 'room_not_found'; end if;
  select * into m from public.ww_awakening_matches where id=p_match_id and room_id=r.id for update;
  if not found or m.status<>'active' or not m.special_cards_in_match then
    raise exception 'active_match_not_found';
  end if;
  select * into p from public.ww_players where id=p_player_id and room_id=r.id for update;
  if not found then raise exception 'player_not_in_match_room'; end if;

  select * into v_prior from public.ww_player_awakenings
   where grant_request_id=p_grant_request_id for update;
  if found then
    if v_prior.room_id is distinct from r.id or v_prior.match_id is distinct from m.id then
      raise exception 'grant_request_id_conflict';
    end if;
    return jsonb_build_object('grant',to_jsonb(v_prior),'replacedCount',0,'duplicateRequest',true);
  end if;

  perform 1 from public.ww_player_awakenings
   where match_id=m.id and player_id=p.id and ability_id=p_ability_id and status='active'
   for update;
  select coalesce(array_agg(id),array[]::uuid[]) into v_replaced_ids
   from public.ww_player_awakenings
   where match_id=m.id and player_id=p.id and ability_id=p_ability_id and status='active';

  if cardinality(v_replaced_ids)>0 and not p_allow_duplicate then raise exception 'duplicate_ability_not_allowed'; end if;
  if cardinality(v_replaced_ids)>0 and p_stacking_decision='reject' then
    raise exception 'duplicate_ability_rejected_by_stacking_rule';
  end if;

  if cardinality(v_replaced_ids)>0 and p_stacking_decision='replace' then
    update public.ww_player_awakenings set status='revoked',remaining_uses=0,
      revoked_at=v_now,revoked_by='host',revoke_reason='被新的觉醒能力替换'
    where id=any(v_replaced_ids) and status='active';
    insert into public.ww_awakening_event_logs(
      match_id,awakening_id,room_id,room_code_snapshot,actor_type,actor_label,event_type,payload
    )
    select m.id,old.id,r.id,p_room_code_snapshot,'host','主持人','awakening_replaced',
      jsonb_build_object('replacedByRequestId',p_grant_request_id,'reason','new_grant_replace')
    from public.ww_player_awakenings old where old.id=any(v_replaced_ids);
  end if;

  insert into public.ww_player_awakenings(
    match_id,room_id,room_code_snapshot,player_id,player_name_snapshot,player_seat_snapshot,
    ability_id,ability_snapshot,grant_request_id,granted_by,granted_uses,remaining_uses,
    status,visibility,presentation_mode,stacking_decision,effect_state
  ) values (
    m.id,r.id,p_room_code_snapshot,p.id,p_player_name_snapshot,p_player_seat_snapshot,
    p_ability_id,p_ability_snapshot,p_grant_request_id,'host',p_granted_uses,p_granted_uses,
    'active',p_visibility,p_presentation_mode,p_stacking_decision,'{}'::jsonb
  ) returning * into v_grant;

  insert into public.ww_awakening_event_logs(
    match_id,awakening_id,room_id,room_code_snapshot,actor_type,actor_label,event_type,payload
  ) values (
    m.id,v_grant.id,r.id,p_room_code_snapshot,'host','主持人','awakening_granted',
    jsonb_build_object(
      'playerId',p.id,'seat',p_player_seat_snapshot,'playerName',p_player_name_snapshot,
      'abilityId',p_ability_id,'abilityName',p_ability_snapshot->>'name',
      'uses',p_granted_uses,'visibility',p_visibility,'presentationMode',p_presentation_mode,
      'stackingDecision',p_stacking_decision,
      'replacedCount',case when p_stacking_decision='replace' then cardinality(v_replaced_ids) else 0 end
    )
  );
  return jsonb_build_object(
    'grant',to_jsonb(v_grant),
    'replacedCount',case when p_stacking_decision='replace' then cardinality(v_replaced_ids) else 0 end,
    'duplicateRequest',false
  );
end $$;

create or replace function public.ww_awaken_revoke_atomic(
  p_awakening_id uuid,p_room_id uuid,p_room_code_snapshot text,p_reason text
) returns jsonb language plpgsql security definer set search_path=public as $$
declare
  v_hint public.ww_player_awakenings%rowtype;
  r public.ww_rooms%rowtype;
  m public.ww_awakening_matches%rowtype;
  p public.ww_players%rowtype;
  v_grant public.ww_player_awakenings%rowtype;
  v_revoked public.ww_player_awakenings%rowtype;
  v_now timestamptz := now();
begin
  select * into v_hint from public.ww_player_awakenings
   where id=p_awakening_id and room_id=p_room_id;
  if not found then raise exception 'awakening_not_found'; end if;
  select * into r from public.ww_rooms where id=p_room_id and deleted_at is null for update;
  if not found then raise exception 'room_not_found'; end if;
  select * into m from public.ww_awakening_matches
   where id=v_hint.match_id and room_id=r.id for update;
  if not found then raise exception 'awakening_not_found'; end if;
  select * into p from public.ww_players where id=v_hint.player_id and room_id=r.id for update;
  if not found then raise exception 'player_not_in_match_room'; end if;
  select * into v_grant from public.ww_player_awakenings
   where id=p_awakening_id and room_id=r.id and match_id=m.id for update;
  if not found then raise exception 'awakening_not_found'; end if;
  if v_grant.status<>'active' then raise exception 'awakening_not_active'; end if;

  update public.ww_player_awakenings set status='revoked',remaining_uses=0,
    revoked_at=v_now,revoked_by='host',revoke_reason=p_reason
   where id=p_awakening_id and room_id=r.id and status='active'
   returning * into v_revoked;
  if not found then raise exception 'awakening_not_active'; end if;

  insert into public.ww_awakening_event_logs(
    match_id,awakening_id,room_id,room_code_snapshot,actor_type,actor_label,event_type,payload
  ) values (
    m.id,v_grant.id,r.id,p_room_code_snapshot,'host','主持人','awakening_revoked',
    jsonb_build_object(
      'playerId',p.id,'seat',v_grant.player_seat_snapshot,
      'playerName',v_grant.player_name_snapshot,
      'abilityName',coalesce(v_grant.ability_snapshot->>'name','觉醒能力'),'reason',p_reason
    )
  );
  return jsonb_build_object('grant',to_jsonb(v_revoked));
end $$;

revoke all on function public.ww_awaken_grant_atomic(uuid,uuid,text,uuid,text,integer,uuid,jsonb,uuid,integer,text,text,text,boolean) from public,anon,authenticated;
revoke all on function public.ww_awaken_revoke_atomic(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.ww_awaken_grant_atomic(uuid,uuid,text,uuid,text,integer,uuid,jsonb,uuid,integer,text,text,text,boolean) to service_role;
grant execute on function public.ww_awaken_revoke_atomic(uuid,uuid,text,text) to service_role;
