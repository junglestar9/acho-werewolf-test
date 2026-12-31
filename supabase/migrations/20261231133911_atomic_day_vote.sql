-- Atomic player ballot submission for the preview day endpoint.
-- Serialize only the target room's updates and use its current version.
-- Does not change the game clock, scoring, or role rules.
create or replace function public.ww_submit_day_vote_atomic(
  p_room_code text,
  p_token_hash text,
  p_kind text,
  p_target_seat integer,
  p_abstain boolean,
  p_expected_round integer default null
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  r public.ww_rooms%rowtype;
  e jsonb;
  actor_id uuid;
  actor jsonb;
  target jsonb;
  actions jsonb;
  expected_kind text;
  prior boolean;
  eligible integer;
  submitted integer;
  v bigint;
  chosen_seat integer;
  is_abstain boolean := coalesce(p_abstain,false);
  result jsonb;
begin
  -- Reject invalid credentials before acquiring the room write lock.
  select * into r from public.ww_rooms where room_code=p_room_code;
  if not found or r.deleted_at is not null or (r.status<>'in_game' and r.expires_at<=clock_timestamp()) then
    return jsonb_build_object('error','room_not_found_or_expired','httpStatus',404);
  end if;
  select id into actor_id from public.ww_players where room_id=r.id and token_hash=p_token_hash;
  if not found then return jsonb_build_object('error','invalid_player_token','httpStatus',403); end if;

  -- Wait for previous committed vote; read the fresh row inside the transaction.
  select * into r from public.ww_rooms where id=r.id for no key update;
  if not found or r.deleted_at is not null or (r.status<>'in_game' and r.expires_at<=clock_timestamp()) then
    return jsonb_build_object('error','room_not_found_or_expired','httpStatus',404);
  end if;
  if not exists(select 1 from public.ww_players where room_id=r.id and id=actor_id and token_hash=p_token_hash) then
    return jsonb_build_object('error','invalid_player_token','httpStatus',403);
  end if;
  e:=r.engine_state;
  if jsonb_typeof(e->'players') is distinct from 'array' then
    return jsonb_build_object('fallback',true);
  end if;
  select value into actor from jsonb_array_elements(e->'players') where value->>'id'=actor_id::text;
  if not found then return jsonb_build_object('error','player_state_missing','httpStatus',409); end if;

  -- The existing handler owns unusual pending card/death side effects.
  -- Do not skip them or change skill behavior.
  if coalesce(e->'pendingAwakeningGuard','null'::jsonb) not in ('null'::jsonb,'false'::jsonb)
     or coalesce(e->'pendingAwakeningFlame','null'::jsonb) not in ('null'::jsonb,'false'::jsonb)
     or coalesce(e->'pendingDayDeath','null'::jsonb) not in ('null'::jsonb,'false'::jsonb)
     or coalesce(e->'pendingReviveCardExpiryUpdates','null'::jsonb) not in ('null'::jsonb,'[]'::jsonb)
     or coalesce(e->'pendingScentRevivalUpdates','null'::jsonb) not in ('null'::jsonb,'[]'::jsonb) then
    return jsonb_build_object('fallback',true);
  end if;

  expected_kind:=case when e->>'phase'='runoff' then 'runoff_vote' else 'vote' end;
  if coalesce(e->>'phase','') not in ('voting','runoff') or p_kind is distinct from expected_kind
     or (p_expected_round is not null and e->>'round' is distinct from p_expected_round::text) then
    return jsonb_build_object('error','not_voting_phase','httpStatus',409);
  end if;
  if actor->'alive'='false'::jsonb then
    return jsonb_build_object('error','player_eliminated','httpStatus',403);
  end if;

  if not is_abstain then
    select value into target from jsonb_array_elements(e->'players')
      where value->'seat'=to_jsonb(p_target_seat) and value->'alive' is distinct from 'false'::jsonb;
    if not found or target->>'id'=actor_id::text then
      return jsonb_build_object('error','invalid_vote_target','httpStatus',400);
    end if;
    if e->>'phase'='runoff' and not coalesce(e->'runoffCandidates','[]'::jsonb) @> jsonb_build_array(p_target_seat) then
      return jsonb_build_object('error','target_not_in_runoff','httpStatus',400);
    end if;
    chosen_seat:=p_target_seat;
  end if;

  -- Recheck the original deadline after acquiring the lock (real wall clock, not transaction start).
  if e->'dayFlow'->>'stage' is distinct from 'voting' then
    return jsonb_build_object('fallback',true);
  end if;
  if floor(extract(epoch from clock_timestamp())*1000)>=coalesce((e->'dayFlow'->>'deadline')::numeric,0) then
    return jsonb_build_object('error','voting_closed','httpStatus',409);
  end if;

  actions:=case when jsonb_typeof(e->'actions')='array' then e->'actions' else '[]'::jsonb end;
  prior:=exists(select 1 from jsonb_array_elements(actions) where value->>'playerId'=actor_id::text and value->>'kind'=expected_kind);
  select coalesce(jsonb_agg(value order by ord),'[]'::jsonb) into actions
    from jsonb_array_elements(actions) with ordinality as a(value,ord)
    where not coalesce(value->>'playerId'=actor_id::text and value->>'kind'=expected_kind,false);
  actions:=actions||jsonb_build_array(jsonb_build_object(
    'kind',expected_kind,'playerId',actor_id::text,'target',chosen_seat,'abstain',is_abstain,
    'updatedAt',to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
  e:=jsonb_set(e,'{actions}',actions,true);
  select count(*) into eligible from jsonb_array_elements(e->'players') where value->'alive' is distinct from 'false'::jsonb;
  select count(*) into submitted from jsonb_array_elements(actions) where value->>'kind'=expected_kind;

  -- Use the existing atomic room/event commit with the current locked version.
  -- Only actions change in the room snapshots; do not rewrite unrelated card or player state.
  v:=public.ww_commit_game_state(r.id,r.version,e,r.public_state,
    jsonb_set(r.host_state,'{actions}',actions,true),r.status,r.phase,'[]'::jsonb,
    jsonb_build_array(jsonb_build_object('audience','host','event_type',case when prior then 'vote_changed' else 'vote_submitted' end,
      'payload',jsonb_build_object('seat',actor->'seat','kind',expected_kind,'targetSeat',chosen_seat))));
  result:=jsonb_build_object('ok',true,'submitted',true,'updated',prior,'abstain',is_abstain,'targetSeat',chosen_seat,'version',v);
  if e->'autoVote'='true'::jsonb and submitted>=eligible then
    result:=result||jsonb_build_object('allVotesSubmitted',true);
  end if;
  return result;
end
$$;

-- Not a callable public client endpoint. Only the existing authenticated server path may call it.
revoke all on function public.ww_submit_day_vote_atomic(text,text,text,integer,boolean,integer) from public,anon,authenticated;
grant execute on function public.ww_submit_day_vote_atomic(text,text,text,integer,boolean,integer) to service_role;
