-- 035: add people to an expense outside groups.
--   1. search_users finds someone only by their whole email or @username. No partial names any more, so
--      nobody can browse who uses ChipIn or fish for emails.
--   2. Guests outside groups: the guest function can make a guest with no group (guest_of = who added them)
--      for an expense outside groups. A one-use link only that person can use (guest_links) lets the real
--      person take their place: claim_guest_link. The row moves are shared with claim_guest (take_over_guest).

-- 1.
create or replace function public.search_users(query text)
returns table(
  id uuid, name text, email text, username text,
  avatar_url text, default_currency text,
  interac_contact text, created_at timestamptz
)
language sql
security definer
set search_path = public
as $$
  select u.id, u.name,
         case when lower(u.email) = lower(trim(query)) then u.email
              else regexp_replace(u.email, '^(.)[^@]*@', '\1•••@') end,
         u.username, u.avatar_url, u.default_currency,
         case when lower(u.email) = lower(trim(query)) then u.interac_contact end,
         u.created_at
  from public.users u
  where auth.uid() is not null
    and u.id <> auth.uid()
    and not u.is_guest
    and u.email not like '%@deleted.invalid'
    and (lower(u.email) = lower(trim(query)) or lower(u.username) = lower(ltrim(trim(query), '@')))
  limit 1;
$$;
grant execute on function public.search_users(text) to authenticated;

-- 2.
alter table public.users add column if not exists guest_of uuid references public.users(id) on delete set null;

create table if not exists public.guest_links (
  id         uuid primary key default gen_random_uuid(),
  guest_id   uuid not null references public.users(id) on delete cascade,
  created_by uuid not null references public.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days'
);
alter table public.guest_links enable row level security;  -- no policies: only the functions below use it

-- Clients can't set who a guest belongs to either (033's identity pin).
create or replace function public.keep_user_identity()
returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then  -- iOS upserts its row at sign-in; the email is the login's
      new.is_guest := false;
      new.guest_of := null;
      new.email := coalesce(auth.jwt() ->> 'email', new.email);
    else
      new.is_guest := old.is_guest;
      new.guest_of := old.guest_of;
      new.email := old.email;
    end if;
  end if;
  return new;
end $$;

