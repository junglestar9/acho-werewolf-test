-- 20261205_divine_punishment_reflection_atomic_v105
-- Atomically consume one 反弹 card and move the durable 神罚 chain back
-- to the immediately previous target. Defense outcome / elimination is
-- intentionally left to the next server-side checkpoint.

create or replace function public.ww_divine_punishment_reflect_atomic(
  p_chain_id uuid,
  p_request_id uuid,
  p_actor_player_id uuid,
  p_reflection_card_id uuid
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
  v_previous public.ww_players%rowtype;
  v_original_attacker_revived boolean := false;
  v_flame_rebirth_preempts boolean := false;
  c public.ww_effect_cards%rowtype;
  v_oldest_id uuid;
  v_step integer;
  v_result jsonb;
  v_existing_step public.ww_divine_punishment_chain_steps%rowtype;
begin
  if p_chain_id is null or p_request_id is null
     or p_actor_player_id is null or p_reflection_card_id is null then
    raise exception 'divine_reflection_input_required';
  end if;

  -- Unlocked read is used only to discover parent IDs.
  select * into v_hint
    from public.ww_divine_punishment_chains
   where id=p_chain_id;
  if not found then raise exception 'divine_chain_not_found'; end if;

  -- Global mutation lock order: room -> match -> chain -> players (UUID order) -> card.
  select * into r from public.ww_rooms
   where id=v_hint.room_id for update;
  if not found then raise exception 'room_not_found'; end if;

  select * into m from public.ww_awakening_matches
   where id=v_hint.match_id and room_id=r.id for update;
  if not found or m.status<>'active' or not m.special_cards_in_match then
    raise exception 'active_match_not_found';
  end if;

  select * into ch from public.ww_divine_punishment_chains
   where id=p_chain_id and room_id=r.id and match_id=m.id for update;
  if not found then raise exception 'divine_chain_not_found'; end if;

  -- Idempotent replay returns the already committed step without consuming again.
  select * into v_existing_step
    from public.ww_divine_punishment_chain_steps
   where chain_id=ch.id and request_id=p_request_id;
  if found then
    return jsonb_build_object(
      'ok',true,'existing',true,'step',to_jsonb(v_existing_step),
      'chain_id',ch.id,'status',ch.status,
      'current_target_player_id',ch.current_target_player_id,
      'previous_target_player_id',ch.previous_target_player_id
    );
  end if;

  if ch.status not in ('active','awaiting_player_choice') then
    raise exception 'divine_chain_not_reflectable';
  end if;
  if ch.current_target_player_id<>p_actor_player_id then
    raise exception 'divine_reflection_actor_not_current_target';
  end if;

  -- A target who has already selected 反弹 in the durable 10-second
  -- choice must be allowed to execute that selection even if they also own
  -- 不信. Otherwise, the selected reflection is incorrectly blocked.
  if ch.pending_action='defense_selected' then
    if ch.pending_payload->>'defense' <> '反弹' then
      raise exception 'divine_reflection_not_selected';
    end if;
  else
    -- Without a persisted selection, an available 不信 card requires the
    -- dedicated choice checkpoint before reflection can proceed.
    if exists (
      select 1 from public.ww_effect_cards d
       where d.match_id=m.id and d.room_id=r.id
         and d.player_id=ch.current_target_player_id
         and d.card_name='不信' and d.status='available'
    ) then
      raise exception 'divine_defense_choice_required';
    end if;
  end if;

  -- Lock the two players in deterministic UUID order before touching the card.
  perform p.id
    from public.ww_players p
   where p.room_id=r.id
     and p.id in (ch.current_target_player_id,ch.previous_target_player_id)
   order by p.id
   for update of p;

  select * into v_actor from public.ww_players
   where id=ch.current_target_player_id and room_id=r.id;
  if not found or not v_actor.is_alive then
    raise exception 'divine_current_target_not_alive';
  end if;

  select * into v_previous from public.ww_players
   where id=ch.previous_target_player_id and room_id=r.id;
  if not found then raise exception 'divine_previous_target_not_found'; end if;

  -- Defense-choice checkpoint normally preempts this path. Keep a second
  -- authoritative guard here so a stale selected reflection cannot bypass it.
  v_flame_rebirth_preempts := cardinality(ch.used_reflection_card_ids)>0 and (
    (
      r.engine_state #>> array['fixedAwakeningRuntime','byPlayer',ch.current_target_player_id::text,'awakeningId']='awakening_04'
      and coalesce((r.engine_state #>> array['fixedAwakeningRuntime','byPlayer',ch.current_target_player_id::text,'disabled'])::boolean,false)=false
      and coalesce((r.engine_state #>> array['fixedAwakeningRuntime','byPlayer',ch.current_target_player_id::text,'used'])::boolean,false)=false
    )
    or coalesce((r.engine_state #>> array['fixedAwakeningRuntime','byPlayer',ch.current_target_player_id::text,'state','extraRoundActive'])::boolean,false)
  );
  if v_flame_rebirth_preempts then
    raise exception 'flame_rebirth_preempts_reflection';
  end if;

  -- When reflection returns to the original attacker, use the durable fixed-
  -- awakening marker. A live player row alone cannot prove whether revival occurred.
  if ch.previous_target_player_id=ch.attacker_player_id then
    v_original_attacker_revived := coalesce(
      r.engine_state #>> array['fixedAwakeningRuntime','byPlayer',ch.attacker_player_id::text,'state','fragranceRebirth','status']
        = 'revived', false
    );
  end if;

  -- Only the current target's oldest available 反弹 card is eligible.
  select c.id into v_oldest_id
    from public.ww_effect_cards c
   where c.match_id=m.id and c.room_id=r.id
     and c.player_id=ch.current_target_player_id
     and c.card_name='反弹' and c.status='available'
   order by c.grant_sequence asc,c.granted_at asc,c.id asc
   limit 1;

  if v_oldest_id is null then raise exception 'reflection_card_unavailable'; end if;
  if v_oldest_id<>p_reflection_card_id then
    raise exception 'reflection_card_not_oldest_available';
  end if;

  select * into c from public.ww_effect_cards
   where id=v_oldest_id and match_id=m.id and room_id=r.id
   for update;
  if not found or c.player_id<>ch.current_target_player_id
     or c.card_name<>'反弹' or c.status<>'available' then
    raise exception 'reflection_card_no_longer_available';
  end if;

  v_step := ch.step_number + 1;
  update public.ww_effect_cards
     set status='used',used_at=now()
   where id=c.id;

  -- The reflected strike returns to the previous target. If that target is
  -- already eliminated, preserve the terminal condition for the caller.
  update public.ww_divine_punishment_chains
     set current_target_player_id=ch.previous_target_player_id,
         previous_target_player_id=ch.current_target_player_id,
         step_number=v_step,
         used_reflection_card_ids=array_append(ch.used_reflection_card_ids,c.id),
         status=case when not v_previous.is_alive or v_original_attacker_revived
                     then 'awaiting_terminal_settlement' else 'active' end,
         pending_action=null,
         pending_payload=case when v_original_attacker_revived
           then jsonb_build_object('terminalKind','original_attacker_revived','isReflectedTarget',true)
           else '{}'::jsonb end,
         termination_reason=case when not v_previous.is_alive then 'reflected_target_already_eliminated'
                                 when v_original_attacker_revived then 'original_attacker_revived' else null end,
         completed_at=null,
         updated_at=now()
   where id=ch.id;

  v_result := jsonb_build_object(
    'step_number',v_step,
    'actor_player_id',ch.current_target_player_id,
    'target_player_id',ch.previous_target_player_id,
    'consumed_card_id',c.id,
    'result',case when not v_previous.is_alive then 'terminal_settlement_required'
                  when v_original_attacker_revived then 'original_attacker_revived'
                  else 'reflected' end
  );

  insert into public.ww_divine_punishment_chain_steps(
    chain_id,step_number,request_id,actor_player_id,action,target_player_id,
    consumed_card_id,input_payload,result_payload
  ) values (
    ch.id,v_step,p_request_id,ch.current_target_player_id,'reflection',
    ch.previous_target_player_id,c.id,
    jsonb_build_object('reflectionCardId',c.id),
    v_result
  );

  insert into public.ww_effect_card_logs(
    match_id,room_id,card_id,actor_type,actor_player_id,action,details
  ) values (
    m.id,r.id,c.id,'system',ch.current_target_player_id,'divine_punishment_reflected',
    jsonb_build_object('chain_id',ch.id,'step_number',v_step,
                       'target_player_id',ch.previous_target_player_id,
                       'request_id',p_request_id)
  );

  return jsonb_build_object(
    'ok',true,'existing',false,'chain_id',ch.id,
    'status',case when not v_previous.is_alive or v_original_attacker_revived
                  then 'awaiting_terminal_settlement' else 'active' end,
    'current_target_player_id',ch.previous_target_player_id,
    'previous_target_player_id',ch.current_target_player_id,
    'consumed_reflection_card_id',c.id,
    'step',v_result
  );
end
$function$;

revoke all on function public.ww_divine_punishment_reflect_atomic(uuid,uuid,uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.ww_divine_punishment_reflect_atomic(uuid,uuid,uuid,uuid)
  to service_role;
