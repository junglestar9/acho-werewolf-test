-- Optimistic concurrency for awakening ability definitions and activation state.
alter table public.ww_awakening_abilities
  add column if not exists version integer not null default 1 check (version > 0);

create or replace function public.ww_save_awakening_ability_atomic(
  p_room_id uuid,p_room_code_snapshot text,p_ability_id uuid,p_expected_version integer,p_ability jsonb
) returns jsonb language plpgsql security definer set search_path=public as $$
declare r public.ww_rooms%rowtype; a public.ww_awakening_abilities%rowtype;
begin
  select * into r from public.ww_rooms where id=p_room_id and deleted_at is null for update;
  if not found then raise exception 'room_not_found'; end if;
  if p_ability is null or jsonb_typeof(p_ability)<>'object' then raise exception 'invalid_ability'; end if;
  if p_ability_id is null then
    if p_expected_version is not null then raise exception 'invalid_ability_version'; end if;
    insert into public.ww_awakening_abilities(
      room_id,room_code_snapshot,name,category,description,allowed_roles,allowed_factions,
      uses_per_grant,execution_mode,effect_type,effect_config,allow_duplicate,stacking_policy,
      default_visibility,is_active
    ) values (
      r.id,p_room_code_snapshot,p_ability->>'name',p_ability->>'category',
      coalesce(p_ability->>'description',''),
      coalesce(array(select jsonb_array_elements_text(coalesce(p_ability->'allowed_roles','[]'::jsonb))),'{}'::text[]),
      coalesce(array(select jsonb_array_elements_text(coalesce(p_ability->'allowed_factions','[]'::jsonb))),'{}'::text[]),
      nullif(p_ability->>'uses_per_grant','')::integer,
      coalesce(p_ability->>'execution_mode','player'),coalesce(p_ability->>'effect_type','custom'),
      coalesce(p_ability->'effect_config','{}'::jsonb),coalesce((p_ability->>'allow_duplicate')::boolean,true),
      coalesce(p_ability->>'stacking_policy','host_decides'),
      coalesce(p_ability->>'default_visibility','private'),coalesce((p_ability->>'is_active')::boolean,true)
    ) returning * into a;
  else
    select * into a from public.ww_awakening_abilities
      where id=p_ability_id and room_id=r.id for update;
    if not found then raise exception 'ability_not_found'; end if;
    if p_expected_version is null or a.version<>p_expected_version then raise exception 'ability_version_conflict'; end if;
    update public.ww_awakening_abilities set
      name=p_ability->>'name',category=p_ability->>'category',
      description=coalesce(p_ability->>'description',''),
      allowed_roles=coalesce(array(select jsonb_array_elements_text(coalesce(p_ability->'allowed_roles','[]'::jsonb))),'{}'::text[]),
      allowed_factions=coalesce(array(select jsonb_array_elements_text(coalesce(p_ability->'allowed_factions','[]'::jsonb))),'{}'::text[]),
      uses_per_grant=nullif(p_ability->>'uses_per_grant','')::integer,
      execution_mode=coalesce(p_ability->>'execution_mode','player'),
      effect_type=coalesce(p_ability->>'effect_type','custom'),
      effect_config=coalesce(p_ability->'effect_config','{}'::jsonb),
      allow_duplicate=coalesce((p_ability->>'allow_duplicate')::boolean,true),
      stacking_policy=coalesce(p_ability->>'stacking_policy','host_decides'),
      default_visibility=coalesce(p_ability->>'default_visibility','private'),
      is_active=coalesce((p_ability->>'is_active')::boolean,true),
      version=version+1,updated_at=now()
    where id=a.id returning * into a;
  end if;
  return to_jsonb(a);
end; $$;

create or replace function public.ww_set_awakening_ability_active_atomic(
  p_room_id uuid,p_ability_id uuid,p_expected_version integer,p_active boolean
) returns jsonb language plpgsql security definer set search_path=public as $$
declare r public.ww_rooms%rowtype; a public.ww_awakening_abilities%rowtype;
begin
  select * into r from public.ww_rooms where id=p_room_id and deleted_at is null for update;
  if not found then raise exception 'room_not_found'; end if;
  select * into a from public.ww_awakening_abilities
    where id=p_ability_id and room_id=r.id for update;
  if not found then raise exception 'ability_not_found'; end if;
  if p_expected_version is null or a.version<>p_expected_version then raise exception 'ability_version_conflict'; end if;
  update public.ww_awakening_abilities set is_active=p_active,version=version+1,updated_at=now()
    where id=a.id returning * into a;
  return to_jsonb(a);
end; $$;

revoke all on function public.ww_save_awakening_ability_atomic(uuid,text,uuid,integer,jsonb) from public,anon,authenticated;
revoke all on function public.ww_set_awakening_ability_active_atomic(uuid,uuid,integer,boolean) from public,anon,authenticated;
grant execute on function public.ww_save_awakening_ability_atomic(uuid,text,uuid,integer,jsonb) to service_role;
grant execute on function public.ww_set_awakening_ability_active_atomic(uuid,uuid,integer,boolean) to service_role;
