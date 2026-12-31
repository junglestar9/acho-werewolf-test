-- 20261205_divine_punishment_chain_start_atomic_v105
-- Atomic start for a host-confirmed 神罚 submission.
-- Target selection is explicit input; this RPC does not invent a target rule.

create or replace function public.ww_divine_punishment_start_atomic(
  p_submission_id uuid,
  p_request_id uuid,
  p_target_player_id uuid
) returns jsonb
language plpgsql
security definer
set search_path=public
as $function$
declare
  v_hint public.ww_effect_card_submissions%rowtype;
  r public.ww_rooms%rowtype;
  m public.ww_awakening_matches%rowtype;
  s public.ww_effect_card_submissions%rowtype;
  c public.ww_effect_cards%rowtype;
  v_actor public.ww_players%rowtype;
  v_target public.ww_players%rowtype;
  v_chain public.ww_divine_punishment_chains%rowtype;
  v_existing public.ww_divine_punishment_chain_steps%rowtype;
  v_step_id uuid;
begin
  if p_submission_id is null or p_request_id is null or p_target_player_id is null then
    raise exception 'divine_start_input_required';
  end if;

  select * into v_hint from public.ww_effect_card_submissions
   where id=p_submission_id;
  if not found then raise exception 'submission_not_found'; end if;

  -- Lock order: room -> match -> submission -> players sorted -> card.
  select * into r from public.ww_rooms where id=v_hint.room_id for update;
  if not found then raise exception 'room_not_found'; end if;

  select * into m from public.ww_awakening_matches
   where id=v_hint.match_id and room_id=r.id for update;
  if not found or m.status<>'active' or not m.special_cards_in_match then
    raise exception 'active_match_not_found';
  end if;

  select * into s from public.ww_effect_card_submissions
   where id=p_submission_id and room_id=r.id and match_id=m.id for update;
  if not found then raise exception 'submission_not_found'; end if;

  select * into v_existing
    from public.ww_divine_punishment_chain_steps
   where request_id=p_request_id
     and chain_id in (select id from public.ww_divine_punishment_chains where divine_submission_id=s.id);
  if found then
    select * into v_chain from public.ww_divine_punishment_chains
     where divine_submission_id=s.id
     order by created_at desc limit 1;
    return jsonb_build_object('ok',true,'existing',true,'chain_id',v_chain.id,
      'status',v_chain.status,'current_target_player_id',v_chain.current_target_player_id);
  end if;

  if s.status not in ('awaiting_confirmation','processing') then
    raise exception 'divine_submission_not_confirmable';
  end if;

  perform p.id
    from public.ww_players p
   where p.room_id=r.id and p.id in (s.player_id,p_target_player_id)
   order by p.id for update of p;

  select * into v_actor from public.ww_players
   where id=s.player_id and room_id=r.id;
  if not found or not v_actor.is_alive then raise exception 'divine_attacker_not_alive'; end if;

  select * into v_target from public.ww_players
   where id=p_target_player_id and room_id=r.id;
  if not found or not v_target.is_alive then raise exception 'divine_target_not_alive'; end if;
  if v_target.id=v_actor.id then raise exception 'divine_target_cannot_be_attacker'; end if;

  select * into c from public.ww_effect_cards
   where id=s.card_id and match_id=m.id and room_id=r.id for update;
  if not found or c.card_name<>'神罚' or c.player_id<>s.player_id then
    raise exception 'divine_submission_card_mismatch';
  end if;
  if s.status='awaiting_confirmation' and c.status<>'available' then
    raise exception 'divine_card_not_available';
  elsif s.status='processing' and c.status<>'processing' then
    raise exception 'divine_card_not_processing';
  end if;

  insert into public.ww_divine_punishment_chains(
    match_id,room_id,divine_card_id,divine_submission_id,
    attacker_player_id,current_target_player_id,previous_target_player_id,
    status,step_number,pending_action,pending_payload
  ) values (
    m.id,r.id,c.id,s.id,v_actor.id,v_target.id,v_actor.id,
    'active',0,null,'{}'::jsonb
  ) returning * into v_chain;

  update public.ww_effect_cards
     set status='used',used_at=now(),used_round=s.round_number
   where id=c.id;

  update public.ww_effect_card_submissions
     set status='executed',completed_at=now(),confirmed_at=coalesce(confirmed_at,now()),
         result_payload=jsonb_build_object('effect','divine_punishment_started',
           'chain_id',v_chain.id,'target_player_id',v_target.id),
         error_code=null
   where id=s.id;

  insert into public.ww_divine_punishment_chain_steps(
    chain_id,step_number,request_id,actor_player_id,action,target_player_id,
    consumed_card_id,input_payload,result_payload
  ) values (
    v_chain.id,1,p_request_id,v_actor.id,'start',v_target.id,c.id,
    jsonb_build_object('submission_id',s.id,'target_player_id',v_target.id),
    jsonb_build_object('status','active','chain_id',v_chain.id)
  ) returning id into v_step_id;

  update public.ww_divine_punishment_chains
     set step_number=1,updated_at=now()
   where id=v_chain.id;

  insert into public.ww_effect_card_logs(
    match_id,room_id,card_id,submission_id,actor_type,actor_player_id,action,details
  ) values (
    m.id,r.id,c.id,s.id,'system',v_actor.id,'divine_punishment_started',
    jsonb_build_object('chain_id',v_chain.id,'target_player_id',v_target.id,
                       'request_id',p_request_id)
  );

  return jsonb_build_object('ok',true,'existing',false,'chain_id',v_chain.id,
    'status','active','current_target_player_id',v_target.id,
    'previous_target_player_id',v_actor.id,'step_id',v_step_id);
end
$function$;

revoke all on function public.ww_divine_punishment_start_atomic(uuid,uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.ww_divine_punishment_start_atomic(uuid,uuid,uuid)
  to service_role;
