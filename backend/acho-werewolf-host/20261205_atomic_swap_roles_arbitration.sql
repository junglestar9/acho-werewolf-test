-- Atomic host arbitration confirmation + execution.
-- Follow-up migration: allow the validated swap_roles candidate to use the
-- existing atomic apply path. The host Edge Function must build updates from
-- the server-side event snapshot and current room players. This migration is
-- for the Singapore test project only; do not apply to production.

create or replace function public.ww_confirm_and_apply_host_arbitration_atomic(
  p_room_id uuid,
  p_arbitration_id uuid,
  p_candidate_id text default null,
  p_custom_result text default null,
  p_expected_room_version bigint default null,
  p_engine_state jsonb default null,
  p_public_state jsonb default null,
  p_host_state jsonb default null,
  p_status text default null,
  p_phase text default null,
  p_player_updates jsonb default '[]'::jsonb,
  p_events jsonb default '[]'::jsonb,
  p_execution_summary jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  r public.ww_rooms%rowtype;
  a public.ww_host_arbitrations%rowtype;
  v_confirmed jsonb;
  v_applied jsonb;
  v_resolution jsonb;
begin
  -- Keep the same global lock order as the existing room/arbitration RPCs.
  -- The room lock remains held until this wrapper transaction commits.
  select * into r
    from public.ww_rooms
   where id = p_room_id and deleted_at is null
   for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;

  select * into a
    from public.ww_host_arbitrations
   where id = p_arbitration_id and room_id = r.id
   for update;
  if not found then raise exception 'ARBITRATION_NOT_FOUND'; end if;

  -- A retry after a successful application is an idempotent acknowledgement.
  if a.status = 'applied' then
    return jsonb_build_object(
      'ok', true,
      'status', 'applied',
      'execution', case when a.resolution_payload->'candidate'->>'id' = 'swap_roles' then 'applied' else 'applied_no_state_change' end,
      'existing', true,
      'resolution_payload', a.resolution_payload
    );
  end if;

  if a.status not in ('pending', 'confirmed') then
    raise exception 'ARBITRATION_NOT_PENDING';
  end if;

  -- Reuse the existing authoritative candidate validation and confirmation.
  -- Because this is a nested function call, its writes remain in this transaction.
  v_confirmed := public.ww_confirm_host_arbitration(
    p_room_id,
    p_arbitration_id,
    p_candidate_id,
    p_custom_result
  );
  v_resolution := v_confirmed->'resolution_payload';

  if v_resolution->>'kind' = 'candidate'
     and v_resolution->'candidate'->>'id' in ('no_state_change','swap_roles') then
    if v_resolution->'candidate'->>'id' = 'swap_roles' then
      -- Server-created event snapshot fixes the two intended participants.
      -- Validate that the supplied atomic player updates are exactly their
      -- current role/faction exchange, not arbitrary role edits.
      if jsonb_array_length(coalesce(p_player_updates,'[]'::jsonb)) <> 2
         or jsonb_array_length(coalesce(a.event_snapshot->'event'->'involvedPlayerIds','[]'::jsonb)) <> 2
         or (select count(distinct value) from jsonb_array_elements_text(a.event_snapshot->'event'->'involvedPlayerIds')) <> 2 then
        raise exception 'INVALID_SWAP_ROLES_TARGETS';
      end if;
      if exists (
        select 1
          from jsonb_array_elements_text(a.event_snapshot->'event'->'involvedPlayerIds') as target(value)
         where not exists (
           select 1 from jsonb_array_elements(coalesce(p_player_updates,'[]'::jsonb)) upd(value)
            where upd.value->>'player_id' = target.value
         )
      ) or exists (
        select 1
          from jsonb_array_elements(coalesce(p_player_updates,'[]'::jsonb)) upd(value)
         where not exists (
           select 1 from jsonb_array_elements_text(a.event_snapshot->'event'->'involvedPlayerIds') target(value)
            where target.value = upd.value->>'player_id'
         )
      ) then
        raise exception 'INVALID_SWAP_ROLES_TARGETS';
      end if;
      if exists (
        select 1
          from jsonb_array_elements(coalesce(p_player_updates,'[]'::jsonb)) upd(value)
          join public.ww_players current_player
            on current_player.id = (upd.value->>'player_id')::uuid
           and current_player.room_id = r.id
          join public.ww_players other_player
            on other_player.room_id = r.id
           and other_player.id <> current_player.id
           and other_player.id::text in (
             select value from jsonb_array_elements_text(a.event_snapshot->'event'->'involvedPlayerIds')
           )
         where upd.value->>'role' is distinct from other_player.role
            or upd.value->'private_state'->>'faction'
               is distinct from other_player.private_state->>'faction'
      ) then
        raise exception 'SWAP_ROLES_STATE_MISMATCH';
      end if;
      if coalesce(p_status,'') <> 'waiting' then
        raise exception 'SWAP_ROLES_WINDOW_CLOSED';
      end if;
      if exists (
        select 1
          from jsonb_array_elements(coalesce(p_player_updates,'[]'::jsonb)) upd(value)
          join jsonb_array_elements(coalesce(p_engine_state->'players','[]'::jsonb)) ep(value)
            on ep.value->>'id' = upd.value->>'player_id'
         where ep.value->>'role' is distinct from upd.value->>'role'
            or ep.value->'privateState'->>'faction' is distinct from upd.value->'private_state'->>'faction'
      ) then
        raise exception 'SWAP_ROLES_ENGINE_STATE_MISMATCH';
      end if;
    end if;
    -- Both the reserved no-op and the validated role swap use this atomic path.
    -- Any failure rolls back both confirmation and application together.
    v_applied := public.ww_apply_host_arbitration_atomic(
      p_arbitration_id,
      p_expected_room_version,
      p_engine_state,
      p_public_state,
      p_host_state,
      p_status,
      p_phase,
      coalesce(p_player_updates, '[]'::jsonb),
      coalesce(p_events, '[]'::jsonb),
      coalesce(p_execution_summary, '{}'::jsonb)
    );

    return jsonb_build_object(
      'ok', true,
      'status', v_applied->>'status',
      'execution', case when v_resolution->'candidate'->>'id' = 'swap_roles' then 'applied' else 'applied_no_state_change' end,
      'existing', coalesce((v_confirmed->>'existing')::boolean, false)
                  or coalesce((v_applied->>'existing')::boolean, false),
      'resolution_payload', v_resolution,
      'room_version', v_applied->'room_version'
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'status', v_confirmed->>'status',
    'execution', 'confirmed_not_yet_applied',
    'existing', coalesce((v_confirmed->>'existing')::boolean, false),
    'resolution_payload', v_resolution
  );
end
$function$;

revoke all on function public.ww_confirm_and_apply_host_arbitration_atomic(
  uuid, uuid, text, text, bigint, jsonb, jsonb, jsonb, text, text, jsonb, jsonb, jsonb
) from public;
revoke all on function public.ww_confirm_and_apply_host_arbitration_atomic(
  uuid, uuid, text, text, bigint, jsonb, jsonb, jsonb, text, text, jsonb, jsonb, jsonb
) from anon, authenticated;
grant execute on function public.ww_confirm_and_apply_host_arbitration_atomic(
  uuid, uuid, text, text, bigint, jsonb, jsonb, jsonb, text, text, jsonb, jsonb, jsonb
) to service_role;
