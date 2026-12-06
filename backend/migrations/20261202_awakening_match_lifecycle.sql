-- Keep exactly one active awakening match per room.
-- Additive constraint; historical ended/cancelled matches remain untouched.
create unique index if not exists ww_awakening_matches_one_active_per_room_idx
  on public.ww_awakening_matches (room_id)
  where status = 'active' and room_id is not null;

create index if not exists ww_awakening_matches_room_number_idx
  on public.ww_awakening_matches (room_id, match_number desc);
