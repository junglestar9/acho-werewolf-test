-- Track the pre-game setup window separately from an actually started game.
alter table public.ww_awakening_matches
 add column if not exists game_started boolean not null default false;
create index if not exists ww_awakening_matches_room_active_idx
 on public.ww_awakening_matches(room_id,status,game_started);