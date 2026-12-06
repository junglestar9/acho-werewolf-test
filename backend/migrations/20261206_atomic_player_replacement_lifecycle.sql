-- 20261206_atomic_player_replacement_lifecycle
-- A replacement keeps the seat/player row and its role/history, but must not
-- inherit the previous occupant's active awakening grants or usable effect cards.
-- Lock order: room -> matches -> submissions -> player -> cards -> awakenings.
create or replace function public.ww_replace_player(
  p_room_id uuid,
  p_expected_version bigint,
  p_player_id uuid,
  p_display_name text,
  p_token_hash text,
  p_private_state jsonb,
  p_engine_state jsonb,
  p_public_state jsonb,
  p_host_state jsonb
) returns bigint
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  r public.ww_rooms%rowtype;
  p public.ww_players%rowtype;
  v bigint;
  item record;
begin
  if coalesce(length(trim(p_display_name)),0)=0
     or char_length(p_display_name)>16
     or coalesce(length(p_token_hash),0)<>64
     or jsonb_typeof(coalesce(p_private_state,'{}'::jsonb))<>'object'
     or jsonb_typeof(coalesce(p_engine_state,'{}'::jsonb))<>'object'
     or jsonb_typeof(coalesce(p_public_state,'{}'::jsonb))<>'object'
     or jsonb_typeof(coalesce(p_host_state,'{}'::jsonb))<>'object' then
    raise exception 'INVALID_PLAYER_REPLACEMENT';
  end if;

  select * into r from public.ww_rooms
   where id=p_room_id and deleted_at is null
   for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if r.version<>p_expected_version then
    raise exception 'ROOM_VERSION_CONFLICT' using errcode='40001';
  end if;
  if r.status<>'waiting' then
    raise exception 'REPLACE_ONLY_BEFORE_GAME';
  end if;

  -- Serialize all match/card/awakening mutations for this room before locking
  -- their child rows. The parent room lock is shared by those lifecycle RPCs.
  perform 1 from public.ww_awakening_matches
   where room_id=p_room_id order by id for update;
  perform 1 from public.ww_effect_card_submissions
   where room_id=p_room_id order by id for update;

  select * into p from public.ww_players
   where id=p_player_id and room_id=p_room_id
   for update;
  if not found then raise exception 'PLAYER_NOT_FOUND'; end if;

  perform 1 from public.ww_effect_cards
   where room_id=p_room_id order by id for update;
  perform 1 from public.ww_player_awakenings
   where room_id=p_room_id and player_id=p_player_id order by id for update;

  -- Cancel unfinished submissions and write an audit log; completed history stays intact.
  with cancelled as (
    update public.ww_effect_card_submissions
       set status='cancelled', completed_at=now(), error_code='player_replaced'
     where room_id=p_room_id and player_id=p_player_id
       and status in ('awaiting_confirmation','processing')
     returning match_id,room_id,card_id,id
  )
  insert into public.ww_effect_card_logs(
    match_id,room_id,card_id,submission_id,actor_type,actor_player_id,action,details
  )
  select match_id,room_id,card_id,id,'system',p_player_id,
         'submission_cancelled_player_replaced',
         jsonb_build_object('reason','player_replaced')
    from cancelled;

  -- Invalidate usable/in-flight cards. Used and reclaimed cards remain as history.
  for item in
    update public.ww_effect_cards
       set status='invalid', invalid_reason='player_replaced'
     where room_id=p_room_id and player_id=p_player_id
       and status in ('available','frozen','processing')
     returning id,match_id,card_name
  loop
    insert into public.ww_effect_card_logs(
      match_id,room_id,card_id,actor_type,actor_player_id,action,details
    ) values (
      item.match_id,p_room_id,item.id,'system',p_player_id,'invalidated_player_replaced',
      jsonb_build_object('card_name',item.card_name,'reason','player_replaced')
    );
  end loop;

  -- Revoke active/pending awakening grants, retaining grant and event history.
  for item in
    update public.ww_player_awakenings
       set status='revoked', remaining_uses=0, revoked_at=now(),
           revoked_by='host', revoke_reason='player_replaced'
     where room_id=p_room_id and player_id=p_player_id
       and status in ('pending','active')
     returning id,match_id,room_code_snapshot,player_name_snapshot,player_seat_snapshot,ability_snapshot
  loop
    insert into public.ww_awakening_event_logs(
      match_id,awakening_id,room_id,room_code_snapshot,actor_type,actor_label,event_type,payload
    ) values (
      item.match_id,item.id,p_room_id,item.room_code_snapshot,'host','主持人','awakening_revoked',
      jsonb_build_object(
        'playerId',p_player_id,'seat',item.player_seat_snapshot,
        'playerName',item.player_name_snapshot,
        'abilityName',coalesce(item.ability_snapshot->>'name','觉醒能力'),
        'reason','player_replaced'
      )
    );
  end loop;

  update public.ww_rooms
     set engine_state=coalesce(p_engine_state,'{}'::jsonb),
         public_state=coalesce(p_public_state,'{}'::jsonb),
         host_state=coalesce(p_host_state,'{}'::jsonb),
         version=version+1, updated_at=now(),
         expires_at=now()+interval '24 hours'
   where id=p_room_id and version=p_expected_version
   returning version into v;
  if v is null then
    raise exception 'ROOM_VERSION_CONFLICT' using errcode='40001';
  end if;

  update public.ww_players
     set display_name=p_display_name, token_hash=p_token_hash,
         private_state=coalesce(p_private_state,'{}'::jsonb),
         is_online=false, updated_at=now()
   where id=p_player_id and room_id=p_room_id;
  if not found then raise exception 'PLAYER_NOT_FOUND'; end if;

  insert into public.ww_events(room_id,audience,event_type,payload)
  values(p_room_id,'host','player_replaced',
    jsonb_build_object('player_id',p_player_id,'name',p_display_name,
                       'cleared_awakenings',true,'invalidated_effect_cards',true));
  return v;
end;
$function$;

revoke all on function public.ww_replace_player(uuid,bigint,uuid,text,text,jsonb,jsonb,jsonb,jsonb)
  from public,anon,authenticated;
grant execute on function public.ww_replace_player(uuid,bigint,uuid,text,text,jsonb,jsonb,jsonb,jsonb)
  to service_role;
