create table if not exists public.ww_global_avatars (
  id uuid primary key default gen_random_uuid(),
  storage_path text not null,
  public_url text not null unique,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.ww_global_avatars enable row level security;

-- Preserve existing room-level default avatars by importing them into the shared library.
insert into public.ww_global_avatars (storage_path, public_url, sort_order, created_at, updated_at)
select distinct on (public_url) storage_path, public_url, sort_order, created_at, updated_at
from public.ww_room_avatars
where public_url is not null and storage_path is not null
order by public_url, sort_order, created_at
on conflict (public_url) do nothing;

create index if not exists ww_global_avatars_sort_idx
  on public.ww_global_avatars (sort_order, created_at);