-- `me` takes the guest's place in everything, then the guest's login goes (and its links and memberships).
create or replace function public.take_over_guest(p_guest uuid, me uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform set_config('chipin.quiet', 'on', true);  -- moving rows tells nobody anything new
  -- Where we're both in one expense, our shares add up.
  update expense_splits mine set owed_amount = mine.owed_amount + g.owed_amount
    from expense_splits g where g.expense_id = mine.expense_id and g.user_id = p_guest and mine.user_id = me;
  delete from expense_splits g using expense_splits mine
   where g.expense_id = mine.expense_id and g.user_id = p_guest and mine.user_id = me;
  update expense_splits set user_id = me where user_id = p_guest;
  update expense_items set assigned_to = me where assigned_to = p_guest;
  update expenses set paid_by = me where paid_by = p_guest;
  update expenses set created_by = me where created_by = p_guest;
  update settlements set from_user_id = me where from_user_id = p_guest;
  update settlements set to_user_id = me where to_user_id = p_guest;
  delete from settlements where from_user_id = me and to_user_id = me;  -- payments between me and myself
  update comments set user_id = me where user_id = p_guest;
  update group_members set user_id = me
   where user_id = p_guest and group_id not in (select group_id from group_members where user_id = me);
  delete from auth.users where id = p_guest;
end $$;
revoke execute on function public.take_over_guest(uuid, uuid) from public, anon, authenticated;

-- claim_guest (034), with the row moves in take_over_guest.
create or replace function public.claim_guest(p_invite uuid, p_guest uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  gid uuid;
  who text;
begin
  if me is null then raise exception 'sign in required'; end if;
  select group_id into gid from group_invites where id = p_invite and guest_id = p_guest and expires_at > now();
  if gid is null then raise exception 'this link isn''t for that person, or it has expired'; end if;
  -- Only someone who came in through this link: not whoever made it, nor someone already in the group
  -- (any member can make a link, so otherwise any member could take over any guest).
  if not exists (select 1 from group_members m join group_invites i on i.id = p_invite
                  where m.group_id = gid and m.user_id = me and m.joined_at >= i.created_at and i.created_by <> me) then
    raise exception 'this link is for the person it was sent to: open it from their phone';
  end if;
  -- The login decides who is a guest (the guest function made it; nobody can sign up as one).
  if p_guest = me or not exists (
    select 1 from users u
      join group_members m on m.user_id = u.id and m.group_id = gid
      join auth.users a on a.id = u.id
     where u.id = p_guest and u.is_guest and a.email like 'guest-%@guest.invalid') then
    raise exception 'that person is not a guest in this group';
  end if;
  select name into who from users where id = p_guest;
  delete from group_invites where id = p_invite;  -- one use
  perform public.take_over_guest(p_guest, me);

  insert into notifications (user_id, type, reference_id, actor_id, body)
  select m.user_id, 'member_joined', gid, me, short_name(me) || ' joined as “' || coalesce(who, 'a guest') || '” and took over their expenses'
    from group_members m where m.group_id = gid and m.user_id <> me;
  return gid;
end $$;

-- "Send link" for a guest outside groups: only whoever added them.
create or replace function public.guest_link(p_guest uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare link uuid;
begin
  if not exists (select 1 from users where id = p_guest and is_guest and guest_of = auth.uid()) then
    raise exception 'you can only send a link for someone you added';
  end if;
  insert into guest_links (guest_id, created_by) values (p_guest, auth.uid()) returning id into link;
  return link;
end $$;
revoke execute on function public.guest_link(uuid) from public, anon;
grant execute on function public.guest_link(uuid) to authenticated;

-- What a link is for, before saying "that's me": the guest's name and who sent it.
create or replace function public.peek_guest_link(p_link uuid)
returns table(guest_name text, sender_name text) language sql stable security definer set search_path = public as $$
  select g.name, s.name from guest_links l join users g on g.id = l.guest_id join users s on s.id = l.created_by
   where l.id = p_link and l.expires_at > now() and auth.uid() is not null;
$$;
revoke execute on function public.peek_guest_link(uuid) from public, anon;
grant execute on function public.peek_guest_link(uuid) to authenticated;

create or replace function public.claim_guest_link(p_link uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  l guest_links;
  who text;
begin
  if me is null then raise exception 'sign in required'; end if;
  select * into l from guest_links where id = p_link and expires_at > now() for update;
  if l.id is null then raise exception 'this link has expired or was already used'; end if;
  if l.created_by = me or l.guest_id = me then
    raise exception 'this link is for the person it was sent to: open it from their phone';
  end if;
  if not exists (select 1 from users u join auth.users a on a.id = u.id
                  where u.id = l.guest_id and u.is_guest and u.guest_of = l.created_by and a.email like 'guest-%@guest.invalid') then
    raise exception 'that person is not a guest';
  end if;
  select name into who from users where id = l.guest_id;
  perform public.take_over_guest(l.guest_id, me);  -- the link goes with the guest

  insert into notifications (user_id, type, reference_id, actor_id, body)
  values (l.created_by, 'member_joined', null, me, short_name(me) || ' joined as “' || coalesce(who, 'a guest') || '” and took over their expenses');
end $$;
revoke execute on function public.claim_guest_link(uuid) from public, anon;
grant execute on function public.claim_guest_link(uuid) to authenticated;

-- Profiles (033): also the guests I added.
create or replace function public.knows_user(u uuid)
returns boolean language sql stable security definer set search_path = public as $$
  with seen as (   -- expenses I can see (same rule as their select policy)
    select e.id, e.paid_by from expenses e
     where e.paid_by = auth.uid()
        or exists (select 1 from expense_splits s where s.expense_id = e.id and s.user_id = auth.uid())
        or (e.group_id is not null and exists (select 1 from group_members m where m.group_id = e.group_id and m.user_id = auth.uid())))
  select u = auth.uid()
      or exists (select 1 from users g where g.id = u and g.guest_of = auth.uid())
      or exists (select 1 from group_members a join group_members b on b.group_id = a.group_id
                  where a.user_id = auth.uid() and b.user_id = u)
      or exists (select 1 from seen where seen.paid_by = u)
      or exists (select 1 from seen join expense_splits s on s.expense_id = seen.id where s.user_id = u)
      or exists (select 1 from seen join comments c on c.expense_id = seen.id where c.user_id = u)
      or exists (select 1 from settlements st where (st.from_user_id = auth.uid() and st.to_user_id = u)
                                                or (st.from_user_id = u and st.to_user_id = auth.uid()))
      or exists (select 1 from notifications n where n.user_id = auth.uid() and n.actor_id = u)
$$;
