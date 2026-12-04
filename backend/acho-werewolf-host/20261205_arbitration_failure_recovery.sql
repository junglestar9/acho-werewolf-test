-- Persist execution failures outside the failed apply subtransaction.
-- Only room-version conflicts are eligible for an explicit host retry.
create or replace function public.ww_confirm_and_apply_host_arbitration_atomic(
  p_room_id uuid, p_arbitration_id uuid,
  p_candidate_id text default null, p_custom_result text default null,
  p_expected_room_version bigint default null,
  p_engine_state jsonb default null, p_public_state jsonb default null,
  p_host_state jsonb default null, p_status text default null,
  p_phase text default null, p_player_updates jsonb default '[]'::jsonb,
  p_events jsonb default '[]'::jsonb, p_execution_summary jsonb default '{}'::jsonb
)
returns jsonb language plpgsql security definer set search_path = public
as $function$
declare
  r public.ww_rooms%rowtype;
  a public.ww_host_arbitrations%rowtype;
  v_confirmed jsonb;
  v_applied jsonb;
  v_resolution jsonb;
  v_error_message text;
  v_error_state text;
  v_retryable boolean := false;
begin
  select * into r from public.ww_rooms
   where id=p_room_id and deleted_at is null for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;

  select * into a from public.ww_host_arbitrations
   where id=p_arbitration_id and room_id=r.id for update;
  if not found then raise exception 'ARBITRATION_NOT_FOUND'; end if;

  if a.status='applied' then
    return jsonb_build_object('ok',true,'status','applied',
      'execution','applied_no_state_change','existing',true,
      'resolution_payload',a.resolution_payload);
  end if;

  if a.status='failed' then
    if coalesce(a.execution_error,'') !~ '"retryable"[[:space:]]*:[[:space:]]*true'
       or a.resolution_payload->>'kind' is distinct from 'candidate'
       or a.resolution_payload->'candidate'->>'id' is distinct from 'no_state_change' then
      raise exception 'ARBITRATION_FAILURE_NOT_RETRYABLE';
    end if;
    update public.ww_host_arbitrations
       set status='confirmed',execution_error=null
     where id=a.id and status='failed';
    a.status:='confirmed';
    v_confirmed:=jsonb_build_object('ok',true,'status','confirmed',
      'existing',true,'resolution_payload',a.resolution_payload);
  else
    if a.status not in ('pending','confirmed') then
      raise exception 'ARBITRATION_NOT_PENDING';
    end if;
    v_confirmed:=public.ww_confirm_host_arbitration(
      p_room_id,p_arbitration_id,p_candidate_id,p_custom_result
    );
  end if;

  v_resolution:=v_confirmed->'resolution_payload';
  if v_resolution->>'kind'='candidate'
     and v_resolution->'candidate'->>'id'='no_state_change' then
    -- A PL/pgSQL exception block is a subtransaction. A failed apply rolls
    -- back its state writes, while the confirmation remains available to retry.
    begin
      v_applied:=public.ww_apply_host_arbitration_atomic(
        p_arbitration_id,p_expected_room_version,p_engine_state,p_public_state,
        p_host_state,p_status,p_phase,
        coalesce(p_player_updates,'[]'::jsonb),
        coalesce(p_events,'[]'::jsonb),
        coalesce(p_execution_summary,'{}'::jsonb)
      );
    exception when others then
      get stacked diagnostics
        v_error_message=message_text,
        v_error_state=returned_sqlstate;
      v_retryable:=v_error_state='40001';

      update public.ww_host_arbitrations
         set status='failed',
             execution_error=jsonb_build_object(
               'code',v_error_state,
               'message',left(coalesce(v_error_message,'unknown execution error'),1500),
               'retryable',v_retryable,
               'failed_at',now()
             )::text
       where id=a.id;

      insert into public.ww_host_arbitration_logs(arbitration_id,room_id,action,details)
      values(a.id,r.id,'execution_failed',jsonb_build_object(
        'code',v_error_state,
        'message',left(coalesce(v_error_message,'unknown execution error'),1500),
        'retryable',v_retryable
      ));

      return jsonb_build_object('ok',false,'status','failed','execution','failed',
        'retryable',v_retryable,'error_code',v_error_state,
        'message',left(coalesce(v_error_message,'unknown execution error'),1500),
        'resolution_payload',v_resolution);
    end;

    return jsonb_build_object('ok',true,'status',v_applied->>'status',
      'execution','applied_no_state_change',
      'existing',coalesce((v_confirmed->>'existing')::boolean,false)
        or coalesce((v_applied->>'existing')::boolean,false),
      'resolution_payload',v_resolution,'room_version',v_applied->'room_version');
  end if;

  return jsonb_build_object('ok',true,'status',v_confirmed->>'status',
    'execution','confirmed_not_yet_applied',
    'existing',coalesce((v_confirmed->>'existing')::boolean,false),
    'resolution_payload',v_resolution);
end
$function$;

revoke all on function public.ww_confirm_and_apply_host_arbitration_atomic(
  uuid,uuid,text,text,bigint,jsonb,jsonb,jsonb,text,text,jsonb,jsonb,jsonb
) from public,anon,authenticated;
grant execute on function public.ww_confirm_and_apply_host_arbitration_atomic(
  uuid,uuid,text,text,bigint,jsonb,jsonb,jsonb,text,text,jsonb,jsonb,jsonb
) to service_role;
