-- v108: persist host-confirmed terminal decision for a 神罚 chain.
-- This is a branch artifact only. Do not apply until reviewed and approved.

create or replace function public.ww_divine_punishment_terminal_decision_atomic(
  p_chain_id uuid,
  p_request_id uuid,
  p_unbelief_outcome text default null,
  p_guardian_outcome text default null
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
  v_existing public.ww_divine_punishment_chain_steps%rowtype;
  v_relation jsonb;
  v_guardian_id uuid;
  v_guardian_count integer := 0;
  v_guardian public.ww_players%rowtype;
  v_target public.ww_players%rowtype;
  v_unbelief_card public.ww_effect_cards%rowtype;
  v_step integer;
  v_payload jsonb;
  v_result jsonb;
begin
  if p_chain_id is null or p_request_id is null then
    raise exception 'divine_terminal_decision_input_required';
  end if;
  if p_unbelief_outcome is not null and p_unbelief_outcome not in ('success','failed') then
    raise exception 'invalid_unbelief_outcome';
  end if;
  if p_guardian_outcome is not null and p_guardian_outcome not in ('success','failure') then
    raise exception 'invalid_guardian_outcome';
  end if;

  -- Discover parent IDs, then take the established lock order.
  select * into v_hint from public.ww_divine_punishment_chains where id=p_chain_id;
  if not found then raise exception 'divine_chain_not_found'; end if;

  select * into r from public.ww_rooms where id=v_hint.room_id for update;
  if not found then raise exception 'room_not_found'; end if;
  if jsonb_typeof(coalesce(r.engine_state->'guardianRelations','[]'::jsonb)) <> 'array' then
    raise exception 'guardian_relations_invalid';
  end if;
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
      'pending_action',ch.pending_action,'pending_payload',ch.pending_payload);
  end if;

  if ch.status='awaiting_terminal_settlement' then
    if ch.pending_action='terminal_decision_ready' then
      return jsonb_build_object('ok',true,'existing',true,'status',ch.status,
        'pending_action',ch.pending_action,'pending_payload',ch.pending_payload);
    elsif ch.pending_action is null
       and ch.termination_reason in ('reflected_target_already_eliminated','original_attacker_revived') then
      -- Reflection already established this terminal checkpoint. Promote it
      -- into the common terminal-decision shape without inventing outcomes.
      v_step := ch.step_number+1;
      v_payload := jsonb_build_object(
        'terminalKind',case when ch.termination_reason='original_attacker_revived'
          then 'original_attacker_revived' else 'target_already_eliminated' end,
        'unbeliefOutcome',null,
        'guardianStatus','not_checked',
        'guardianId',null,
        'guardianOutcome',null,
        'isReflectedTarget',true
      );
      update public.ww_divine_punishment_chains
         set pending_action='terminal_decision_ready',
             pending_payload=coalesce(ch.pending_payload,'{}'::jsonb) || v_payload,
             step_number=v_step,updated_at=now()
       where id=ch.id;
      v_result := jsonb_build_object(
        'status','awaiting_terminal_settlement',
        'terminalKind',case when ch.termination_reason='original_attacker_revived'
          then 'original_attacker_revived' else 'target_already_eliminated' end,
        'guardianStatus','not_checked'
      );
      insert into public.ww_divine_punishment_chain_steps(
        chain_id,step_number,request_id,actor_player_id,action,target_player_id,
        input_payload,result_payload
      ) values (
        ch.id,v_step,p_request_id,null,'terminal_decision',
        ch.current_target_player_id,'{}'::jsonb,v_result
      );
      return jsonb_build_object('ok',true,'existing',false,'chain_id',ch.id) || v_result;
    end if;
    raise exception 'divine_terminal_decision_already_recorded';
  end if;

  if ch.pending_action='apply_attack' then
    if p_unbelief_outcome is not null then
      raise exception 'unexpected_unbelief_outcome';
    end if;
    if ch.pending_payload->>'preemptedDefense'='flame_rebirth' then
      -- Flame Rebirth has priority over the entire reflected-defense chain,
      -- including Guardian interception. Resolve it before any other defense.
      if p_guardian_outcome is not null then
        raise exception 'guardian_outcome_not_applicable';
      end if;
      v_payload := jsonb_build_object(
        'terminalKind','apply_attack',
        'unbeliefOutcome',null,
        'guardianStatus','not_checked',
        'guardianId',null,
        'guardianOutcome',null,
        'preemptedDefense','flame_rebirth'
      );
    else
      -- Guardian is checked even when the target has no 不信/反弹 card.
      select count(*), (array_agg(rel))[1]
        into v_guardian_count, v_relation
        from jsonb_array_elements(coalesce(r.engine_state->'guardianRelations','[]'::jsonb)) as x(rel)
       where rel->>'status'='active'
         and coalesce((rel->>'used')::boolean,false)=false
         and rel->>'targetId'=ch.current_target_player_id::text;
      if v_guardian_count>1 then
      raise exception 'duplicate_active_guardian_relations';
    elsif v_guardian_count=0 then
      if p_guardian_outcome is not null then
        raise exception 'guardian_outcome_not_applicable';
      end if;
      v_payload := jsonb_build_object(
        'terminalKind','apply_attack',
        'unbeliefOutcome',null,
        'guardianStatus','inactive',
        'guardianId',null,
        'guardianOutcome',null
      );
    else
      begin
        v_guardian_id := (v_relation->>'guardianId')::uuid;
      exception when others then
        raise exception 'guardian_relation_invalid';
      end;
      if p_guardian_outcome is null then
        raise exception 'guardian_outcome_required';
      end if;
      v_payload := jsonb_build_object(
        'terminalKind',case when p_guardian_outcome='success' then 'guardian_blocked' else 'guardian_sacrifice' end,
        'unbeliefOutcome',null,
        'guardianStatus','active',
        'guardianId',v_guardian_id,
        'guardianOutcome',p_guardian_outcome
      );
      end if;
    end if;
  elsif ch.pending_action='defense_selected'
        and ch.pending_payload->>'defense'='不信' then
    if p_unbelief_outcome is null then
      raise exception 'unbelief_outcome_required';
    end if;

    if p_unbelief_outcome='success' then
      if p_guardian_outcome is not null then
        raise exception 'guardian_outcome_not_applicable';
      end if;
      v_payload := jsonb_build_object(
        'terminalKind','unbelief_blocked',
        'unbeliefOutcome','success',
        'guardianStatus','not_checked',
        'guardianId',null,
        'guardianOutcome',null
      );
    else
      -- Guardian identity is derived from the authoritative room snapshot,
      -- never accepted from the caller.
      select count(*), (array_agg(rel))[1]
        into v_guardian_count, v_relation
        from jsonb_array_elements(coalesce(r.engine_state->'guardianRelations','[]'::jsonb)) as x(rel)
       where rel->>'status'='active'
         and coalesce((rel->>'used')::boolean,false)=false
         and rel->>'targetId'=ch.current_target_player_id::text;
      if v_guardian_count>1 then
        raise exception 'duplicate_active_guardian_relations';
      end if;
      if v_guardian_count=0 then
        if p_guardian_outcome is not null then
          raise exception 'guardian_outcome_not_applicable';
        end if;
        v_payload := jsonb_build_object(
          'terminalKind','apply_attack',
          'unbeliefOutcome','failed',
          'guardianStatus','inactive',
          'guardianId',null,
          'guardianOutcome',null
        );
      else
        begin
          v_guardian_id := (v_relation->>'guardianId')::uuid;
        exception when others then
          raise exception 'guardian_relation_invalid';
        end;
        if p_guardian_outcome is null then
          raise exception 'guardian_outcome_required';
        end if;
        v_payload := jsonb_build_object(
          'terminalKind',case when p_guardian_outcome='success' then 'guardian_blocked' else 'guardian_sacrifice' end,
          'unbeliefOutcome','failed',
          'guardianStatus','active',
          'guardianId',v_guardian_id,
          'guardianOutcome',p_guardian_outcome
        );
      end if;
    end if;
  else
    raise exception 'divine_chain_not_at_terminal_decision';
  end if;

  -- A chain that has consumed at least one reflection card is now resolving a reflected strike.
  -- Persist this explicitly so the finalizer applies Flame Rebirth to the correct target.
  v_payload := v_payload || jsonb_build_object(
    'isReflectedTarget', cardinality(ch.used_reflection_card_ids) > 0
  );

  -- Lock affected players in UUID order after room/match/chain.
  perform p.id
    from public.ww_players p
   where p.room_id=r.id
     and p.id in (ch.current_target_player_id, v_guardian_id)
   order by p.id for update of p;

  select * into v_target from public.ww_players
   where id=ch.current_target_player_id and room_id=r.id;
  if not found then raise exception 'divine_current_target_not_found'; end if;

  -- Pin the exact 不信 card selected for this terminal checkpoint. The final
  -- settlement transaction consumes this same row, never a replacement card.
  if ch.pending_action='defense_selected'
     and ch.pending_payload->>'defense'='不信' then
    select * into v_unbelief_card
      from public.ww_effect_cards
     where match_id=m.id and room_id=r.id
       and player_id=ch.current_target_player_id
       and card_name='不信' and status='available'
     order by grant_sequence asc,granted_at asc,id asc
     limit 1 for update;
    if not found then raise exception 'unbelief_card_no_longer_available'; end if;
    v_payload := v_payload || jsonb_build_object('unbeliefCardId',v_unbelief_card.id);
  end if;

  if v_guardian_id is not null then
    select * into v_guardian from public.ww_players
     where id=v_guardian_id and room_id=r.id;
    if not found or not v_guardian.is_alive then
      raise exception 'divine_guardian_not_alive';
    end if;
    if v_guardian_id=ch.current_target_player_id then
      raise exception 'divine_guardian_cannot_be_protected_target';
    end if;
  end if;

  v_step := ch.step_number+1;
  update public.ww_divine_punishment_chains
     set status='awaiting_terminal_settlement',
         pending_action='terminal_decision_ready',
         pending_payload=coalesce(ch.pending_payload,'{}'::jsonb) || v_payload,
         step_number=v_step,
         termination_reason=v_payload->>'terminalKind',
         completed_at=null,
         updated_at=now()
   where id=ch.id;

  v_result := jsonb_build_object(
    'status','awaiting_terminal_settlement',
    'terminalKind',v_payload->>'terminalKind',
    'unbeliefOutcome',v_payload->>'unbeliefOutcome',
    'guardianStatus',v_payload->>'guardianStatus',
    'guardianId',v_guardian_id,
    'guardianOutcome',v_payload->>'guardianOutcome'
  );

  insert into public.ww_divine_punishment_chain_steps(
    chain_id,step_number,request_id,actor_player_id,action,target_player_id,
    input_payload,result_payload
  ) values (
    ch.id,v_step,p_request_id,null,'terminal_decision',
    ch.current_target_player_id,
    jsonb_build_object('unbeliefOutcome',p_unbelief_outcome,'guardianOutcome',p_guardian_outcome),
    v_result
  );

  return jsonb_build_object('ok',true,'existing',false,'chain_id',ch.id) || v_result;
end
$function$;

revoke all on function public.ww_divine_punishment_terminal_decision_atomic(uuid,uuid,text,text)
  from public,anon,authenticated;
grant execute on function public.ww_divine_punishment_terminal_decision_atomic(uuid,uuid,text,text)
  to service_role;
