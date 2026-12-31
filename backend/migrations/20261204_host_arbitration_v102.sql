-- v102 host arbitration foundation
create table if not exists public.ww_host_arbitrations (
  id uuid primary key default gen_random_uuid(),
  event_number bigint generated always as identity unique,
  room_id uuid not null references public.ww_rooms(id) on delete cascade,
  event_key text not null,
  phase text not null,
  trigger_reason text not null check (trigger_reason in ('undefined_rule','rule_conflict','non_unique_result','uncovered_combination','missing_rule_data')),
  issue text not null,
  affected_scopes text[] not null default '{}',
  involved_player_ids uuid[] not null default '{}',
  event_snapshot jsonb not null default '{}'::jsonb,
  candidate_results jsonb not null default '[]'::jsonb check (jsonb_typeof(candidate_results) = 'array'),
  status text not null default 'pending' check (status in ('pending','cancelled','confirmed','applied','failed')),
  selected_candidate_id text,
  custom_result text,
  resolution_payload jsonb,
  resolution_scope text not null default 'single_event' check (resolution_scope in ('single_event','room_rule')),
  room_rule_condition jsonb,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz,
  applied_at timestamptz,
  cancelled_at timestamptz,
  resolved_by text,
  execution_error text
);
create unique index if not exists ww_host_arbitrations_one_pending_event
  on public.ww_host_arbitrations(room_id,event_key) where status='pending';
create index if not exists ww_host_arbitrations_room_recent
  on public.ww_host_arbitrations(room_id,created_at desc);
create index if not exists ww_host_arbitrations_room_pending
  on public.ww_host_arbitrations(room_id,status) where status='pending';

create table if not exists public.ww_host_arbitration_logs (
  id bigint generated always as identity primary key,
  arbitration_id uuid not null references public.ww_host_arbitrations(id) on delete cascade,
  room_id uuid not null references public.ww_rooms(id) on delete cascade,
  action text not null check (action in ('opened','cancelled','confirmed','applied','apply_failed')),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists ww_host_arbitration_logs_room_recent
  on public.ww_host_arbitration_logs(room_id,created_at desc);

create table if not exists public.ww_host_arbitration_rules (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.ww_rooms(id) on delete cascade,
  rule_key text not null,
  condition jsonb not null,
  outcome jsonb not null,
  created_from_arbitration_id uuid references public.ww_host_arbitrations(id) on delete set null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique(room_id,rule_key)
);
create index if not exists ww_host_arbitration_rules_room_active
  on public.ww_host_arbitration_rules(room_id,active);

alter table public.ww_host_arbitrations enable row level security;
alter table public.ww_host_arbitration_logs enable row level security;
alter table public.ww_host_arbitration_rules enable row level security;
revoke all on public.ww_host_arbitrations from anon, authenticated;
revoke all on public.ww_host_arbitration_logs from anon, authenticated;
revoke all on public.ww_host_arbitration_rules from anon, authenticated;
grant all on public.ww_host_arbitrations to service_role;
grant all on public.ww_host_arbitration_logs to service_role;
grant all on public.ww_host_arbitration_rules to service_role;
grant usage, select on all sequences in schema public to service_role;
