-- 030: delete my account, and guests.
--   1. prepare_account_deletion(): once I'm square with everyone, I leave my groups (the ones only I am in
--      go), my profile is wiped and my alerts, templates and notices go. The delete-account function then
--      soft-deletes the login: auth.users keeps the row, so old expenses and payments still point somewhere
--      and show as "Deleted user".
--   2. Guests: people without the app yet. The guest function makes them a login nobody can use
--      (guest-<uuid>@guest.invalid, no password) and adds them to a group. Whoever they really are joins by
--      invite and claims them (claim_guest): the guest's expenses, shares and payments become theirs.
--   3. search_users skips guests and deleted accounts.

alter table public.users add column if not exists is_guest boolean not null default false;

create or replace function public.prepare_account_deletion()
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  owed_in text;
  gid uuid;
begin
  if me is null then raise exception 'sign in required'; end if;
  if exists (select 1 from public.balances_for(me)) then
    raise exception 'settle up first: you still owe or are owed money';
  end if;
  -- Square overall can still mean "owe in one group, owed in another": the groups would show it forever.
  select g.name into owed_in
    from group_members m join groups g on g.id = m.group_id
    cross join lateral public.group_balances(m.group_id) b
   where m.user_id = me and b.user_id = me and b.net <> 0 limit 1;
  if owed_in is not null then raise exception 'settle up in “%” first', owed_in; end if;

  perform set_config('chipin.quiet', 'on', true);  -- no notices for what goes with me
  -- Groups only I am in go with me, unless someone who left still owes in them (then they stay, empty).
  for gid in select m.group_id from group_members m
              where m.user_id = me
                and not exists (select 1 from group_members o where o.group_id = m.group_id and o.user_id <> me)
                and not exists (select 1 from public.group_balances(m.group_id) b where b.net <> 0)
  loop
    delete from settlements where group_id = gid;  -- no cascade on this FK
    delete from groups where id = gid;             -- cascades to expenses, members, invites
  end loop;
  delete from group_members where user_id = me;

  update users set name = 'Deleted user', username = null, interac_contact = null, avatar_url = null,
                   email = me::text || '@deleted.invalid'
   where id = me;
  delete from push_subscriptions where user_id = me;
  delete from expense_templates where user_id = me;
  delete from notifications where user_id = me;
end $$;
revoke execute on function public.prepare_account_deletion() from public, anon;
grant execute on function public.prepare_account_deletion() to authenticated;

-- "I'm Sam": right after joining a group by invite, take over a guest of that group.
create or replace function public.claim_guest(p_invite uuid, p_guest uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  gid uuid;
begin
  if me is null then raise exception 'sign in required'; end if;
  select group_id into gid from group_invites where id = p_invite and expires_at > now();
  if gid is null then raise exception 'this invite link is invalid or has expired'; end if;
  -- Only someone who just came in by invite: a long-time member can't take over a guest people owe.
  if not exists (select 1 from group_members where group_id = gid and user_id = me and joined_at > now() - interval '1 day') then
    raise exception 'only someone who just joined can claim a guest';
  end if;
  -- The login decides who is a guest (the guest function made it; nobody can sign up as one).
  if p_guest = me or not exists (
    select 1 from users u
      join group_members m on m.user_id = u.id and m.group_id = gid
      join auth.users a on a.id = u.id
     where u.id = p_guest and u.is_guest and a.email like 'guest-%@guest.invalid') then
    raise exception 'that person is not a guest in this group';
  end if;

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
  delete from auth.users where id = p_guest;  -- their profile, other memberships and notices go with it
  return gid;
end $$;
revoke execute on function public.claim_guest(uuid, uuid) from public, anon;
grant execute on function public.claim_guest(uuid, uuid) to authenticated;

-- search_users (021) without guests (they're added by name, in their group) or deleted accounts.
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
    and length(trim(query)) >= 2
    and (
      lower(u.name) like '%' || lower(trim(query)) || '%'
      or lower(coalesce(u.username, '')) like '%' || lower(trim(query)) || '%'
      or lower(u.email) = lower(trim(query))
    )
  order by case when lower(u.name) like lower(trim(query)) || '%' then 0 else 1 end, u.name
  limit 8;
$$;
grant execute on function public.search_users(text) to authenticated;
