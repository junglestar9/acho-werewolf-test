-- Cross-room reusable host arbitration rules.
-- Only successfully applied typed outcomes are stored by the host Edge Function.
create table if not exists public.ww_global_host_arbitration_rules (
  id uuid primary key default gen_random_uuid(),
  rule_key text not null unique,
  condition jsonb not null check (jsonb_typeof(condition)='object'),
  outcome jsonb not null check (jsonb_typeof(outcome)='object'),
  source_room_id uuid references public.ww_rooms(id) on delete set null,
  created_from_arbitration_id uuid references public.ww_host_arbitrations(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  active boolean not null default true,
  conflicted boolean not null default false
);
create index if not exists ww_global_host_arbitration_rules_active
  on public.ww_global_host_arbitration_rules(active,updated_at desc);
alter table public.ww_global_host_arbitration_rules enable row level security;
revoke all on public.ww_global_host_arbitration_rules from anon,authenticated;
grant all on public.ww_global_host_arbitration_rules to service_role;
