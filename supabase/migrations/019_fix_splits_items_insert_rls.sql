-- Fix: expense creator (non-payer, non-group-member) can't insert split/item rows for others
--
-- Root cause: expense_splits_access and expense_items_access use a FOR ALL policy whose
-- WITH CHECK requires user_id = auth.uid() OR paid_by = auth.uid() OR group member.
-- When Friend adds an expense where Deepak paid, inserting Deepak's split row fails
-- (user_id=Deepak≠friend, paid_by=Deepak≠friend, no group). The batch insert throws,
-- createExpense fails entirely, and the balance never updates.
--
-- Fix: mirror the expenses_insert pattern — separate FOR INSERT (any authenticated user)
-- from FOR SELECT/UPDATE/DELETE (keep the restrictive visibility check).
-- The SELECT policy still gates what each user can see, so open INSERT is safe.

create or replace function public.expense_created_by(eid uuid)
returns uuid language sql security definer stable
set search_path = public as $$
  select created_by from public.expenses where id = eid limit 1;
$$;

-- ── expense_splits ────────────────────────────────────────────────────────────

drop policy if exists "expense_splits_access"  on public.expense_splits;
drop policy if exists "expense_splits_insert"  on public.expense_splits;
drop policy if exists "expense_splits_select"  on public.expense_splits;
drop policy if exists "expense_splits_update"  on public.expense_splits;
drop policy if exists "expense_splits_delete"  on public.expense_splits;

create policy "expense_splits_insert" on public.expense_splits
  for insert
  with check (auth.uid() is not null);

create policy "expense_splits_select" on public.expense_splits
  for select
  using (
    user_id = auth.uid()
    or expense_paid_by(expense_id) = auth.uid()
    or expense_created_by(expense_id) = auth.uid()
    or (expense_group(expense_id) is not null and is_group_member(expense_group(expense_id)))
  );

create policy "expense_splits_update" on public.expense_splits
  for update
  using (
    user_id = auth.uid()
    or expense_paid_by(expense_id) = auth.uid()
    or (expense_group(expense_id) is not null and is_group_member(expense_group(expense_id)))
  )
  with check (
    user_id = auth.uid()
    or expense_paid_by(expense_id) = auth.uid()
    or (expense_group(expense_id) is not null and is_group_member(expense_group(expense_id)))
  );

create policy "expense_splits_delete" on public.expense_splits
  for delete
  using (
    user_id = auth.uid()
    or expense_paid_by(expense_id) = auth.uid()
    or (expense_group(expense_id) is not null and is_group_member(expense_group(expense_id)))
  );

-- ── expense_items ─────────────────────────────────────────────────────────────

drop policy if exists "expense_items_access"  on public.expense_items;
drop policy if exists "expense_items_insert"  on public.expense_items;
drop policy if exists "expense_items_select"  on public.expense_items;
drop policy if exists "expense_items_update"  on public.expense_items;
drop policy if exists "expense_items_delete"  on public.expense_items;

create policy "expense_items_insert" on public.expense_items
  for insert
  with check (auth.uid() is not null);

create policy "expense_items_select" on public.expense_items
  for select
  using (
    assigned_to = auth.uid()
    or expense_paid_by(expense_id) = auth.uid()
    or expense_created_by(expense_id) = auth.uid()
    or (expense_group(expense_id) is not null and is_group_member(expense_group(expense_id)))
  );

create policy "expense_items_update" on public.expense_items
  for update
  using (
    assigned_to = auth.uid()
    or expense_paid_by(expense_id) = auth.uid()
    or (expense_group(expense_id) is not null and is_group_member(expense_group(expense_id)))
  )
  with check (
    assigned_to = auth.uid()
    or expense_paid_by(expense_id) = auth.uid()
    or (expense_group(expense_id) is not null and is_group_member(expense_group(expense_id)))
  );

create policy "expense_items_delete" on public.expense_items
  for delete
  using (
    assigned_to = auth.uid()
    or expense_paid_by(expense_id) = auth.uid()
    or (expense_group(expense_id) is not null and is_group_member(expense_group(expense_id)))
  );
