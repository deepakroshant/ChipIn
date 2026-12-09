-- 032: money fixes from the independent review of R3 (2026-12-08).
--   1. Repeats: only the latest copy can start repeating, and a repeating expense can't move back past its
--      next date. Either one made run_recurring copy it into dates that already had a copy (billed twice).
--      A new expense dated in the past can still repeat (create_expense): it has no copies yet.
--   2. An edit also tells the people it takes out (from the split, or a replaced payer). 025 only tells the
--      new list, so someone who lost a $300 credit heard nothing.
--   3. settle_up: paying everything you owe someone, when one of you is owed the other way somewhere, evens
--      out every place (each group, and outside groups), so groups show square too and can be deleted.
--      Amounts are whole cents (a fraction of a cent made a $0.00 payment).
--   4. Every expense's CAD value: a CAD expense's is its amount; any other currency needs one above 0.
--      create_expense let a CAD expense carry a different CAD value (scaling every share) or another currency 0.

-- 1. Repeats
create or replace function public.set_expense_repeat(p_id uuid, p_interval text)
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  e public.expenses;
  every text := nullif(p_interval, '');
begin
  if me is null then raise exception 'sign in required'; end if;
  select * into e from expenses where id = p_id;
  if e.id is null or not (e.paid_by = me or e.created_by = me or (e.group_id is not null and public.is_group_member(e.group_id))) then
    raise exception 'you cannot change this expense';
  end if;
  if every is not null and every not in ('weekly', 'biweekly', 'monthly', 'yearly') then
    raise exception 'repeat must be weekly, monthly or yearly';
  end if;
  -- Its next date has passed: it is an older copy (the newer ones exist), or a one-off from long ago.
  if every is not null and not e.is_recurring and public.next_due(e.spent_on, every) <= current_date then
    raise exception 'Only the latest one can repeat. Open the newest copy, or if this is the only one, set its date to the last time it was paid.';
  end if;
  update expenses set is_recurring = every is not null, recurrence_interval = every where id = p_id;
end $$;

-- Direct updates (the iOS edit screen) also keep a repeating expense's date.
create or replace function public.keep_expense_money()
returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.total_amount := old.total_amount; new.cad_amount := old.cad_amount; new.currency := old.currency;
    new.paid_by := old.paid_by; new.group_id := old.group_id; new.created_by := old.created_by;
    new.is_recurring := old.is_recurring; new.recurrence_interval := old.recurrence_interval;
    if old.is_recurring then new.spent_on := old.spent_on; end if;
  end if;
  return new;
end $$;

-- 1 + 2. update_expense (029) with the repeat date rule and a notice for whoever the edit takes out.
create or replace function public.update_expense(
  p_id uuid, p_title text, p_amount numeric, p_paid_by uuid, p_splits jsonb,
  p_category text default 'Other', p_split_type text default 'equal', p_spent_on date default null,
  p_currency text default 'CAD', p_cad_amount numeric default null)
returns public.expenses
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  old public.expenses;
  ids uuid[];
  split_total numeric;
  e public.expenses;
