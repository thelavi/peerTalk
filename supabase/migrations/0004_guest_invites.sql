-- peerTalk — invite links and guest (anonymous) users
-- Apply after 0003. Then in the Supabase dashboard enable
-- Authentication → Sign In / Providers → "Allow anonymous sign-ins".
--
-- A guest is a real auth user whose JWT carries is_anonymous = true. They get
-- the `authenticated` role, so everything a guest must NOT do needs a
-- *restrictive* policy (ANDed with the permissive ones from earlier files).

-- ============================================================================
-- 1. Signup trigger: guests have no email to derive a username from
-- ============================================================================
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  hex text := replace(new.id::text, '-', '');
begin
  insert into profiles (id, username, display_name)
  values (
    new.id,
    coalesce(
      new.raw_user_meta_data->>'username',
      split_part(new.email, '@', 1),
      'guest-' || right(hex, 26) -- 32 chars, the column's limit
    ),
    left(coalesce(
      nullif(trim(new.raw_user_meta_data->>'display_name'), ''),
      split_part(new.email, '@', 1),
      'Guest ' || right(hex, 4)
    ), 64)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

-- ============================================================================
-- 2. Helpers
-- ============================================================================
create or replace function public.is_guest()
returns boolean
language sql
stable
as $$
  select coalesce((auth.jwt()->>'is_anonymous')::boolean, false);
$$;

create or replace function public.shares_room(_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from room_members mine
    join room_members theirs using (room_id)
    where mine.user_id = auth.uid() and theirs.user_id = _user_id
  );
$$;

-- ============================================================================
-- 3. Invites and visit records
-- ============================================================================
create table room_invites (
  token      uuid primary key default gen_random_uuid(),
  room_id    uuid not null references rooms(id) on delete cascade,
  created_by uuid not null references profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours'
);
create index room_invites_creator_idx on room_invites(created_by);

alter table room_invites enable row level security;

create policy "room_invites_insert_member" on room_invites
  for insert to authenticated with check (
    created_by = auth.uid()
    and not public.is_guest()
    and public.is_room_member(room_id)
  );

create policy "room_invites_select_creator" on room_invites
  for select to authenticated using (created_by = auth.uid());

-- clients may not choose the token or stretch the expiry
revoke insert, update on room_invites from anon, authenticated;
grant insert (room_id, created_by) on room_invites to authenticated;

-- Personal data. No policies and no grants: readable from the dashboard only.
create table guest_visits (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  room_id    uuid not null references rooms(id) on delete cascade,
  ip         text,
  user_agent text,
  created_at timestamptz not null default now()
);
alter table guest_visits enable row level security;
revoke all on guest_visits from anon, authenticated;

-- The only way in through a link: checks the token, then adds membership.
create or replace function public.redeem_invite(_token uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  target uuid;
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

  insert into room_members (room_id, user_id, role)
  values (target, auth.uid(), 'member')
  on conflict do nothing;

  if public.is_guest() then
    -- keep visit records for 30 days
    delete from guest_visits where created_at < now() - interval '30 days';
    insert into guest_visits (user_id, room_id, ip, user_agent)
    values (
      auth.uid(),
      target,
      split_part(headers->>'x-forwarded-for', ',', 1),
      headers->>'user-agent'
    );
  end if;

  return target;
end;
$$;

revoke execute on function public.redeem_invite(uuid) from public, anon;
grant execute on function public.redeem_invite(uuid) to authenticated;

-- ============================================================================
-- 4. Guest restrictions
-- ============================================================================
-- only rooms they were invited to
create policy "guest_rooms_select" on rooms
  as restrictive for select to authenticated
  using (not public.is_guest() or public.is_room_member(id));

create policy "guest_rooms_insert" on rooms
  as restrictive for insert to authenticated
  with check (not public.is_guest());

create policy "guest_rooms_update" on rooms
  as restrictive for update to authenticated
  using (not public.is_guest());

-- no self-adding to public rooms; redeem_invite bypasses RLS
create policy "guest_room_members_insert" on room_members
  as restrictive for insert to authenticated
  with check (not public.is_guest());

-- only the profiles of people they share a room with
create policy "guest_profiles_select" on profiles
  as restrictive for select to authenticated
  using (not public.is_guest() or id = auth.uid() or public.shares_room(id));
