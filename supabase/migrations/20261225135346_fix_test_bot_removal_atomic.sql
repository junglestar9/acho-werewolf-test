create or replace function public.ww_kick_and_compact_players(p_room_id uuid, p_player_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_room_status text;
  v_player public.ww_players%rowtype;
begin
  -- Serialize room mutations and re-check eligibility against current database state.
  select status into v_room_status
    from public.ww_rooms
   where id = p_room_id
   for update;
  if not found then
    raise exception 'ROOM_NOT_FOUND';
  end if;
  if v_room_status <> 'waiting' then
    raise exception 'BOTS_ONLY_BEFORE_GAME';
  end if;

  select * into v_player
    from public.ww_players
   where id = p_player_id and room_id = p_room_id
   for update;
  if not found then
    raise exception 'PLAYER_NOT_FOUND';
  end if;
  if coalesce(v_player.private_state->>'isTestBot', 'false') <> 'true' then
    raise exception 'TEST_BOT_NOT_FOUND';
  end if;

  -- One transaction: delete, compact, scrub persisted JSON state, and increment once.
  perform * from public.ww_remove_player_from_room(p_room_id, p_player_id);

  -- Write the audit event after stale events are scrubbed, still in this transaction.
  insert into public.ww_events(room_id, audience, event_type, payload)
  values (
    p_room_id,
    'host',
    'test_bot_removed',
    jsonb_build_object(
      'seat', v_player.seat,
      'name', v_player.display_name,
      'playersRenumbered', true
    )
  );
end;
$function$;