begin
  if me is null then raise exception 'sign in required'; end if;
  select * into old from expenses where id = p_id for update;
  if not found then raise exception 'expense not found'; end if;
  if not (old.paid_by = me or old.created_by = me or (old.group_id is not null and public.is_group_member(old.group_id))) then
    raise exception 'you cannot edit this expense';
  end if;
  if old.is_recurring and p_spent_on is not null and p_spent_on <> old.spent_on
     and public.next_due(p_spent_on, old.recurrence_interval) <= current_date then
    raise exception 'This one repeats, so its date can''t go back that far. Turn repeat off first.';
  end if;

  -- same checks as create_expense
  if coalesce(trim(p_title), '') = '' then raise exception 'title required'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'amount must be positive'; end if;
  if p_currency is null or p_currency !~ '^[A-Z]{3}$' then raise exception 'currency must be a code like USD'; end if;
  if p_currency <> 'CAD' and (p_cad_amount is null or p_cad_amount <= 0) then
    raise exception 'CAD amount required for % expenses', p_currency;
  end if;
  if jsonb_typeof(p_splits) <> 'array' or jsonb_array_length(p_splits) = 0 then
    raise exception 'at least one person must be in the split';
  end if;
  select array_agg((x->>'user_id')::uuid), sum((x->>'amount')::numeric) into ids, split_total
    from jsonb_array_elements(p_splits) x;
  if exists (select 1 from jsonb_array_elements(p_splits) x where (x->>'amount')::numeric < 0) then
    raise exception 'split amounts cannot be negative';
  end if;
  if cardinality(ids) <> (select count(distinct u) from unnest(ids) u) then
    raise exception 'the same person is in the split twice';
  end if;
  if abs(split_total - p_amount) > 0.01 * cardinality(ids) then
    raise exception 'shares add up to %, but the total is %', split_total, p_amount;
  end if;
  if old.group_id is not null then
    if exists (
      select 1 from unnest(ids || p_paid_by) u
       where not exists (select 1 from group_members gm where gm.group_id = old.group_id and gm.user_id = u)
    ) then
      raise exception 'everyone in a group expense must be in the group';
    end if;
  elsif not (me = p_paid_by or me = any(ids)) then
    raise exception 'you must be the payer or in the split';
  end if;

  -- Whoever this edit takes out hears it too. Outside a group they can't open it any more, so the notice
  -- points at the person who edited it instead (reference_id null).
  insert into notifications (user_id, type, reference_id, actor_id, body)
  select x.u, 'expense_edited', case when old.group_id is not null then p_id end, me,
         short_name(me) || ' edited “' || old.title || '” · you''re not in it any more'
    from (select user_id from expense_splits where expense_id = p_id union select old.paid_by) x(u)
   where x.u <> all(ids || p_paid_by) and x.u <> me;

  delete from expense_items where expense_id = p_id;
  delete from expense_splits where expense_id = p_id;
  update expenses set
    title = trim(p_title), total_amount = p_amount, currency = p_currency,
    cad_amount = case when p_currency = 'CAD' then p_amount else p_cad_amount end,
    paid_by = p_paid_by, category = coalesce(nullif(p_category, ''), 'Other'),
    spent_on = coalesce(p_spent_on, old.spent_on), updated_at = now()
  where id = p_id returning * into e;
  insert into expense_splits (expense_id, user_id, owed_amount, split_type)
  select p_id, (x->>'user_id')::uuid, (x->>'amount')::numeric, p_split_type from jsonb_array_elements(p_splits) x;
  return e;
end $$;

-- 3. Payments
-- What a owes b in each place they share money (a group, or outside groups = null), in CAD, to the cent.
create or replace function public.pair_nets(a uuid, b uuid)
returns table(group_id uuid, amt numeric) language sql stable set search_path = public as $$
  select f.gid, round(sum(f.amt), 2)
    from (
      select e.group_id, sp.owed_amount * e.cad_amount / e.total_amount
        from expense_splits sp join expenses e on e.id = sp.expense_id
       where e.paid_by = b and sp.user_id = a
      union all
      select e.group_id, -sp.owed_amount * e.cad_amount / e.total_amount
        from expense_splits sp join expenses e on e.id = sp.expense_id
       where e.paid_by = a and sp.user_id = b
      union all
      select st.group_id, -st.amount from settlements st where st.from_user_id = a and st.to_user_id = b
      union all
      select st.group_id, st.amount from settlements st where st.from_user_id = b and st.to_user_id = a
    ) f(gid, amt)
   group by f.gid
  having round(sum(f.amt), 2) <> 0
$$;
revoke execute on function public.pair_nets(uuid, uuid) from public, anon, authenticated;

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
  owes numeric;
