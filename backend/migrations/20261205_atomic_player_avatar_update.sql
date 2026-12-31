create or replace function public.ww_update_player_avatar(
  p_room_id uuid,
  p_player_id uuid,
  p_expected_token_hash text,
  p_avatar text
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

  update public.ww_rooms
     set version=version+1, updated_at=now(),
         expires_at=case when status='waiting' then now()+interval '24 hours' else expires_at end
   where id=p_room_id;

  update public.ww_players
     set private_state=jsonb_set(coalesce(p.private_state,'{}'::jsonb),
                                 '{avatar}',coalesce(to_jsonb(p_avatar),'null'::jsonb),true),
         updated_at=now()
   where id=p_player_id and room_id=p_room_id;
  return true;
end;
$function$;

revoke all on function public.ww_update_player_avatar(uuid,uuid,text,text)
  from public,anon,authenticated;
grant execute on function public.ww_update_player_avatar(uuid,uuid,text,text)
  to service_role;
