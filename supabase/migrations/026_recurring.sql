-- 026: repeating expenses, and money only changes through the RPCs.
--   1. run_recurring(): each day, every repeating expense whose next date has come is copied (row + shares).
--      The newest copy carries the repeat; the chain stops if someone in it has left the group.
--   2. set_expense_repeat(): turn repeating on/off for an expense you can edit.
--   3. Direct writes can't move money. The iOS edit screen updates expenses directly, so that stays,
--      but only the wording sticks; amounts, payer, group and repeat change only through RPCs (which run
--      as the table owner). Direct updates/deletes of shares and receipt items go: nothing uses them, and
--      they let anyone in a split set their own share to 0.

create or replace function public.next_due(d date, every text)
returns date language sql immutable as $$
  -- ponytail: month steps clamp (Jan 31 -> Feb 28 -> Mar 28); anchor to the first date if anyone minds
  select (d + case every when 'daily' then interval '1 day' when 'weekly' then interval '7 days'
                         when 'biweekly' then interval '14 days' when 'monthly' then interval '1 month'
                         when 'yearly' then interval '1 year' end)::date
$$;

create or replace function public.run_recurring()
returns int language plpgsql security definer set search_path = public as $$
declare
  e public.expenses;
  copy_id uuid;
  n int := 0;
begin
  loop
    exit when n >= 500;  -- ponytail: guard against a daily repeat backdated years; the rest go tomorrow
    select * into e from expenses
     where is_recurring and next_due(spent_on, recurrence_interval) <= current_date
     order by spent_on limit 1 for update skip locked;
    exit when not found;
    update expenses set is_recurring = false where id = e.id;
    continue when e.group_id is not null and exists (
      select 1 from (select user_id from expense_splits where expense_id = e.id union select e.paid_by) u(id)
       where not exists (select 1 from group_members m where m.group_id = e.group_id and m.user_id = u.id));
    insert into expenses (group_id, paid_by, created_by, title, total_amount, currency, cad_amount, category,
                          is_recurring, recurrence_interval, spent_on)
    values (e.group_id, e.paid_by, e.created_by, e.title, e.total_amount, e.currency, e.cad_amount, e.category,
            true, e.recurrence_interval, next_due(e.spent_on, e.recurrence_interval))
    returning id into copy_id;
    insert into expense_splits (expense_id, user_id, owed_amount, split_type)
    select copy_id, user_id, owed_amount, split_type from expense_splits where expense_id = e.id;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.run_recurring() from public, anon, authenticated;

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
  update expenses set is_recurring = every is not null, recurrence_interval = every where id = p_id;
end $$;
revoke execute on function public.set_expense_repeat(uuid, text) from public, anon;
grant execute on function public.set_expense_repeat(uuid, text) to authenticated;

-- Direct updates keep the money as the RPCs wrote it.
create or replace function public.keep_expense_money()
returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.total_amount := old.total_amount; new.cad_amount := old.cad_amount; new.currency := old.currency;
    new.paid_by := old.paid_by; new.group_id := old.group_id; new.created_by := old.created_by;
    new.is_recurring := old.is_recurring; new.recurrence_interval := old.recurrence_interval;
  end if;
  return new;
end $$;
drop trigger if exists keep_expense_money on public.expenses;
create trigger keep_expense_money before update on public.expenses
  for each row execute function public.keep_expense_money();

drop policy if exists expense_splits_update on public.expense_splits;
drop policy if exists expense_splits_delete on public.expense_splits;
drop policy if exists expense_items_update on public.expense_items;
drop policy if exists expense_items_delete on public.expense_items;

-- Daily at 08:10 UTC (just after midnight in Vancouver). Supabase only; skipped where pg_cron isn't available.
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('chipin-recurring', '10 8 * * *', 'select public.run_recurring()');
  end if;
end $$;
