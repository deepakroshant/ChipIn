-- 023: lock comments + reactions to people who can see the expense, and to their own rows.
-- Before: comments had one ALL policy, so a group member could post as someone else or delete others' comments;
-- reactions were readable by every signed-in user and could be added to any expense id.
-- "Can see the expense" = the expenses SELECT policy (checked by the subquery, which runs under RLS).

drop policy if exists comments_access on public.comments;
create policy comments_select on public.comments for select
  using (exists (select 1 from public.expenses e where e.id = expense_id));
create policy comments_insert on public.comments for insert
  with check (user_id = auth.uid() and exists (select 1 from public.expenses e where e.id = expense_id));
create policy comments_delete on public.comments for delete
  using (user_id = auth.uid());

drop policy if exists "reactions visible to authenticated" on public.reactions;
drop policy if exists "users insert own reactions" on public.reactions;
create policy reactions_select on public.reactions for select
  using (exists (select 1 from public.expenses e where e.id = expense_id));
create policy reactions_insert on public.reactions for insert
  with check (user_id = auth.uid() and exists (select 1 from public.expenses e where e.id = expense_id));
-- "users delete own reactions" (own rows only) stays as is.
