-- Lock the submission first, matching cancel/reject/finish lock order.
-- This prevents confirm-vs-cancel deadlocks on the same submission.
create or replace function public.ww_confirm_effect_card(p_submission_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
 s public.ww_effect_card_submissions%rowtype;
 m public.ww_awakening_matches%rowtype;
 p public.ww_players%rowtype;
 c public.ww_effect_cards%rowtype;
 n integer;
begin
 select * into s from public.ww_effect_card_submissions
 where id=p_submission_id for update;
 if not found then raise exception 'submission_not_found'; end if;
 if s.status<>'awaiting_confirmation' then raise exception 'submission_not_confirmable'; end if;

 select * into m from public.ww_awakening_matches where id=s.match_id for update;
 if not found or m.status<>'active' or not m.special_cards_in_match then
  raise exception 'effect_cards_not_enabled_for_active_match';
 end if;
 select * into p from public.ww_players where id=s.player_id and room_id=s.room_id for update;
 if not found or not p.is_alive then raise exception 'player_cannot_use_cards'; end if;
 select * into c from public.ww_effect_cards where id=s.card_id for update;
 if not found or c.status<>'available' then raise exception 'card_not_available'; end if;

 if s.counts_toward_round_quota then
  select count(*) into n from public.ww_effect_card_submissions
  where match_id=s.match_id and player_id=s.player_id and round_number=s.round_number
   and counts_toward_round_quota and status in ('awaiting_confirmation','processing','executed');
  if n>2 then raise exception 'round_card_quota_reached'; end if;
 end if;

 update public.ww_effect_card_submissions
 set status='processing',confirmed_at=now() where id=p_submission_id;
 update public.ww_effect_cards set status='processing' where id=c.id;
 insert into public.ww_effect_card_logs(match_id,room_id,card_id,submission_id,actor_type,action)
 values(s.match_id,s.room_id,c.id,p_submission_id,'host','confirmed_processing');
 return jsonb_build_object('ok',true,'status','processing');
end $$;
revoke all on function public.ww_confirm_effect_card(uuid) from public,anon,authenticated;
grant execute on function public.ww_confirm_effect_card(uuid) to service_role;