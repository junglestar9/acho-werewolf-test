-- 20261204_effect_card_lifecycle_helpers_v102
create or replace function public.ww_set_effect_cards_player_state(p_match_id uuid,p_player_id uuid,p_state text,p_reason text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare m ww_awakening_matches%rowtype; p ww_players%rowtype; n integer;
begin
 select * into m from ww_awakening_matches where id=p_match_id for update;
 if not found then raise exception 'match_not_found'; end if;
 select * into p from ww_players where id=p_player_id and room_id=m.room_id for update;
 if not found then raise exception 'player_not_in_match_room'; end if;
 if p_state not in ('freeze','restore','invalidate') then raise exception 'invalid_card_player_state'; end if;
 if p_state='freeze' then
  update ww_effect_cards set status='frozen' where match_id=p_match_id and player_id=p_player_id and status='available';
 elsif p_state='restore' then
  update ww_effect_cards set status='available' where match_id=p_match_id and player_id=p_player_id and status='frozen';
 else
  update ww_effect_cards set status='invalid',invalid_reason=coalesce(p_reason,'player_left')
   where match_id=p_match_id and player_id=p_player_id and status in ('available','frozen');
 end if;
 get diagnostics n=row_count;
 insert into ww_effect_card_logs(match_id,room_id,actor_type,actor_player_id,action,details)
 values(p_match_id,m.room_id,'system',p_player_id,'player_card_state_changed',jsonb_build_object('state',p_state,'reason',p_reason,'affected_count',n));
 return jsonb_build_object('ok',true,'affected_count',n);
end $$;

create or replace function public.ww_reclaim_effect_card(p_match_id uuid,p_card_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare m ww_awakening_matches%rowtype; c ww_effect_cards%rowtype;
begin
 select * into m from ww_awakening_matches where id=p_match_id for update;
 if not found then raise exception 'match_not_found'; end if;
 if exists(select 1 from ww_rooms where id=m.room_id and status='in_game') then raise exception 'cards_cannot_be_reclaimed_after_game_start'; end if;
 select * into c from ww_effect_cards where id=p_card_id and match_id=p_match_id for update;
 if not found then raise exception 'card_not_found'; end if;
 if c.status<>'available' then raise exception 'card_not_reclaimable'; end if;
 update ww_effect_cards set status='reclaimed' where id=p_card_id;
 insert into ww_effect_card_logs(match_id,room_id,card_id,actor_type,action)
 values(p_match_id,m.room_id,p_card_id,'host','reclaimed');
 return jsonb_build_object('ok',true,'status','reclaimed');
end $$;
revoke all on function ww_set_effect_cards_player_state(uuid,uuid,text,text) from public,anon,authenticated;
revoke all on function ww_reclaim_effect_card(uuid,uuid) from public,anon,authenticated;
grant execute on function ww_set_effect_cards_player_state(uuid,uuid,text,text) to service_role;
grant execute on function ww_reclaim_effect_card(uuid,uuid) to service_role;
