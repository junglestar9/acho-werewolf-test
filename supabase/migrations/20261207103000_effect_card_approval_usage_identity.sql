create or replace function public.ww_resolve_effect_card_approval_atomic(
  p_room_id uuid,
  p_expected_version bigint,
  p_engine_state jsonb,
  p_public_state jsonb,
  p_host_state jsonb,
  p_status text,
  p_phase text,
  p_player_id uuid,
  p_private_state_base jsonb,
  p_request_id text,
  p_card_id uuid,
  p_card_name text,
  p_trigger_key text,
  p_trigger_label text,
  p_requested_allow boolean,
  p_usage_id text default null,
  p_usage_kind text default 'active'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_version bigint;
  v_allow boolean;
  v_created boolean := false;
  v_history jsonb;
  v_combined_history jsonb;
begin
  if nullif(trim(coalesce(p_usage_id, '')), '') is null
     or coalesce(p_usage_kind, '') not in ('active', 'rebound') then
    raise exception 'INVALID_EFFECT_CARD_USAGE';
  end if;

  update public.ww_rooms
     set engine_state = coalesce(p_engine_state, '{}'::jsonb),
         public_state = coalesce(p_public_state, '{}'::jsonb),
         host_state = coalesce(p_host_state, '{}'::jsonb),
         status = p_status,
         phase = p_phase,
         version = version + 1,
         updated_at = now(),
         expires_at = now() + interval '24 hours'
   where id = p_room_id and version = p_expected_version
   returning version into v_version;

  if v_version is null then
    raise exception 'ROOM_VERSION_CONFLICT' using errcode = '40001';
  end if;

  insert into public.acho_effect_card_trigger_rules
    (effect_card_id, trigger_key, trigger_label, allow_effect)
  values
    (p_card_id, p_trigger_key, coalesce(p_trigger_label, ''), p_requested_allow)
  on conflict (effect_card_id, trigger_key) do nothing
  returning allow_effect into v_allow;

  if found then
    v_created := true;
  else
    select allow_effect into v_allow
      from public.acho_effect_card_trigger_rules
     where effect_card_id = p_card_id and trigger_key = p_trigger_key;
    if v_allow is null then
      raise exception 'EFFECT_CARD_TRIGGER_RULE_NOT_FOUND';
    end if;
  end if;

  v_history := case
    when jsonb_typeof(coalesce(p_private_state_base, '{}'::jsonb)->'effectCardApprovalResults') = 'array'
      then coalesce(p_private_state_base, '{}'::jsonb)->'effectCardApprovalResults'
    else '[]'::jsonb
  end;
  v_combined_history := v_history || jsonb_build_array(jsonb_build_object(
    'requestId', p_request_id,
    'usageId', p_usage_id,
    'usageKind', p_usage_kind,
    'cardId', p_card_id,
    'triggerKey', p_trigger_key,
    'allowEffect', v_allow,
    'decidedAt', to_jsonb(now())
  ));
  select coalesce(jsonb_agg(item order by ordinality), '[]'::jsonb)
    into v_history
    from jsonb_array_elements(v_combined_history) with ordinality as history(item, ordinality)
   where ordinality > jsonb_array_length(v_combined_history) - 20;

  update public.ww_players
     set private_state = coalesce(p_private_state_base, '{}'::jsonb)
       || jsonb_build_object('effectCardApprovalResults', v_history),
         updated_at = now()
   where id = p_player_id and room_id = p_room_id;
  if not found then
    raise exception 'EFFECT_CARD_PLAYER_NOT_FOUND';
  end if;

  insert into public.ww_events(room_id, audience, recipient_player_id, event_type, payload)
  values
    (p_room_id, 'player_private', p_player_id, 'effect_card_approval_resolved',
      jsonb_build_object('requestId', p_request_id, 'usageId', p_usage_id, 'usageKind', p_usage_kind, 'cardId', p_card_id, 'cardName', p_card_name, 'allowEffect', v_allow)),
    (p_room_id, 'host', null, 'effect_card_approval_resolved',
      jsonb_build_object('requestId', p_request_id, 'usageId', p_usage_id, 'usageKind', p_usage_kind, 'cardId', p_card_id, 'allowEffect', v_allow, 'created', v_created));

  return jsonb_build_object(
    'version', v_version,
    'allowEffect', v_allow,
    'created', v_created,
    'usageId', p_usage_id,
    'usageKind', p_usage_kind
  );
end;
$function$;

revoke all on function public.ww_resolve_effect_card_approval_atomic(uuid,bigint,jsonb,jsonb,jsonb,text,text,uuid,jsonb,text,uuid,text,text,text,boolean,text,text) from public, anon, authenticated;
grant execute on function public.ww_resolve_effect_card_approval_atomic(uuid,bigint,jsonb,jsonb,jsonb,text,text,uuid,jsonb,text,uuid,text,text,text,boolean,text,text) to service_role;