-- 021: expense date + safe group joining.
--
-- * expenses.spent_on: when it happened (backdate last Friday's dinner); create_expense takes p_spent_on.
-- * group_members allowed ANY signed-in user to insert themselves into ANY group by id, and every
--   signed-in user could list all invites. Now: members add people, a creator adds themselves to a
--   new group, everyone else joins through join_group(invite_id).

-- 1. Expense date
alter table public.expenses add column if not exists spent_on date;
update public.expenses set spent_on = created_at::date where spent_on is null;
alter table public.expenses alter column spent_on set default current_date;
alter table public.expenses alter column spent_on set not null;

drop function if exists public.create_expense(text, numeric, uuid, jsonb, uuid, text, numeric, text, text, jsonb, boolean, text);
create function public.create_expense(
  p_title text,
  p_amount numeric,
  p_paid_by uuid,
  p_splits jsonb,
  p_group_id uuid default null,
  p_currency text default 'CAD',
  p_cad_amount numeric default null,
  p_category text default 'Other',
  p_split_type text default 'equal',
  p_items jsonb default '[]'::jsonb,
  p_is_recurring boolean default false,
  p_recurrence_interval text default null,
  p_spent_on date default null
)
returns public.expenses
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  ids uuid[];
  split_total numeric;
  e public.expenses;
begin
  if me is null then raise exception 'sign in required'; end if;
  if coalesce(trim(p_title), '') = '' then raise exception 'title required'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'amount must be positive'; end if;
  if jsonb_typeof(p_splits) <> 'array' or jsonb_array_length(p_splits) = 0 then
    raise exception 'at least one person must be in the split';
  end if;

  select array_agg((x->>'user_id')::uuid), sum((x->>'amount')::numeric)
    into ids, split_total
    from jsonb_array_elements(p_splits) x;

  if exists (select 1 from jsonb_array_elements(p_splits) x where (x->>'amount')::numeric < 0) then
    raise exception 'split amounts cannot be negative';
  end if;
  if cardinality(ids) <> (select count(distinct u) from unnest(ids) u) then
    raise exception 'the same person is in the split twice';
  end if;
  -- each share may be rounded by up to a cent
  if abs(split_total - p_amount) > 0.01 * cardinality(ids) then
    raise exception 'shares add up to %, but the total is %', split_total, p_amount;
  end if;
  if not (me = p_paid_by or me = any(ids)) then
    raise exception 'you must be the payer or in the split';
  end if;
  if p_group_id is not null then
    if not public.is_group_member(p_group_id) then raise exception 'not a member of this group'; end if;
    if exists (
      select 1 from unnest(ids || p_paid_by) u
       where not exists (select 1 from group_members gm where gm.group_id = p_group_id and gm.user_id = u)
    ) then
      raise exception 'everyone in a group expense must be in the group';
    end if;
  end if;
  if p_currency <> 'CAD' and p_cad_amount is null then
    raise exception 'CAD amount required for % expenses', p_currency;
  end if;
  if exists (
    select 1 from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) i
     where not ((i->>'assigned_to')::uuid = any(ids))
  ) then
    raise exception 'receipt items must belong to people in the split';
  end if;

  insert into expenses (group_id, paid_by, created_by, title, total_amount, currency, cad_amount,
                        category, is_recurring, recurrence_interval, spent_on)
  values (p_group_id, p_paid_by, me, trim(p_title), p_amount, p_currency,
          coalesce(p_cad_amount, p_amount), p_category, p_is_recurring,
          case when p_is_recurring then p_recurrence_interval end, coalesce(p_spent_on, current_date))
  returning * into e;

  insert into expense_splits (expense_id, user_id, owed_amount, split_type)
  select e.id, (x->>'user_id')::uuid, (x->>'amount')::numeric, p_split_type
    from jsonb_array_elements(p_splits) x;

  insert into expense_items (expense_id, name, price, tax_portion, assigned_to)
  select e.id, i->>'name', (i->>'price')::numeric, coalesce((i->>'tax_portion')::numeric, 0),
         (i->>'assigned_to')::uuid
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) i;

  return e;
end $$;

-- 2. Group membership
create or replace function public.group_created_by(gid uuid)
returns uuid language sql security definer stable set search_path = public as $$
  select created_by from public.groups where id = gid;
$$;

drop policy if exists "group_members_access" on public.group_members;
drop policy if exists "group_members_select" on public.group_members;
drop policy if exists "group_members_insert" on public.group_members;
drop policy if exists "group_members_delete" on public.group_members;

create policy "group_members_select" on public.group_members
  for select using (user_id = auth.uid() or is_group_member(group_id));

create policy "group_members_insert" on public.group_members
  for insert with check (
    is_group_member(group_id)                                              -- members add people
    or (user_id = auth.uid() and group_created_by(group_id) = auth.uid())  -- creator joins new group
  );

create policy "group_members_delete" on public.group_members
  for delete using (user_id = auth.uid() or is_group_member(group_id));

-- 3. Invites: only members can see them; joining goes through join_group
drop policy if exists "anyone authenticated can read invites" on public.group_invites;
drop policy if exists "group members can read invites" on public.group_invites;
create policy "group members can read invites" on public.group_invites
  for select using (is_group_member(group_id));

create or replace function public.join_group(p_invite uuid)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  gid uuid;
begin
  if me is null then raise exception 'sign in required'; end if;
  select group_id into gid from group_invites where id = p_invite and expires_at > now();
  if gid is null then raise exception 'this invite link is invalid or has expired'; end if;
  insert into group_members (group_id, user_id, role) values (gid, me, 'member')
  on conflict do nothing;
  return gid;
end $$;

-- 4. search_users matched PARTIAL emails and returned full addresses (anyone could harvest emails).
--    Now: email search needs the exact address; name/username matches show a masked email.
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
