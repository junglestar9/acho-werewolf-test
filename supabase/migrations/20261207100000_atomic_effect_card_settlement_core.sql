create or replace function public.ww_commit_effect_card_settlement_atomic(
  p_room_id uuid,
  p_expected_version bigint,
  p_engine_state jsonb,
  p_public_state jsonb,
  p_host_state jsonb,
  p_status text,
  p_phase text,
  p_player_updates jsonb default '[]'::jsonb,
  p_events jsonb default '[]'::jsonb,
  p_usage_player_id uuid default null,
  p_usage_id text default null,
  p_usage_kind text default null,
  p_count_usage boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_version bigint;
  v_item jsonb;
  v_player_id uuid;
  v_current_private jsonb;
  v_next_private jsonb;
  v_usage_ids jsonb;
  v_all_usage_ids jsonb;
  v_used integer;
  v_usage_count integer := null;
  v_usage_already_counted boolean := false;
  v_usage_player_seen boolean := false;
begin
  if jsonb_typeof(coalesce(p_player_updates, '[]'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_events, '[]'::jsonb)) <> 'array' then
    raise exception 'INVALID_BATCH';
  end if;

  if p_count_usage then
    if p_usage_player_id is null
       or nullif(trim(coalesce(p_usage_id, '')), '') is null
       or p_usage_kind not in ('active', 'rebound') then
      raise exception 'INVALID_EFFECT_CARD_USAGE';
    end if;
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

  for v_item in
    select value from jsonb_array_elements(coalesce(p_player_updates, '[]'::jsonb))
  loop
    v_player_id := (v_item->>'player_id')::uuid;

    select private_state
      into v_current_private
      from public.ww_players
     where id = v_player_id and room_id = p_room_id
     for update;

    if not found then
      raise exception 'EFFECT_CARD_PLAYER_NOT_FOUND';
    end if;

    v_next_private := case
      when v_item ? 'private_state' then coalesce(v_item->'private_state', '{}'::jsonb)
      else coalesce(v_current_private, '{}'::jsonb)
    end;

    if p_count_usage and v_player_id = p_usage_player_id then
      v_usage_player_seen := true;

      v_usage_ids := case
        when jsonb_typeof(coalesce(v_current_private, '{}'::jsonb)->'effectCardUsageIds') = 'array'
          then v_current_private->'effectCardUsageIds'
        else '[]'::jsonb
      end;

      select exists (
        select 1
          from jsonb_array_elements_text(v_usage_ids) as usage_id(value)
         where value = p_usage_id
      ) into v_usage_already_counted;

      v_used := greatest(0, coalesce((v_current_private->>'effectCardsUsed')::integer, 0));

      if not v_usage_already_counted then
        if v_used >= 2 then
          raise exception 'EFFECT_CARD_GAME_LIMIT_REACHED';
        end if;

        v_all_usage_ids := v_usage_ids || jsonb_build_array(p_usage_id);
        select coalesce(jsonb_agg(entry order by ordinal), '[]'::jsonb)
          into v_usage_ids
          from (
            select value as entry, ordinality as ordinal
              from jsonb_array_elements(v_all_usage_ids) with ordinality
             where ordinality > greatest(0, jsonb_array_length(v_all_usage_ids) - 100)
          ) retained;

        v_used := v_used + 1;
      end if;

      v_next_private := v_next_private || jsonb_build_object(
        'effectCardsUsed', v_used,
        'effectCardUsageIds', v_usage_ids
      );
      v_usage_count := v_used;
    end if;

    update public.ww_players
       set role = case when v_item ? 'role' then v_item->>'role' else role end,
           is_alive = case when v_item ? 'is_alive' then (v_item->>'is_alive')::boolean else is_alive end,
           is_online = case when v_item ? 'is_online' then (v_item->>'is_online')::boolean else is_online end,
           private_state = v_next_private,
           updated_at = now()
     where id = v_player_id and room_id = p_room_id;
  end loop;

  if p_count_usage and not v_usage_player_seen then
    raise exception 'EFFECT_CARD_USAGE_PLAYER_UPDATE_REQUIRED';
  end if;

  for v_item in
    select value from jsonb_array_elements(coalesce(p_events, '[]'::jsonb))
  loop
    insert into public.ww_events(room_id, audience, recipient_player_id, event_type, payload)
    values (
      p_room_id,
      v_item->>'audience',
      nullif(v_item->>'recipient_player_id', '')::uuid,
      v_item->>'event_type',
      coalesce(v_item->'payload', '{}'::jsonb)
    );
  end loop;

  return jsonb_build_object(
    'version', v_version,
    'usageCount', v_usage_count,
    'usageAlreadyCounted', v_usage_already_counted,
    'usageLimit', 2
  );
end;
$function$;

revoke all on function public.ww_commit_effect_card_settlement_atomic(uuid,bigint,jsonb,jsonb,jsonb,text,text,jsonb,jsonb,uuid,text,text,boolean) from public, anon, authenticated;
grant execute on function public.ww_commit_effect_card_settlement_atomic(uuid,bigint,jsonb,jsonb,jsonb,text,text,jsonb,jsonb,uuid,text,text,boolean) to service_role;