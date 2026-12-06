-- 20261205_divine_punishment_defense_choice_atomic_v106
-- Durable 10-second choice between 不信 and 反弹 for the current 神罚 target.
-- This checkpoint selects a defense only. Card consumption and its outcome
-- remain separate atomic settlement steps.

create or replace function public.ww_divine_punishment_defense_choice_atomic(
  p_chain_id uuid,
  p_request_id uuid,
  p_actor_player_id uuid,
  p_choice text default null,
  p_timed_out boolean default false
) returns jsonb
language plpgsql
security definer
set search_path=public
as $function$
declare
  v_hint public.ww_divine_punishment_chains%rowtype;
  r public.ww_rooms%rowtype;
  m public.ww_awakening_matches%rowtype;
  ch public.ww_divine_punishment_chains%rowtype;
  v_actor public.ww_players%rowtype;
  v_has_unbelief boolean;
  v_has_reflection boolean;
  v_deadline timestamptz;
  v_choice text;
  v_existing public.ww_divine_punishment_chain_steps%rowtype;
  v_result jsonb;
  v_step integer;
begin
  if p_chain_id is null or p_request_id is null or p_actor_player_id is null then
    raise exception 'divine_defense_choice_input_required';
  end if;
  if p_choice is not null and p_choice not in ('不信','反弹') then
    raise exception 'invalid_divine_defense_choice';
  end if;

  select * into v_hint from public.ww_divine_punishment_chains where id=p_chain_id;
  if not found then raise exception 'divine_chain_not_found'; end if;

  select * into r from public.ww_rooms where id=v_hint.room_id for update;
  if not found then raise exception 'room_not_found'; end if;
  select * into m from public.ww_awakening_matches
   where id=v_hint.match_id and room_id=r.id for update;
  if not found or m.status<>'active' or not m.special_cards_in_match then
    raise exception 'active_match_not_found';
  end if;
  select * into ch from public.ww_divine_punishment_chains
   where id=p_chain_id and room_id=r.id and match_id=m.id for update;
  if not found then raise exception 'divine_chain_not_found'; end if;

  select * into v_existing from public.ww_divine_punishment_chain_steps
   where chain_id=ch.id and request_id=p_request_id;
  if found then
    return jsonb_build_object('ok',true,'existing',true,'status',ch.status,
      'current_target_player_id',ch.current_target_player_id,
      'pending_action',ch.pending_action,'pending_payload',ch.pending_payload);
  end if;

  if ch.current_target_player_id<>p_actor_player_id then
    raise exception 'divine_defense_actor_not_current_target';
  end if;
  perform p.id from public.ww_players p
   where p.id=ch.current_target_player_id and p.room_id=r.id
   order by p.id for update;
  select * into v_actor from public.ww_players
   where id=ch.current_target_player_id and room_id=r.id;
  if not found or not v_actor.is_alive then raise exception 'divine_current_target_not_alive'; end if;

  -- A reflected strike hitting a Flame Rebirth holder is intercepted before
  -- defense selection. Do not expose 不信/反弹 choices or consume another card.
  if ch.pending_action is distinct from 'apply_attack'
     and cardinality(ch.used_reflection_card_ids)>0 and (
    (
      r.engine_state #>> array['fixedAwakeningRuntime','byPlayer',ch.current_target_player_id::text,'awakeningId']='awakening_04'
      and coalesce((r.engine_state #>> array['fixedAwakeningRuntime','byPlayer',ch.current_target_player_id::text,'disabled'])::boolean,false)=false
      and coalesce((r.engine_state #>> array['fixedAwakeningRuntime','byPlayer',ch.current_target_player_id::text,'used'])::boolean,false)=false
    )
    or coalesce((r.engine_state #>> array['fixedAwakeningRuntime','byPlayer',ch.current_target_player_id::text,'state','extraRoundActive'])::boolean,false)
  ) then
    v_step := ch.step_number+1;
    update public.ww_divine_punishment_chains
       set status='active',pending_action='apply_attack',step_number=v_step,
           pending_payload=jsonb_build_object('preemptedDefense','flame_rebirth'),
           updated_at=now()
     where id=ch.id;
    v_result := jsonb_build_object('status','selected','defense',null,
      'pending_action','apply_attack','awakening_preemption','flame_rebirth');
    insert into public.ww_divine_punishment_chain_steps(
      chain_id,step_number,request_id,actor_player_id,action,target_player_id,input_payload,result_payload
    ) values (
      ch.id,v_step,p_request_id,v_actor.id,'flame_rebirth_preempts_reflection',
      ch.current_target_player_id,'{}'::jsonb,v_result
    );
    return jsonb_build_object('ok',true,'existing',false,'chain_id',ch.id) || v_result;
  end if;

  if ch.pending_action in ('defense_selected','apply_attack') then
    return jsonb_build_object('ok',true,'existing',true,'status','selected',
      'defense',ch.pending_payload->>'defense','pending_action',ch.pending_action,
      'current_target_player_id',ch.current_target_player_id);
  end if;

  select exists(select 1 from public.ww_effect_cards c
    where c.match_id=m.id and c.room_id=r.id and c.player_id=v_actor.id
      and c.card_name='不信' and c.status='available'),
    exists(select 1 from public.ww_effect_cards c
    where c.match_id=m.id and c.room_id=r.id and c.player_id=v_actor.id
      and c.card_name='反弹' and c.status='available')
    into v_has_unbelief,v_has_reflection;

  if ch.pending_action='awaiting_player_choice' then
    v_deadline := nullif(ch.pending_payload->>'deadline','')::timestamptz;
    if v_deadline is null then raise exception 'divine_defense_deadline_missing'; end if;
    if p_timed_out then
      if now()<v_deadline then raise exception 'divine_defense_choice_not_expired'; end if;
      if not v_has_unbelief then raise exception 'unbelief_card_no_longer_available'; end if;
      v_choice := '不信';
    else
      if now()>=v_deadline then raise exception 'divine_defense_choice_expired'; end if;
      if p_choice is null then
        return jsonb_build_object('ok',true,'status','awaiting_player_choice',
          'deadline',v_deadline,'server_now',now(),'choices',jsonb_build_array('不信','反弹'));
      end if;
      if (p_choice='不信' and not v_has_unbelief) or
         (p_choice='反弹' and not v_has_reflection) then
        raise exception 'selected_defense_unavailable';
      end if;
      v_choice := p_choice;
    end if;
  else
    if ch.status not in ('active','awaiting_player_choice') then
      raise exception 'divine_chain_not_selectable';
    end if;
    if v_has_unbelief and v_has_reflection then
      if p_choice is not null or p_timed_out then raise exception 'divine_defense_choice_window_not_open'; end if;
      v_deadline := now()+interval '10 seconds';
      v_step := ch.step_number+1;
      update public.ww_divine_punishment_chains
       set status='awaiting_player_choice',pending_action='awaiting_player_choice',step_number=v_step,
           pending_payload=jsonb_build_object('deadline',v_deadline,'choices',jsonb_build_array('不信','反弹')),
           updated_at=now()
       where id=ch.id;
      v_result := jsonb_build_object('status','awaiting_player_choice','deadline',v_deadline,
        'choices',jsonb_build_array('不信','反弹'),'timeout_default','不信');
    else
      v_choice := case when v_has_unbelief then '不信'
                       when v_has_reflection then '反弹' else null end;
    end if;
  end if;

  if v_choice is not null or (not v_has_unbelief and not v_has_reflection) then
    v_step := ch.step_number+1;
    update public.ww_divine_punishment_chains
     set status='active',step_number=v_step,pending_action=case when v_choice is null then 'apply_attack' else 'defense_selected' end,
         pending_payload=case when v_choice is null then '{}'::jsonb
           else jsonb_build_object('defense',v_choice,'selected_at',now(),
             'selection_reason',case when p_timed_out then 'timeout_default' else 'player_choice_or_single_defense' end) end,
         updated_at=now()
     where id=ch.id;
    v_result := jsonb_build_object('status','selected','defense',v_choice,
      'reason',case when p_timed_out then 'timeout_default'
        when v_has_unbelief and v_has_reflection then 'player_choice'
        else 'only_available_defense' end);
  end if;

  insert into public.ww_divine_punishment_chain_steps(
    chain_id,step_number,request_id,actor_player_id,action,target_player_id,input_payload,result_payload
  ) values (
    ch.id,coalesce(v_step,ch.step_number+1),p_request_id,v_actor.id,'defense_choice_checkpoint',
    ch.current_target_player_id,
    jsonb_build_object('choice',p_choice,'timed_out',p_timed_out),
    coalesce(v_result,'{}'::jsonb)
  );

  return jsonb_build_object('ok',true,'existing',false,'chain_id',ch.id) || coalesce(v_result,'{}'::jsonb);
end
$function$;

revoke all on function public.ww_divine_punishment_defense_choice_atomic(uuid,uuid,uuid,text,boolean)
  from public,anon,authenticated;
grant execute on function public.ww_divine_punishment_defense_choice_atomic(uuid,uuid,uuid,text,boolean)
  to service_role;
