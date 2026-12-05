-- Extend atomic opening-card settlement locks to every submitted target.
-- This protects validation of non-mutated targets from concurrent identity changes.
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
  p_error_code text default null,
  p_consume_on_failure boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path=public
as $function$
declare
  s public.ww_effect_card_submissions%rowtype;
  c public.ww_effect_cards%rowtype;
  m public.ww_awakening_matches%rowtype;
  r public.ww_rooms%rowtype;
  v bigint;
begin
  -- Initial unlocked read only discovers the parent room and match IDs.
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
  if not found then raise exception 'submission_not_found'; end if;

  -- Idempotent acknowledgement: never reapply an already executed submission.
  if s.status='executed' then
    return jsonb_build_object('ok',true,'status','executed','existing',true);
  end if;
  if s.status not in ('awaiting_confirmation','processing') then
    raise exception 'submission_not_executable';
  end if;

  -- Read card metadata without taking its row lock yet. For successful
  -- settlement the global order is room -> match -> submission -> players
  -- (sorted by UUID) -> physical card, matching the game-state commit path.
  select * into c from public.ww_effect_cards
   where id=s.card_id and match_id=m.id and room_id=r.id;
  if not found then raise exception 'card_not_found'; end if;
  if s.status='awaiting_confirmation' and c.status<>'available' then
    raise exception 'card_not_available';
  elsif s.status='processing' and c.status<>'processing' then
    raise exception 'card_not_processing';
  end if;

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

    -- Validate player update shape, uniqueness and room ownership before the
    -- shared room-state commit. This avoids silently ignoring foreign players.
    if exists (
      select 1
      from jsonb_array_elements(coalesce(p_player_updates,'[]'::jsonb)) as x(value)
      where jsonb_typeof(x.value)<>'object'
         or coalesce(x.value->>'player_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    ) then
      raise exception 'invalid_player_update';
    end if;

    if exists (
      select 1
      from (
        select x.value->>'player_id' as player_id, count(*) as n
        from jsonb_array_elements(coalesce(p_player_updates,'[]'::jsonb)) as x(value)
        group by x.value->>'player_id'
        having count(*)>1
      ) d
    ) then
      raise exception 'duplicate_player_update';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(coalesce(p_player_updates,'[]'::jsonb)) as x(value)
      where not exists (
        select 1 from public.ww_players p
        where p.id=(x.value->>'player_id')::uuid and p.room_id=r.id
      )
    ) then
      raise exception 'player_update_outside_room';
    end if;

    -- Lock every involved player in deterministic order before the card row.
    -- Include request targets even when the target row is not mutated (for
    -- example 移花接木), so validation cannot race with a concurrent identity change.
    perform p.id
      from public.ww_players p
      where p.room_id=r.id
        and (
          p.id=s.player_id
          or p.id in (
            select distinct (x.value->>'player_id')::uuid
            from jsonb_array_elements(coalesce(p_player_updates,'[]'::jsonb)) as x(value)
          )
          or p.id::text=coalesce(s.request_payload->>'playerAId','')
          or p.id::text=coalesce(s.request_payload->>'playerBId','')
          or p.id::text=coalesce(s.request_payload->>'targetPlayerId','')
        )
      order by p.id
      for update of p;

    select * into c from public.ww_effect_cards
     where id=s.card_id and match_id=m.id and room_id=r.id for update;
    if not found then raise exception 'card_not_found'; end if;
    if s.status='awaiting_confirmation' and c.status<>'available' then
      raise exception 'card_not_available';
    elsif s.status='processing' and c.status<>'processing' then
      raise exception 'card_not_processing';
    end if;

    if s.status='awaiting_confirmation' and s.counts_toward_round_quota then
      select count(*) into v from public.ww_effect_card_submissions
       where match_id=s.match_id and player_id=s.player_id
         and round_number=s.round_number and counts_toward_round_quota
         and id<>s.id and status in ('awaiting_confirmation','processing','executed');
      if v>=2 then raise exception 'round_card_quota_reached'; end if;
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

    insert into public.ww_effect_card_logs(
      match_id,room_id,card_id,submission_id,actor_type,actor_player_id,action,details
    ) values (
      m.id,r.id,c.id,s.id,'system',s.player_id,'executed',
      jsonb_build_object('result',coalesce(p_result_payload,'{}'::jsonb),'room_version',v)
    );
    return jsonb_build_object('ok',true,'status','executed','existing',false,'room_version',v);
  else
    -- Explicit no-effect consumption exceptions:
    -- 点石成渣 on 平民, and 移花接木 when the selected target has no
    -- stealable skill or the host whitelist disables that profession.
    if s.status='awaiting_confirmation' and not p_consume_on_failure then
      raise exception 'failed_unconfirmed_submission_not_supported';
    end if;

    perform p.id
      from public.ww_players p
     where p.room_id=r.id and p.id=s.player_id
     order by p.id
     for update of p;

    select * into c from public.ww_effect_cards
     where id=s.card_id and match_id=m.id and room_id=r.id for update;
    if not found then raise exception 'card_not_found'; end if;
    if s.status='awaiting_confirmation' and c.status<>'available' then
      raise exception 'card_not_available';
    elsif s.status='processing' and c.status<>'processing' then
      raise exception 'card_not_processing';
    end if;
    if s.status='awaiting_confirmation'
       and c.card_name not in ('点石成渣','移花接木') then
      raise exception 'unconfirmed_failure_only_allowed_for_defined_no_effect_cards';
    end if;

    update public.ww_effect_card_submissions
       set status='failed',
           completed_at=now(),
           result_payload=coalesce(p_result_payload,'{}'::jsonb),
           error_code=coalesce(p_error_code,'opening_effect_failed')
     where id=s.id;
    if p_consume_on_failure then
      update public.ww_effect_cards
         set status='used',used_at=now(),used_round=s.round_number
       where id=c.id;
    else
      update public.ww_effect_cards set status='available' where id=c.id;
    end if;

    insert into public.ww_effect_card_logs(
      match_id,room_id,card_id,submission_id,actor_type,actor_player_id,action,details
    ) values (
      m.id,r.id,c.id,s.id,'system',s.player_id,'execution_failed',
      jsonb_build_object('error_code',coalesce(p_error_code,'opening_effect_failed'),
                         'result',coalesce(p_result_payload,'{}'::jsonb))
    );
    return jsonb_build_object('ok',true,'status','failed','consumed',p_consume_on_failure);
  end if;
end
$function$;

revoke all on function public.ww_settle_opening_effect_card(uuid,bigint,boolean,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,text,boolean) from public,anon,authenticated;
grant execute on function public.ww_settle_opening_effect_card(uuid,bigint,boolean,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,text,boolean) to service_role;
