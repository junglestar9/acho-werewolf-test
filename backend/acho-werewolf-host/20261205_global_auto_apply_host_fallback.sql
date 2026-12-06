CREATE OR REPLACE FUNCTION public.ww_confirm_and_apply_host_arbitration_atomic(p_room_id uuid, p_arbitration_id uuid, p_candidate_id text DEFAULT NULL::text, p_custom_result text DEFAULT NULL::text, p_expected_room_version bigint DEFAULT NULL::bigint, p_engine_state jsonb DEFAULT NULL::jsonb, p_public_state jsonb DEFAULT NULL::jsonb, p_host_state jsonb DEFAULT NULL::jsonb, p_status text DEFAULT NULL::text, p_phase text DEFAULT NULL::text, p_player_updates jsonb DEFAULT '[]'::jsonb, p_events jsonb DEFAULT '[]'::jsonb, p_execution_summary jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r public.ww_rooms%rowtype; a public.ww_host_arbitrations%rowtype; v_confirmed jsonb; v_applied jsonb; v_resolution jsonb; v_error_message text; v_error_state text; v_retryable boolean:=false;
begin
 select * into r from public.ww_rooms where id=p_room_id and deleted_at is null for update;
 if not found then raise exception 'ROOM_NOT_FOUND'; end if;
 select * into a from public.ww_host_arbitrations where id=p_arbitration_id and room_id=r.id for update;
 if not found then raise exception 'ARBITRATION_NOT_FOUND'; end if;
 if a.status='applied' then return jsonb_build_object('ok',true,'status','applied','execution',case when a.resolution_payload->'candidate'->>'id'='swap_roles' then 'applied' else 'applied_no_state_change' end,'existing',true,'resolution_payload',a.resolution_payload); end if;
 if a.status='failed' then
  if coalesce(a.execution_error,'') !~ '"retryable"[[:space:]]*:[[:space:]]*true' or a.resolution_payload->>'kind' is distinct from 'candidate' or a.resolution_payload->'candidate'->>'id' is distinct from 'no_state_change' then raise exception 'ARBITRATION_FAILURE_NOT_RETRYABLE'; end if;
  update public.ww_host_arbitrations set status='confirmed',execution_error=null where id=a.id and status='failed'; a.status:='confirmed';
  v_confirmed:=jsonb_build_object('ok',true,'status','confirmed','existing',true,'resolution_payload',a.resolution_payload);
 elsif a.status='confirmed' then v_confirmed:=jsonb_build_object('ok',true,'status','confirmed','existing',true,'resolution_payload',a.resolution_payload);
 else if a.status<>'pending' then raise exception 'ARBITRATION_NOT_PENDING'; end if; v_confirmed:=public.ww_confirm_host_arbitration(p_room_id,p_arbitration_id,p_candidate_id,p_custom_result); end if;
 v_resolution:=v_confirmed->'resolution_payload';
 if v_resolution->>'kind'='candidate' and v_resolution->'candidate'->>'id' in ('no_state_change','swap_roles') then
  begin
   if v_resolution->'candidate'->>'id'='swap_roles' then
    if a.resolution_scope<>'single_event' or cardinality(a.involved_player_ids)<>2 or jsonb_array_length(coalesce(a.event_snapshot->'event'->'involvedPlayerIds','[]'::jsonb))<>2 or (select count(distinct value) from jsonb_array_elements_text(a.event_snapshot->'event'->'involvedPlayerIds'))<>2 or jsonb_array_length(coalesce(p_player_updates,'[]'::jsonb))<>2 then raise exception 'INVALID_SWAP_ROLES_TARGETS'; end if;
    if exists(select 1 from unnest(a.involved_player_ids) target_id where not exists(select 1 from jsonb_array_elements(p_player_updates) upd(value) where upd.value->>'player_id'=target_id::text))
     or exists(select 1 from jsonb_array_elements(p_player_updates) upd(value) where not exists(select 1 from unnest(a.involved_player_ids) target_id where target_id::text=upd.value->>'player_id')) then raise exception 'INVALID_SWAP_ROLES_TARGETS'; end if;
    if coalesce(p_status,'')<>'waiting' then raise exception 'SWAP_ROLES_WINDOW_CLOSED'; end if;
    if exists(select 1 from jsonb_array_elements(p_player_updates) upd(value)
     join public.ww_players current_player on current_player.id=(upd.value->>'player_id')::uuid and current_player.room_id=r.id
     join public.ww_players other_player on other_player.room_id=r.id and other_player.id<>current_player.id and other_player.id=any(a.involved_player_ids)
     where upd.value->>'role' is distinct from other_player.role
      or (upd.value->'private_state')->>'faction' is distinct from other_player.private_state->>'faction'
      or ((((upd.value->'private_state')->'awakening_01') - 'branch'::text - 'status'::text)
          || jsonb_build_object('base',((upd.value->'private_state') - 'faction'::text - 'awakening_01'::text)))
       is distinct from ((((current_player.private_state)->'awakening_01') - 'branch'::text - 'status'::text)
          || jsonb_build_object('base',((current_player.private_state) - 'faction'::text - 'awakening_01'::text)))
    ) then raise exception 'SWAP_ROLES_STATE_MISMATCH'; end if;
    if exists(select 1 from jsonb_array_elements(p_player_updates) upd(value) join jsonb_array_elements(coalesce(p_engine_state->'players','[]'::jsonb)) ep(value) on ep.value->>'id'=upd.value->>'player_id' where ep.value->>'role' is distinct from upd.value->>'role' or (ep.value->'privateState')->>'faction' is distinct from (upd.value->'private_state')->>'faction') then raise exception 'SWAP_ROLES_ENGINE_STATE_MISMATCH'; end if;
   end if;
   v_applied:=public.ww_apply_host_arbitration_atomic(p_arbitration_id,p_expected_room_version,p_engine_state,p_public_state,p_host_state,p_status,p_phase,coalesce(p_player_updates,'[]'::jsonb),coalesce(p_events,'[]'::jsonb),coalesce(p_execution_summary,'{}'::jsonb));
  exception when others then
   get stacked diagnostics v_error_message=message_text,v_error_state=returned_sqlstate;
   v_retryable:=v_error_state='40001' and v_resolution->'candidate'->>'id'='no_state_change';
   if coalesce(p_execution_summary->>'source','')='global_rule_reuse' then
    -- A reused global ruling is advisory until this room's fresh state is
    -- atomically applied. If validation/version checks fail, reopen it for
    -- the host instead of leaving a non-retryable failed arbitration.
    update public.ww_host_arbitrations
       set status='pending',selected_candidate_id=null,custom_result=null,
           resolution_payload=null,resolution_scope=null,confirmed_at=null,
           resolved_by=null,execution_error=null
     where id=a.id;
    insert into public.ww_host_arbitration_logs(arbitration_id,room_id,action,details)
    values(a.id,r.id,'global_rule_auto_apply_returned_to_host',jsonb_build_object(
      'code',v_error_state,
      'message',left(coalesce(v_error_message,'unknown execution error'),1500),
      'globalRuleId',p_execution_summary->>'globalRuleId'
    ));
    return jsonb_build_object('ok',false,'status','pending',
      'execution','requires_host_review','error_code',v_error_state,
      'message',left(coalesce(v_error_message,'unknown execution error'),1500));
   end if;
   update public.ww_host_arbitrations set status='failed',execution_error=jsonb_build_object('code',v_error_state,'message',left(coalesce(v_error_message,'unknown execution error'),1500),'retryable',v_retryable,'failed_at',now())::text where id=a.id;
   insert into public.ww_host_arbitration_logs(arbitration_id,room_id,action,details) values(a.id,r.id,'apply_failed',jsonb_build_object('code',v_error_state,'message',left(coalesce(v_error_message,'unknown execution error'),1500),'retryable',v_retryable));
   return jsonb_build_object('ok',false,'status','failed','execution','failed','retryable',v_retryable,'error_code',v_error_state,'message',left(coalesce(v_error_message,'unknown execution error'),1500),'resolution_payload',v_resolution);
  end;
  return jsonb_build_object('ok',true,'status',v_applied->>'status','execution',case when v_resolution->'candidate'->>'id'='swap_roles' then 'applied' else 'applied_no_state_change' end,'existing',coalesce((v_confirmed->>'existing')::boolean,false) or coalesce((v_applied->>'existing')::boolean,false),'resolution_payload',v_resolution,'room_version',v_applied->'room_version');
 end if;
 return jsonb_build_object('ok',true,'status',v_confirmed->>'status','execution','confirmed_not_yet_applied','existing',coalesce((v_confirmed->>'existing')::boolean,false),'resolution_payload',v_resolution);
end
$function$
;

revoke all on function public.ww_confirm_and_apply_host_arbitration_atomic(uuid,uuid,text,text,bigint,jsonb,jsonb,jsonb,text,text,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ww_confirm_and_apply_host_arbitration_atomic(uuid,uuid,text,text,bigint,jsonb,jsonb,jsonb,text,text,jsonb,jsonb,jsonb) to service_role;
