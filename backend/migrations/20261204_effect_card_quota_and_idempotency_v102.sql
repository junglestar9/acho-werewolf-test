-- 20261204_effect_card_quota_and_idempotency_v102
-- The active DB applies these invariants:
-- 1. A grant_request_id is idempotent only when match/player/card/source all match.
-- 2. awaiting_confirmation, processing and executed submissions reserve the
--    player's per-round ordinary-card quota. Rejected, cancelled and failed
--    submissions release it.
-- 3. Slash-awarded cards set counts_toward_round_quota=false.
-- 4. Match row locking serializes grant and submit operations.
--
-- Definitions below intentionally mirror the deployed RPCs.

create or replace function public.ww_grant_effect_card(
 p_match_id uuid,p_player_id uuid,p_card_name text,p_source text,
 p_grant_request_id uuid,p_metadata jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path=public as $$
declare m ww_awakening_matches%rowtype; p ww_players%rowtype; c ww_effect_cards%rowtype; n integer;
begin
 select * into m from ww_awakening_matches where id=p_match_id for update;
 if not found or m.status<>'active' or not m.special_cards_in_match then raise exception 'effect_cards_not_enabled_for_active_match'; end if;
 select * into p from ww_players where id=p_player_id and room_id=m.room_id for update;
 if not found then raise exception 'player_not_in_match_room'; end if;
 if p_card_name not in ('换帅','不信','复活','遗志','反水','视奸','点石成渣','移花接木','神罚','反弹') then raise exception 'unknown_effect_card'; end if;
 if p_source not in ('awakening_designated','match_random','slash') then raise exception 'invalid_card_source'; end if;
 select * into c from ww_effect_cards where grant_request_id=p_grant_request_id for update;
 if found then
  if c.match_id<>p_match_id or c.player_id<>p_player_id or c.card_name<>p_card_name or c.source<>p_source then raise exception 'grant_request_id_reused_with_different_payload'; end if;
  return jsonb_build_object('ok',true,'card_id',c.id,'existing',true);
 end if;
 select count(*) into n from ww_effect_cards where match_id=p_match_id and player_id=p_player_id;
 if n>=2 then raise exception 'player_effect_card_match_cap_reached'; end if;
 insert into ww_effect_cards(match_id,room_id,player_id,card_name,source,grant_request_id,counts_toward_round_quota,metadata)
 values(p_match_id,m.room_id,p_player_id,p_card_name,p_source,p_grant_request_id,p_source<>'slash',coalesce(p_metadata,'{}'::jsonb)) returning * into c;
 insert into ww_effect_card_logs(match_id,room_id,card_id,actor_type,action,details)
 values(p_match_id,m.room_id,c.id,'system','granted',jsonb_build_object('player_id',p_player_id,'card_name',p_card_name,'source',p_source));
 return jsonb_build_object('ok',true,'card_id',c.id,'existing',false);
end $$;

create or replace function public.ww_submit_effect_card(
 p_match_id uuid,p_player_id uuid,p_card_id uuid,p_round_number integer,p_request_payload jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path=public as $$
declare m ww_awakening_matches%rowtype; p ww_players%rowtype; c ww_effect_cards%rowtype; s ww_effect_card_submissions%rowtype; n integer;
begin
 if p_round_number<1 then raise exception 'invalid_round_number'; end if;
 select * into m from ww_awakening_matches where id=p_match_id for update;
 if not found or m.status<>'active' or not m.special_cards_in_match then raise exception 'effect_cards_not_enabled_for_active_match'; end if;
 select * into p from ww_players where id=p_player_id and room_id=m.room_id for update;
 if not found or not p.is_alive then raise exception 'player_cannot_use_cards'; end if;
 select * into c from ww_effect_cards where id=p_card_id and match_id=p_match_id and player_id=p_player_id for update;
 if not found then raise exception 'card_not_owned'; end if;
 if c.status<>'available' then raise exception 'card_not_available'; end if;
 if exists(select 1 from ww_effect_card_submissions where card_id=p_card_id and status='executed') then raise exception 'card_already_used_this_match'; end if;
 if exists(select 1 from ww_effect_card_submissions where card_id=p_card_id and status in ('awaiting_confirmation','processing')) then raise exception 'card_submission_already_open'; end if;
 if c.counts_toward_round_quota then
  select count(*) into n from ww_effect_card_submissions where match_id=p_match_id and player_id=p_player_id and round_number=p_round_number and counts_toward_round_quota and status in ('awaiting_confirmation','processing','executed');
  if n>=2 then raise exception 'round_card_quota_reached'; end if;
 end if;
 insert into ww_effect_card_submissions(match_id,room_id,card_id,player_id,round_number,counts_toward_round_quota,request_payload)
 values(p_match_id,m.room_id,p_card_id,p_player_id,p_round_number,c.counts_toward_round_quota,coalesce(p_request_payload,'{}'::jsonb)) returning * into s;
 insert into ww_effect_card_logs(match_id,room_id,card_id,submission_id,actor_type,actor_player_id,action)
 values(p_match_id,m.room_id,p_card_id,s.id,'player',p_player_id,'submitted');
 return jsonb_build_object('ok',true,'submission_id',s.id,'status',s.status);
end $$;

create or replace function public.ww_confirm_effect_card(p_submission_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare s ww_effect_card_submissions%rowtype; m ww_awakening_matches%rowtype; p ww_players%rowtype; c ww_effect_cards%rowtype; n integer;
begin
 select * into s from ww_effect_card_submissions where id=p_submission_id;
 if not found then raise exception 'submission_not_found'; end if;
 select * into m from ww_awakening_matches where id=s.match_id for update;
 if not found or m.status<>'active' or not m.special_cards_in_match then raise exception 'effect_cards_not_enabled_for_active_match'; end if;
 select * into p from ww_players where id=s.player_id and room_id=s.room_id for update;
 if not found or not p.is_alive then raise exception 'player_cannot_use_cards'; end if;
 select * into c from ww_effect_cards where id=s.card_id for update;
 select * into s from ww_effect_card_submissions where id=p_submission_id for update;
 if s.status<>'awaiting_confirmation' then raise exception 'submission_not_confirmable'; end if;
 if c.status<>'available' then raise exception 'card_not_available'; end if;
 if s.counts_toward_round_quota then
  select count(*) into n from ww_effect_card_submissions where match_id=s.match_id and player_id=s.player_id and round_number=s.round_number and counts_toward_round_quota and status in ('awaiting_confirmation','processing','executed');
  if n>2 then raise exception 'round_card_quota_reached'; end if;
 end if;
 update ww_effect_card_submissions set status='processing',confirmed_at=now() where id=p_submission_id;
 update ww_effect_cards set status='processing' where id=c.id;
 insert into ww_effect_card_logs(match_id,room_id,card_id,submission_id,actor_type,action)
 values(s.match_id,s.room_id,c.id,p_submission_id,'host','confirmed_processing');
 return jsonb_build_object('ok',true,'status','processing');
end $$;
revoke all on function ww_grant_effect_card(uuid,uuid,text,text,uuid,jsonb) from public,anon,authenticated;
revoke all on function ww_submit_effect_card(uuid,uuid,uuid,integer,jsonb) from public,anon,authenticated;
revoke all on function ww_confirm_effect_card(uuid) from public,anon,authenticated;
grant execute on function ww_grant_effect_card(uuid,uuid,text,text,uuid,jsonb) to service_role;
grant execute on function ww_submit_effect_card(uuid,uuid,uuid,integer,jsonb) to service_role;
grant execute on function ww_confirm_effect_card(uuid) to service_role;