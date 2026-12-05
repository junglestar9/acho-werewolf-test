-- Host decision for custom awakening use requests. Approval is not effect execution.
create or replace function public.ww_decide_awakening_use_request_atomic(
  p_room_id uuid,
  p_request_record_id uuid,
  p_decision text,
  p_note text,
  p_host_label text
) returns jsonb
language plpgsql security definer set search_path=public
as $$
declare
  v_room public.ww_rooms%rowtype;
  v_request public.ww_awakening_use_requests%rowtype;
  v_decision jsonb;
begin
  if p_decision not in ('approve','reject') then raise exception 'INVALID_AWAKENING_USE_DECISION'; end if;
  select * into v_room from public.ww_rooms where id=p_room_id and deleted_at is null for update;
  if not found or v_room.status <> 'in_game' then raise exception 'ROOM_NOT_IN_GAME'; end if;
  select * into v_request from public.ww_awakening_use_requests
    where id=p_request_record_id and room_id=p_room_id for update;
  if not found then raise exception 'AWAKENING_USE_REQUEST_NOT_FOUND'; end if;
  if v_request.status in ('approved','rejected') then
    if v_request.host_decision->>'decision' = p_decision then
      return jsonb_build_object('request',to_jsonb(v_request),'duplicateDecision',true);
    end if;
    raise exception 'AWAKENING_USE_REQUEST_ALREADY_DECIDED';
  end if;
  if v_request.status <> 'pending' then raise exception 'AWAKENING_USE_REQUEST_NOT_PENDING'; end if;
  v_decision:=jsonb_build_object('decision',p_decision,'note',coalesce(p_note,''),'hostLabel',coalesce(p_host_label,'主持人'));
  update public.ww_awakening_use_requests set
    status=case when p_decision='approve' then 'approved' else 'rejected' end,
    host_decision=v_decision,decided_by=coalesce(p_host_label,'主持人'),decided_at=now()
    where id=v_request.id returning * into v_request;
  insert into public.ww_awakening_event_logs(
    match_id,awakening_id,room_id,room_code_snapshot,actor_type,actor_label,event_type,payload
  ) values (
    v_request.match_id,v_request.awakening_id,p_room_id,v_room.room_code,'host',
    coalesce(p_host_label,'主持人'),
    case when p_decision='approve' then 'awakening_use_approved' else 'awakening_use_rejected' end,
    jsonb_build_object('requestRecordId',v_request.id,'playerId',v_request.player_id,'note',coalesce(p_note,''),'effectApplied',false,'usesConsumed',false)
  );
  return jsonb_build_object('request',to_jsonb(v_request),'duplicateDecision',false);
end;
$$;
revoke all on function public.ww_decide_awakening_use_request_atomic(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.ww_decide_awakening_use_request_atomic(uuid,uuid,text,text,text) to service_role;
