-- Atomic host arbitration confirmation + execution.
-- Apply this SQL to the Singapore test project before deploying the matching
-- host Edge Function. It intentionally executes only the reserved no-state-change
-- candidate. Other candidate/custom results remain confirmed but unapplied.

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
      'execution', 'applied_no_state_change',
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
     and v_resolution->'candidate'->>'id' = 'no_state_change' then
    -- This is deliberately the only executable result in this wrapper.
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
      'execution', 'applied_no_state_change',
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
