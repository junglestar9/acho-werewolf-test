-- Atomically confirm a host arbitration and append its audit log.
-- Lock order: room -> arbitration, matching the atomic apply RPC.
create or replace function public.ww_confirm_host_arbitration(
  p_room_id uuid,
  p_arbitration_id uuid,
  p_candidate_id text default null,
  p_custom_result text default null
)
returns jsonb
language plpgsql
security definer
set search_path=public
as $function$
declare
  a public.ww_host_arbitrations%rowtype;
  r public.ww_rooms%rowtype;
  v_candidate jsonb;
  v_payload jsonb;
begin
  select * into r from public.ww_rooms
   where id=p_room_id and deleted_at is null
   for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;

  select * into a from public.ww_host_arbitrations
   where id=p_arbitration_id and room_id=r.id
   for update;
  if not found then raise exception 'ARBITRATION_NOT_FOUND'; end if;

  if a.status='confirmed' then
    return jsonb_build_object('ok',true,'status','confirmed','existing',true,
      'resolution_payload',a.resolution_payload);
  end if;
  if a.status<>'pending' then raise exception 'ARBITRATION_NOT_PENDING'; end if;

  if nullif(btrim(coalesce(p_candidate_id,'')),'') is not null then
    select x into v_candidate
    from jsonb_array_elements(a.candidate_results) x
    where x->>'id'=p_candidate_id
    limit 1;
    if v_candidate is null then raise exception 'INVALID_ARBITRATION_CANDIDATE'; end if;
    v_payload:=jsonb_build_object('kind','candidate','candidate',v_candidate);
  elsif nullif(btrim(coalesce(p_custom_result,'')),'') is not null then
    if length(p_custom_result)>3000 then raise exception 'CUSTOM_RESULT_TOO_LONG'; end if;
    v_payload:=jsonb_build_object('kind','custom','description',btrim(p_custom_result));
  else
    raise exception 'ARBITRATION_RESULT_REQUIRED';
  end if;

  update public.ww_host_arbitrations
     set status='confirmed',
         selected_candidate_id=case when v_candidate is not null then p_candidate_id else null end,
         custom_result=case when v_candidate is null then btrim(p_custom_result) else null end,
         resolution_payload=v_payload,
         resolution_scope='single_event',
         confirmed_at=now(),
         resolved_by='host'
   where id=a.id and status='pending';

  insert into public.ww_host_arbitration_logs(arbitration_id,room_id,action,details)
  values(a.id,r.id,'confirmed',jsonb_build_object(
    'candidateId',p_candidate_id,
    'customResultProvided',v_candidate is null
  ));

  return jsonb_build_object('ok',true,'status','confirmed','existing',false,
    'resolution_payload',v_payload);
end
$function$;

revoke all on function public.ww_confirm_host_arbitration(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.ww_confirm_host_arbitration(uuid,uuid,text,text) to service_role;
