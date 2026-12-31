create or replace function public.ww_issue_player_recovery_code(
  p_room_id uuid,
  p_player_id uuid,
  p_expected_token_hash text,
  p_recovery_hash text,
  p_recovery_expires_at timestamptz
) returns boolean
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  r public.ww_rooms%rowtype;
  p public.ww_players%rowtype;
begin
  select * into r from public.ww_rooms
   where id=p_room_id and deleted_at is null
   for update;
  if not found then return false; end if;

  select * into p from public.ww_players
   where id=p_player_id and room_id=p_room_id
   for update;
  if not found then return false; end if;

  if p.token_hash is distinct from p_expected_token_hash then
    raise exception 'PLAYER_CREDENTIAL_CHANGED' using errcode='40001';
  end if;

  update public.ww_players
     set private_state=coalesce(p.private_state,'{}'::jsonb)
          || jsonb_build_object('recoveryHash',p_recovery_hash,
                                'recoveryExpiresAt',p_recovery_expires_at),
         updated_at=now()
   where id=p.id and room_id=p_room_id;
  return true;
end;
$function$;

revoke all on function public.ww_issue_player_recovery_code(uuid,uuid,text,text,timestamptz)
  from public,anon,authenticated;
grant execute on function public.ww_issue_player_recovery_code(uuid,uuid,text,text,timestamptz)
  to service_role;
