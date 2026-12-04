
-- Align confirmation lock order with atomic settlement:
-- room -> match -> submission -> player -> physical card.
-- The submission is first read without a lock only to discover room/match IDs.
create or replace function public.ww_confirm_effect_card(p_submission_id uuid)
returns jsonb
language plpgsql
security definer
set search_path=public
as $function$
declare
  s public.ww_effect_card_submissions%rowtype;
  r public.ww_rooms%rowtype;
  m public.ww_awakening_matches%rowtype;
  p public.ww_players%rowtype;
  c public.ww_effect_cards%rowtype;
  n integer;
begin
  select * into s from public.ww_effect_card_submissions where id=p_submission_id;
  if not found then raise exception 'submission_not_found'; end if;

  select * into r from public.ww_rooms where id=s.room_id for update;
  if not found then raise exception 'room_not_found'; end if;

  select * into m from public.ww_awakening_matches
   where id=s.match_id and room_id=r.id for update;
  if not found or m.status<>'active' or not m.special_cards_in_match then
    raise exception 'effect_cards_not_enabled_for_active_match';
  end if;

  select * into s from public.ww_effect_card_submissions
   where id=p_submission_id and room_id=r.id and match_id=m.id for update;
  if not found or s.status<>'awaiting_confirmation' then
    raise exception 'submission_not_confirmable';
  end if;

  select * into p from public.ww_players
   where id=s.player_id and room_id=r.id for update;
  if not found or not p.is_alive then raise exception 'player_cannot_use_cards'; end if;

  select * into c from public.ww_effect_cards
   where id=s.card_id and match_id=m.id and room_id=r.id for update;
  if not found or c.status<>'available' then raise exception 'card_not_available'; end if;

  if s.counts_toward_round_quota then
    select count(*) into n from public.ww_effect_card_submissions
    where match_id=s.match_id and player_id=s.player_id
      and round_number=s.round_number and counts_toward_round_quota
      and status in ('awaiting_confirmation','processing','executed');
    if n>2 then raise exception 'round_card_quota_reached'; end if;
  end if;

  update public.ww_effect_card_submissions
     set status='processing',confirmed_at=now()
   where id=p_submission_id;
  update public.ww_effect_cards set status='processing' where id=c.id;
  insert into public.ww_effect_card_logs(match_id,room_id,card_id,submission_id,actor_type,action)
  values(s.match_id,r.id,c.id,p_submission_id,'host','confirmed_processing');
  return jsonb_build_object('ok',true,'status','processing');
end
$function$;

-- Atomic state + effect-card settlement for the four pre-game identity/faction cards.
-- This migration is intentionally staged on feature/awakening-v1 first.
-- Do not apply until the Edge Function and host UI call this RPC after validation.

create or replace function public.ww_settle_opening_effect_card(
  p_submission_id uuid,
  p_expected_room_version bigint,
  p_success boolean,
  p_engine_state jsonb default null,
  p_public_state jsonb default null,
  p_host_state jsonb default null,
  p_player_updates jsonb default '[]'::jsonb,
  p_events jsonb default '[]'::jsonb,
  p_result_payload jsonb default '{}'::jsonb,
  p_error_code text default null
)
returns jsonb
language plpgsql
security definer
set search_path=public
as $$
declare
  s public.ww_effect_card_submissions%rowtype;
  c public.ww_effect_cards%rowtype;
  m public.ww_awakening_matches%rowtype;
  r public.ww_rooms%rowtype;
  v bigint;
