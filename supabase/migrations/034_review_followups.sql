-- 034: follow-ups from the second review pass (2026-12-08).
--   1. claim_guest: only someone who joined through the guest's link after it was made, and didn't make it.
--      Before, any member could make a link for any guest and claim them.
--   2. set_expense_repeat: changing how often an expense repeats can't backfill missed copies either.
--   3. poke_push (031): skips inserts that added nothing, and warns in the database log when it can't send,
--      instead of failing silently. Saving still never fails because of alerts.

-- 1.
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

-- 2.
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
  if every is not null and every is distinct from (case when e.is_recurring then e.recurrence_interval end)
     and public.next_due(e.spent_on, every) <= current_date then  -- also monthly -> weekly on one dated weeks back
    raise exception 'Only the latest one can repeat. Open the newest copy, or if this is the only one, set its date to the last time it was paid.';
  end if;
  update expenses set is_recurring = every is not null, recurrence_interval = every where id = p_id;
end $$;

-- 3.
create or replace function public.poke_push()
returns trigger language plpgsql security definer set search_path = '' as $$
declare url text; key text;
begin
  if not exists (select 1 from new_rows) then return null; end if;
  -- Once per transaction is enough: pg_net sends after commit, and the function sends every unsent notice.
  if current_setting('chipin.poked', true) = 'on' or to_regnamespace('net') is null then return null; end if;
  perform set_config('chipin.poked', 'on', true);
  select decrypted_secret into url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into key from vault.decrypted_secrets where name = 'push_hook_key';
  if url is null or key is null then
    raise warning 'poke_push: Vault secret project_url or push_hook_key is missing; no alerts sent';
    return null;
  end if;
  perform net.http_post(url := url || '/functions/v1/push', body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-key', key));
  return null;
exception when others then
  raise warning 'poke_push: %', sqlerrm;
  return null; -- alerts must never stop an expense or a payment from saving
end $$;

drop trigger if exists notifications_push on public.notifications;
create trigger notifications_push after insert on public.notifications
  referencing new table as new_rows
  for each statement execute function public.poke_push();
