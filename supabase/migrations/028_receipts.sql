-- 028: receipt photos. A private bucket `receipts`, one photo per expense at <expense_id>/receipt.jpg,
-- and expenses.receipt_url (in the schema since 001, never written until now) holds that path.
-- Whoever can see an expense can see, add or remove its photo, including someone who recorded a
-- friend's payment outside a group (the expenses update policy leaves them out, hence the RPC).

-- The column can only ever point at the expense's own photo (iOS reads it; nobody points it elsewhere).
alter table public.expenses drop constraint if exists receipt_url_is_own_photo;
alter table public.expenses add constraint receipt_url_is_own_photo
  check (receipt_url is null or receipt_url = id::text || '/receipt.jpg');

create or replace function public.set_expense_receipt(p_id uuid, p_path text)
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  e public.expenses;
begin
  if me is null then raise exception 'sign in required'; end if;
  select * into e from expenses where id = p_id;
  if e.id is null or not (e.paid_by = me or e.created_by = me or public.has_expense_split(p_id)
                          or (e.group_id is not null and public.is_group_member(e.group_id))) then
    raise exception 'you cannot change this expense';
  end if;
  update expenses set receipt_url = nullif(p_path, '') where id = p_id;  -- the check above guards the path
end $$;
revoke execute on function public.set_expense_receipt(uuid, text) from public, anon;
grant execute on function public.set_expense_receipt(uuid, text) to authenticated;

-- Storage (Supabase only; the local test database has no storage schema). The policies' subquery runs
-- with the caller's RLS on expenses, so "the expense is visible to you" is the whole rule.
do $$ begin
  if to_regclass('storage.buckets') is null then return; end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('receipts', 'receipts', false, 5242880, array['image/jpeg'])
  on conflict (id) do update set public = false, file_size_limit = 5242880, allowed_mime_types = array['image/jpeg'];

  drop policy if exists "receipts read" on storage.objects;
  drop policy if exists "receipts add" on storage.objects;
  drop policy if exists "receipts replace" on storage.objects;
  drop policy if exists "receipts remove" on storage.objects;
  create policy "receipts read" on storage.objects for select to authenticated using (
    bucket_id = 'receipts' and exists (select 1 from public.expenses e where e.id::text = split_part(objects.name, '/', 1)));
  create policy "receipts add" on storage.objects for insert to authenticated with check (
    bucket_id = 'receipts' and name = split_part(name, '/', 1) || '/receipt.jpg'
    and exists (select 1 from public.expenses e where e.id::text = split_part(objects.name, '/', 1)));
  create policy "receipts replace" on storage.objects for update to authenticated
    using (bucket_id = 'receipts' and exists (select 1 from public.expenses e where e.id::text = split_part(objects.name, '/', 1)))
    with check (bucket_id = 'receipts' and name = split_part(name, '/', 1) || '/receipt.jpg'
      and exists (select 1 from public.expenses e where e.id::text = split_part(objects.name, '/', 1)));
  create policy "receipts remove" on storage.objects for delete to authenticated using (
    bucket_id = 'receipts' and exists (select 1 from public.expenses e where e.id::text = split_part(objects.name, '/', 1)));
end $$;
