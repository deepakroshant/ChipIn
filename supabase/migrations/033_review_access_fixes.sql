-- 033: access fixes from the independent review of R3 (2026-12-08).
--   1. Guests: claiming one needs the link a member made for that guest ("Send link" on the guest), and uses
--      it up. Before, anyone holding any invite, or a member who left and rejoined to reset the 1-day rule,
--      could take over any guest's money. Everyone else in the group is told who took the guest's place.
--   2. Deleting an account also stops the repeating expenses it's in; they'd bill "Deleted user" forever.
--   3. A receipt photo can only be removed by someone who can delete the expense (it went first, then the
--      delete was refused, and the photo was gone for everyone).
--   4. Clients can't change a group's creator (it let a removed member add themselves back without an
--      invite), or their own email or guest flag (search by exact email could find an impostor).
--   5. Profiles (name, email, Interac contact) are readable only by people you share a group, an expense,
--      a payment or a notice with. Before, every signed-in account could read every profile.
--   6. short_name() only for the notice functions (it gave anyone a user's first name by id).

-- 1. Guests
alter table public.group_invites add column if not exists guest_id uuid references public.users(id) on delete cascade;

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
  if not exists (select 1 from group_members where group_id = gid and user_id = me) then
    raise exception 'join the group first';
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
  delete from group_invites where id = p_invite;  -- one use
  delete from auth.users where id = p_guest;      -- their profile, other memberships and notices go with it

  insert into notifications (user_id, type, reference_id, actor_id, body)
  select m.user_id, 'member_joined', gid, me, short_name(me) || ' joined as “' || coalesce(who, 'a guest') || '” and took over their expenses'
    from group_members m where m.group_id = gid and m.user_id <> me;
  return gid;
end $$;

-- 2. Account deletion (030) also stops the repeats I'm in.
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
  update expenses set is_recurring = false
   where is_recurring
     and (paid_by = me or exists (select 1 from expense_splits s where s.expense_id = expenses.id and s.user_id = me));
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

-- 3. Receipt photos: removed only by someone who can delete the expense (expenses_delete, 018).
do $$ begin
  if to_regclass('storage.buckets') is null then return; end if;
  drop policy if exists "receipts remove" on storage.objects;
  create policy "receipts remove" on storage.objects for delete to authenticated using (
    bucket_id = 'receipts' and exists (
      select 1 from public.expenses e where e.id::text = split_part(objects.name, '/', 1)
         and (e.paid_by = auth.uid() or (e.group_id is not null and public.is_group_member(e.group_id)))));
end $$;

-- 4. What clients can't change (the RPCs and functions run as the owner or service role, so they still can).
create or replace function public.keep_group_owner()
returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') then new.created_by := old.created_by; end if;
  return new;
end $$;
drop trigger if exists keep_group_owner on public.groups;
create trigger keep_group_owner before update on public.groups
  for each row execute function public.keep_group_owner();

create or replace function public.keep_user_identity()
returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then  -- iOS upserts its row at sign-in; the email is the login's
      new.is_guest := false;
      new.email := coalesce(auth.jwt() ->> 'email', new.email);
    else
      new.is_guest := old.is_guest;
      new.email := old.email;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists keep_user_identity on public.users;
create trigger keep_user_identity before insert or update on public.users
  for each row execute function public.keep_user_identity();

-- 5. Profiles: me, and anyone I share a group, an expense I can see, a payment or a notice with.
-- ponytail: one call per profile row read; fine at friend-group size, an index-backed view if it ever isn't.
create or replace function public.knows_user(u uuid)
returns boolean language sql stable security definer set search_path = public as $$
  with seen as (   -- expenses I can see (same rule as their select policy)
    select e.id, e.paid_by from expenses e
     where e.paid_by = auth.uid()
        or exists (select 1 from expense_splits s where s.expense_id = e.id and s.user_id = auth.uid())
        or (e.group_id is not null and exists (select 1 from group_members m where m.group_id = e.group_id and m.user_id = auth.uid())))
  select u = auth.uid()
      or exists (select 1 from group_members a join group_members b on b.group_id = a.group_id
                  where a.user_id = auth.uid() and b.user_id = u)
      or exists (select 1 from seen where seen.paid_by = u)
      or exists (select 1 from seen join expense_splits s on s.expense_id = seen.id where s.user_id = u)
      or exists (select 1 from seen join comments c on c.expense_id = seen.id where c.user_id = u)
      or exists (select 1 from settlements st where (st.from_user_id = auth.uid() and st.to_user_id = u)
                                                or (st.from_user_id = u and st.to_user_id = auth.uid()))
      or exists (select 1 from notifications n where n.user_id = auth.uid() and n.actor_id = u)
$$;
drop policy if exists "users_read" on public.users;
create policy "users_read" on public.users for select using (public.knows_user(id));

-- 6.
revoke execute on function public.short_name(uuid) from public, anon, authenticated;
