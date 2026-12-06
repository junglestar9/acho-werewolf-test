-- Dedicated typed, atomic executor for Fragrance Snipe night-resolution collisions.
-- This does not change the generic arbitration executor or any other awakening.
create or replace function public.ww_confirm_and_apply_fragrance_snipe_arbitration_atomic(
  p_room_id uuid,
  p_arbitration_id uuid,
  p_resolution_payload jsonb,
  p_expected_room_version bigint,
  p_engine_state jsonb,
  p_public_state jsonb,
  p_host_state jsonb,
  p_status text,
  p_phase text,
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
  r public.ww_rooms%rowtype;
  a public.ww_host_arbitrations%rowtype;
  v_confirmed jsonb;
  v_applied jsonb;
  v_result jsonb;
  v_all_ids text[];
begin
  select * into r from public.ww_rooms
   where id=p_room_id and deleted_at is null for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;

  select * into a from public.ww_host_arbitrations
   where id=p_arbitration_id and room_id=r.id for update;
  if not found then raise exception 'ARBITRATION_NOT_FOUND'; end if;

  if a.status='applied' then
    if a.resolution_payload->>'kind' <> 'fragrance_snipe_resolution' then
      raise exception 'ARBITRATION_ALREADY_APPLIED_WITH_DIFFERENT_KIND';
    end if;
    return jsonb_build_object('ok',true,'status','applied','execution','applied',
      'existing',true,'resolution_payload',a.resolution_payload);
  end if;
  if a.status not in ('pending','confirmed') then
    raise exception 'ARBITRATION_NOT_PENDING';
  end if;
  if a.resolution_scope is not null and a.resolution_scope <> 'single_event' then
    raise exception 'ROOM_RULE_APPLICATION_NOT_SUPPORTED';
  end if;

  if jsonb_typeof(p_resolution_payload)<>'object'
     or p_resolution_payload->>'kind' <> 'fragrance_snipe_resolution'
     or jsonb_typeof(p_resolution_payload->'result')<>'object' then
    raise exception 'INVALID_FRAGRANCE_SNIPE_RESOLUTION';
  end if;
  v_result:=p_resolution_payload->'result';
  if jsonb_typeof(v_result->'signature')<>'string'
     or coalesce(v_result->>'signature','')=''
     or jsonb_typeof(v_result->'eliminatedPlayerIds')<>'array'
     or jsonb_typeof(v_result->'pendingHunterPlayerIds')<>'array'
     or jsonb_typeof(v_result->'survivingPlayerIds')<>'array'
     or jsonb_typeof(v_result->'remainingEliminations')<>'array'
     or jsonb_typeof(v_result->'awakeningTriggers')<>'array'
     or jsonb_typeof(v_result->'continuation')<>'object' then
    raise exception 'INCOMPLETE_FRAGRANCE_SNIPE_RESOLUTION';
  end if;

  select array_agg(value) into v_all_ids
  from (
    select jsonb_array_elements_text(v_result->'eliminatedPlayerIds') as value
    union all
    select jsonb_array_elements_text(v_result->'pendingHunterPlayerIds')
    union all
    select jsonb_array_elements_text(v_result->'survivingPlayerIds')
  ) ids;
  if coalesce(cardinality(v_all_ids),0) <>
     (select count(distinct x) from unnest(coalesce(v_all_ids,'{}'::text[])) x) then
    raise exception 'OVERLAPPING_FRAGRANCE_SNIPE_PLAYER_SETS';
  end if;

  -- Every participant captured by the arbitration must receive exactly one
  -- terminal/continuation classification; a partial ruling is never applied.
  if coalesce(cardinality(v_all_ids),0) <> coalesce(cardinality(a.involved_player_ids),0)
     or exists (
       select 1 from unnest(coalesce(a.involved_player_ids,'{}'::uuid[])) participant_id
       where not (participant_id::text = any(coalesce(v_all_ids,'{}'::text[])))
     ) then
    raise exception 'INCOMPLETE_FRAGRANCE_SNIPE_PLAYER_CLASSIFICATION';
  end if;

  if exists (
    select 1 from unnest(coalesce(v_all_ids,'{}'::text[])) x
    where x !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
       or not (x::uuid = any(a.involved_player_ids))
  ) then
    raise exception 'FRAGRANCE_SNIPE_PLAYER_OUTSIDE_ARBITRATION';
  end if;
  if coalesce(a.event_snapshot->'event'->>'eventKey','')=''
     or a.event_snapshot->'event'->>'eventKey' is distinct from v_result->>'signature' then
    raise exception 'FRAGRANCE_SNIPE_SIGNATURE_MISMATCH';
  end if;

  -- Use the existing confirmation routine for its status transition and audit log,
  -- then replace the free-text payload with this strictly validated typed result.
  if a.status='pending' then
    v_confirmed:=public.ww_confirm_host_arbitration(
      p_room_id,p_arbitration_id,null,'寻香魅影专用裁定'
    );
  end if;
  update public.ww_host_arbitrations
     set resolution_payload=p_resolution_payload,
         custom_result='寻香魅影专用裁定',
         selected_candidate_id=null,
         resolution_scope='single_event'
   where id=p_arbitration_id and room_id=p_room_id and status='confirmed';

  v_applied:=public.ww_apply_host_arbitration_atomic(
    p_arbitration_id,p_expected_room_version,p_engine_state,p_public_state,p_host_state,
    p_status,p_phase,coalesce(p_player_updates,'[]'::jsonb),
    coalesce(p_events,'[]'::jsonb),
    coalesce(p_execution_summary,'{}'::jsonb)||jsonb_build_object('kind','fragrance_snipe_resolution')
  );

  return jsonb_build_object('ok',true,'status',v_applied->>'status',
    'execution','applied','existing',coalesce((v_applied->>'existing')::boolean,false),
    'resolution_payload',p_resolution_payload,'room_version',v_applied->'room_version');
end
$function$;

revoke all on function public.ww_confirm_and_apply_fragrance_snipe_arbitration_atomic(
  uuid,uuid,jsonb,bigint,jsonb,jsonb,jsonb,text,text,jsonb,jsonb,jsonb
) from public,anon,authenticated;
grant execute on function public.ww_confirm_and_apply_fragrance_snipe_arbitration_atomic(
  uuid,uuid,jsonb,bigint,jsonb,jsonb,jsonb,text,text,jsonb,jsonb,jsonb
) to service_role;
