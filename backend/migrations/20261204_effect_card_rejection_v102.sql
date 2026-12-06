-- 20261204_effect_card_rejection_v102
create or replace function public.ww_reject_effect_card(p_submission_id uuid,p_reason text default 'host_rejected')
returns jsonb language plpgsql security definer set search_path=public as $$
declare s ww_effect_card_submissions%rowtype; c ww_effect_cards%rowtype;
begin
 select * into s from ww_effect_card_submissions where id=p_submission_id for update;
 if not found then raise exception 'submission_not_found'; end if;
 if s.status<>'awaiting_confirmation' then raise exception 'submission_not_rejectable'; end if;
 select * into c from ww_effect_cards where id=s.card_id for update;
 update ww_effect_card_submissions set status='rejected',completed_at=now(),error_code=coalesce(p_reason,'host_rejected') where id=p_submission_id;
 insert into ww_effect_card_logs(match_id,room_id,card_id,submission_id,actor_type,action,details)
 values(s.match_id,s.room_id,c.id,p_submission_id,'host','rejected',jsonb_build_object('reason',p_reason));
 return jsonb_build_object('ok',true,'status','rejected');
end $$;
revoke all on function ww_reject_effect_card(uuid,text) from public,anon,authenticated;
grant execute on function ww_reject_effect_card(uuid,text) to service_role;
