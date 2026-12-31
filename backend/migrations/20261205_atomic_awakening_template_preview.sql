-- Consistent preview snapshot for awakening templates.
create or replace function public.ww_preview_awakening_template_atomic(
  p_room_id uuid,
  p_template_id uuid,
  p_expected_version integer
) returns jsonb
language plpgsql
security definer
set search_path=public
as $$
declare
  r public.ww_rooms%rowtype;
  t public.ww_awakening_templates%rowtype;
  v_items jsonb;
  v_count integer;
  v_found integer;
begin
  select * into r from public.ww_rooms where id=p_room_id and deleted_at is null for share;
  if not found then raise exception 'room_not_found'; end if;
  select * into t from public.ww_awakening_templates
    where id=p_template_id and room_id=p_room_id for share;
  if not found then raise exception 'template_not_found'; end if;
  if p_expected_version is not null and t.version<>p_expected_version then
    raise exception 'template_version_conflict';
  end if;
  perform a.id from public.ww_awakening_abilities a
    join public.ww_awakening_template_items i on i.ability_id=a.id
    where i.template_id=t.id and a.room_id=p_room_id for share of a;

  select count(*),count(a.id) into v_count,v_found
    from public.ww_awakening_template_items i
    left join public.ww_awakening_abilities a on a.id=i.ability_id and a.room_id=p_room_id
    where i.template_id=t.id;
  select coalesce(jsonb_agg(jsonb_build_object(
      'position',i.position,
      'ability',case when a.id is null then null else to_jsonb(a) end,
      'config_overrides',i.config_overrides,
      'available',coalesce(a.is_active,false)
    ) order by i.position,i.created_at),'[]'::jsonb)
    into v_items
    from public.ww_awakening_template_items i
    left join public.ww_awakening_abilities a on a.id=i.ability_id and a.room_id=p_room_id
    where i.template_id=t.id;
  return jsonb_build_object(
    'template',jsonb_build_object('id',t.id,'name',t.name,'description',t.description,'version',t.version,'is_active',t.is_active),
    'items',v_items,
    'readyToApply',t.is_active and v_count=v_found and not exists(
      select 1 from public.ww_awakening_template_items i
      left join public.ww_awakening_abilities a on a.id=i.ability_id and a.room_id=p_room_id
      where i.template_id=t.id and coalesce(a.is_active,false) is not true
    )
  );
end;
$$;
revoke all on function public.ww_preview_awakening_template_atomic(uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.ww_preview_awakening_template_atomic(uuid,uuid,integer) to service_role;
