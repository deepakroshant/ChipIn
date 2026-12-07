-- Fix: friends can't add expenses where someone else is paid_by
--
-- Root cause: the combined FOR ALL policy uses the same WITH CHECK for
-- INSERT as for SELECT/UPDATE/DELETE. On INSERT the expense_splits row
-- doesn't exist yet, so has_expense_split(id) is always FALSE. If the
-- inserting user isn't paid_by (e.g. they're recording "Deepak paid and
-- I owe him") and there's no group, all three conditions fail.
--
-- Fix: split into separate per-operation policies.
-- INSERT: allow any authenticated user — the app always sets paid_by
--   and inserts splits immediately after, so SELECT policy gates visibility.
-- SELECT: unchanged restrictive check (paid_by / split / group member).
-- UPDATE/DELETE: only payer or group member may modify.

drop policy if exists "expenses_access" on public.expenses;

create policy "expenses_insert" on public.expenses
  for insert
  with check (auth.uid() is not null);

create policy "expenses_select" on public.expenses
  for select
  using (
    paid_by = auth.uid()
    or has_expense_split(id)
    or (group_id is not null and is_group_member(group_id))
  );

create policy "expenses_update" on public.expenses
  for update
  using (
    paid_by = auth.uid()
    or (group_id is not null and is_group_member(group_id))
  )
  with check (
    paid_by = auth.uid()
    or (group_id is not null and is_group_member(group_id))
  );

create policy "expenses_delete" on public.expenses
  for delete
  using (
    paid_by = auth.uid()
    or (group_id is not null and is_group_member(group_id))
  );
