-- Atomic host-arbitration application.
-- The caller must derive the new state from the confirmed resolution on the
-- server. This RPC commits that state and closes the arbitration in one DB txn.
create or replace function public.ww_apply_host_arbitration_atomic(
  p_arbitration_id uuid,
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
  a public.ww_host_arbitrations%rowtype;
  r public.ww_rooms%rowtype;
  v bigint;
begin
  -- Lock room first, matching ww_open_host_arbitration and the room-state
  -- commit path. The arbitration row is then locked under its owning room.
  select * into a from public.ww_host_arbitrations
   where id=p_arbitration_id;
  if not found then raise exception 'ARBITRATION_NOT_FOUND'; end if;

  select * into r from public.ww_rooms
   where id=a.room_id and deleted_at is null
   for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;

  select * into a from public.ww_host_arbitrations
   where id=p_arbitration_id and room_id=r.id
   for update;
  if not found then raise exception 'ARBITRATION_NOT_FOUND'; end if;

  if a.status='applied' then
    return jsonb_build_object('ok',true,'status','applied','existing',true);
  end if;
  if a.status<>'confirmed' then
    raise exception 'ARBITRATION_NOT_CONFIRMED';
  end if;
  if a.resolution_scope<>'single_event' then
    raise exception 'ROOM_RULE_APPLICATION_NOT_SUPPORTED';
  end if;

  if p_engine_state is null or p_public_state is null or p_host_state is null
     or jsonb_typeof(coalesce(p_player_updates,'[]'::jsonb))<>'array'
     or jsonb_typeof(coalesce(p_events,'[]'::jsonb))<>'array'
     or jsonb_typeof(coalesce(p_execution_summary,'{}'::jsonb))<>'object' then
    raise exception 'INVALID_ARBITRATION_EXECUTION_PAYLOAD';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(coalesce(p_player_updates,'[]'::jsonb)) as x(value)
    where jsonb_typeof(x.value)<>'object'
       or coalesce(x.value->>'player_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  ) then
    raise exception 'INVALID_PLAYER_UPDATE';
  end if;

  if exists (
    select 1
    from (
      select x.value->>'player_id' as player_id,count(*) as n
      from jsonb_array_elements(coalesce(p_player_updates,'[]'::jsonb)) as x(value)
      group by x.value->>'player_id'
      having count(*)>1
    ) d
  ) then
    raise exception 'DUPLICATE_PLAYER_UPDATE';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(coalesce(p_player_updates,'[]'::jsonb)) as x(value)
    where not exists (
      select 1 from public.ww_players p
      where p.id=(x.value->>'player_id')::uuid and p.room_id=r.id
    )
  ) then
    raise exception 'PLAYER_UPDATE_OUTSIDE_ROOM';
  end if;

  v := public.ww_commit_game_state(
    r.id,p_expected_room_version,p_engine_state,p_public_state,p_host_state,
    p_status,p_phase,coalesce(p_player_updates,'[]'::jsonb),coalesce(p_events,'[]'::jsonb)
  );

  update public.ww_host_arbitrations
     set status='applied',applied_at=now(),execution_error=null
   where id=a.id and status='confirmed';

  insert into public.ww_host_arbitration_logs(arbitration_id,room_id,action,details)
  values(a.id,r.id,'applied',
    jsonb_build_object('room_version',v,'execution',coalesce(p_execution_summary,'{}'::jsonb)));

  return jsonb_build_object('ok',true,'status','applied','existing',false,'room_version',v);
end
$function$;

revoke all on function public.ww_apply_host_arbitration_atomic(uuid,bigint,jsonb,jsonb,jsonb,text,text,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ww_apply_host_arbitration_atomic(uuid,bigint,jsonb,jsonb,jsonb,text,text,jsonb,jsonb,jsonb) to service_role;
