-- 024: payments land in the right group, payments can be undone, groups can be deleted safely.
--   1. settle_up: a payment recorded outside a group (Home, a person's page) is spread over the
--      groups where the payer owes the receiver, largest debt first; anything left stays outside groups.
--      Before this, such a payment never counted in any group, so the group kept saying "you owe".
--   2. delete_settlement: the payer or receiver can remove a payment recorded by mistake.
--   3. delete_group: any member, once everyone in the group is square.
--   4. RLS: settlements are read-only to the two people (writes go through the RPCs above);
--      groups can be created and renamed directly (the iOS app does), but not deleted.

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

  -- One INSERT for the whole payment, so per-statement triggers see it as one payment.
  with owed as (   -- what p_from owes p_to in each group they are both still in (CAD)
    select f.group_id, round(sum(f.amt), 2) as amt
      from (
        select e.group_id, sp.owed_amount * e.cad_amount / e.total_amount
          from expense_splits sp join expenses e on e.id = sp.expense_id
         where e.group_id is not null and e.paid_by = p_to and sp.user_id = p_from
        union all
        select e.group_id, -sp.owed_amount * e.cad_amount / e.total_amount
          from expense_splits sp join expenses e on e.id = sp.expense_id
         where e.group_id is not null and e.paid_by = p_from and sp.user_id = p_to
        union all
        select st.group_id, -st.amount from settlements st
         where st.group_id is not null and st.from_user_id = p_from and st.to_user_id = p_to
        union all
        select st.group_id, st.amount from settlements st
         where st.group_id is not null and st.from_user_id = p_to and st.to_user_id = p_from
      ) f(group_id, amt)
     where p_group_id is null
       and exists (select 1 from group_members m where m.group_id = f.group_id and m.user_id = p_from)
       and exists (select 1 from group_members m where m.group_id = f.group_id and m.user_id = p_to)
     group by f.group_id
    having round(sum(f.amt), 2) > 0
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

  -- Fully square now? Tick these two people's shares with each other (display only).
  if not exists (select 1 from public.balances_for(p_from) b where b.user_id = p_to) then
    update expense_splits sp set is_settled = true
      from expenses ex
     where ex.id = sp.expense_id and not sp.is_settled
       and ((ex.paid_by = p_to and sp.user_id = p_from) or (ex.paid_by = p_from and sp.user_id = p_to));
  end if;

  return s;
end $$;

create or replace function public.delete_settlement(p_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  s public.settlements;
  square boolean;
begin
  if me is null then raise exception 'sign in required'; end if;
  select * into s from settlements where id = p_id;
  if s.id is null or me not in (s.from_user_id, s.to_user_id) then
    raise exception 'not your payment';
  end if;
  delete from settlements where id = p_id;
  -- Their shares with each other show as settled exactly when the pair is square (display only).
  square := not exists (select 1 from public.balances_for(s.from_user_id) b where b.user_id = s.to_user_id);
  update expense_splits sp set is_settled = square
    from expenses ex
   where ex.id = sp.expense_id and sp.is_settled <> square
     and ((ex.paid_by = s.to_user_id and sp.user_id = s.from_user_id)
       or (ex.paid_by = s.from_user_id and sp.user_id = s.to_user_id));
end $$;

create or replace function public.delete_group(p_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  if not public.is_group_member(p_id) then raise exception 'not a member of this group'; end if;
  if exists (select 1 from public.group_balances(p_id) b where b.net <> 0) then
    raise exception 'settle up first: someone in this group still owes money';
  end if;
  delete from settlements where group_id = p_id;   -- no cascade on this FK
  delete from groups where id = p_id;              -- cascades to expenses, members, invites
end $$;

revoke execute on function public.delete_settlement(uuid) from public, anon;
revoke execute on function public.delete_group(uuid) from public, anon;
grant execute on function public.delete_settlement(uuid) to authenticated;
grant execute on function public.delete_group(uuid) to authenticated;

-- Settlements: the two people can read; all writes go through settle_up / delete_settlement.
drop policy if exists settlements_access on public.settlements;
drop policy if exists settlements_select on public.settlements;
create policy settlements_select on public.settlements
  for select using (from_user_id = auth.uid() or to_user_id = auth.uid());

-- Groups: read if you made it or are in it; create in your own name; members rename; no direct delete.
drop policy if exists groups_access on public.groups;
drop policy if exists groups_select on public.groups;
drop policy if exists groups_insert on public.groups;
drop policy if exists groups_update on public.groups;
create policy groups_select on public.groups
  for select using (created_by = auth.uid() or public.is_group_member(id));
create policy groups_insert on public.groups
  for insert with check (created_by = auth.uid());
create policy groups_update on public.groups
  for update using (public.is_group_member(id)) with check (public.is_group_member(id));
