-- 020: money logic moves into the database (shared by iOS + the PWA).
--
-- Fixes:
--  * settle-up marked EVERY unsettled split of the payer as settled (any person, any amount)
--  * balances ignored the settlements table
--  * 018/019 let any signed-in user insert expenses/splits for anyone
--    (fake debts; attach yourself to a private expense to read it)
--  * expense + splits + items were 3 separate inserts (half-saved expenses on failure)
--  * the app offers 'yearly' recurrence but the check constraint rejected it
--
-- Ledger model: balance = sum(shares, converted to CAD) - sum(settlements).
-- expense_splits.is_settled is now display-only (ticked when a pair is fully square).
--
-- Known limit (same as Splitwise): you can still create an expense saying a person owes you,
-- as long as you are part of it. R1's friends/guest model is where to tighten this.

-- 1. No direct inserts: only create_expense (SECURITY DEFINER, so it bypasses RLS) may write.
drop policy if exists "expenses_insert"       on public.expenses;
drop policy if exists "expense_splits_insert" on public.expense_splits;
drop policy if exists "expense_items_insert"  on public.expense_items;

-- 2. Allow yearly recurrence.
alter table public.expenses drop constraint if exists expenses_recurrence_interval_check;
alter table public.expenses add constraint expenses_recurrence_interval_check
  check (recurrence_interval in ('daily', 'weekly', 'biweekly', 'monthly', 'yearly'));

-- 3. Balances for one user: + means that person owes p_user (CAD). Internal only.
create or replace function public.balances_for(p_user uuid)
returns table (user_id uuid, net numeric)
language sql stable security definer set search_path = public as $$
  select l.other, round(sum(l.amt), 2)
  from (
    select s.user_id, s.owed_amount * e.cad_amount / e.total_amount
      from expense_splits s join expenses e on e.id = s.expense_id
     where e.paid_by = p_user and s.user_id <> p_user
    union all
    select e.paid_by, -s.owed_amount * e.cad_amount / e.total_amount
      from expense_splits s join expenses e on e.id = s.expense_id
     where s.user_id = p_user and e.paid_by <> p_user
    union all
    select st.to_user_id, st.amount from settlements st
     where st.from_user_id = p_user and st.to_user_id <> p_user
    union all
    select st.from_user_id, -st.amount from settlements st
     where st.to_user_id = p_user and st.from_user_id <> p_user
  ) l(other, amt)
  group by l.other
  having round(sum(l.amt), 2) <> 0;
$$;
revoke execute on function public.balances_for(uuid) from public, anon, authenticated;

-- 4. My balances with everyone.
create or replace function public.get_balances()
returns table (user_id uuid, net numeric)
language sql stable security definer set search_path = public as $$
  select * from public.balances_for(auth.uid());
$$;

-- 5. Group balances: + means the member is owed money within this group.
create or replace function public.group_balances(p_group uuid)
returns table (user_id uuid, net numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_group_member(p_group) then
    raise exception 'not a member of this group';
  end if;
  return query
  select l.member, round(sum(l.amt), 2)
  from (
    select e.paid_by, s.owed_amount * e.cad_amount / e.total_amount
      from expense_splits s join expenses e on e.id = s.expense_id
     where e.group_id = p_group and s.user_id <> e.paid_by
    union all
    select s.user_id, -s.owed_amount * e.cad_amount / e.total_amount
      from expense_splits s join expenses e on e.id = s.expense_id
     where e.group_id = p_group and s.user_id <> e.paid_by
    union all
    select st.from_user_id, st.amount from settlements st where st.group_id = p_group
    union all
    select st.to_user_id, -st.amount from settlements st where st.group_id = p_group
  ) l(member, amt)
  group by l.member;
end $$;

-- 6. Create an expense with its splits (+ receipt items) in one transaction.
--    p_splits: [{"user_id": uuid, "amount": number}]  (amounts in p_currency)
--    p_items:  [{"name", "price", "tax_portion", "assigned_to"}]
create or replace function public.create_expense(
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
  p_recurrence_interval text default null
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
                        category, is_recurring, recurrence_interval)
  values (p_group_id, p_paid_by, me, trim(p_title), p_amount, p_currency,
          coalesce(p_cad_amount, p_amount), p_category, p_is_recurring,
          case when p_is_recurring then p_recurrence_interval end)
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

-- 7. Record a payment. Only the sender or receiver may record it.
create or replace function public.settle_up(
  p_from uuid,
  p_to uuid,
  p_amount numeric,
  p_group_id uuid default null,
  p_method text default 'interac'
)
returns public.settlements
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  s public.settlements;
begin
  if me is null then raise exception 'sign in required'; end if;
  if me is distinct from p_from and me is distinct from p_to then
    raise exception 'you can only record payments you sent or received';
  end if;
  if p_from = p_to then raise exception 'cannot pay yourself'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'amount must be positive'; end if;
  if p_group_id is not null and not public.is_group_member(p_group_id) then
    raise exception 'not a member of this group';
  end if;

  insert into settlements (from_user_id, to_user_id, amount, group_id, method)
  values (p_from, p_to, p_amount, p_group_id, p_method)
  returning * into s;

  -- Fully square now? Tick these two people's shares with each other (display only).
  if not exists (select 1 from public.balances_for(p_from) b where b.user_id = p_to) then
    update expense_splits sp set is_settled = true
      from expenses ex
     where ex.id = sp.expense_id and not sp.is_settled
       and ((ex.paid_by = p_to and sp.user_id = p_from) or (ex.paid_by = p_from and sp.user_id = p_to));
  end if;

  return s;
end $$;
