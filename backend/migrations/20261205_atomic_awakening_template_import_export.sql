-- Atomic import/export for awakening template packages (v1).
-- Import either creates all abilities + template + items, or creates nothing.
-- Export holds a room-level share lock so template lifecycle RPCs cannot interleave.

create or replace function public.ww_import_awakening_template_atomic(
  p_room_id uuid,
  p_room_code_snapshot text,
  p_name text,
  p_description text,
  p_abilities jsonb,
  p_items jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.ww_rooms%rowtype;
  t public.ww_awakening_templates%rowtype;
  a jsonb;
  i jsonb;
  source_id text;
  new_id uuid;
  id_map jsonb := '{}'::jsonb;
  ability_count integer := 0;
  item_count integer := 0;
  pos integer := 0;
  saved_items jsonb := '[]'::jsonb;
begin
  select * into r from public.ww_rooms where id=p_room_id and deleted_at is null for update;
  if not found then raise exception 'room_not_found'; end if;
  if p_abilities is null or jsonb_typeof(p_abilities)<>'array'
     or jsonb_array_length(p_abilities)>50
     or p_items is null or jsonb_typeof(p_items)<>'array'
     or jsonb_array_length(p_items)>50 then
    raise exception 'invalid_import_package';
  end if;
  if coalesce(length(trim(p_name)),0)=0 or length(p_name)>80 or length(coalesce(p_description,''))>1000 then
    raise exception 'invalid_template_name_or_description';
  end if;

  for a in select value from jsonb_array_elements(p_abilities) loop
    ability_count := ability_count+1;
    if jsonb_typeof(a)<>'object' or coalesce(a->>'id','')='' then raise exception 'invalid_import_ability_ids'; end if;
    source_id := a->>'id';
    if id_map ? source_id then raise exception 'invalid_import_ability_ids'; end if;
    if coalesce(length(trim(a->>'name')),0)=0 or length(a->>'name')>80
      or a->>'category' not in ('information','attack','defense','support','control','special')
      or coalesce(a->>'execution_mode','player') not in ('automatic','player','host','passive')
      or coalesce(a->>'stacking_policy','host_decides') not in ('host_decides','stack','replace','strongest','reject')
      or coalesce(a->>'default_visibility','private') not in ('private','public_event')
      or jsonb_typeof(coalesce(a->'effect_config','{}'::jsonb))<>'object'
      or jsonb_typeof(coalesce(a->'allowed_roles','[]'::jsonb))<>'array'
      or jsonb_typeof(coalesce(a->'allowed_factions','[]'::jsonb))<>'array' then
      raise exception 'invalid_import_ability';
    end if;
    if exists(select 1 from jsonb_array_elements_text(coalesce(a->'allowed_roles','[]'::jsonb)) as e(v)
      where v not in ('villager','wolf','witch','hunter','seer')) then
      raise exception 'invalid_import_ability';
    end if;
    if a ? 'uses_per_grant' and a->'uses_per_grant'<>'null'::jsonb
      and ((a->>'uses_per_grant') !~ '^[0-9]+$' or (a->>'uses_per_grant')::integer not between 1 and 99) then
      raise exception 'invalid_import_ability';
    end if;

    insert into public.ww_awakening_abilities(
      room_id,room_code_snapshot,name,category,description,allowed_roles,allowed_factions,
      uses_per_grant,execution_mode,effect_type,effect_config,allow_duplicate,
      stacking_policy,default_visibility,is_active
    ) values (
      p_room_id,p_room_code_snapshot,trim(a->>'name'),a->>'category',
      coalesce(a->>'description',''),
      array(select distinct v from jsonb_array_elements_text(coalesce(a->'allowed_roles','[]'::jsonb)) as e(v)),
      array(select distinct left(v,40) from jsonb_array_elements_text(coalesce(a->'allowed_factions','[]'::jsonb)) as e(v)),
      case when not (a ? 'uses_per_grant') or a->'uses_per_grant'='null'::jsonb then null else (a->>'uses_per_grant')::integer end,
      coalesce(a->>'execution_mode','player'),coalesce(nullif(a->>'effect_type',''),'custom'),
      coalesce(a->'effect_config','{}'::jsonb),coalesce((a->>'allow_duplicate')::boolean,true),
      coalesce(a->>'stacking_policy','host_decides'),coalesce(a->>'default_visibility','private'),
      coalesce((a->>'is_active')::boolean,true)
    ) returning id into new_id;
    id_map := id_map || jsonb_build_object(source_id,new_id);
  end loop;

  for i in select value from jsonb_array_elements(p_items) loop
    item_count := item_count+1;
    source_id := coalesce(i->>'ability_id','');
    if jsonb_typeof(i)<>'object' or not (id_map ? source_id)
      or jsonb_typeof(coalesce(i->'config_overrides','{}'::jsonb))<>'object' then
      raise exception 'invalid_import_template_items';
    end if;
  end loop;

  insert into public.ww_awakening_templates(room_id,room_code_snapshot,name,description)
  values(p_room_id,p_room_code_snapshot,trim(p_name),coalesce(p_description,''))
  returning * into t;

  for i in select value from jsonb_array_elements(p_items) loop
    pos := case when coalesce(i->>'position','') ~ '^-?[0-9]+(template_id,ability_id,position,config_overrides)
    values(t.id,(id_map->>(i->>'ability_id'))::uuid,pos,coalesce(i->'config_overrides','{}'::jsonb));
    pos := pos+1;
  end loop;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.position,x.created_at),'[]'::jsonb)
    into saved_items from public.ww_awakening_template_items x where x.template_id=t.id;
  return jsonb_build_object('template',to_jsonb(t),'items',saved_items,'abilityCount',ability_count);
