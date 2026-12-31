create role anon nologin; create role authenticated nologin; create role service_role nologin;
create table public.ww_rooms(id uuid primary key,room_code text unique not null,status text not null,phase text not null,engine_state jsonb not null default '{}',public_state jsonb not null default '{}',host_state jsonb not null default '{}',version bigint not null default 0,expires_at timestamptz not null default now()+interval '24 hours',updated_at timestamptz not null default now(),deleted_at timestamptz);
create table public.ww_players(id uuid primary key,room_id uuid references public.ww_rooms(id),seat int,token_hash text,role text,is_alive boolean,is_online boolean,private_state jsonb,updated_at timestamptz default now());
create table public.ww_events(id bigint generated always as identity primary key,room_id uuid references public.ww_rooms(id),audience text,recipient_player_id uuid,event_type text,payload jsonb);
grant usage on schema public to service_role;
grant select,update on public.ww_rooms to service_role; grant select on public.ww_players to service_role;
CREATE OR REPLACE FUNCTION public.ww_commit_game_state(p_room_id uuid, p_expected_version bigint, p_engine_state jsonb, p_public_state jsonb, p_host_state jsonb, p_status text, p_phase text, p_player_updates jsonb DEFAULT '[]'::jsonb, p_events jsonb DEFAULT '[]'::jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v bigint;
  item jsonb;
begin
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
   returning version into v;
  if v is null then
    raise exception 'ROOM_VERSION_CONFLICT' using errcode = '40001';
  end if;

  if jsonb_typeof(coalesce(p_player_updates, '[]'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_events, '[]'::jsonb)) <> 'array' then
    raise exception 'INVALID_BATCH';
  end if;

  for item in select value from jsonb_array_elements(coalesce(p_player_updates, '[]'::jsonb))
  loop
    update public.ww_players
       set role = case when item ? 'role' then item->>'role' else role end,
           is_alive = case when item ? 'is_alive' then (item->>'is_alive')::boolean else is_alive end,
           is_online = case when item ? 'is_online' then (item->>'is_online')::boolean else is_online end,
           private_state = case when item ? 'private_state' then item->'private_state' else private_state end,
           updated_at = now()
     where id = (item->>'player_id')::uuid and room_id = p_room_id;
  end loop;

  for item in select value from jsonb_array_elements(coalesce(p_events, '[]'::jsonb))
  loop
    insert into public.ww_events(room_id, audience, recipient_player_id, event_type, payload)
    values (
      p_room_id,
      item->>'audience',
      nullif(item->>'recipient_player_id','')::uuid,
      item->>'event_type',
      coalesce(item->'payload','{}'::jsonb)
    );
  end loop;
  return v;
end;
$function$

;
revoke execute on function public.ww_commit_game_state(uuid,bigint,jsonb,jsonb,jsonb,text,text,jsonb,jsonb) from public;
grant execute on function public.ww_commit_game_state(uuid,bigint,jsonb,jsonb,jsonb,text,text,jsonb,jsonb) to service_role;

insert into ww_rooms(id,room_code,status,phase,engine_state,host_state,public_state)
 values ('00000000-0000-4000-8000-000000000001','999001','in_game','voting',
 jsonb_build_object('phase','voting','round',1,'status','in_game','autoVote',true,'dayFlow',jsonb_build_object('stage','voting','deadline',floor(extract(epoch from clock_timestamp())*1000)+120000),'players','[]'::jsonb,'actions','[{"kind":"unrelated","marker":true}]'::jsonb,'untouched',123),
 '{"actions":[],"other":"preserve"}','{"public":"preserve"}');
insert into ww_players (id,room_id,seat,token_hash,role,is_alive)
 select ('00000000-0000-4000-8001-'||lpad(i::text,12,'0'))::uuid,'00000000-0000-4000-8000-000000000001',i,'dummy-test-token-hash-'||i,'villager',i<=20 from generate_series(1,21) i;
update ww_rooms set engine_state=jsonb_set(engine_state,'{players}',(select jsonb_agg(jsonb_build_object('id',id,'seat',seat,'alive',is_alive) order by seat) from ww_players where room_id=ww_rooms.id)) where room_code='999001';
insert into ww_rooms(id,room_code,status,phase,engine_state) values ('00000000-0000-4000-8000-000000000002','999002','in_game','voting','{}');
