-- Durable, idempotent queue for custom awakening use requests.
create table if not exists public.ww_awakening_use_requests (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.ww_rooms(id) on delete cascade,
  match_id uuid not null references public.ww_awakening_matches(id) on delete cascade,
  awakening_id uuid not null references public.ww_player_awakenings(id) on delete cascade,
  player_id uuid not null references public.ww_players(id) on delete cascade,
  request_id uuid not null,
  ability_snapshot jsonb not null check (jsonb_typeof(ability_snapshot)='object'),
  request_payload jsonb not null default '{}'::jsonb check (jsonb_typeof(request_payload)='object'),
  game_phase text,
  status text not null default 'pending' check (status in ('pending','approved','rejected','applied','cancelled')),
  host_decision jsonb,
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  unique(room_id, player_id, request_id)
);
create index if not exists ww_awakening_use_requests_host_queue_idx
  on public.ww_awakening_use_requests(room_id,status,created_at);

alter table public.ww_awakening_use_requests enable row level security;
revoke all on public.ww_awakening_use_requests from public,anon,authenticated;
grant select,insert,update,delete on public.ww_awakening_use_requests to service_role;

create or replace function public.ww_submit_awakening_use_request_atomic(
  p_room_id uuid,
  p_player_id uuid,
  p_request_id uuid,
  p_awakening_id uuid,
  p_game_phase text,
  p_request_payload jsonb
) returns jsonb
language plpgsql security definer set search_path=public
as $$
declare
  v_room public.ww_rooms%rowtype;
  v_player public.ww_players%rowtype;
  v_match public.ww_awakening_matches%rowtype;
  v_grant public.ww_player_awakenings%rowtype;
  v_existing public.ww_awakening_use_requests%rowtype;
  v_request public.ww_awakening_use_requests%rowtype;
begin
  if p_request_id is null then raise exception 'INVALID_REQUEST_ID'; end if;
  if jsonb_typeof(coalesce(p_request_payload,'{}'::jsonb)) <> 'object' then raise exception 'INVALID_REQUEST_PAYLOAD'; end if;
  select * into v_room from public.ww_rooms where id=p_room_id and deleted_at is null for update;
  if not found or v_room.status <> 'in_game' then raise exception 'ROOM_NOT_IN_GAME'; end if;
  select * into v_player from public.ww_players where id=p_player_id and room_id=p_room_id for update;
  if not found or v_player.is_alive is false then raise exception 'PLAYER_NOT_ACTIVE'; end if;
  select * into v_match from public.ww_awakening_matches where room_id=p_room_id and status='active' order by started_at desc limit 1 for update;
  if not found then raise exception 'AWAKENING_MATCH_NOT_ACTIVE'; end if;
  select * into v_grant from public.ww_player_awakenings
    where id=p_awakening_id and room_id=p_room_id and match_id=v_match.id and player_id=p_player_id
    for update;
  if not found then raise exception 'AWAKENING_NOT_OWNED'; end if;
  if v_grant.status <> 'active' then raise exception 'AWAKENING_NOT_ACTIVE'; end if;
  if v_grant.remaining_uses is not null and v_grant.remaining_uses <= 0 then raise exception 'AWAKENING_USES_DEPLETED'; end if;
  if jsonb_typeof(v_grant.ability_snapshot) <> 'object' then raise exception 'AWAKENING_SNAPSHOT_INVALID'; end if;
  if coalesce(array_length(array(select jsonb_array_elements_text(coalesce(v_grant.ability_snapshot->'allowed_roles','[]'::jsonb))),1),0)>0
     and not (coalesce(v_grant.ability_snapshot->'allowed_roles','[]'::jsonb) ? v_player.role) then
    raise exception 'AWAKENING_ROLE_NOT_ALLOWED';
  end if;

  select * into v_existing from public.ww_awakening_use_requests
   where room_id=p_room_id and player_id=p_player_id and request_id=p_request_id;
  if found then
    if v_existing.awakening_id <> p_awakening_id then raise exception 'AWAKENING_REQUEST_ID_CONFLICT'; end if;
    return jsonb_build_object('request',to_jsonb(v_existing),'duplicateRequest',true);
  end if;

  insert into public.ww_awakening_use_requests(
    room_id,match_id,awakening_id,player_id,request_id,ability_snapshot,request_payload,game_phase,status
  ) values (
    p_room_id,v_match.id,p_awakening_id,p_player_id,p_request_id,v_grant.ability_snapshot,
    coalesce(p_request_payload,'{}'::jsonb),p_game_phase,'pending'
  ) returning * into v_request;

  insert into public.ww_awakening_usage_logs(
    awakening_id,match_id,room_id,room_code_snapshot,player_id,player_name_snapshot,
    player_seat_snapshot,action,game_phase,outcome,details
  ) values (
    v_grant.id,v_match.id,p_room_id,v_room.room_code,v_player.id,v_player.display_name,
    v_player.seat,'use_requested',p_game_phase,'pending',
    jsonb_build_object('requestId',p_request_id,'requestRecordId',v_request.id)
  );
  insert into public.ww_awakening_event_logs(
    match_id,awakening_id,room_id,room_code_snapshot,actor_type,actor_player_id,actor_label,event_type,payload
  ) values (
    v_match.id,v_grant.id,p_room_id,v_room.room_code,'player',v_player.id,v_player.display_name,
    'awakening_use_requested',
    jsonb_build_object('requestId',p_request_id,'requestRecordId',v_request.id,'abilityName',v_grant.ability_snapshot->>'name')
  );
  return jsonb_build_object('request',to_jsonb(v_request),'duplicateRequest',false);
end;
$$;

revoke all on function public.ww_submit_awakening_use_request_atomic(uuid,uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.ww_submit_awakening_use_request_atomic(uuid,uuid,uuid,uuid,text,jsonb) to service_role;
