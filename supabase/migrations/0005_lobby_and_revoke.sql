-- peerTalk — guest lobby, removing guests, revoking invite links
-- Apply after 0004.

-- ============================================================================
-- 1. Join requests: guests wait here until a member admits them
-- ============================================================================
create table join_requests (
  room_id      uuid not null references rooms(id) on delete cascade,
  user_id      uuid not null references profiles(id) on delete cascade,
  display_name text not null,
  status       text not null default 'pending'
               check (status in ('pending', 'admitted', 'denied', 'removed')),
  created_at   timestamptz not null default now(),
  primary key (room_id, user_id)
);
alter table join_requests enable row level security;

create policy "join_requests_select" on join_requests
  for select to authenticated using (
    user_id = auth.uid()
    or (not public.is_guest() and public.is_room_member(room_id))
  );

-- written only by the functions below
revoke insert, update, delete on join_requests from anon, authenticated;

-- ============================================================================
-- 2. Invite link: members join directly, guests land in the lobby
-- ============================================================================
create or replace function public.redeem_invite(_token uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  target uuid;
  previous text;
  headers json := nullif(current_setting('request.headers', true), '')::json;
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;

  select room_id into target
  from room_invites
  where token = _token and expires_at > now();

  if target is null then
    raise exception 'invite is invalid or has expired';
  end if;

  if not public.is_guest() then
    insert into room_members (room_id, user_id, role)
    values (target, auth.uid(), 'member')
    on conflict do nothing;
    return target;
  end if;

  select status into previous
  from join_requests
  where room_id = target and user_id = auth.uid();

  if previous in ('denied', 'removed') then
    raise exception 'the host did not let you in';
  end if;

  -- keep visit records for 30 days
  delete from guest_visits where created_at < now() - interval '30 days';
  insert into guest_visits (user_id, room_id, ip, user_agent)
  values (
    auth.uid(),
    target,
    split_part(headers->>'x-forwarded-for', ',', 1),
    headers->>'user-agent'
  );

  if not public.is_room_member(target) then
    insert into join_requests (room_id, user_id, display_name)
    select target, id, display_name from profiles where id = auth.uid()
    on conflict do nothing;
  end if;

  return target;
end;
$$;

-- ============================================================================
-- 3. Host actions (any signed-in member of the room)
-- ============================================================================
create or replace function public.answer_join_request(
  _room_id uuid, _user_id uuid, _admit boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or public.is_guest()
     or not public.is_room_member(_room_id) then
    raise exception 'not allowed';
  end if;

  update join_requests
  set status = case when _admit then 'admitted' else 'denied' end
  where room_id = _room_id and user_id = _user_id and status = 'pending';

  if found and _admit then
    insert into room_members (room_id, user_id, role)
    values (_room_id, _user_id, 'member')
    on conflict do nothing;
  end if;
end;
$$;

create or replace function public.remove_guest(_room_id uuid, _user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or public.is_guest()
     or not public.is_room_member(_room_id) then
    raise exception 'not allowed';
  end if;

  -- only guests can be removed this way
  if not exists (
    select 1 from auth.users where id = _user_id and is_anonymous
  ) then
    raise exception 'only guests can be removed';
  end if;

  delete from room_members
  where room_id = _room_id and user_id = _user_id and role = 'member';

  insert into join_requests (room_id, user_id, display_name, status)
  select _room_id, id, display_name, 'removed' from profiles where id = _user_id
  on conflict (room_id, user_id) do update set status = 'removed';
end;
$$;

revoke execute on function public.answer_join_request(uuid, uuid, boolean) from public, anon;
grant execute on function public.answer_join_request(uuid, uuid, boolean) to authenticated;
revoke execute on function public.remove_guest(uuid, uuid) from public, anon;
grant execute on function public.remove_guest(uuid, uuid) to authenticated;

-- ============================================================================
-- 4. Revoking invite links
-- ============================================================================
create policy "room_invites_select_member" on room_invites
  for select to authenticated using (
    not public.is_guest() and public.is_room_member(room_id)
  );

create policy "room_invites_delete_member" on room_invites
  for delete to authenticated using (
    not public.is_guest() and public.is_room_member(room_id)
  );
