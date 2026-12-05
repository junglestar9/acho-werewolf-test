-- Atomically confirm a ruling and apply its resulting room state.
-- Both underlying RPCs execute inside this function's single PostgreSQL
-- transaction. If application fails (including a room-version conflict), the
-- confirmation is rolled back too, leaving the arbitration pending for review.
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
set search_path=public
as $function$
declare
  v_confirmation jsonb;
  v_application jsonb;
begin
  if p_room_id is null or p_arbitration_id is null then
    raise exception 'ARBITRATION_ID_REQUIRED';
  end if;

  -- Confirm locks room -> arbitration and validates the selected candidate.
  v_confirmation := public.ww_confirm_host_arbitration(
    p_room_id,p_arbitration_id,p_candidate_id,p_custom_result
  );

  -- Apply validates the confirmed row, room version, player updates and
  -- commits room/player/event changes plus the applied audit record atomically.
  v_application := public.ww_apply_host_arbitration_atomic(
    p_arbitration_id,p_expected_room_version,p_engine_state,p_public_state,
    p_host_state,p_status,p_phase,p_player_updates,p_events,p_execution_summary
  );

  return v_application || jsonb_build_object(
    'execution',case
      when coalesce(p_execution_summary->>'kind','')='no_state_change'
        then 'applied_no_state_change'
      else 'applied'
    end,
    'resolution_payload',coalesce(v_confirmation->'resolution_payload','null'::jsonb),
    'confirmation_existing',coalesce((v_confirmation->>'existing')::boolean,false)
  );
end
$function$;

revoke all on function public.ww_confirm_and_apply_host_arbitration_atomic(
  uuid,uuid,text,text,bigint,jsonb,jsonb,jsonb,text,text,jsonb,jsonb,jsonb
) from public,anon,authenticated;
grant execute on function public.ww_confirm_and_apply_host_arbitration_atomic(
  uuid,uuid,text,text,bigint,jsonb,jsonb,jsonb,text,text,jsonb,jsonb,jsonb
) to service_role;
