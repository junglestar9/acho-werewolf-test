-- Atomic awakening template save: metadata and item set commit together.
create or replace function public.ww_save_awakening_template_atomic(
  p_room_id uuid,p_room_code_snapshot text,p_template_id uuid,p_expected_version integer,
  p_name text,p_description text,p_items jsonb
) returns jsonb language plpgsql security definer set search_path=public as $$
declare r public.ww_rooms%rowtype; t public.ww_awakening_templates%rowtype;
  v_items jsonb; v_count integer; v_valid_count integer;
begin
  select * into r from public.ww_rooms where id=p_room_id and deleted_at is null for update;
  if not found then raise exception 'room_not_found'; end if;
  if p_name is null or char_length(trim(p_name)) not between 1 and 80 then raise exception 'template_name_required'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' then raise exception 'invalid_template_items'; end if;
  select count(*),count(distinct x.ability_id) into v_count,v_valid_count
  from jsonb_to_recordset(p_items) as x(ability_id uuid,position integer,config_overrides jsonb);
  if v_count<>v_valid_count then raise exception 'duplicate_template_ability'; end if;
  if v_count>0 and exists (
    select 1 from jsonb_to_recordset(p_items) as x(ability_id uuid,position integer,config_overrides jsonb)
    left join public.ww_awakening_abilities a on a.id=x.ability_id and a.room_id=r.id where a.id is null
  ) then raise exception 'template_contains_foreign_or_missing_ability'; end if;
  if p_template_id is null then
    if p_expected_version is not null then raise exception 'invalid_template_version'; end if;
    insert into public.ww_awakening_templates(room_id,room_code_snapshot,name,description)
    values(r.id,p_room_code_snapshot,trim(p_name),coalesce(p_description,'')) returning * into t;
  else
    select * into t from public.ww_awakening_templates where id=p_template_id and room_id=r.id for update;
    if not found then raise exception 'template_not_found'; end if;
    if p_expected_version is null or t.version<>p_expected_version then raise exception 'template_version_conflict'; end if;
    update public.ww_awakening_templates set name=trim(p_name),description=coalesce(p_description,''),
      version=version+1,updated_at=now() where id=t.id returning * into t;
    delete from public.ww_awakening_template_items where template_id=t.id;
  end if;
  insert into public.ww_awakening_template_items(template_id,ability_id,position,config_overrides)
  select t.id,x.ability_id,coalesce(x.position,0),coalesce(x.config_overrides,'{}'::jsonb)
  from jsonb_to_recordset(p_items) as x(ability_id uuid,position integer,config_overrides jsonb);
  select coalesce(jsonb_agg(jsonb_build_object('ability_id',i.ability_id,'position',i.position,'config_overrides',i.config_overrides)
    order by i.position,i.created_at),'[]'::jsonb) into v_items
  from public.ww_awakening_template_items i where i.template_id=t.id;
  return jsonb_build_object('template',to_jsonb(t),'items',v_items,'created',(p_template_id is null));
end; $$;
revoke all on function public.ww_save_awakening_template_atomic(uuid,text,uuid,integer,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.ww_save_awakening_template_atomic(uuid,text,uuid,integer,text,text,jsonb) to service_role;
