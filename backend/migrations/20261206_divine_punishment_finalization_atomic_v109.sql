-- v109: atomically finalize a terminal 神罚 checkpoint.
-- Branch artifact only. Do not apply until reviewed and approved.
-- All room, player, card, awakening, chain, snapshot and event changes commit together.

create or replace function public.ww_divine_punishment_finalize_atomic(
  p_chain_id uuid,
  p_request_id uuid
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
  v_target public.ww_players%rowtype;
  v_guardian public.ww_players%rowtype;
  v_unbelief_card public.ww_effect_cards%rowtype;
  v_payload jsonb;
  v_engine jsonb;
  v_public jsonb;
  v_host jsonb;
  v_runtime jsonb;
  v_by_player jsonb;
  v_entry jsonb;
  v_guardian_relations jsonb;
  v_relation jsonb;
  v_relation_count integer := 0;
  v_guardian_id uuid;
  v_target_alive boolean;
  v_guardian_sacrifice boolean := false;
  v_eliminated_ids uuid[] := '{}'::uuid[];
  v_player_updates jsonb := '[]'::jsonb;
  v_events jsonb;
  v_round integer;
  v_terminal_kind text;
  v_outcome text;
  v_final_reason text;
  v_step integer;
  v_new_version bigint;
  v_id uuid;
  v_players jsonb;
  v_public_players jsonb;
  v_host_players jsonb;
  v_public_event jsonb;
  v_host_event jsonb;
  v_private_state jsonb;
  v_fragrance_state jsonb;
  v_flame_state jsonb;
  v_now timestamptz := now();
begin
  if p_chain_id is null or p_request_id is null then
    raise exception 'divine_finalization_input_required';
  end if;

  -- Discover parent IDs without locking, then take the global lock order.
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
      'termination_reason',ch.termination_reason,'step',to_jsonb(v_existing));
  end if;
  if ch.status='completed' then
    raise exception 'divine_chain_already_completed';
  end if;
  if ch.status<>'awaiting_terminal_settlement'
     or ch.pending_action<>'terminal_decision_ready' then
    raise exception 'divine_terminal_decision_not_ready';
  end if;

  v_payload := coalesce(ch.pending_payload,'{}'::jsonb);
  v_terminal_kind := v_payload->>'terminalKind';
  if coalesce(v_terminal_kind,'') not in ('apply_attack','unbelief_blocked','guardian_blocked',
      'guardian_sacrifice','target_already_eliminated','original_attacker_revived') then
    raise exception 'invalid_divine_terminal_kind';
  end if;
  if jsonb_typeof(coalesce(r.engine_state->'fixedAwakeningRuntime'->'byPlayer','{}'::jsonb))<>'object' then
    raise exception 'fixed_awakening_runtime_invalid';
  end if;

  v_guardian_id := nullif(v_payload->>'guardianId','')::uuid;
  if v_guardian_id is not null and v_guardian_id=ch.current_target_player_id then
    raise exception 'divine_guardian_cannot_be_protected_target';
  end if;

  -- Lock all affected players in UUID order after room/match/chain.
  perform p.id
    from public.ww_players p
   where p.room_id=r.id
     and p.id in (ch.current_target_player_id,v_guardian_id)
   order by p.id
   for update of p;

  select * into v_target from public.ww_players
   where id=ch.current_target_player_id and room_id=r.id;
  if not found then raise exception 'divine_current_target_not_found'; end if;
  v_target_alive := v_target.is_alive;
  if not exists (
    select 1 from jsonb_array_elements(coalesce(r.engine_state->'players','[]'::jsonb)) p(value)
     where value->>'id'=ch.current_target_player_id::text
  ) then raise exception 'divine_target_snapshot_missing'; end if;
  if exists (
    select 1 from jsonb_array_elements(coalesce(r.engine_state->'players','[]'::jsonb)) p(value)
     where value->>'id'=ch.current_target_player_id::text
       and coalesce((value->>'alive')::boolean,false)<>v_target_alive
  ) then raise exception 'divine_target_snapshot_mismatch'; end if;

  if v_guardian_id is not null then
    select * into v_guardian from public.ww_players
     where id=v_guardian_id and room_id=r.id;
    if not found or not v_guardian.is_alive then
      raise exception 'divine_guardian_not_alive';
    end if;
    if not exists (
      select 1 from jsonb_array_elements(coalesce(r.engine_state->'players','[]'::jsonb)) p(value)
       where value->>'id'=v_guardian_id::text
    ) then raise exception 'divine_guardian_snapshot_missing'; end if;
    if exists (
      select 1 from jsonb_array_elements(coalesce(r.engine_state->'players','[]'::jsonb)) p(value)
       where value->>'id'=v_guardian_id::text
         and coalesce((value->>'alive')::boolean,false)<>v_guardian.is_alive
    ) then raise exception 'divine_guardian_snapshot_mismatch'; end if;
  end if;

  -- Pin and lock the exact 不信 card chosen by the terminal-decision checkpoint.
  if v_payload->>'unbeliefOutcome'='success' then
    begin
      v_id := (v_payload->>'unbeliefCardId')::uuid;
    exception when others then
      raise exception 'unbelief_card_identity_missing';
    end;
    select * into v_unbelief_card from public.ww_effect_cards
     where id=v_id and match_id=m.id and room_id=r.id
     for update;
    if not found or v_unbelief_card.player_id<>ch.current_target_player_id
       or v_unbelief_card.card_name<>'不信' or v_unbelief_card.status<>'available' then
      raise exception 'unbelief_card_no_longer_available';
    end if;
  end if;

  v_engine := coalesce(r.engine_state,'{}'::jsonb);
  v_public := coalesce(r.public_state,'{}'::jsonb);
  v_host := coalesce(r.host_state,'{}'::jsonb);
  v_runtime := coalesce(v_engine->'fixedAwakeningRuntime','{}'::jsonb);
  v_by_player := coalesce(v_runtime->'byPlayer','{}'::jsonb);
  if jsonb_typeof(coalesce(v_engine->'guardianRelations','[]'::jsonb))<>'array' then
    raise exception 'guardian_relations_invalid';
  end if;
  if jsonb_typeof(coalesce(v_engine->'players','[]'::jsonb))<>'array'
     or jsonb_typeof(coalesce(v_public->'players','[]'::jsonb))<>'array'
     or jsonb_typeof(coalesce(v_host->'players','[]'::jsonb))<>'array' then
    raise exception 'divine_room_player_snapshots_invalid';
  end if;
  v_round := coalesce(nullif(v_engine->>'round','')::integer,1);
  if v_round<1 then raise exception 'invalid_divine_round'; end if;

  v_outcome := v_terminal_kind;
  v_final_reason := v_terminal_kind;

  -- The reflection checkpoint has already identified this target as the
  -- original attacker who revived, or a previously eliminated target.
  if v_terminal_kind in ('original_attacker_revived','target_already_eliminated')
     and coalesce((v_payload->>'isReflectedTarget')::boolean,false)=false then
    raise exception 'reflected_terminal_marker_missing';
  end if;
  if v_terminal_kind='original_attacker_revived' then
    if ch.current_target_player_id<>ch.attacker_player_id then
      raise exception 'revived_attacker_target_mismatch';
    end if;
    if coalesce(v_by_player #>> array[ch.attacker_player_id::text,'state','fragranceRebirth','status'],'') <> 'revived' then
      raise exception 'original_attacker_revival_marker_missing';
    end if;
    v_final_reason := 'original_attacker_revived';
  elsif v_terminal_kind='target_already_eliminated' then
    if v_target_alive then raise exception 'reflected_target_alive_mismatch'; end if;
    v_final_reason := 'target_already_eliminated';
  elsif v_terminal_kind='unbelief_blocked' then
    if v_payload->>'unbeliefOutcome'<>'success' or not v_target_alive then
      raise exception 'unbelief_terminal_state_mismatch';
    end if;
    update public.ww_effect_cards set status='used',used_at=v_now,used_round=v_round
     where id=v_unbelief_card.id;
    insert into public.ww_effect_card_logs(
      match_id,room_id,card_id,actor_type,actor_player_id,action,details
    ) values (
      m.id,r.id,v_unbelief_card.id,'system',ch.current_target_player_id,
      'divine_unbelief_blocked',jsonb_build_object('chain_id',ch.id,'request_id',p_request_id)
    );
    v_final_reason := 'unbelief_blocked';
  elsif v_terminal_kind='guardian_blocked' or v_terminal_kind='guardian_sacrifice' then
    if v_payload->>'guardianStatus'<>'active' or v_guardian_id is null or not v_target_alive
       or (v_terminal_kind='guardian_blocked' and v_payload->>'guardianOutcome'<>'success')
       or (v_terminal_kind='guardian_sacrifice' and v_payload->>'guardianOutcome'<>'failure') then
      raise exception 'guardian_terminal_state_mismatch';
    end if;
    select count(*),(array_agg(rel))[1]
      into v_relation_count,v_relation
      from jsonb_array_elements(coalesce(v_engine->'guardianRelations','[]'::jsonb)) as x(rel)
     where rel->>'status'='active'
       and coalesce((rel->>'used')::boolean,false)=false
       and rel->>'guardianId'=v_guardian_id::text
       and rel->>'targetId'=ch.current_target_player_id::text;
    if v_relation_count<>1 then raise exception 'guardian_relation_changed'; end if;
    v_guardian_relations := (
      select jsonb_agg(
        case when rel->>'guardianId'=v_guardian_id::text
                   and rel->>'targetId'=ch.current_target_player_id::text
                   and rel->>'status'='active'
                   and coalesce((rel->>'used')::boolean,false)=false
          then jsonb_set(jsonb_set(rel,'{status}','"consumed"'::jsonb,true),'{used}','true'::jsonb,true)
          else rel end
        order by ordinality
      )
      from jsonb_array_elements(coalesce(v_engine->'guardianRelations','[]'::jsonb))
           with ordinality as x(rel,ordinality)
    );
    v_engine := jsonb_set(v_engine,'{guardianRelations}',coalesce(v_guardian_relations,'[]'::jsonb),true);
    if v_terminal_kind='guardian_sacrifice' then
      if coalesce(v_by_player #>> array[v_guardian_id::text,'awakeningId'],'')<>'awakening_05' then
        raise exception 'divine_guardian_awakening_mismatch';
      end if;
      v_guardian_sacrifice := true;
      v_eliminated_ids := array_append(v_eliminated_ids,v_guardian_id);
      v_final_reason := 'guardian_sacrifice';
    else
      v_final_reason := 'guardian_blocked';
    end if;
  elsif v_terminal_kind='apply_attack' then
    if not v_target_alive then raise exception 'divine_attack_target_not_alive'; end if;
    v_entry := v_by_player->ch.current_target_player_id::text;
    v_flame_state := coalesce(v_entry->'state','{}'::jsonb);
    if coalesce((v_flame_state->>'extraRoundActive')::boolean,false) then
      if v_round < coalesce(nullif(v_flame_state->>'finalRound','')::integer,v_round) then
        v_final_reason := 'flame_rebirth_extra_round_still_protected';
      else
        v_flame_state := jsonb_set(v_flame_state,'{extraRoundActive}','false'::jsonb,true);
        v_flame_state := jsonb_set(v_flame_state,'{eliminatedDuringExtraRound}','true'::jsonb,true);
        v_entry := jsonb_set(v_entry,'{state}',v_flame_state,true);
        v_entry := jsonb_set(v_entry,'{status}','"completed"'::jsonb,true);
        v_by_player := jsonb_set(v_by_player,array[ch.current_target_player_id::text],v_entry,true);
        v_eliminated_ids := array_append(v_eliminated_ids,ch.current_target_player_id);
        v_final_reason := 'flame_rebirth_extra_round_ended';
      end if;
    elsif coalesce(v_entry->>'awakeningId','')='awakening_04'
       and coalesce((v_entry->>'disabled')::boolean,false)=false
       and coalesce((v_entry->>'used')::boolean,false)=false then
      v_entry := jsonb_set(v_entry,'{used}','true'::jsonb,true);
      v_entry := jsonb_set(v_entry,'{state}',jsonb_build_object(
        'extraRoundActive',true,'triggerRound',v_round,'finalRound',v_round+1
      ),true);
      v_by_player := jsonb_set(v_by_player,array[ch.current_target_player_id::text],v_entry,true);
      v_final_reason := 'flame_rebirth_triggered';
    else
      v_eliminated_ids := array_append(v_eliminated_ids,ch.current_target_player_id);
      v_final_reason := 'attack_applied';
    end if;
  end if;

  -- Apply actual eliminations and start 寻香魅影's delayed revival only for
  -- real eliminations. Guardian sacrifice is a normal elimination.
  foreach v_id in array v_eliminated_ids loop
    if v_id=ch.current_target_player_id and v_terminal_kind='apply_attack' then
      v_entry := v_by_player->v_id::text;
      if coalesce(v_entry->>'awakeningId','')='awakening_01'
         and coalesce((v_entry->>'disabled')::boolean,false)=false
         and coalesce(v_entry->>'status','')<>'disabled'
         and coalesce(v_entry->>'branch','')='掌药者' then
        v_fragrance_state := coalesce(v_entry->'state'->'fragranceRebirth','{}'::jsonb);
        if coalesce(v_fragrance_state->>'status','') not in ('pending','revived') then
          v_entry := jsonb_set(v_entry,'{state}',jsonb_set(
            coalesce(v_entry->'state','{}'::jsonb),'{fragranceRebirth}',jsonb_build_object(
              'status','pending','eliminatedRound',v_round,'reviveAtRound',v_round+4
            ),true
          ),true);
          v_by_player := jsonb_set(v_by_player,array[v_id::text],v_entry,true);
        end if;
      end if;
    end if;
  end loop;

  v_runtime := jsonb_set(v_runtime,'{byPlayer}',v_by_player,true);
  v_engine := jsonb_set(v_engine,'{fixedAwakeningRuntime}',v_runtime,true);

  -- Update engine snapshot player state and clear last words for eliminated players.
  v_players := (
    select jsonb_agg(
      case when (value->>'id')::uuid=any(v_eliminated_ids)
        then jsonb_set(jsonb_set(value,'{alive}','false'::jsonb,true),'{lastWords}','null'::jsonb,true)
        else value end
      order by ordinality
    )
    from jsonb_array_elements(coalesce(v_engine->'players','[]'::jsonb))
         with ordinality as x(value,ordinality)
  );
  if jsonb_typeof(coalesce(v_engine->'players','null'::jsonb))='array' then
    v_engine := jsonb_set(v_engine,'{players}',coalesce(v_players,'[]'::jsonb),true);
  end if;

  -- Keep public and host player rosters aligned with the durable player rows.
  v_public_players := (
    select jsonb_agg(
      case when (value->>'id')::uuid=any(v_eliminated_ids)
        then jsonb_set(jsonb_set(value,'{alive}','false'::jsonb,true),'{lastWords}','null'::jsonb,true) else value end
      order by ordinality
    )
    from jsonb_array_elements(coalesce(v_public->'players','[]'::jsonb))
         with ordinality as x(value,ordinality)
  );
  if jsonb_typeof(coalesce(v_public->'players','null'::jsonb))='array' then
    v_public := jsonb_set(v_public,'{players}',coalesce(v_public_players,'[]'::jsonb),true);
  end if;
  v_host_players := (
    select jsonb_agg(
      case when (value->>'id')::uuid=any(v_eliminated_ids)
        then jsonb_set(value,'{alive}','false'::jsonb,true) else value end
      order by ordinality
    )
    from jsonb_array_elements(coalesce(v_host->'players','[]'::jsonb))
         with ordinality as x(value,ordinality)
  );
  if jsonb_typeof(coalesce(v_host->'players','null'::jsonb))='array' then
    v_host := jsonb_set(v_host,'{players}',coalesce(v_host_players,'[]'::jsonb),true);
  end if;

  -- Persist DB player updates, including clearing private last words on elimination.
  foreach v_id in array v_eliminated_ids loop
    select coalesce(private_state,'{}'::jsonb) - 'lastWords'
      into v_private_state from public.ww_players
     where id=v_id and room_id=r.id;
    v_player_updates := v_player_updates || jsonb_build_array(jsonb_build_object(
      'player_id',v_id,'is_alive',false,'private_state',coalesce(v_private_state,'{}'::jsonb)
    ));
  end loop;

  v_public_event := jsonb_build_object(
    'text',case when cardinality(v_eliminated_ids)>0 then '神罚结算完成，玩家出局' else '神罚结算完成' end,
    'round',v_round,'outcome',v_final_reason,'targetPlayerId',ch.current_target_player_id
  );
  v_host_event := jsonb_build_object(
    'chainId',ch.id,'attackerId',ch.attacker_player_id,'targetId',ch.current_target_player_id,
    'terminalKind',v_terminal_kind,'terminationReason',v_final_reason,
    'eliminatedPlayerIds',to_jsonb(v_eliminated_ids),
    'guardianId',v_guardian_id,'guardianSacrifice',v_guardian_sacrifice
  );
  v_engine := jsonb_set(v_engine,'{publicEvents}',
    coalesce(v_engine->'publicEvents','[]'::jsonb) || jsonb_build_array(v_public_event),true);
  v_public := jsonb_set(v_public,'{events}',
    coalesce(v_public->'events','[]'::jsonb) || jsonb_build_array(v_public_event),true);
  v_host := jsonb_set(v_host,'{lastDivinePunishment}',
    v_host_event,true);

  -- Consume 不信 only when it successfully blocks the attack.
  -- The exact card identity was pinned by v108; failed 不信 is not consumed.
  v_step := ch.step_number+1;
  update public.ww_divine_punishment_chains
     set status='completed',pending_action=null,
         pending_payload=v_payload || jsonb_build_object(
           'settled',true,'settlementOutcome',v_final_reason,
           'eliminatedPlayerIds',to_jsonb(v_eliminated_ids),
           'settledAt',v_now
         ),
         termination_reason=v_final_reason,completed_at=v_now,updated_at=v_now
   where id=ch.id;

  v_events := jsonb_build_array(
    jsonb_build_object('audience','host','event_type','divine_punishment_settled','payload',v_host_event),
    jsonb_build_object('audience','screen','event_type','divine_punishment_settled','payload',v_public_event)
  );

  -- Commit room snapshots, player rows and events exactly once in this transaction.
  v_new_version := public.ww_commit_game_state_checked(
    r.id,r.version,v_engine,v_public,v_host,r.status,r.phase,
    v_player_updates,v_events
  );

  insert into public.ww_divine_punishment_chain_steps(
    chain_id,step_number,request_id,actor_player_id,action,target_player_id,
    input_payload,result_payload
  ) values (
    ch.id,v_step,p_request_id,null,'finalize_terminal_settlement',
    ch.current_target_player_id,
    jsonb_build_object('terminalKind',v_terminal_kind),
    jsonb_build_object('status','completed','terminationReason',v_final_reason,
      'eliminatedPlayerIds',to_jsonb(v_eliminated_ids),'roomVersion',v_new_version)
  );

  return jsonb_build_object('ok',true,'existing',false,'status','completed',
    'terminationReason',v_final_reason,'eliminatedPlayerIds',to_jsonb(v_eliminated_ids),
    'roomVersion',v_new_version);
end
$function$;

revoke all on function public.ww_divine_punishment_finalize_atomic(uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.ww_divine_punishment_finalize_atomic(uuid,uuid)
  to service_role;
