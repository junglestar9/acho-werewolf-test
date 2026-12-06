-- Serialize template copy, status changes and application against template/ability edits.
create or replace function public.ww_set_awakening_template_active_atomic(
  p_room_id uuid,p_template_id uuid,p_expected_version integer,p_active boolean
) returns jsonb language plpgsql security definer set search_path=public as $$
declare r public.ww_rooms%rowtype; t public.ww_awakening_templates%rowtype;
begin
  select * into r from public.ww_rooms where id=p_room_id and deleted_at is null for update;
  if not found then raise exception 'room_not_found'; end if;
  select * into t from public.ww_awakening_templates where id=p_template_id and room_id=r.id for update;
  if not found then raise exception 'template_not_found'; end if;
  if p_expected_version is null or t.version<>p_expected_version then raise exception 'template_version_conflict'; end if;
  update public.ww_awakening_templates set is_active=p_active,version=version+1,updated_at=now()
    where id=t.id returning * into t;
  return to_jsonb(t);
end; $$;

create or replace function public.ww_duplicate_awakening_template_atomic(
  p_room_id uuid,p_room_code_snapshot text,p_source_template_id uuid,p_expected_version integer,p_name text
) returns jsonb language plpgsql security definer set search_path=public as $$
declare r public.ww_rooms%rowtype; src public.ww_awakening_templates%rowtype;
  cp public.ww_awakening_templates%rowtype; v_items jsonb;
begin
  select * into r from public.ww_rooms where id=p_room_id and deleted_at is null for update;
  if not found then raise exception 'room_not_found'; end if;
  select * into src from public.ww_awakening_templates where id=p_source_template_id and room_id=r.id for update;
  if not found then raise exception 'template_not_found'; end if;
  if p_expected_version is null or src.version<>p_expected_version then raise exception 'template_version_conflict'; end if;
  if p_name is null or char_length(trim(p_name)) not between 1 and 80 then raise exception 'template_name_required'; end if;
  insert into public.ww_awakening_templates(room_id,room_code_snapshot,name,description)
    values(r.id,p_room_code_snapshot,trim(p_name),src.description) returning * into cp;
  insert into public.ww_awakening_template_items(template_id,ability_id,position,config_overrides)
    select cp.id,ability_id,position,config_overrides from public.ww_awakening_template_items
    where template_id=src.id;
  select coalesce(jsonb_agg(jsonb_build_object('ability_id',i.ability_id,'position',i.position,'config_overrides',i.config_overrides)
    order by i.position,i.created_at),'[]'::jsonb) into v_items
    from public.ww_awakening_template_items i where i.template_id=cp.id;
  return jsonb_build_object('template',to_jsonb(cp),'items',v_items);
end; $$;

create or replace function public.ww_apply_awakening_template_atomic(
  p_room_id uuid,p_template_id uuid,p_expected_version integer,p_match_id uuid
) returns jsonb language plpgsql security definer set search_path=public as $$
declare r public.ww_rooms%rowtype; t public.ww_awakening_templates%rowtype;
  m public.ww_awakening_matches%rowtype; v_snapshot jsonb; v_count integer; v_active_count integer;
begin
  select * into r from public.ww_rooms where id=p_room_id and deleted_at is null for update;
  if not found then raise exception 'room_not_found'; end if;
  select * into t from public.ww_awakening_templates where id=p_template_id and room_id=r.id for update;
  if not found then raise exception 'template_not_found'; end if;
  if p_expected_version is null or t.version<>p_expected_version then raise exception 'template_version_conflict'; end if;
  if t.is_active is not true then raise exception 'template_inactive'; end if;
  select * into m from public.ww_awakening_matches where id=p_match_id and room_id=r.id for update;
  if not found or m.status<>'active' then raise exception 'active_match_not_found'; end if;
  if m.special_cards_in_match is not true then raise exception 'special_cards_disabled_for_match'; end if;
  select count(*),count(a.id) filter (where a.is_active is true)
    into v_count,v_active_count
    from public.ww_awakening_template_items i
    left join public.ww_awakening_abilities a on a.id=i.ability_id and a.room_id=r.id
    where i.template_id=t.id;
  if v_count<>v_active_count then raise exception 'template_contains_inactive_or_missing_ability'; end if;
  select jsonb_build_object(
    'format','acho-awakening-template-snapshot','version',1,
    'template',jsonb_build_object('id',t.id,'name',t.name,'description',t.description,'version',t.version),
    'appliedAt',now(),
    'items',coalesce(jsonb_agg(jsonb_build_object(
      'position',i.position,'ability',to_jsonb(a),'config_overrides',i.config_overrides
    ) order by i.position,i.created_at),'[]'::jsonb)
  ) into v_snapshot
  from public.ww_awakening_template_items i
  join public.ww_awakening_abilities a on a.id=i.ability_id and a.room_id=r.id
  where i.template_id=t.id;
  update public.ww_awakening_matches set applied_template_id=t.id,template_snapshot=v_snapshot
    where id=m.id and room_id=r.id and status='active';
  return jsonb_build_object('applied',true,'grantsCreated',0,'matchId',m.id,'snapshot',v_snapshot);
end; $$;

revoke all on function public.ww_set_awakening_template_active_atomic(uuid,uuid,integer,boolean) from public,anon,authenticated;
revoke all on function public.ww_duplicate_awakening_template_atomic(uuid,text,uuid,integer,text) from public,anon,authenticated;
revoke all on function public.ww_apply_awakening_template_atomic(uuid,uuid,integer,uuid) from public,anon,authenticated;
grant execute on function public.ww_set_awakening_template_active_atomic(uuid,uuid,integer,boolean) to service_role;
grant execute on function public.ww_duplicate_awakening_template_atomic(uuid,text,uuid,integer,text) to service_role;
grant execute on function public.ww_apply_awakening_template_atomic(uuid,uuid,integer,uuid) to service_role;
