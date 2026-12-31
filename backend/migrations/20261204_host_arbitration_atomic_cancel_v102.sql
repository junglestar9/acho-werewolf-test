-- Atomically cancel a pending host arbitration and append its audit log.
create or replace function public.ww_cancel_host_arbitration(
  p_room_id uuid,
  p_arbitration_id uuid,
  p_reason text default 'host_cancelled'
)
returns jsonb
language plpgsql
security definer
set search_path=public
as $function$
declare
  a public.ww_host_arbitrations%rowtype;
  r public.ww_rooms%rowtype;
begin
  select * into r from public.ww_rooms
   where id=p_room_id and deleted_at is null
   for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;

  select * into a from public.ww_host_arbitrations
   where id=p_arbitration_id and room_id=r.id
   for update;
  if not found then raise exception 'ARBITRATION_NOT_FOUND'; end if;

  if a.status='cancelled' then
    return jsonb_build_object('ok',true,'status','cancelled','existing',true);
  end if;
  if a.status<>'pending' then raise exception 'ARBITRATION_NOT_PENDING'; end if;

  update public.ww_host_arbitrations
     set status='cancelled',cancelled_at=now(),resolved_by='host'
   where id=a.id and status='pending';

  insert into public.ww_host_arbitration_logs(arbitration_id,room_id,action,details)
  values(a.id,r.id,'cancelled',jsonb_build_object(
    'reason',left(coalesce(nullif(btrim(p_reason),''),'host_cancelled'),500)
  ));

  return jsonb_build_object('ok',true,'status','cancelled','existing',false);
end
$function$;

revoke all on function public.ww_cancel_host_arbitration(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.ww_cancel_host_arbitration(uuid,uuid,text) to service_role;
