-- peerTalk — let room members rename a room
-- Apply after 0002, BEFORE deploying the client that subscribes to room updates.

-- Members may update their room; the column grant below limits that to `name`,
-- so ownership, slug and privacy cannot be changed by clients.
create policy "rooms_update_member" on rooms
  for update to authenticated
  using (public.is_room_member(id))
  with check (public.is_room_member(id));

revoke update on rooms from anon, authenticated;
grant update (name) on rooms to authenticated;

-- so people already in the call see the new name
alter publication supabase_realtime add table rooms;