end;
$$;

create or replace function public.ww_export_awakening_template_atomic(
  p_room_id uuid,
  p_template_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.ww_rooms%rowtype;
  t public.ww_awakening_templates%rowtype;
  abilities jsonb;
  items jsonb;
begin
  select * into r from public.ww_rooms where id=p_room_id and deleted_at is null for share;
  if not found then raise exception 'room_not_found'; end if;
  select * into t from public.ww_awakening_templates
    where id=p_template_id and room_id=p_room_id for share;
  if not found then raise exception 'template_not_found'; end if;

  perform a.id from public.ww_awakening_abilities a
    join public.ww_awakening_template_items ti on ti.ability_id=a.id
    where ti.template_id=t.id and a.room_id=p_room_id for share of a;

  select coalesce(jsonb_agg(to_jsonb(a) order by a.created_at,a.id),'[]'::jsonb)
    into abilities
    from public.ww_awakening_abilities a
    join public.ww_awakening_template_items ti on ti.ability_id=a.id
    where ti.template_id=t.id and a.room_id=p_room_id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'ability_id',ti.ability_id,'position',ti.position,'config_overrides',ti.config_overrides
    ) order by ti.position,ti.created_at),'[]'::jsonb)
    into items from public.ww_awakening_template_items ti where ti.template_id=t.id;

  return jsonb_build_object(
    'template',jsonb_build_object('name',t.name,'description',t.description,'version',t.version),
    'abilities',abilities,'items',items
  );
end;
$$;

revoke all on function public.ww_import_awakening_template_atomic(uuid,text,text,text,jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.ww_export_awakening_template_atomic(uuid,uuid) from public,anon,authenticated;
grant execute on function public.ww_import_awakening_template_atomic(uuid,text,text,text,jsonb,jsonb) to service_role;
grant execute on function public.ww_export_awakening_template_atomic(uuid,uuid) to service_role;
 then (i->>'position')::integer else pos end;
    insert into public.ww_awakening_template_items(template_id,ability_id,position,config_overrides)
    values(t.id,(id_map->>(i->>'ability_id'))::uuid,pos,coalesce(i->'config_overrides','{}'::jsonb));
  end loop;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.position,x.created_at),'[]'::jsonb)
    into saved_items from public.ww_awakening_template_items x where x.template_id=t.id;
  return jsonb_build_object('template',to_jsonb(t),'items',saved_items,'abilityCount',ability_count);
end;
$$;

create or replace function public.ww_export_awakening_template_atomic(
  p_room_id uuid,
  p_template_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.ww_rooms%rowtype;
  t public.ww_awakening_templates%rowtype;
  abilities jsonb;
  items jsonb;
begin
  select * into r from public.ww_rooms where id=p_room_id and deleted_at is null for share;
  if not found then raise exception 'room_not_found'; end if;
  select * into t from public.ww_awakening_templates
    where id=p_template_id and room_id=p_room_id for share;
  if not found then raise exception 'template_not_found'; end if;

  perform a.id from public.ww_awakening_abilities a
    join public.ww_awakening_template_items ti on ti.ability_id=a.id
    where ti.template_id=t.id and a.room_id=p_room_id for share of a;

  select coalesce(jsonb_agg(to_jsonb(a) order by a.created_at,a.id),'[]'::jsonb)
    into abilities
    from public.ww_awakening_abilities a
    join public.ww_awakening_template_items ti on ti.ability_id=a.id
    where ti.template_id=t.id and a.room_id=p_room_id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'ability_id',ti.ability_id,'position',ti.position,'config_overrides',ti.config_overrides
    ) order by ti.position,ti.created_at),'[]'::jsonb)
    into items from public.ww_awakening_template_items ti where ti.template_id=t.id;

  return jsonb_build_object(
    'template',jsonb_build_object('name',t.name,'description',t.description,'version',t.version),
    'abilities',abilities,'items',items
  );
end;
$$;

revoke all on function public.ww_import_awakening_template_atomic(uuid,text,text,text,jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.ww_export_awakening_template_atomic(uuid,uuid) from public,anon,authenticated;
grant execute on function public.ww_import_awakening_template_atomic(uuid,text,text,text,jsonb,jsonb) to service_role;
grant execute on function public.ww_export_awakening_template_atomic(uuid,uuid) to service_role;