begin
  -- Read only to locate the room. The authoritative rows are re-read under locks.
  select * into s from public.ww_effect_card_submissions where id=p_submission_id;
  if not found then raise exception 'submission_not_found'; end if;

  -- Per-room serialization ensures two submissions cannot both commit from
  -- the same room version and prevents replay from applying state twice.
  select * into r from public.ww_rooms where id=s.room_id for update;
  if not found then raise exception 'room_not_found'; end if;

  select * into m from public.ww_awakening_matches
   where id=s.match_id and room_id=r.id for update;
  if not found or m.status<>'active' or not m.special_cards_in_match then
    raise exception 'effect_cards_not_enabled_for_active_match';
  end if;

  select * into s from public.ww_effect_card_submissions
   where id=p_submission_id and room_id=r.id and match_id=m.id for update;
  if not found then raise exception 'submission_not_found'; end if;

  -- A retry after a successful commit is acknowledged without reapplying
  -- engine state, player changes, events, or card consumption.
  if s.status='executed' then
    return jsonb_build_object('ok',true,'status','executed','existing',true);
  end if;
  if s.status<>'processing' then raise exception 'submission_not_processing'; end if;

  select * into c from public.ww_effect_cards
   where id=s.card_id and match_id=m.id and room_id=r.id for update;
  if not found or c.status<>'processing' then raise exception 'card_not_processing'; end if;

  if c.card_name not in ('换帅','反水','点石成渣','移花接木') then
    raise exception 'card_not_supported_by_opening_settlement';
  end if;
  if m.game_started or r.status<>'waiting' then
    raise exception 'opening_card_window_closed';
  end if;

  if p_success then
    if p_engine_state is null or p_public_state is null or p_host_state is null then
      raise exception 'successful_settlement_requires_complete_room_state';
    end if;
    if jsonb_typeof(coalesce(p_player_updates,'[]'::jsonb))<>'array'
       or jsonb_typeof(coalesce(p_events,'[]'::jsonb))<>'array'
       or jsonb_typeof(coalesce(p_result_payload,'{}'::jsonb))<>'object' then
      raise exception 'invalid_settlement_payload';
    end if;

    -- Every player update must be a unique, well-formed player belonging to
    -- this room. ww_commit_game_state filters by room_id, so validate here
    -- rather than silently accepting an update that matches no player.
    if exists (
      select 1 from jsonb_array_elements(coalesce(p_player_updates,'[]'::jsonb)) x
      where jsonb_typeof(x)<>'object'
         or coalesce(x->>'player_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}
      r.id,
      p_expected_room_version,
      p_engine_state,
      p_public_state,
      p_host_state,
      r.status,
      r.phase,
      coalesce(p_player_updates,'[]'::jsonb),
      coalesce(p_events,'[]'::jsonb)
    );

    update public.ww_effect_card_submissions
       set status='executed',
           completed_at=now(),
           result_payload=coalesce(p_result_payload,'{}'::jsonb),
           error_code=null
     where id=s.id;
    update public.ww_effect_cards
       set status='used',used_at=now(),used_round=s.round_number
     where id=c.id;
    insert into public.ww_effect_card_logs(match_id,room_id,card_id,submission_id,actor_type,actor_player_id,action,details)
    values(m.id,r.id,c.id,s.id,'system',s.player_id,'executed',
      jsonb_build_object('result',coalesce(p_result_payload,'{}'::jsonb),'room_version',v));
    return jsonb_build_object('ok',true,'status','executed','existing',false,'room_version',v);
  else
    update public.ww_effect_card_submissions
       set status='failed',
           completed_at=now(),
           result_payload=coalesce(p_result_payload,'{}'::jsonb),
           error_code=coalesce(p_error_code,'opening_effect_failed')
     where id=s.id;
    update public.ww_effect_cards set status='available' where id=c.id;
    insert into public.ww_effect_card_logs(match_id,room_id,card_id,submission_id,actor_type,actor_player_id,action,details)
    values(m.id,r.id,c.id,s.id,'system',s.player_id,'execution_failed',
      jsonb_build_object('error_code',coalesce(p_error_code,'opening_effect_failed'),'result',coalesce(p_result_payload,'{}'::jsonb)));
    return jsonb_build_object('ok',true,'status','failed','consumed',false);
  end if;
end;
$$;

revoke all on function public.ww_settle_opening_effect_card(uuid,bigint,boolean,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,text) from public,anon,authenticated;
grant execute on function public.ww_settle_opening_effect_card(uuid,bigint,boolean,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,text) to service_role;

    ) then
      raise exception 'invalid_player_update';
    end if;
    if exists (
      select 1 from (
        select x->>'player_id' as player_id, count(*) as n
        from jsonb_array_elements(coalesce(p_player_updates,'[]'::jsonb)) x
        group by x->>'player_id' having count(*)>1
      ) d
    ) then
      raise exception 'duplicate_player_update';
    end if;
    if exists (
      select 1 from jsonb_array_elements(coalesce(p_player_updates,'[]'::jsonb)) x
      where not exists (
        select 1 from public.ww_players p
        where p.id=(x->>'player_id')::uuid and p.room_id=r.id
      )
    ) then
      raise exception 'player_update_outside_room';
    end if;

    v := public.ww_commit_game_state(
      r.id,
      p_expected_room_version,
      p_engine_state,
      p_public_state,
      p_host_state,
      r.status,
      r.phase,
      coalesce(p_player_updates,'[]'::jsonb),
      coalesce(p_events,'[]'::jsonb)
    );

    update public.ww_effect_card_submissions
       set status='executed',
           completed_at=now(),
           result_payload=coalesce(p_result_payload,'{}'::jsonb),
           error_code=null
     where id=s.id;
    update public.ww_effect_cards
       set status='used',used_at=now(),used_round=s.round_number
     where id=c.id;
    insert into public.ww_effect_card_logs(match_id,room_id,card_id,submission_id,actor_type,actor_player_id,action,details)
    values(m.id,r.id,c.id,s.id,'system',s.player_id,'executed',
      jsonb_build_object('result',coalesce(p_result_payload,'{}'::jsonb),'room_version',v));
    return jsonb_build_object('ok',true,'status','executed','existing',false,'room_version',v);
  else
    update public.ww_effect_card_submissions
       set status='failed',
           completed_at=now(),
           result_payload=coalesce(p_result_payload,'{}'::jsonb),
           error_code=coalesce(p_error_code,'opening_effect_failed')
     where id=s.id;
    update public.ww_effect_cards set status='available' where id=c.id;
    insert into public.ww_effect_card_logs(match_id,room_id,card_id,submission_id,actor_type,actor_player_id,action,details)
    values(m.id,r.id,c.id,s.id,'system',s.player_id,'execution_failed',
      jsonb_build_object('error_code',coalesce(p_error_code,'opening_effect_failed'),'result',coalesce(p_result_payload,'{}'::jsonb)));
    return jsonb_build_object('ok',true,'status','failed','consumed',false);
  end if;
end;
$$;

revoke all on function public.ww_settle_opening_effect_card(uuid,bigint,boolean,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,text) from public,anon,authenticated;
grant execute on function public.ww_settle_opening_effect_card(uuid,bigint,boolean,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,text) to service_role;
