-- 20261204_effect_card_persistence_v102
-- Independent effect-card persistence and service-role-only transactional RPCs.
-- Card-specific effects and unresolved cross-system priorities are intentionally
-- not implemented by this migration.

create table public.ww_effect_cards (
 id uuid primary key default gen_random_uuid(),
 match_id uuid not null references public.ww_awakening_matches(id) on delete cascade,
 room_id uuid not null references public.ww_rooms(id) on delete cascade,
 player_id uuid not null references public.ww_players(id) on delete cascade,
 card_name text not null check (card_name in ('换帅','不信','复活','遗志','反水','视奸','点石成渣','移花接木','神罚','反弹')),
 source text not null check (source in ('awakening_designated','match_random','slash','host')),
 grant_request_id uuid not null unique,
 grant_sequence bigint generated always as identity,
 counts_toward_round_quota boolean not null default true,
 status text not null default 'available' check (status in ('available','processing','used','frozen','invalid','reclaimed')),
 granted_at timestamptz not null default now(),
 used_at timestamptz,
 used_round integer,
 invalid_reason text,
 metadata jsonb not null default '{}'::jsonb check(jsonb_typeof(metadata)='object')
);
create index ww_effect_cards_match_player_idx on public.ww_effect_cards(match_id,player_id,grant_sequence);

create table public.ww_effect_card_submissions (
 id uuid primary key default gen_random_uuid(),
 match_id uuid not null references public.ww_awakening_matches(id) on delete cascade,
 room_id uuid not null references public.ww_rooms(id) on delete cascade,
 card_id uuid not null references public.ww_effect_cards(id) on delete cascade,
 player_id uuid not null references public.ww_players(id) on delete cascade,
 submission_sequence bigint generated always as identity,
 round_number integer not null check(round_number>0),
 status text not null default 'awaiting_confirmation' check(status in ('awaiting_confirmation','processing','executed','rejected','cancelled','failed')),
 counts_toward_round_quota boolean not null,
 request_payload jsonb not null default '{}'::jsonb check(jsonb_typeof(request_payload)='object'),
 result_payload jsonb not null default '{}'::jsonb check(jsonb_typeof(result_payload)='object'),
 submitted_at timestamptz not null default now(),
 confirmed_at timestamptz,
 completed_at timestamptz,
 error_code text
);
create index ww_effect_card_submissions_player_round_idx on public.ww_effect_card_submissions(match_id,player_id,round_number,status);
create unique index ww_effect_card_one_open_submission_idx on public.ww_effect_card_submissions(card_id) where status in ('awaiting_confirmation','processing');

create table public.ww_effect_card_logs (
 id bigint generated always as identity primary key,
 match_id uuid not null references public.ww_awakening_matches(id) on delete cascade,
 room_id uuid not null references public.ww_rooms(id) on delete cascade,
 card_id uuid references public.ww_effect_cards(id) on delete set null,
 submission_id uuid references public.ww_effect_card_submissions(id) on delete set null,
 actor_type text not null check(actor_type in ('host','player','system')),
 actor_player_id uuid references public.ww_players(id) on delete set null,
 action text not null,
 details jsonb not null default '{}'::jsonb check(jsonb_typeof(details)='object'),
 created_at timestamptz not null default now()
);

alter table public.ww_effect_cards enable row level security;
alter table public.ww_effect_card_submissions enable row level security;
alter table public.ww_effect_card_logs enable row level security;
revoke all on public.ww_effect_cards,public.ww_effect_card_submissions,public.ww_effect_card_logs from anon,authenticated;
grant all on public.ww_effect_cards,public.ww_effect_card_submissions,public.ww_effect_card_logs to service_role;

