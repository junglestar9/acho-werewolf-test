create or replace function public.ww_recover_player(
  p_room_id uuid,
  p_expected_version bigint,
  p_player_id uuid,
  p_expected_token_hash text,
  p_recovery_hash text,
  p_new_token_hash text
) returns bigint
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  r public.ww_rooms%rowtype;
  p public.ww_players%rowtype;
  v bigint;
begin
  if coalesce(length(p_expected_token_hash),0) <> 64
     or coalesce(length(p_recovery_hash),0) <> 64
     or coalesce(length(p_new_token_hash),0) <> 64 then
    raise exception 'PLAYER_RECOVERY_INVALID' using errcode='42501';
  end if;

  select * into r
    from public.ww_rooms
   where id=p_room_id and deleted_at is null
   for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;

  select * into p
    from public.ww_players
   where id=p_player_id and room_id=p_room_id
   for update;
  if not found then raise exception 'PLAYER_NOT_FOUND'; end if;

  if p.token_hash is distinct from p_expected_token_hash then
    raise exception 'PLAYER_CREDENTIAL_CHANGED' using errcode='40001';
  end if;
  if p.private_state->>'recoveryHash' is distinct from p_recovery_hash then
    raise exception 'PLAYER_RECOVERY_ALREADY_USED' using errcode='40001';
  end if;
  if coalesce(nullif(p.private_state->>'recoveryExpiresAt','')::timestamptz, '-infinity'::timestamptz) <= now() then
    raise exception 'PLAYER_RECOVERY_INVALID' using errcode='42501';
  end if;

  if r.version <> p_expected_version then
    raise exception 'ROOM_VERSION_CONFLICT' using errcode='40001';
  end if;

  update public.ww_rooms
     set version=version+1,updated_at=now()
   where id=p_room_id and version=p_expected_version
   returning version into v;
  if v is null then
    raise exception 'ROOM_VERSION_CONFLICT' using errcode='40001';
  end if;

  update public.ww_players
     set token_hash=p_new_token_hash,
         private_state=coalesce(p.private_state,'{}'::jsonb) - 'recoveryHash' - 'recoveryExpiresAt',
         is_online=true,
         updated_at=now()
   where id=p_player_id and room_id=p_room_id;

  return v;
end;
$function$;

revoke all on function public.ww_recover_player(uuid,bigint,uuid,text,text,text)
  from public,anon,authenticated;
grant execute on function public.ww_recover_player(uuid,bigint,uuid,text,text,text)
  to service_role;
