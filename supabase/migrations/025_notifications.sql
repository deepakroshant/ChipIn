-- 025: in-app notifications, written by the database, so web, iOS and scheduled changes all count.
-- One row per person told; never to the person who acted. The app reads them (RLS: own rows only),
-- refreshes when one arrives (Supabase Realtime) and the push function (027) sends them to phones.

alter table public.notifications
  add column if not exists actor_id uuid references public.users(id) on delete set null,
  add column if not exists body text;
create index if not exists notifications_user_recent on public.notifications (user_id, created_at desc);

-- Read, mark read and clear your own; nobody inserts directly (only the triggers below).
drop policy if exists notifications_own on public.notifications;
drop policy if exists notifications_select on public.notifications;
drop policy if exists notifications_update on public.notifications;
drop policy if exists notifications_delete on public.notifications;
create policy notifications_select on public.notifications for select using (user_id = auth.uid());
create policy notifications_update on public.notifications for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy notifications_delete on public.notifications for delete using (user_id = auth.uid());

-- "Anshul": first name, else @username, else the email before the @ (same idea as displayName in the app).
create or replace function public.short_name(p uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((
    select coalesce(
      case when lower(trim(name)) in ('', 'user', 'guest', 'apple user') then null else split_part(trim(name), ' ', 1) end,
      username, split_part(email, '@', 1))
      from users where id = p), 'Someone')
$$;

create or replace function public.money_text(n numeric)
returns text language sql immutable as $$ select '$' || to_char(round(n, 2), 'FM999,999,990.00') $$;

-- Expense added or edited: everyone in it plus the payer. Per statement, so an edit (splits swapped
-- in one insert) is one notice per person. created_at = now() only inside the creating transaction.
create or replace function public.notify_expense_saved()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  with r as (
    select n.expense_id, n.user_id from new_splits n
    union
    select n.expense_id, e.paid_by from new_splits n join expenses e on e.id = n.expense_id
  )
  insert into notifications (user_id, type, reference_id, actor_id, body)
  select r.user_id, t.kind, e.id, t.actor,
         short_name(t.actor) || case when t.kind = 'expense_added' then ' added “' else ' edited “' end || e.title || '” · ' ||
         case when r.user_id = e.paid_by then 'you paid ' || money_text(e.cad_amount)
              else 'your share ' || money_text(coalesce((select s.owed_amount from expense_splits s
                     where s.expense_id = e.id and s.user_id = r.user_id), 0) * e.cad_amount / e.total_amount) end
    from r join expenses e on e.id = r.expense_id
    cross join lateral (select coalesce(auth.uid(), e.created_by) as actor,
                               case when e.created_at = now() then 'expense_added' else 'expense_edited' end as kind) t
   where r.user_id is distinct from t.actor;
  return null;
end $$;

-- Expense deleted (any path). Quiet while its whole group is being deleted.
create or replace function public.notify_expense_deleted()
returns trigger language plpgsql security definer set search_path = public as $$
declare actor uuid := coalesce(auth.uid(), old.created_by);
begin
  if current_setting('chipin.quiet', true) = 'on' then return old; end if;
  insert into notifications (user_id, type, reference_id, actor_id, body)
  select x.u, 'expense_deleted', null, actor,
         short_name(actor) || ' deleted “' || old.title || '” (' || money_text(old.cad_amount) || ')'
    from (select user_id as u from expense_splits where expense_id = old.id union select old.paid_by) x
   where x.u is distinct from actor;
  return old;
end $$;

-- Group deleted: one notice per other member, then its expenses and payments go quietly.
create or replace function public.notify_group_deleted()
returns trigger language plpgsql security definer set search_path = public as $$
declare actor uuid := auth.uid();
begin
  perform set_config('chipin.quiet', 'on', true);
  insert into notifications (user_id, type, reference_id, actor_id, body)
  select m.user_id, 'group_deleted', null, actor, short_name(actor) || ' deleted the group “' || old.name || '”'
    from group_members m where m.group_id = old.id and m.user_id is distinct from actor;
  return old;
end $$;

create or replace function public.notify_comment()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into notifications (user_id, type, reference_id, actor_id, body)
  select x.u, 'comment', new.expense_id, new.user_id,
         short_name(new.user_id) || ' commented on “' || e.title || '”: ' || left(new.body, 60)
    from expenses e
    cross join lateral (select user_id as u from expense_splits where expense_id = e.id union select e.paid_by) x
   where e.id = new.expense_id and x.u <> new.user_id;
  return null;
end $$;

-- Payments: one notice per pair per statement (settle_up may write one row per group).
create or replace function public.notify_payment_added()
returns trigger language plpgsql security definer set search_path = public as $$
declare actor uuid := auth.uid();
begin
  if current_setting('chipin.quiet', true) = 'on' then return null; end if;
  insert into notifications (user_id, type, reference_id, actor_id, body)
  select case when p.from_user_id = actor then p.to_user_id else p.from_user_id end, 'payment', null, actor,
         short_name(actor) || case when p.from_user_id = actor then ' recorded paying you ' || money_text(p.amt)
                                   else ' marked your ' || money_text(p.amt) || ' payment as received' end
    from (select from_user_id, to_user_id, sum(amount) as amt from new_rows group by 1, 2) p
   where actor in (p.from_user_id, p.to_user_id);
  return null;
end $$;

create or replace function public.notify_payment_deleted()
returns trigger language plpgsql security definer set search_path = public as $$
declare actor uuid := auth.uid();
begin
  if current_setting('chipin.quiet', true) = 'on' then return null; end if;
  insert into notifications (user_id, type, reference_id, actor_id, body)
  select case when p.from_user_id = actor then p.to_user_id else p.from_user_id end, 'payment_deleted', null, actor,
         short_name(actor) || ' removed a ' || money_text(p.amt) || ' payment'
    from (select from_user_id, to_user_id, sum(amount) as amt from old_rows group by 1, 2) p
   where actor in (p.from_user_id, p.to_user_id);
  return null;
end $$;

-- Someone added to a group: they hear who added them; the others hear who joined.
create or replace function public.notify_member_added()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  actor uuid := coalesce(auth.uid(), new.user_id);
  g text := (select name from groups where id = new.group_id);
begin
  insert into notifications (user_id, type, reference_id, actor_id, body)
  select new.user_id, 'member_added', new.group_id, actor, short_name(actor) || ' added you to “' || g || '”'
   where new.user_id <> actor
  union all
  select m.user_id, 'member_joined', new.group_id, new.user_id, short_name(new.user_id) || ' joined “' || g || '”'
    from group_members m where m.group_id = new.group_id and m.user_id <> new.user_id and m.user_id <> actor;
  return null;
end $$;

drop trigger if exists notify_expense_saved on public.expense_splits;
create trigger notify_expense_saved after insert on public.expense_splits
  referencing new table as new_splits for each statement execute function public.notify_expense_saved();
drop trigger if exists notify_expense_deleted on public.expenses;
create trigger notify_expense_deleted before delete on public.expenses
  for each row execute function public.notify_expense_deleted();
drop trigger if exists notify_group_deleted on public.groups;
create trigger notify_group_deleted before delete on public.groups
  for each row execute function public.notify_group_deleted();
drop trigger if exists notify_comment on public.comments;
create trigger notify_comment after insert on public.comments
  for each row execute function public.notify_comment();
drop trigger if exists notify_payment_added on public.settlements;
create trigger notify_payment_added after insert on public.settlements
  referencing new table as new_rows for each statement execute function public.notify_payment_added();
drop trigger if exists notify_payment_deleted on public.settlements;
create trigger notify_payment_deleted after delete on public.settlements
  referencing old table as old_rows for each statement execute function public.notify_payment_deleted();
drop trigger if exists notify_member_added on public.group_members;
create trigger notify_member_added after insert on public.group_members
  for each row execute function public.notify_member_added();

-- delete_group (024) again, now quiet from the start: its payments are deleted before the group.
create or replace function public.delete_group(p_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  if not public.is_group_member(p_id) then raise exception 'not a member of this group'; end if;
  if exists (select 1 from public.group_balances(p_id) b where b.net <> 0) then
    raise exception 'settle up first: someone in this group still owes money';
  end if;
  perform set_config('chipin.quiet', 'on', true);  -- one "deleted the group" notice, not one per payment
  delete from settlements where group_id = p_id;   -- no cascade on this FK
  delete from groups where id = p_id;              -- cascades to expenses, members, invites
end $$;

-- Live updates in the app (Supabase only; Realtime applies the select policy above).
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'notifications') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;
