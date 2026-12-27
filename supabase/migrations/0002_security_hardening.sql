-- peerTalk — security hardening
-- Apply after 0001, then in the Supabase dashboard turn OFF
-- Realtime → Settings → "Allow public access". Without that, anyone holding the
-- anon key can still open a *public* channel and these policies are not checked.

-- ============================================================================
-- 1. Signaling: only room members may use the `room:<uuid>` channel
-- ============================================================================
create policy "room_channel_receive" on realtime.messages
  for select to authenticated using (
    extension in ('broadcast', 'presence')
    and exists (
      select 1 from public.room_members m
      where m.user_id = (select auth.uid())
        and 'room:' || m.room_id::text = (select realtime.topic())
    )
  );

create policy "room_channel_send" on realtime.messages
  for insert to authenticated with check (
    extension in ('broadcast', 'presence')
    and exists (
      select 1 from public.room_members m
      where m.user_id = (select auth.uid())
        and 'room:' || m.room_id::text = (select realtime.topic())
    )
  );

-- ============================================================================
-- 2. room_members: nobody can self-assign the owner role
-- ============================================================================
-- Owner rows are created by the on_room_created trigger, which bypasses RLS.
drop policy "room_members_insert_self" on room_members;

create policy "room_members_insert_self" on room_members
  for insert to authenticated with check (
    user_id = auth.uid()
    and role = 'member'
    and exists (
      select 1 from rooms
      where id = room_members.room_id
        and (not is_private or owner_id = auth.uid())
    )
  );

-- demote any owner rows forged before this migration
update room_members m
set role = 'member'
from rooms r
where r.id = m.room_id and m.role = 'owner' and m.user_id <> r.owner_id;

-- ============================================================================
-- 3. Updates: restrict which columns clients may change
-- ============================================================================
-- RLS picks rows, not columns; column grants stop a row being moved to another
-- room/call or having its authorship rewritten.
revoke update on messages, call_sessions, call_participants
  from anon, authenticated;

grant update (body, edited_at, deleted_at) on messages to authenticated;
grant update (ended_at) on call_sessions to authenticated;
grant update (left_at, duration_seconds) on call_participants to authenticated;