begin
  if me is null then raise exception 'sign in required'; end if;
  if me is distinct from p_from and me is distinct from p_to then
    raise exception 'you can only record payments you sent or received';
  end if;
  if p_from = p_to then raise exception 'cannot pay yourself'; end if;
  p_amount := round(p_amount, 2);
  if p_amount is null or p_amount <= 0 then raise exception 'amount must be positive'; end if;
  if p_group_id is not null and not public.is_group_member(p_group_id) then
    raise exception 'not a member of this group';
  end if;

  select coalesce(sum(n.amt), 0) into owes from public.pair_nets(p_from, p_to) n;
  if p_group_id is null and owes > 0 and p_amount >= owes - 0.01
     and exists (select 1 from public.pair_nets(p_from, p_to) n where n.amt < 0) then
    -- All of it, while one of them is owed the other way somewhere: a payment per place, each the other
    -- way where needed, so every place ends square. Only the cash that moved is announced, once.
    perform set_config('chipin.quiet', 'on', true);
    with nets as (select * from public.pair_nets(p_from, p_to)),
    parts as (
      select n.group_id, n.amt + case when n.group_id is null then p_amount - owes else 0 end as amt from nets n
      union all
      select null::uuid, p_amount - owes where not exists (select 1 from nets n where n.group_id is null)
    ),
    ins as (
      insert into settlements (from_user_id, to_user_id, amount, group_id, method)
      select case when parts.amt > 0 then p_from else p_to end, case when parts.amt > 0 then p_to else p_from end,
             abs(parts.amt), parts.group_id, p_method
        from parts where abs(parts.amt) >= 0.01
      returning *
    )
    select * into s from ins where ins.from_user_id = p_from order by ins.amount desc limit 1;
    perform set_config('chipin.quiet', 'off', true);
    insert into notifications (user_id, type, reference_id, actor_id, body)
    values (case when p_from = me then p_to else p_from end, 'payment', null, me,
            short_name(me) || case when p_from = me then ' recorded paying you ' || money_text(p_amount)
                                   else ' marked your ' || money_text(p_amount) || ' payment as received' end);
  else
    -- One INSERT for the whole payment, so per-statement triggers see it as one payment.
    with owed as (   -- what p_from owes p_to in each group they are both still in (CAD)
      select n.group_id, n.amt from public.pair_nets(p_from, p_to) n
       where p_group_id is null and n.group_id is not null and n.amt > 0
         and exists (select 1 from group_members m where m.group_id = n.group_id and m.user_id = p_from)
         and exists (select 1 from group_members m where m.group_id = n.group_id and m.user_id = p_to)
    ),
    alloc as (       -- largest debt first; each group gets at most what is owed there
      select o.group_id, least(o.amt, greatest(p_amount - coalesce(sum(o.amt) over (
               order by o.amt desc, o.group_id rows between unbounded preceding and 1 preceding), 0), 0)) as amt
        from owed o
    ),
    parts as (
      select a.group_id, a.amt from alloc a where a.amt > 0
      union all
      select p_group_id, p_amount - coalesce((select sum(a.amt) from alloc a), 0)
       where p_amount - coalesce((select sum(a.amt) from alloc a), 0) > 0
    ),
    ins as (
      insert into settlements (from_user_id, to_user_id, amount, group_id, method)
      select p_from, p_to, parts.amt, parts.group_id, p_method from parts
      returning *
    )
    select * into s from ins order by ins.amount desc limit 1;
  end if;

  -- Fully square now? Tick these two people's shares with each other (display only).
  if not exists (select 1 from public.balances_for(p_from) b where b.user_id = p_to) then
    update expense_splits sp set is_settled = true
      from expenses ex
     where ex.id = sp.expense_id and not sp.is_settled
       and ((ex.paid_by = p_to and sp.user_id = p_from) or (ex.paid_by = p_from and sp.user_id = p_to));
  end if;

  return s;
end $$;

-- 4. CAD values, on every path (create_expense, update_expense, run_recurring, direct inserts).
--    Live check before this: no existing row breaks the rule.
create or replace function public.check_expense_cad()
returns trigger language plpgsql as $$
begin
  if new.currency = 'CAD' then
    new.cad_amount := new.total_amount;
  elsif new.cad_amount is null or new.cad_amount <= 0 then
    raise exception 'CAD amount required for % expenses', new.currency;
  end if;
  return new;
end $$;
drop trigger if exists check_expense_cad on public.expenses;
create trigger check_expense_cad before insert or update on public.expenses
  for each row execute function public.check_expense_cad();
