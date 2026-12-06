-- Serialize effect-card grants with the room start transaction.
-- Lock order: room -> awakening match -> player/card rows.
-- Existing idempotent retries remain successful after game start; only new grants are blocked.
create or replace function public.ww_grant_effect_card(
 p_match_id uuid,p_player_id uuid,p_card_name text,p_source text,
 p_grant_request_id uuid,p_metadata jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path=public as $$
declare
 r public.ww_rooms%rowtype;
 m public.ww_awakening_matches%rowtype;
 p public.ww_players%rowtype;
 c public.ww_effect_cards%rowtype;
 n integer;
begin
 -- Match the lock used by ww_commit_game_state so grant and game start serialize.
 select * into m from public.ww_awakening_matches
 where id=p_match_id;
 if not found then raise exception 'effect_cards_not_enabled_for_active_match'; end if;

 select * into r from public.ww_rooms where id=m.room_id for update;
 if not found then raise exception 'room_not_found'; end if;

 -- Re-read/lock the match after the room lock and verify its room association.
 select * into m from public.ww_awakening_matches where id=p_match_id for update;
 if not found or m.room_id<>r.id or m.status<>'active' or not m.special_cards_in_match then
  raise exception 'effect_cards_not_enabled_for_active_match';
 end if;

 if p_card_name not in ('换帅','不信','复活','遗志','反水','视奸','点石成渣','移花接木','神罚','反弹') then
  raise exception 'unknown_effect_card';
 end if;
 if p_source not in ('awakening_designated','match_random','slash') then
  raise exception 'invalid_card_source';
 end if;

 -- Idempotent retries of a grant committed before game start must still succeed.
 select * into c from public.ww_effect_cards where grant_request_id=p_grant_request_id for update;
 if found then
  if c.match_id<>p_match_id or c.player_id<>p_player_id or c.card_name<>p_card_name or c.source<>p_source then
   raise exception 'grant_request_id_reused_with_different_payload';
  end if;
  return jsonb_build_object('ok',true,'card_id',c.id,'existing',true);
 end if;

 -- No new pre-game grants may cross the room's start boundary.
 if r.status<>'waiting' or m.game_started then
  raise exception 'effect_card_grants_closed_after_game_start';
 end if;

 select * into p from public.ww_players where id=p_player_id and room_id=m.room_id for update;
 if not found then raise exception 'player_not_in_match_room'; end if;

 select count(*) into n from public.ww_effect_cards where match_id=p_match_id and player_id=p_player_id;
 if n>=2 then raise exception 'player_effect_card_match_cap_reached'; end if;

 insert into public.ww_effect_cards(match_id,room_id,player_id,card_name,source,grant_request_id,counts_toward_round_quota,metadata)
 values(p_match_id,m.room_id,p_player_id,p_card_name,p_source,p_grant_request_id,p_source<>'slash',coalesce(p_metadata,'{}'::jsonb))
 returning * into c;

 insert into public.ww_effect_card_logs(match_id,room_id,card_id,actor_type,action,details)
 values(p_match_id,m.room_id,c.id,'system','granted',jsonb_build_object('player_id',p_player_id,'card_name',p_card_name,'source',p_source));

 return jsonb_build_object('ok',true,'card_id',c.id,'existing',false);
end $$;

revoke all on function public.ww_grant_effect_card(uuid,uuid,text,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.ww_grant_effect_card(uuid,uuid,text,text,uuid,jsonb) to service_role;