create or replace function public.ww_grant_effect_card(p_match_id uuid,p_player_id uuid,p_card_name text,p_source text,p_grant_request_id uuid,p_metadata jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare m ww_awakening_matches%rowtype; p ww_players%rowtype; c ww_effect_cards%rowtype; n integer;
begin
 select * into m from ww_awakening_matches where id=p_match_id for update;
 if not found or m.status<>'active' or not m.special_cards_in_match then raise exception 'effect_cards_not_enabled_for_active_match'; end if;
 select * into p from ww_players where id=p_player_id and room_id=m.room_id for update;
 if not found then raise exception 'player_not_in_match_room'; end if;
 select * into c from ww_effect_cards where grant_request_id=p_grant_request_id;
 if found then return jsonb_build_object('ok',true,'card_id',c.id,'existing',true); end if;
 select count(*) into n from ww_effect_cards where match_id=p_match_id and player_id=p_player_id;
 if n>=2 then raise exception 'player_effect_card_match_cap_reached'; end if;
 if p_card_name not in ('换帅','不信','复活','遗志','反水','视奸','点石成渣','移花接木','神罚','反弹') then raise exception 'unknown_effect_card'; end if;
 if p_source not in ('awakening_designated','match_random','slash','host') then raise exception 'invalid_card_source'; end if;
 insert into ww_effect_cards(match_id,room_id,player_id,card_name,source,grant_request_id,counts_toward_round_quota,metadata)
 values(p_match_id,m.room_id,p_player_id,p_card_name,p_source,p_grant_request_id,p_source<>'slash',coalesce(p_metadata,'{}'::jsonb)) returning * into c;
 insert into ww_effect_card_logs(match_id,room_id,card_id,actor_type,action,details)
 values(p_match_id,m.room_id,c.id,'system','granted',jsonb_build_object('player_id',p_player_id,'card_name',p_card_name,'source',p_source));
 return jsonb_build_object('ok',true,'card_id',c.id,'existing',false);
end $$;

create or replace function public.ww_submit_effect_card(p_match_id uuid,p_player_id uuid,p_card_id uuid,p_round_number integer,p_request_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare m ww_awakening_matches%rowtype; p ww_players%rowtype; c ww_effect_cards%rowtype; s ww_effect_card_submissions%rowtype; n integer;
begin
 select * into m from ww_awakening_matches where id=p_match_id for update;
 if not found or m.status<>'active' or not m.special_cards_in_match then raise exception 'effect_cards_not_enabled_for_active_match'; end if;
 select * into p from ww_players where id=p_player_id and room_id=m.room_id for update;
 if not found or not p.is_alive then raise exception 'player_cannot_use_cards'; end if;
 select * into c from ww_effect_cards where id=p_card_id and match_id=p_match_id and player_id=p_player_id for update;
 if not found then raise exception 'card_not_owned'; end if;
 if c.status<>'available' then raise exception 'card_not_available'; end if;
 if exists(select 1 from ww_effect_card_submissions where card_id=p_card_id and status='executed') then raise exception 'card_already_used_this_match'; end if;
 if c.counts_toward_round_quota then
  select count(*) into n from ww_effect_card_submissions where match_id=p_match_id and player_id=p_player_id and round_number=p_round_number and counts_toward_round_quota and status in ('processing','executed');
  if n>=2 then raise exception 'round_card_quota_reached'; end if;
 end if;
 insert into ww_effect_card_submissions(match_id,room_id,card_id,player_id,round_number,counts_toward_round_quota,request_payload)
 values(p_match_id,m.room_id,p_card_id,p_player_id,p_round_number,c.counts_toward_round_quota,coalesce(p_request_payload,'{}'::jsonb)) returning * into s;
 insert into ww_effect_card_logs(match_id,room_id,card_id,submission_id,actor_type,actor_player_id,action)
 values(p_match_id,m.room_id,p_card_id,s.id,'player',p_player_id,'submitted');
 return jsonb_build_object('ok',true,'submission_id',s.id,'status',s.status);
end $$;

create or replace function public.ww_confirm_effect_card(p_submission_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare s ww_effect_card_submissions%rowtype; m ww_awakening_matches%rowtype; p ww_players%rowtype; c ww_effect_cards%rowtype; n integer;
begin
 select * into s from ww_effect_card_submissions where id=p_submission_id;
 if not found then raise exception 'submission_not_found'; end if;
 select * into m from ww_awakening_matches where id=s.match_id for update;
 select * into p from ww_players where id=s.player_id for update;
 select * into c from ww_effect_cards where id=s.card_id for update;
 select * into s from ww_effect_card_submissions where id=p_submission_id for update;
 if s.status<>'awaiting_confirmation' then raise exception 'submission_not_confirmable'; end if;
 if c.status<>'available' then raise exception 'card_not_available'; end if;
 if s.counts_toward_round_quota then
  select count(*) into n from ww_effect_card_submissions where match_id=s.match_id and player_id=s.player_id and round_number=s.round_number and counts_toward_round_quota and status in ('processing','executed');
  if n>=2 then raise exception 'round_card_quota_reached'; end if;
 end if;
 update ww_effect_card_submissions set status='processing',confirmed_at=now() where id=p_submission_id;
 update ww_effect_cards set status='processing' where id=c.id;
 insert into ww_effect_card_logs(match_id,room_id,card_id,submission_id,actor_type,action)
 values(s.match_id,s.room_id,c.id,p_submission_id,'host','confirmed_processing');
 return jsonb_build_object('ok',true,'status','processing');
end $$;

create or replace function public.ww_finish_effect_card(p_submission_id uuid,p_success boolean,p_result_payload jsonb default '{}'::jsonb,p_error_code text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare s ww_effect_card_submissions%rowtype; c ww_effect_cards%rowtype;
begin
 select * into s from ww_effect_card_submissions where id=p_submission_id for update;
 if not found or s.status<>'processing' then raise exception 'submission_not_processing'; end if;
 select * into c from ww_effect_cards where id=s.card_id for update;
 if p_success then
  update ww_effect_card_submissions set status='executed',completed_at=now(),result_payload=coalesce(p_result_payload,'{}'::jsonb),error_code=null where id=p_submission_id;
  update ww_effect_cards set status='used',used_at=now(),used_round=s.round_number where id=c.id;
 else
  update ww_effect_card_submissions set status='failed',completed_at=now(),result_payload=coalesce(p_result_payload,'{}'::jsonb),error_code=p_error_code where id=p_submission_id;
  update ww_effect_cards set status='available' where id=c.id;
 end if;
 insert into ww_effect_card_logs(match_id,room_id,card_id,submission_id,actor_type,action,details)
 values(s.match_id,s.room_id,c.id,p_submission_id,'system',case when p_success then 'executed' else 'execution_failed' end,jsonb_build_object('error_code',p_error_code,'result',coalesce(p_result_payload,'{}'::jsonb)));
 return jsonb_build_object('ok',true,'status',case when p_success then 'executed' else 'failed' end);
end $$;

create or replace function public.ww_cancel_effect_card_submission(p_submission_id uuid,p_host_cancel boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
declare s ww_effect_card_submissions%rowtype; c ww_effect_cards%rowtype;
begin
 select * into s from ww_effect_card_submissions where id=p_submission_id for update;
 if not found then raise exception 'submission_not_found'; end if;
 if s.status<>'awaiting_confirmation' and not (p_host_cancel and s.status='processing') then raise exception 'submission_not_cancellable'; end if;
 select * into c from ww_effect_cards where id=s.card_id for update;
 update ww_effect_card_submissions set status='cancelled',completed_at=now(),error_code=case when p_host_cancel then 'host_cancelled' else 'player_cancelled' end where id=p_submission_id;
 update ww_effect_cards set status='available' where id=c.id and status='processing';
 insert into ww_effect_card_logs(match_id,room_id,card_id,submission_id,actor_type,action)
 values(s.match_id,s.room_id,c.id,p_submission_id,case when p_host_cancel then 'host' else 'player' end,'cancelled');
 return jsonb_build_object('ok',true,'status','cancelled');
end $$;

revoke all on function ww_grant_effect_card(uuid,uuid,text,text,uuid,jsonb) from public,anon,authenticated;
revoke all on function ww_submit_effect_card(uuid,uuid,uuid,integer,jsonb) from public,anon,authenticated;
revoke all on function ww_confirm_effect_card(uuid) from public,anon,authenticated;
revoke all on function ww_finish_effect_card(uuid,boolean,jsonb,text) from public,anon,authenticated;
revoke all on function ww_cancel_effect_card_submission(uuid,boolean) from public,anon,authenticated;
grant execute on function ww_grant_effect_card(uuid,uuid,text,text,uuid,jsonb) to service_role;
grant execute on function ww_submit_effect_card(uuid,uuid,uuid,integer,jsonb) to service_role;
grant execute on function ww_confirm_effect_card(uuid) to service_role;
grant execute on function ww_finish_effect_card(uuid,boolean,jsonb,text) to service_role;
grant execute on function ww_cancel_effect_card_submission(uuid,boolean) to service_role;
