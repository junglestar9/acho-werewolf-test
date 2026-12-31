-- Align every effect-card submission mutation with the opening settlement lock order.
-- Global order: room -> match -> submission -> player -> physical card.
-- The initial unlocked reads below only discover parent IDs; all mutable rows
-- are re-read and locked after acquiring the parent locks.

create or replace function public.ww_submit_effect_card(
 p_match_id uuid,p_player_id uuid,p_card_id uuid,p_round_number integer,
 p_request_payload jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path=public as $$
declare
 m ww_awakening_matches%rowtype; r ww_rooms%rowtype; p ww_players%rowtype;
 c ww_effect_cards%rowtype; s ww_effect_card_submissions%rowtype; n integer;
begin
 if p_round_number<1 then raise exception 'invalid_round_number'; end if;
 select * into m from ww_awakening_matches where id=p_match_id;
 if not found then raise exception 'effect_cards_not_enabled_for_active_match'; end if;
 select * into r from ww_rooms where id=m.room_id for update;
 if not found then raise exception 'room_not_found'; end if;
 select * into m from ww_awakening_matches where id=p_match_id and room_id=r.id for update;
 if not found or m.status<>'active' or not m.special_cards_in_match then
  raise exception 'effect_cards_not_enabled_for_active_match';
 end if;
 select * into p from ww_players where id=p_player_id and room_id=r.id for update;
 if not found or not p.is_alive then raise exception 'player_cannot_use_cards'; end if;
 select * into c from ww_effect_cards
  where id=p_card_id and match_id=p_match_id and player_id=p_player_id for update;
 if not found then raise exception 'card_not_owned'; end if;
 if c.status<>'available' then raise exception 'card_not_available'; end if;
 if exists(select 1 from ww_effect_card_submissions where card_id=p_card_id and status='executed') then
  raise exception 'card_already_used_this_match';
 end if;
 if exists(select 1 from ww_effect_card_submissions where card_id=p_card_id and status in ('awaiting_confirmation','processing')) then
  raise exception 'card_submission_already_open';
 end if;
 if c.counts_toward_round_quota then
  select count(*) into n from ww_effect_card_submissions
   where match_id=p_match_id and player_id=p_player_id and round_number=p_round_number
    and counts_toward_round_quota
    and status in ('awaiting_confirmation','processing','executed');
  if n>=2 then raise exception 'round_card_quota_reached'; end if;
 end if;
 insert into ww_effect_card_submissions(match_id,room_id,card_id,player_id,round_number,counts_toward_round_quota,request_payload)
 values(p_match_id,r.id,p_card_id,p_player_id,p_round_number,c.counts_toward_round_quota,coalesce(p_request_payload,'{}'::jsonb))
 returning * into s;
 insert into ww_effect_card_logs(match_id,room_id,card_id,submission_id,actor_type,actor_player_id,action)
 values(p_match_id,r.id,p_card_id,s.id,'player',p_player_id,'submitted');
 return jsonb_build_object('ok',true,'submission_id',s.id,'status',s.status);
end $$;

create or replace function public.ww_confirm_effect_card(p_submission_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
 s ww_effect_card_submissions%rowtype; m ww_awakening_matches%rowtype;
 r ww_rooms%rowtype; p ww_players%rowtype; c ww_effect_cards%rowtype; n integer;
begin
 select * into s from ww_effect_card_submissions where id=p_submission_id;
 if not found then raise exception 'submission_not_found'; end if;
 select * into r from ww_rooms where id=s.room_id for update;
 if not found then raise exception 'room_not_found'; end if;
 select * into m from ww_awakening_matches where id=s.match_id and room_id=r.id for update;
 if not found or m.status<>'active' or not m.special_cards_in_match then
  raise exception 'effect_cards_not_enabled_for_active_match';
 end if;
 select * into s from ww_effect_card_submissions
  where id=p_submission_id and room_id=r.id and match_id=m.id for update;
 if not found or s.status<>'awaiting_confirmation' then raise exception 'submission_not_confirmable'; end if;
 select * into p from ww_players where id=s.player_id and room_id=r.id for update;
 if not found or not p.is_alive then raise exception 'player_cannot_use_cards'; end if;
 select * into c from ww_effect_cards where id=s.card_id and match_id=m.id and room_id=r.id for update;
 if not found or c.status<>'available' then raise exception 'card_not_available'; end if;
 if s.counts_toward_round_quota then
  select count(*) into n from ww_effect_card_submissions
   where match_id=s.match_id and player_id=s.player_id and round_number=s.round_number
    and counts_toward_round_quota and status in ('awaiting_confirmation','processing','executed');
  if n>2 then raise exception 'round_card_quota_reached'; end if;
 end if;
 update ww_effect_card_submissions set status='processing',confirmed_at=now() where id=s.id;
 update ww_effect_cards set status='processing' where id=c.id;
 insert into ww_effect_card_logs(match_id,room_id,card_id,submission_id,actor_type,action)
 values(m.id,r.id,c.id,s.id,'host','confirmed_processing');
 return jsonb_build_object('ok',true,'status','processing');
end $$;

create or replace function public.ww_cancel_effect_card_submission(p_submission_id uuid,p_host_cancel boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
 s ww_effect_card_submissions%rowtype; m ww_awakening_matches%rowtype;
 r ww_rooms%rowtype; p ww_players%rowtype; c ww_effect_cards%rowtype;
begin
 select * into s from ww_effect_card_submissions where id=p_submission_id;
 if not found then raise exception 'submission_not_found'; end if;
 select * into r from ww_rooms where id=s.room_id for update;
 if not found then raise exception 'room_not_found'; end if;
 select * into m from ww_awakening_matches where id=s.match_id and room_id=r.id for update;
 if not found then raise exception 'match_not_found'; end if;
 select * into s from ww_effect_card_submissions
  where id=p_submission_id and room_id=r.id and match_id=m.id for update;
 if not found then raise exception 'submission_not_found'; end if;
 if s.status<>'awaiting_confirmation' and not (p_host_cancel and s.status='processing') then
  raise exception 'submission_not_cancellable';
 end if;
 select * into p from ww_players where id=s.player_id and room_id=r.id for update;
 if not found then raise exception 'player_not_in_match_room'; end if;
 select * into c from ww_effect_cards where id=s.card_id and match_id=m.id and room_id=r.id for update;
 if not found then raise exception 'card_not_found'; end if;
 update ww_effect_card_submissions set status='cancelled',completed_at=now(),
  error_code=case when p_host_cancel then 'host_cancelled' else 'player_cancelled' end
  where id=s.id;
 update ww_effect_cards set status='available' where id=c.id and status='processing';
 insert into ww_effect_card_logs(match_id,room_id,card_id,submission_id,actor_type,action)
 values(m.id,r.id,c.id,s.id,case when p_host_cancel then 'host' else 'player' end,'cancelled');
 return jsonb_build_object('ok',true,'status','cancelled');
end $$;

create or replace function public.ww_reject_effect_card(p_submission_id uuid,p_reason text default 'host_rejected')
returns jsonb language plpgsql security definer set search_path=public as $$
declare
 s ww_effect_card_submissions%rowtype; m ww_awakening_matches%rowtype;
 r ww_rooms%rowtype; p ww_players%rowtype; c ww_effect_cards%rowtype;
begin
 select * into s from ww_effect_card_submissions where id=p_submission_id;
 if not found then raise exception 'submission_not_found'; end if;
 select * into r from ww_rooms where id=s.room_id for update;
 if not found then raise exception 'room_not_found'; end if;
 select * into m from ww_awakening_matches where id=s.match_id and room_id=r.id for update;
 if not found then raise exception 'match_not_found'; end if;
 select * into s from ww_effect_card_submissions
  where id=p_submission_id and room_id=r.id and match_id=m.id for update;
 if not found then raise exception 'submission_not_found'; end if;
 if s.status<>'awaiting_confirmation' then raise exception 'submission_not_rejectable'; end if;
 select * into p from ww_players where id=s.player_id and room_id=r.id for update;
 if not found then raise exception 'player_not_in_match_room'; end if;
 select * into c from ww_effect_cards where id=s.card_id and match_id=m.id and room_id=r.id for update;
 if not found then raise exception 'card_not_found'; end if;
 update ww_effect_card_submissions set status='rejected',completed_at=now(),
  error_code=coalesce(p_reason,'host_rejected') where id=s.id;
 insert into ww_effect_card_logs(match_id,room_id,card_id,submission_id,actor_type,action,details)
 values(m.id,r.id,c.id,s.id,'host','rejected',jsonb_build_object('reason',p_reason));
 return jsonb_build_object('ok',true,'status','rejected');
end $$;

create or replace function public.ww_finish_effect_card(
 p_submission_id uuid,p_success boolean,p_result_payload jsonb default '{}'::jsonb,p_error_code text default null
) returns jsonb language plpgsql security definer set search_path=public as $$
declare
 s ww_effect_card_submissions%rowtype; m ww_awakening_matches%rowtype;
 r ww_rooms%rowtype; p ww_players%rowtype; c ww_effect_cards%rowtype;
begin
 select * into s from ww_effect_card_submissions where id=p_submission_id;
 if not found then raise exception 'submission_not_found'; end if;
 select * into r from ww_rooms where id=s.room_id for update;
 if not found then raise exception 'room_not_found'; end if;
 select * into m from ww_awakening_matches where id=s.match_id and room_id=r.id for update;
 if not found then raise exception 'match_not_found'; end if;
 select * into s from ww_effect_card_submissions
  where id=p_submission_id and room_id=r.id and match_id=m.id for update;
 if not found or s.status<>'processing' then raise exception 'submission_not_processing'; end if;
 select * into p from ww_players where id=s.player_id and room_id=r.id for update;
 if not found then raise exception 'player_not_in_match_room'; end if;
 select * into c from ww_effect_cards where id=s.card_id and match_id=m.id and room_id=r.id for update;
 if not found or c.status<>'processing' then raise exception 'card_not_processing'; end if;
 if p_success then
  update ww_effect_card_submissions set status='executed',completed_at=now(),
   result_payload=coalesce(p_result_payload,'{}'::jsonb),error_code=null where id=s.id;
  update ww_effect_cards set status='used',used_at=now(),used_round=s.round_number where id=c.id;
 else
  update ww_effect_card_submissions set status='failed',completed_at=now(),
   result_payload=coalesce(p_result_payload,'{}'::jsonb),error_code=p_error_code where id=s.id;
  update ww_effect_cards set status='available' where id=c.id;
 end if;
 insert into ww_effect_card_logs(match_id,room_id,card_id,submission_id,actor_type,action,details)
 values(m.id,r.id,c.id,s.id,'system',case when p_success then 'executed' else 'execution_failed' end,
  jsonb_build_object('error_code',p_error_code,'result',coalesce(p_result_payload,'{}'::jsonb)));
 return jsonb_build_object('ok',true,'status',case when p_success then 'executed' else 'failed' end);
end $$;

revoke all on function public.ww_submit_effect_card(uuid,uuid,uuid,integer,jsonb) from public,anon,authenticated;
revoke all on function public.ww_confirm_effect_card(uuid) from public,anon,authenticated;
revoke all on function public.ww_cancel_effect_card_submission(uuid,boolean) from public,anon,authenticated;
revoke all on function public.ww_reject_effect_card(uuid,text) from public,anon,authenticated;
revoke all on function public.ww_finish_effect_card(uuid,boolean,jsonb,text) from public,anon,authenticated;
grant execute on function public.ww_submit_effect_card(uuid,uuid,uuid,integer,jsonb) to service_role;
grant execute on function public.ww_confirm_effect_card(uuid) to service_role;
grant execute on function public.ww_cancel_effect_card_submission(uuid,boolean) to service_role;
grant execute on function public.ww_reject_effect_card(uuid,text) to service_role;
grant execute on function public.ww_finish_effect_card(uuid,boolean,jsonb,text) to service_role;


create or replace function public.ww_reclaim_effect_card(p_match_id uuid,p_card_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
 m ww_awakening_matches%rowtype; r ww_rooms%rowtype; c ww_effect_cards%rowtype;
begin
 select * into m from ww_awakening_matches where id=p_match_id;
 if not found then raise exception 'match_not_found'; end if;
 select * into r from ww_rooms where id=m.room_id for update;
 if not found then raise exception 'room_not_found'; end if;
 select * into m from ww_awakening_matches where id=p_match_id and room_id=r.id for update;
 if not found then raise exception 'match_not_found'; end if;
 if r.status='in_game' then raise exception 'cards_cannot_be_reclaimed_after_game_start'; end if;
 select * into c from ww_effect_cards where id=p_card_id and match_id=m.id and room_id=r.id for update;
 if not found then raise exception 'card_not_found'; end if;
 if c.status<>'available' then raise exception 'card_not_reclaimable'; end if;
 update ww_effect_cards set status='reclaimed' where id=c.id;
 insert into ww_effect_card_logs(match_id,room_id,card_id,actor_type,action)
 values(m.id,r.id,c.id,'host','reclaimed');
 return jsonb_build_object('ok',true,'status','reclaimed');
end $$;

create or replace function public.ww_set_effect_cards_player_state(
 p_match_id uuid,p_player_id uuid,p_state text,p_reason text default null
) returns jsonb language plpgsql security definer set search_path=public as $$
declare
 m ww_awakening_matches%rowtype; r ww_rooms%rowtype; p ww_players%rowtype; n integer;
begin
 select * into m from ww_awakening_matches where id=p_match_id;
 if not found then raise exception 'match_not_found'; end if;
 select * into r from ww_rooms where id=m.room_id for update;
 if not found then raise exception 'room_not_found'; end if;
 select * into m from ww_awakening_matches where id=p_match_id and room_id=r.id for update;
 if not found then raise exception 'match_not_found'; end if;
 select * into p from ww_players where id=p_player_id and room_id=r.id for update;
 if not found then raise exception 'player_not_in_match_room'; end if;
 if p_state not in ('freeze','restore','invalidate') then raise exception 'invalid_card_player_state'; end if;
 if p_state='freeze' then
  update ww_effect_cards set status='frozen'
   where match_id=m.id and player_id=p.id and status='available';
 elsif p_state='restore' then
  update ww_effect_cards set status='available'
   where match_id=m.id and player_id=p.id and status='frozen';
 else
  update ww_effect_cards set status='invalid',invalid_reason=coalesce(p_reason,'player_left')
   where match_id=m.id and player_id=p.id and status in ('available','frozen');
 end if;
 get diagnostics n=row_count;
 insert into ww_effect_card_logs(match_id,room_id,actor_type,actor_player_id,action,details)
 values(m.id,r.id,'system',p.id,'player_card_state_changed',
  jsonb_build_object('state',p_state,'reason',p_reason,'affected_count',n));
 return jsonb_build_object('ok',true,'affected_count',n);
end $$;

revoke all on function public.ww_reclaim_effect_card(uuid,uuid) from public,anon,authenticated;
revoke all on function public.ww_set_effect_cards_player_state(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.ww_reclaim_effect_card(uuid,uuid) to service_role;
grant execute on function public.ww_set_effect_cards_player_state(uuid,uuid,text,text) to service_role;
