-- 029: edit an expense in any currency. update_expense (022) saved every edit as CAD, so editing a
-- 100 USD expense made it 100 CAD. Now the edit keeps (or changes) the currency and, like
-- create_expense, a non-CAD amount needs its CAD value (the app fills in today's rate; you can change it).
-- Shares stay in the expense's currency; balances use owed × cad_amount / total_amount, as before.

drop function if exists public.update_expense(uuid, text, numeric, uuid, jsonb, text, text, date);
create function public.update_expense(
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

revoke execute on function public.update_expense(uuid, text, numeric, uuid, jsonb, text, text, date, text, numeric) from public, anon;
grant execute on function public.update_expense(uuid, text, numeric, uuid, jsonb, text, text, date, text, numeric) to authenticated;
