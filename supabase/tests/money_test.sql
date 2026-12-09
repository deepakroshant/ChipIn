-- Money-logic tests for create_expense / settle_up / get_balances / group_balances.
-- Run: sh supabase/tests/run.sh   (any failed assert stops the run with its label)

create schema test;
grant usage on schema test to authenticated;

create function test.eq(label text, got numeric, want numeric) returns void language plpgsql as $$
begin
  if got is distinct from want then raise exception 'FAIL %: got %, want %', label, got, want; end if;
  raise notice 'ok  %', label;
end $$;

create function test.raises(label text, stmt text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok  % (rejected: %)', label, sqlerrm; return; end;
  raise exception 'FAIL %: expected an error, statement succeeded', label;
end $$;

create function test.login(u uuid) returns void language sql as
  $$ select set_config('request.jwt.claim.sub', u::text, false) $$;

-- what `other` owes the logged-in user (0 if no row)
create function test.bal(other uuid) returns numeric language sql as
  $$ select coalesce((select net from public.get_balances() where user_id = other), 0) $$;

create function test.gbal(g uuid, member uuid) returns numeric language sql as
  $$ select coalesce((select net from public.group_balances(g) where user_id = member), 0) $$;

grant execute on all functions in schema test to authenticated;

-- Users A, B, C, stranger S; group G = {A, B}
insert into auth.users (id, email) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a@test.dev'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b@test.dev'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'c@test.dev'),
  ('dddddddd-dddd-dddd-dddd-dddddddddddd', 's@test.dev');
insert into public.groups (id, name, created_by) values
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'Roommates', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
insert into public.group_members (group_id, user_id) values
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');

set role authenticated;
\set A '''aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'''
\set B '''bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'''
\set C '''cccccccc-cccc-cccc-cccc-cccccccccccc'''
\set S '''dddddddd-dddd-dddd-dddd-dddddddddddd'''
\set G '''eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'''

-- 1. A pays $30 dinner for A, B, C
select test.login(:A);
select public.create_expense('Dinner', 30, :A, jsonb_build_array(
  jsonb_build_object('user_id', :A, 'amount', 10),
  jsonb_build_object('user_id', :B, 'amount', 10),
  jsonb_build_object('user_id', :C, 'amount', 10))) is not null as created;
select test.eq('A sees B owes 10', test.bal(:B), 10);
select test.eq('A sees C owes 10', test.bal(:C), 10);
select id as dinner_id from public.expenses where title = 'Dinner' \gset
select test.login(:B);
select test.eq('B sees it owes A 10', test.bal(:A), -10);

-- 2. B records an expense that A paid (B is involved -> allowed)
select public.create_expense('Groceries', 20, :A, jsonb_build_array(
  jsonb_build_object('user_id', :A, 'amount', 10),
  jsonb_build_object('user_id', :B, 'amount', 10))) is not null as created;
select test.eq('B now owes A 20', test.bal(:A), -20);

-- 3. Security: outsiders and direct writes are rejected
select test.login(:S);
select test.raises('stranger cannot create an expense they are not in',
  format('select public.create_expense(%L, 50, %L, %L::jsonb)', 'Fake', :A,
    jsonb_build_array(jsonb_build_object('user_id', :A, 'amount', 25), jsonb_build_object('user_id', :B, 'amount', 25))));
select test.raises('direct insert into expenses is blocked',
  format('insert into public.expenses (paid_by, created_by, title, total_amount, cad_amount) values (%L, %L, %L, 5, 5)', :S, :S, 'x'));
select test.raises('stranger cannot attach a split to someone else''s expense',
  format('insert into public.expense_splits (expense_id, user_id, owed_amount, split_type) values (%L, %L, 1, %L)', :'dinner_id', :S, 'equal'));
select test.eq('stranger cannot read A''s private expenses', (select count(*) from public.expenses), 0);
select test.raises('stranger cannot record a payment between A and B',
  format('select public.settle_up(%L, %L, 5)', :B, :A));

-- 4. Validation
select test.login(:A);
select test.raises('splits must add up to the total',
  format('select public.create_expense(%L, 30, %L, %L::jsonb)', 'Bad', :A,
    jsonb_build_array(jsonb_build_object('user_id', :A, 'amount', 10), jsonb_build_object('user_id', :B, 'amount', 10))));
select test.raises('amount must be positive',
  format('select public.create_expense(%L, 0, %L, %L::jsonb)', 'Zero', :A,
    jsonb_build_array(jsonb_build_object('user_id', :B, 'amount', 0))));
select test.eq('rounding tolerance: 33.33 x3 for $100 is accepted',
  (select count(*) from (select public.create_expense('Thirds', 100, :A, jsonb_build_array(
     jsonb_build_object('user_id', :A, 'amount', 33.34),
     jsonb_build_object('user_id', :B, 'amount', 33.33),
     jsonb_build_object('user_id', :C, 'amount', 33.33)))) x), 1);
-- undo that one so later numbers stay simple
reset role; delete from public.expenses where title = 'Thirds'; set role authenticated;

-- 5. Settle-up bug: B pays A $5 must NOT touch C
select test.login(:B);
select public.settle_up(:B, :A, 5) is not null as settled;
select test.login(:A);
select test.eq('partial payment: B now owes 15', test.bal(:B), 15);
select test.eq('C untouched by B''s payment', test.bal(:C), 10);
select test.eq('C''s splits still unsettled', (select count(*) from public.expense_splits where user_id = :C and not is_settled), 1);

-- 6. Paying the rest clears B and marks B's shares settled (labels in the app)
select public.settle_up(:B, :A, 15) is not null as settled;  -- A records "B paid me"
select test.eq('B fully settled', test.bal(:B), 0);
select test.eq('B''s splits marked settled', (select count(*) from public.expense_splits where user_id = :B and not is_settled), 0);
select test.eq('C still owes 10', test.bal(:C), 10);

-- 7. Groups
select public.create_expense('Rent', 40, :A, jsonb_build_array(
  jsonb_build_object('user_id', :A, 'amount', 20),
  jsonb_build_object('user_id', :B, 'amount', 20)), :G) is not null as created;
select test.eq('group: A is owed 20', test.gbal(:G, :A), 20);
select test.eq('group: B owes 20', test.gbal(:G, :B), -20);
select test.eq('group nets sum to zero', (select sum(net) from public.group_balances(:G)), 0);
select test.raises('group expense cannot include a non-member',
  format('select public.create_expense(%L, 10, %L, %L::jsonb, %L)', 'X', :A,
    jsonb_build_array(jsonb_build_object('user_id', :C, 'amount', 10)), :G));
select test.login(:B);
select public.settle_up(:B, :A, 20, :G) is not null as settled;
select test.eq('group settle clears B in group', test.gbal(:G, :B), 0);
select test.login(:S);
select test.raises('non-member cannot read group balances', format('select * from public.group_balances(%L)', :G));

-- 8. Foreign currency: USD 10 = CAD 13.50, B owes half -> 6.75 CAD
select test.login(:A);
select public.create_expense('NYC cab', 10, :A, jsonb_build_array(
  jsonb_build_object('user_id', :A, 'amount', 5),
  jsonb_build_object('user_id', :B, 'amount', 5)), null, 'USD', 13.50) is not null as created;
select test.eq('USD share converted to CAD', test.bal(:B), 6.75);

-- 9. Items + yearly recurrence are stored
select (public.create_expense('Netflix', 20, :A, jsonb_build_array(
  jsonb_build_object('user_id', :A, 'amount', 10),
  jsonb_build_object('user_id', :C, 'amount', 10)),
  null, 'CAD', null, 'Fun', 'byItem',
  jsonb_build_array(jsonb_build_object('name', 'Plan', 'price', 20, 'tax_portion', 0, 'assigned_to', :A)),
  true, 'yearly')).recurrence_interval = 'yearly' as yearly_ok;
select test.eq('item row saved', (select count(*) from public.expense_items), 1);

-- 10. Expense date (021)
select (public.create_expense('Late dinner', 12, :A, jsonb_build_array(
  jsonb_build_object('user_id', :A, 'amount', 6), jsonb_build_object('user_id', :B, 'amount', 6)),
  p_spent_on => '2026-11-20')).spent_on = '2026-11-20' as backdated_ok;
select test.eq('spent_on defaults to today',
  (select count(*) from public.expenses where title = 'Dinner' and spent_on = current_date), 1);

-- 11. Groups: no self-joining by id; invite links via join_group (021)
select test.login(:S);
select test.raises('stranger cannot add themselves to a group by id',
  format('insert into public.group_members (group_id, user_id) values (%L, %L)', :G, :S));
select test.login(:A);
insert into public.group_invites (id, group_id, created_by) values ('11111111-1111-1111-1111-111111111111', :G, :A);
reset role;
insert into public.group_invites (id, group_id, created_by, expires_at)
  values ('22222222-2222-2222-2222-222222222222', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now() - interval '1 day');
set role authenticated;
select test.login(:S);
select test.eq('stranger cannot list invites', (select count(*) from public.group_invites), 0);
select test.raises('expired invite rejected', $q$select public.join_group('22222222-2222-2222-2222-222222222222')$q$);
select public.join_group('11111111-1111-1111-1111-111111111111') = :G as joined;
select test.eq('joined via invite: S is a member', (select count(*) from public.group_members where group_id = :G and user_id = :S), 1);
select public.join_group('11111111-1111-1111-1111-111111111111') = :G as joined_twice_ok;
-- creator can add themselves to a brand-new group; others cannot
select test.login(:C);
insert into public.groups (id, name, created_by) values ('ffffffff-ffff-ffff-ffff-ffffffffffff', 'Trip', :C);
insert into public.group_members (group_id, user_id, role) values ('ffffffff-ffff-ffff-ffff-ffffffffffff', :C, 'admin');
select test.eq('creator joined own group', (select count(*) from public.group_members where group_id = 'ffffffff-ffff-ffff-ffff-ffffffffffff'), 1);
select test.login(:B);
select test.raises('non-creator cannot self-join a new group',
  format('insert into public.group_members (group_id, user_id) values (%L, %L)', 'ffffffff-ffff-ffff-ffff-ffffffffffff', :B));

-- 12. search_users does not leak emails (021)
reset role; update public.users set name = 'Bobby' where email = 'b@test.dev'; set role authenticated;
select test.login(:S);
select test.eq('partial email finds nobody', (select count(*) from public.search_users('test.dev')), 0);
select test.eq('exact email finds the person', (select count(*) from public.search_users('b@test.dev')), 1);
select test.eq('part of a name finds nobody (035)', (select count(*) from public.search_users('bob')), 0);
reset role; update public.users set username = 'bobby' where email = 'b@test.dev'; set role authenticated;
select test.eq('whole @username finds them, email masked',
  (select count(*) from public.search_users('@Bobby') where email = 'b•••@test.dev' and interac_contact is null), 1);
select test.eq('part of a username finds nobody', (select count(*) from public.search_users('bob')), 0);

-- 13. update_expense (022): edit swaps the splits in one go; outsiders can't edit
select test.login(:A);
select id as rent_id from public.expenses where title = 'Rent' \gset
select (public.update_expense(:'rent_id', 'Rent (fixed)', 60, :B, jsonb_build_array(
  jsonb_build_object('user_id', :A, 'amount', 30), jsonb_build_object('user_id', :B, 'amount', 30)), 'Rent')).title = 'Rent (fixed)' as edited;
select test.eq('edit: one split row per person', (select count(*) from public.expense_splits where expense_id = :'rent_id'), 2);
select test.eq('edit: amount updated', (select cad_amount from public.expenses where id = :'rent_id'), 60);
select test.eq('edit: group nets still sum to zero', (select sum(net) from public.group_balances(:G)), 0);
select test.raises('edit: shares must add up',
  format('select public.update_expense(%L, %L, 60, %L, %L::jsonb)', :'rent_id', 'X', :A, jsonb_build_array(jsonb_build_object('user_id', :A, 'amount', 10))));
select test.raises('edit: cannot add a non-member to a group expense',
  format('select public.update_expense(%L, %L, 10, %L, %L::jsonb)', :'rent_id', 'X', :A, jsonb_build_array(jsonb_build_object('user_id', :C, 'amount', 10))));
select test.login(:C);
select test.raises('edit: non-member cannot edit a group expense',
  format('select public.update_expense(%L, %L, 10, %L, %L::jsonb)', :'rent_id', 'X', :C, jsonb_build_array(jsonb_build_object('user_id', :C, 'amount', 10))));

-- 14. comments + reactions (023): only people who can see the expense, only as themselves
select test.login(:B);
insert into public.comments (expense_id, user_id, body) values (:'rent_id', :B, 'paid!');
insert into public.reactions (expense_id, user_id, emoji) values (:'rent_id', :B, '👍');
select test.raises('comment: cannot post as someone else',
  format('insert into public.comments (expense_id, user_id, body) values (%L, %L, %L)', :'rent_id', :A, 'fake'));
select test.login(:A);
select test.eq('comment: group member sees it', (select count(*) from public.comments where expense_id = :'rent_id'), 1);
delete from public.comments where expense_id = :'rent_id';
select test.eq('comment: cannot delete someone else''s', (select count(*) from public.comments where expense_id = :'rent_id'), 1);
select test.login(:C);
select test.eq('comment: outsider sees nothing', (select count(*) from public.comments), 0);
select test.eq('reaction: outsider sees nothing', (select count(*) from public.reactions), 0);
select test.raises('reaction: outsider cannot react',
  format('insert into public.reactions (expense_id, user_id, emoji) values (%L, %L, %L)', :'rent_id', :C, '🔥'));

-- 15. A payment made outside a group pays off group debts, biggest first (024); undo; no direct writes
reset role;
insert into auth.users (id, email) values
  ('99999999-0000-0000-0000-000000000001', 'x@test.dev'),
  ('99999999-0000-0000-0000-000000000002', 'y@test.dev');
insert into public.groups (id, name, created_by) values
  ('99999999-0000-0000-0000-0000000000a1', 'House', '99999999-0000-0000-0000-000000000001'),
  ('99999999-0000-0000-0000-0000000000a2', 'Trip', '99999999-0000-0000-0000-000000000001');
insert into public.group_members (group_id, user_id) values
  ('99999999-0000-0000-0000-0000000000a1', '99999999-0000-0000-0000-000000000001'),
  ('99999999-0000-0000-0000-0000000000a1', '99999999-0000-0000-0000-000000000002'),
  ('99999999-0000-0000-0000-0000000000a2', '99999999-0000-0000-0000-000000000001'),
  ('99999999-0000-0000-0000-0000000000a2', '99999999-0000-0000-0000-000000000002');
set role authenticated;
\set X '''99999999-0000-0000-0000-000000000001'''
\set Y '''99999999-0000-0000-0000-000000000002'''
\set G1 '''99999999-0000-0000-0000-0000000000a1'''
\set G2 '''99999999-0000-0000-0000-0000000000a2'''
select test.login(:X);
select public.create_expense('Hydro', 40, :X, jsonb_build_array(
  jsonb_build_object('user_id', :X, 'amount', 20), jsonb_build_object('user_id', :Y, 'amount', 20)), :G1) is not null as created;
select public.create_expense('Snacks', 10, :X, jsonb_build_array(
  jsonb_build_object('user_id', :X, 'amount', 5), jsonb_build_object('user_id', :Y, 'amount', 5)), :G2) is not null as created;
select test.login(:Y);
select public.settle_up(:Y, :X, 30) is not null as settled;
select test.eq('pay outside groups: House debt cleared', test.gbal(:G1, :Y), 0);
select test.eq('pay outside groups: Trip debt cleared', test.gbal(:G2, :Y), 0);
select test.eq('pay outside groups: 3 rows (20 House, 5 Trip, 5 extra)', (select count(*) from public.settlements where from_user_id = :Y), 3);
select test.eq('pay outside groups: extra stays outside groups',
  (select amount from public.settlements where from_user_id = :Y and group_id is null), 5);
select id as extra_id from public.settlements where from_user_id = :Y and group_id is null \gset
select test.login(:X);
select test.eq('overpaid: X now owes Y 5', test.bal(:Y), -5);
select test.login(:S);
select test.raises('undo: stranger cannot delete a payment', format('select public.delete_settlement(%L)', :'extra_id'));
select test.login(:X);
select public.delete_settlement(:'extra_id') as undone;
select test.eq('undo: X and Y square again', test.bal(:Y), 0);
select test.eq('undo: square pair shows as settled', (select count(*) from public.expense_splits where user_id = :Y and is_settled), 2);
select test.raises('direct insert into settlements is blocked',
  format('insert into public.settlements (from_user_id, to_user_id, amount) values (%L, %L, -50)', :X, :Y));

-- 16. delete_group (024): any member, only once everyone in it is square; plain deletes do nothing
select public.create_expense('Pizza', 10, :X, jsonb_build_array(
  jsonb_build_object('user_id', :X, 'amount', 5), jsonb_build_object('user_id', :Y, 'amount', 5)), :G2) is not null as created;
select test.raises('delete group: blocked while someone owes', format('select public.delete_group(%L)', :G2));
select public.settle_up(:Y, :X, 5, :G2) is not null as settled;
select test.login(:S);
select test.raises('delete group: non-member rejected', format('select public.delete_group(%L)', :G2));
select test.login(:Y);
update public.groups set name = 'Trip 2026' where id = :G2;
select test.eq('member can rename a group', (select count(*) from public.groups where name = 'Trip 2026'), 1);
delete from public.groups where id = :G2;
select test.eq('plain delete leaves the group', (select count(*) from public.groups where id = :G2), 1);
select public.delete_group(:G2) as deleted;
reset role;
select test.eq('delete group: gone', (select count(*) from public.groups where id = :G2), 0);
select test.eq('delete group: its expenses gone', (select count(*) from public.expenses where title in ('Snacks', 'Pizza')), 0);
select test.eq('delete group: its payments gone', (select count(*) from public.settlements where group_id = :G2), 0);
set role authenticated;
select test.eq('delete group: X and Y still square', test.bal(:X), 0);


-- 17. notifications (025): written by the database, never to the person who acted
reset role;
insert into auth.users (id, email) values
  ('99999999-0000-0000-0000-000000000003', 'p@test.dev'),
  ('99999999-0000-0000-0000-000000000004', 'q@test.dev');
insert into public.groups (id, name, created_by) values
  ('99999999-0000-0000-0000-0000000000a3', 'Flat', '99999999-0000-0000-0000-000000000003');
insert into public.group_members (group_id, user_id) values
  ('99999999-0000-0000-0000-0000000000a3', '99999999-0000-0000-0000-000000000003'),
  ('99999999-0000-0000-0000-0000000000a3', '99999999-0000-0000-0000-000000000004');
set role authenticated;
\set P '''99999999-0000-0000-0000-000000000003'''
\set Q '''99999999-0000-0000-0000-000000000004'''
\set G3 '''99999999-0000-0000-0000-0000000000a3'''
select test.login(:P);
select (public.create_expense('Groceries', 60, :P, jsonb_build_array(
  jsonb_build_object('user_id', :P, 'amount', 30), jsonb_build_object('user_id', :Q, 'amount', 30)), :G3)).id as flat_exp \gset
select test.eq('notice: the person who added it gets none', (select count(*) from public.notifications where reference_id = :'flat_exp'), 0);
select test.login(:Q);
select test.eq('notice: Q told once about the new expense',
  (select count(*) from public.notifications where type = 'expense_added' and reference_id = :'flat_exp'), 1);
select test.eq('notice: says who and Q''s share',
  (select count(*) from public.notifications where body = 'p added “Groceries” · your share $30.00' and actor_id = :P), 1);
select test.login(:P);
select (public.update_expense(:'flat_exp', 'Groceries', 80, :P, jsonb_build_array(
  jsonb_build_object('user_id', :P, 'amount', 40), jsonb_build_object('user_id', :Q, 'amount', 40)))).id is not null as edited;
select test.eq('notice: the editor gets none', (select count(*) from public.notifications where reference_id = :'flat_exp'), 0);
select test.login(:Q);
select test.eq('notice: an edit is "edited", once',
  (select count(*) from public.notifications where type = 'expense_edited' and reference_id = :'flat_exp'), 1);
insert into public.comments (expense_id, user_id, body) values (:'flat_exp', :Q, 'thanks!');
select test.login(:P);
select test.eq('notice: payer hears about a comment',
  (select count(*) from public.notifications where type = 'comment' and reference_id = :'flat_exp'), 1);
select public.settle_up(:Q, :P, 40) is not null as settled;
select test.login(:Q);
select test.eq('notice: payment reaches the other person', (select count(*) from public.notifications where type = 'payment'), 1);
select test.raises('notice: nobody can insert one',
  format('insert into public.notifications (user_id, type) values (%L, %L)', :P, 'fake'));
update public.notifications set is_read = true;
select test.eq('notice: mark my own as read', (select count(*) from public.notifications where not is_read), 0);
select test.login(:P);
select (public.create_expense('Milk', 4, :P, jsonb_build_array(
  jsonb_build_object('user_id', :P, 'amount', 2), jsonb_build_object('user_id', :Q, 'amount', 2)), :G3)).id as milk \gset
delete from public.expenses where id = :'milk';
select public.delete_group(:G3) as deleted;
select test.login(:Q);
select test.eq('notice: a deleted expense is announced', (select count(*) from public.notifications where type = 'expense_deleted'), 1);
select test.eq('notice: deleting a group is one notice', (select count(*) from public.notifications where type = 'group_deleted'), 1);
select test.eq('notice: nothing per expense or payment when a group goes',
  (select count(*) from public.notifications where type in ('expense_deleted', 'payment_deleted')), 1);


-- 18. repeating expenses (026); direct writes can't move money
select test.login(:A);
select (public.create_expense('Phone plan', 30, :A, jsonb_build_array(
  jsonb_build_object('user_id', :A, 'amount', 15), jsonb_build_object('user_id', :B, 'amount', 15)), :G,
  p_is_recurring => true, p_recurrence_interval => 'monthly', p_spent_on => (current_date - interval '2 months')::date)).id as phone \gset
reset role;
select test.eq('repeat: two months back makes 2 copies', public.run_recurring(), 2);
select test.eq('repeat: running again makes none', public.run_recurring(), 0);
select test.eq('repeat: only the newest copy repeats', (select count(*) from public.expenses where title = 'Phone plan' and is_recurring), 1);
select test.eq('repeat: the original no longer repeats', (select count(*) from public.expenses where id = :'phone' and not is_recurring), 1);
select test.eq('repeat: every copy has both shares',
  (select count(*) from public.expense_splits s join public.expenses e on e.id = s.expense_id where e.title = 'Phone plan' and s.owed_amount = 15), 6);
set role authenticated;
select test.login(:B);
update public.expenses set cad_amount = 1, total_amount = 1, title = 'Phone (B)' where id = :'phone';
select test.eq('direct edit: the amount stays', (select cad_amount from public.expenses where id = :'phone'), 30);
select test.eq('direct edit: the wording changes (iOS edit screen)', (select count(*) from public.expenses where id = :'phone' and title = 'Phone (B)'), 1);
update public.expense_splits set owed_amount = 0 where expense_id = :'phone' and user_id = :B;
select test.eq('direct edit: cannot zero your own share', (select owed_amount from public.expense_splits where expense_id = :'phone' and user_id = :B), 15);
delete from public.expense_splits where expense_id = :'phone' and user_id = :B;
select test.eq('direct delete: shares stay', (select count(*) from public.expense_splits where expense_id = :'phone'), 2);
select test.login(:C);
select test.raises('repeat: outsider cannot change it', format('select public.set_expense_repeat(%L, %L)', :'phone', 'weekly'));
select test.login(:A);
select id as newest_phone from public.expenses where title = 'Phone plan' and is_recurring \gset
select test.raises('repeat: only weekly, monthly or yearly', format('select public.set_expense_repeat(%L, %L)', :'newest_phone', 'hourly'));
select public.set_expense_repeat(:'newest_phone', '') as stopped;
select test.eq('repeat: stop clears it', (select count(*) from public.expenses where title = 'Phone plan' and is_recurring), 0);


-- 19. lock-screen alerts (027): one phone, one person; own rows only; browser push services only
select test.login(:A);
select public.save_push_subscription('https://fcm.googleapis.com/fcm/send/phone1', 'k', 'a') as saved;
select test.eq('push: saved for me', (select count(*) from public.push_subscriptions where user_id = :A), 1);
select test.login(:B);
select test.eq('push: others cannot see it', (select count(*) from public.push_subscriptions), 0);
delete from public.push_subscriptions;
reset role;
select test.eq('push: or delete it', (select count(*) from public.push_subscriptions where user_id = :A), 1);
set role authenticated;
select test.login(:B);
select public.save_push_subscription('https://fcm.googleapis.com/fcm/send/phone1', 'k2', 'a2') as taken_over;
reset role;
select test.eq('push: signing in on the same phone moves it', (select count(*) from public.push_subscriptions where user_id = :B), 1);
select test.eq('push: still one row for that phone', (select count(*) from public.push_subscriptions), 1);
set role authenticated;
select test.raises('push: only browser push services', $$select public.save_push_subscription('https://evil.example/x', 'k', 'a')$$);
select test.raises('push: no direct inserts', format('insert into public.push_subscriptions (endpoint, p256dh, auth, user_id) values (%L, %L, %L, %L)',
  'https://fcm.googleapis.com/fcm/send/x', 'k', 'a', :B));


-- 20. receipt photos (028): always the expense's own photo; anyone who can see the expense can add one
select test.login(:A);
select (public.create_expense('Dinner', 20, :A, jsonb_build_array(
  jsonb_build_object('user_id', :A, 'amount', 10), jsonb_build_object('user_id', :B, 'amount', 10)), :G)).id as dinner \gset
select public.set_expense_receipt(:'dinner', :'dinner' || '/receipt.jpg') as photo_set;
select test.eq('receipt: saved on the expense', (select count(*) from public.expenses where id = :'dinner' and receipt_url = :'dinner' || '/receipt.jpg'), 1);
select test.raises('receipt: another expense''s photo is refused',
  format('select public.set_expense_receipt(%L, %L)', :'dinner', :'phone' || '/receipt.jpg'));
select test.raises('receipt: no outside links, even when editing directly',
  format('update public.expenses set receipt_url = %L where id = %L', 'https://example.com/x.jpg', :'dinner'));
select test.login(:C);  -- S joined G by invite in section 11; C is in none of A's groups
select test.raises('receipt: an outsider cannot set it', format('select public.set_expense_receipt(%L, %L)', :'dinner', :'dinner' || '/receipt.jpg'));
select test.login(:B);
select (public.create_expense('Taxi', 10, :A, jsonb_build_array(
  jsonb_build_object('user_id', :A, 'amount', 5), jsonb_build_object('user_id', :B, 'amount', 5)))).id as taxi \gset
select public.set_expense_receipt(:'taxi', :'taxi' || '/receipt.jpg') as photo_by_recorder;
select test.eq('receipt: whoever recorded a friend''s payment can add it',
  (select count(*) from public.expenses where id = :'taxi' and receipt_url is not null), 1);
select public.set_expense_receipt(:'taxi', null) as photo_removed;
select test.eq('receipt: and remove it', (select count(*) from public.expenses where id = :'taxi' and receipt_url is null), 1);


-- 21. other currencies (029): an edit keeps the currency; balances use the CAD amount
reset role;
insert into auth.users (id, email) values
  ('99999999-0000-0000-0000-000000000005', 'u@test.dev'),
  ('99999999-0000-0000-0000-000000000006', 'v@test.dev');
insert into public.groups (id, name, created_by) values
  ('99999999-0000-0000-0000-0000000000a5', 'Road trip', '99999999-0000-0000-0000-000000000005');
insert into public.group_members (group_id, user_id) values
  ('99999999-0000-0000-0000-0000000000a5', '99999999-0000-0000-0000-000000000005'),
  ('99999999-0000-0000-0000-0000000000a5', '99999999-0000-0000-0000-000000000006');
set role authenticated;
\set U '''99999999-0000-0000-0000-000000000005'''
\set V '''99999999-0000-0000-0000-000000000006'''
\set G5 '''99999999-0000-0000-0000-0000000000a5'''
select test.login(:U);
select (public.create_expense('Motel', 100, :U, jsonb_build_array(
  jsonb_build_object('user_id', :U, 'amount', 50), jsonb_build_object('user_id', :V, 'amount', 50)), :G5,
  p_currency => 'USD', p_cad_amount => 140)).id as motel \gset
select test.eq('usd: V owes half the CAD amount', test.bal(:V), 70);
select (public.update_expense(:'motel', 'Motel', 120, :U, jsonb_build_array(
  jsonb_build_object('user_id', :U, 'amount', 60), jsonb_build_object('user_id', :V, 'amount', 60)),
  p_currency => 'USD', p_cad_amount => 168)).id is not null as edited;
select test.eq('usd edit: stays USD with its CAD value',
  (select count(*) from public.expenses where id = :'motel' and currency = 'USD' and total_amount = 120 and cad_amount = 168), 1);
select test.eq('usd edit: shares stay in USD', (select owed_amount from public.expense_splits where expense_id = :'motel' and user_id = :V), 60);
select test.eq('usd edit: the balance uses the new CAD value', test.bal(:V), 84);
select test.raises('usd edit: needs the CAD value', format(
  'select public.update_expense(%L, %L, 120, %L, %L, p_currency => %L)', :'motel', 'Motel', :U,
  jsonb_build_array(jsonb_build_object('user_id', :U, 'amount', 60), jsonb_build_object('user_id', :V, 'amount', 60)), 'USD'));
select test.raises('usd edit: a real currency code', format(
  'select public.update_expense(%L, %L, 120, %L, %L, p_currency => %L, p_cad_amount => 168)', :'motel', 'Motel', :U,
  jsonb_build_array(jsonb_build_object('user_id', :U, 'amount', 60), jsonb_build_object('user_id', :V, 'amount', 60)), 'us dollars'));
select (public.update_expense(:'motel', 'Motel', 150, :U, jsonb_build_array(
  jsonb_build_object('user_id', :U, 'amount', 75), jsonb_build_object('user_id', :V, 'amount', 75)))).id is not null as now_cad;
select test.eq('cad edit: the CAD value is the amount', (select cad_amount from public.expenses where id = :'motel' and currency = 'CAD'), 150);
select test.eq('cad edit: balance', test.bal(:V), 75);


-- 22. delete my account (030): only once square everywhere; leave groups, wipe the profile, keep the history
reset role;
insert into auth.users (id, email) values
  ('99999999-0000-0000-0000-000000000007', 'w@test.dev'),
  ('99999999-0000-0000-0000-000000000008', 'z@test.dev');
insert into public.groups (id, name, created_by) values
  ('99999999-0000-0000-0000-0000000000a7', 'Book club', '99999999-0000-0000-0000-000000000007'),
  ('99999999-0000-0000-0000-0000000000a8', 'Solo', '99999999-0000-0000-0000-000000000007');
insert into public.group_members (group_id, user_id) values
  ('99999999-0000-0000-0000-0000000000a7', '99999999-0000-0000-0000-000000000007'),
  ('99999999-0000-0000-0000-0000000000a7', '99999999-0000-0000-0000-000000000008'),
  ('99999999-0000-0000-0000-0000000000a8', '99999999-0000-0000-0000-000000000007');
set role authenticated;
\set W '''99999999-0000-0000-0000-000000000007'''
\set Z '''99999999-0000-0000-0000-000000000008'''
\set G7 '''99999999-0000-0000-0000-0000000000a7'''
\set G8 '''99999999-0000-0000-0000-0000000000a8'''
select test.login(:W);
select public.create_expense('Books', 20, :W, jsonb_build_array(
  jsonb_build_object('user_id', :W, 'amount', 10), jsonb_build_object('user_id', :Z, 'amount', 10)), :G7) is not null as created;
select test.raises('delete account: not while someone owes you', 'select public.prepare_account_deletion()');
select test.login(:Z);
select public.create_expense('Lunch', 20, :Z, jsonb_build_array(
  jsonb_build_object('user_id', :W, 'amount', 10), jsonb_build_object('user_id', :Z, 'amount', 10))) is not null as created;
select test.login(:W);
select test.eq('delete account: square overall', test.bal(:Z), 0);
select test.raises('delete account: not while a group is off (owed in one, owing outside)', 'select public.prepare_account_deletion()');
select test.login(:Z);
select public.settle_up(:Z, :W, 10, :G7) is not null as settled;
select test.login(:W);
select public.settle_up(:W, :Z, 10) is not null as settled;
select public.save_push_subscription('https://fcm.googleapis.com/fcm/send/phone-w', 'k', 'a') as saved;
insert into public.expense_templates (user_id, name, title) values (:W, 'Books', 'Books');
select public.prepare_account_deletion() as prepared;
reset role;
select test.eq('delete account: left every group', (select count(*) from public.group_members where user_id = :W), 0);
select test.eq('delete account: a group only they were in goes', (select count(*) from public.groups where id = :G8), 0);
select test.eq('delete account: shared groups stay', (select count(*) from public.group_members where group_id = :G7), 1);
select test.eq('delete account: profile wiped', (select count(*) from public.users
  where id = :W and name = 'Deleted user' and username is null and email = :W || '@deleted.invalid'), 1);
select test.eq('delete account: alerts, templates and notices gone', (select count(*) from public.push_subscriptions where user_id = :W)
  + (select count(*) from public.expense_templates where user_id = :W) + (select count(*) from public.notifications where user_id = :W), 0);
set role authenticated;
select test.login(:Z);
select test.eq('delete account: the others keep the history', (select count(*) from public.expenses where title in ('Books', 'Lunch')), 2);
select test.eq('delete account: still square', test.bal(:W), 0);
select test.eq('delete account: nobody finds them', (select count(*) from public.search_users('deleted')), 0);


-- 23. guests (030, 033): whoever opens the link made for a guest can say "that's me" and take over their expenses
reset role;
insert into auth.users (id, email, raw_user_meta_data) values
  ('99999999-0000-0000-0000-000000000009', 'h@test.dev', '{}'),
  ('99999999-0000-0000-0000-00000000000a', 'n@test.dev', '{}'),
  ('99999999-0000-0000-0000-00000000000b', 'guest-1@guest.invalid', '{"name": "Sam"}'),
  ('99999999-0000-0000-0000-00000000000c', 'guest-2@guest.invalid', '{"name": "Pat"}');
update public.users set is_guest = true where email like 'guest-%';  -- what the guest function does
insert into public.groups (id, name, created_by) values
  ('99999999-0000-0000-0000-0000000000a9', 'Cabin', '99999999-0000-0000-0000-000000000009');
insert into public.group_members (group_id, user_id, joined_at) values
  ('99999999-0000-0000-0000-0000000000a9', '99999999-0000-0000-0000-000000000009', now() - interval '1 week'),
  ('99999999-0000-0000-0000-0000000000a9', '99999999-0000-0000-0000-00000000000b', now()),
  ('99999999-0000-0000-0000-0000000000a9', '99999999-0000-0000-0000-00000000000c', now());
insert into public.group_invites (id, group_id, created_by, guest_id) values  -- "Send link" on Sam (033)
  ('33333333-3333-3333-3333-333333333333', '99999999-0000-0000-0000-0000000000a9', '99999999-0000-0000-0000-000000000009', '99999999-0000-0000-0000-00000000000b');
set role authenticated;
\set H '''99999999-0000-0000-0000-000000000009'''
\set N '''99999999-0000-0000-0000-00000000000a'''
\set SAM '''99999999-0000-0000-0000-00000000000b'''
\set PAT '''99999999-0000-0000-0000-00000000000c'''
\set G9 '''99999999-0000-0000-0000-0000000000a9'''
\set I3 '''33333333-3333-3333-3333-333333333333'''
select test.login(:H);
select public.create_expense('Cabin', 300, :H, jsonb_build_array(
  jsonb_build_object('user_id', :H, 'amount', 150), jsonb_build_object('user_id', :SAM, 'amount', 150)), :G9) is not null as created;
select public.create_expense('Gas', 60, :SAM, jsonb_build_array(
  jsonb_build_object('user_id', :H, 'amount', 30), jsonb_build_object('user_id', :SAM, 'amount', 30)), :G9) is not null as created;
select public.settle_up(:SAM, :H, 20, :G9) is not null as settled;
select test.eq('guest: Sam owes 150 - 30 - 20', test.bal(:SAM), 100);
select test.raises('claim: not with a link made for someone else', format('select public.claim_guest(%L, %L)', :I3, :PAT));
select test.login(:N);
select test.eq('guest: not in search', (select count(*) from public.search_users('pat')), 0);
select public.join_group(:I3) = :G9 as joined;
select public.settle_up(:N, :SAM, 5) is not null as settled;  -- becomes a payment to themselves
select test.login(:H);
select public.create_expense('Wood', 30, :H, jsonb_build_array(
  jsonb_build_object('user_id', :H, 'amount', 10), jsonb_build_object('user_id', :SAM, 'amount', 10),
  jsonb_build_object('user_id', :N, 'amount', 10)), :G9) is not null as created;
select test.login(:N);
select test.raises('claim: needs a working invite', format('select public.claim_guest(%L, %L)', '44444444-4444-4444-4444-444444444444', :SAM));
select test.raises('claim: only a guest', format('select public.claim_guest(%L, %L)', :I3, :H));
select test.raises('claim: Sam''s link can''t take Pat', format('select public.claim_guest(%L, %L)', :I3, :PAT));
select public.claim_guest(:I3, :SAM) = :G9 as claimed;
select test.raises('claim: a link works once', format('select public.claim_guest(%L, %L)', :I3, :SAM));
select test.login(:H);  -- any member can make a link, but not use one on themselves (034)
insert into public.group_invites (id, group_id, created_by, guest_id) values ('55555555-5555-5555-5555-555555555555', :G9, :H, :PAT);
select test.raises('claim: not by a member who made the link', format('select public.claim_guest(%L, %L)', '55555555-5555-5555-5555-555555555555', :PAT));
select test.login(:N);
select test.raises('claim: not by someone already in the group', format('select public.claim_guest(%L, %L)', '55555555-5555-5555-5555-555555555555', :PAT));
select test.login(:H);
select test.eq('claim: Sam''s debt is now N''s, plus N''s own share', test.bal(:N), 120);
select test.eq('claim: the group agrees', test.gbal(:G9, :N), -120);
select id as wood from public.expenses where title = 'Wood' \gset
select test.eq('claim: one share each when both were in it', (select count(*) from public.expense_splits where expense_id = :'wood'), 2);
select test.eq('claim: those shares add up', (select owed_amount from public.expense_splits where expense_id = :'wood' and user_id = :N), 20);
select test.eq('claim: Sam has left the group, Pat stays', (select count(*) from public.group_members where group_id = :G9), 3);
reset role;
select test.eq('claim: Sam is gone entirely', (select count(*) from public.users where id = :SAM) + (select count(*) from auth.users where id = :SAM), 0);
select test.eq('claim: no payment to themselves left', (select count(*) from public.settlements where from_user_id = to_user_id), 0);
select test.eq('claim: the group is told', (select count(*) from public.notifications where user_id = :H and type = 'member_joined' and body like '%“Sam”%'), 1);

-- 24. Alerts from the database (031). Every notice above already went through poke_push (a no-op
--     here, no pg_net). Which kinds to mute is your own setting only.
select test.eq('poke: one trigger on notifications, which sees the new rows (034)', (select count(*) from pg_trigger where tgname = 'notifications_push' and tgnewtable = 'new_rows'), 1);
set role authenticated;
select test.login(:A);
update public.users set push_mute = '{payments,comments}' where id = :A;
update public.users set push_mute = '{expenses}' where id = :B;  -- not mine: RLS changes nothing
reset role;
select test.eq('mute: mine is saved', (select cardinality(push_mute) from public.users where id = :A), 2);
select test.eq('mute: not someone else''s', (select cardinality(push_mute) from public.users where id = :B), 0);

-- 25. Review fixes (032, 033)
reset role;
insert into auth.users (id, email) values
  ('99999999-0000-0000-0000-000000000011', 'r1@test.dev'),
  ('99999999-0000-0000-0000-000000000012', 'r2@test.dev'),
  ('99999999-0000-0000-0000-000000000013', 'r3@test.dev');
insert into public.groups (id, name, created_by) values
  ('99999999-0000-0000-0000-0000000000b1', 'Flat', '99999999-0000-0000-0000-000000000011'),
  ('99999999-0000-0000-0000-0000000000b2', 'Trip', '99999999-0000-0000-0000-000000000011');
insert into public.group_members (group_id, user_id) values
  ('99999999-0000-0000-0000-0000000000b1', '99999999-0000-0000-0000-000000000011'),
  ('99999999-0000-0000-0000-0000000000b1', '99999999-0000-0000-0000-000000000012'),
  ('99999999-0000-0000-0000-0000000000b2', '99999999-0000-0000-0000-000000000011'),
  ('99999999-0000-0000-0000-0000000000b2', '99999999-0000-0000-0000-000000000012');
set role authenticated;
\set R1 '''99999999-0000-0000-0000-000000000011'''
\set R2 '''99999999-0000-0000-0000-000000000012'''
\set R3 '''99999999-0000-0000-0000-000000000013'''
\set GA '''99999999-0000-0000-0000-0000000000b1'''
\set GB '''99999999-0000-0000-0000-0000000000b2'''
select test.login(:R1);
-- repeats can't restart in the past (run_recurring would bill every missed month at once)
select (public.create_expense('Old gym', 40, :R1, jsonb_build_array(jsonb_build_object('user_id', :R1, 'amount', 20),
  jsonb_build_object('user_id', :R2, 'amount', 20)), :GA, p_spent_on => (current_date - interval '3 months')::date)).id as oldgym \gset
select test.raises('repeat: can''t turn on for an old one', format('select public.set_expense_repeat(%L, %L)', :'oldgym', 'monthly'));
select (public.create_expense('Wifi', 40, :R1, jsonb_build_array(jsonb_build_object('user_id', :R1, 'amount', 20),
  jsonb_build_object('user_id', :R2, 'amount', 20)), :GA, p_is_recurring => true, p_recurrence_interval => 'monthly')).id as wifi \gset
select test.raises('repeat: can''t move a repeating one back', format('select public.update_expense(%L, %L, 40, %L, %L, p_spent_on => %L)',
  :'wifi', 'Wifi', :R1, jsonb_build_array(jsonb_build_object('user_id', :R1, 'amount', 20), jsonb_build_object('user_id', :R2, 'amount', 20)),
  (current_date - interval '3 months')::date));
update public.expenses set spent_on = current_date - 90 where id = :'wifi';
select (public.create_expense('Gym', 40, :R1, jsonb_build_array(jsonb_build_object('user_id', :R1, 'amount', 20),
  jsonb_build_object('user_id', :R2, 'amount', 20)), :GA, p_is_recurring => true, p_recurrence_interval => 'monthly',
  p_spent_on => (current_date - 20))).id as gym \gset
select test.raises('repeat: monthly to weekly can''t backfill weeks (034)', format('select public.set_expense_repeat(%L, %L)', :'gym', 'weekly'));
select public.set_expense_repeat(:'gym', 'yearly') as fine;
select test.eq('repeat: nor directly', (select count(*) from public.expenses where id = :'wifi' and spent_on = current_date), 1);
delete from public.expenses where id in (:'oldgym', :'wifi', :'gym');
-- someone taken out of an expense is told
select (public.create_expense('Taxi', 20, :R1, jsonb_build_array(jsonb_build_object('user_id', :R1, 'amount', 10),
  jsonb_build_object('user_id', :R2, 'amount', 10)), :GA)).id as taxi \gset
select public.update_expense(:'taxi', 'Taxi', 20, :R1, jsonb_build_array(jsonb_build_object('user_id', :R1, 'amount', 20))) is not null as edited;
reset role;
select test.eq('edit: whoever is taken out is told', (select count(*) from public.notifications where user_id = :R2 and body like '%not in it any more%'), 1);
set role authenticated;
-- R2 owes 30 in Flat, R1 owes 10 in Trip: paying the 20 overall squares both groups, one notice
select test.login(:R1);
select public.create_expense('Rent', 60, :R1, jsonb_build_array(jsonb_build_object('user_id', :R1, 'amount', 30),
  jsonb_build_object('user_id', :R2, 'amount', 30)), :GA) is not null as created;
select test.login(:R2);
select public.create_expense('Ferry', 20, :R2, jsonb_build_array(jsonb_build_object('user_id', :R1, 'amount', 10),
  jsonb_build_object('user_id', :R2, 'amount', 10)), :GB) is not null as created;
select test.eq('settle all: R2 owes 20 overall', test.bal(:R1), -20);
reset role;
select count(*) as before_pay from public.notifications where user_id = :R1 and type = 'payment' \gset
set role authenticated;
select test.raises('settle: under a cent is refused', format('select public.settle_up(%L, %L, 0.004)', :R2, :R1));
select public.settle_up(:R2, :R1, 20) is not null as settled;
select test.eq('settle all: Flat square', test.gbal(:GA, :R2), 0);
select test.eq('settle all: Trip square', test.gbal(:GB, :R2), 0);
select test.eq('settle all: square overall', test.bal(:R1), 0);
reset role;
select test.eq('settle all: one notice', (select count(*) from public.notifications where user_id = :R1 and type = 'payment') - :before_pay, 1);
select test.eq('settle: no $0.00 rows', (select count(*) from public.settlements where amount <= 0), 0);
-- what a client can't change about itself or a group
set role authenticated;
select test.login(:R2);
update public.groups set created_by = :R2 where id = :GA;
update public.users set is_guest = true, email = 'r1@test.dev' where id = :R2;
reset role;
select test.eq('pinned: group creator', (select count(*) from public.groups where id = :GA and created_by = :R1), 1);
select test.eq('pinned: email and guest flag', (select count(*) from public.users where id = :R2 and email = 'r2@test.dev' and not is_guest), 1);
-- profiles: only people you share something with
set role authenticated;
select test.eq('profiles: a groupmate sees me', (select count(*) from public.users where id = :R1), 1);
select test.login(:R3);
select test.eq('profiles: a stranger doesn''t', (select count(*) from public.users where id = :R1), 0);
select test.eq('profiles: I see myself', (select count(*) from public.users where id = :R3), 1);
-- deleting an account stops its repeats
select public.create_expense('Netflix', 20, :R3, jsonb_build_array(jsonb_build_object('user_id', :R3, 'amount', 20)),
  p_is_recurring => true, p_recurrence_interval => 'monthly') is not null as created;
select public.prepare_account_deletion() as prepared;
reset role;
select test.eq('delete account: its repeats stop', (select count(*) from public.expenses where paid_by = :R3 and is_recurring), 0);
-- every other-currency expense has its CAD amount; a CAD one's is its total
select id as rent from public.expenses where title = 'Rent' \gset
select test.raises('cad: required for other currencies', format('update public.expenses set currency = %L, cad_amount = null where id = %L', 'USD', :'rent'));
update public.expenses set cad_amount = 1 where id = :'rent';
select test.eq('cad: a CAD one is its total', (select cad_amount from public.expenses where id = :'rent'), 60);

-- 24. guests outside groups (035): only whoever added them sees them and sends the link; one use
reset role;
insert into auth.users (id, email, raw_user_meta_data) values
  ('77777777-0000-0000-0000-000000000001', 'o1@test.dev', '{}'),
  ('77777777-0000-0000-0000-000000000002', 'o2@test.dev', '{}'),
  ('77777777-0000-0000-0000-000000000003', 'guest-3@guest.invalid', '{"name": "Kim"}');
update public.users set is_guest = true, guest_of = '77777777-0000-0000-0000-000000000001' where id = '77777777-0000-0000-0000-000000000003';
set role authenticated;
\set O1 '''77777777-0000-0000-0000-000000000001'''
\set O2 '''77777777-0000-0000-0000-000000000002'''
\set KIM '''77777777-0000-0000-0000-000000000003'''
select test.login(:O2);
select test.eq('outside guest: a stranger can''t see them', (select count(*) from public.users where id = :KIM), 0);
select test.raises('outside guest: only whoever added them sends a link', format('select public.guest_link(%L)', :KIM));
select test.login(:O1);
select test.eq('outside guest: whoever added them sees them', (select count(*) from public.users where id = :KIM), 1);
select public.create_expense('Concert', 80, :O1, jsonb_build_array(
  jsonb_build_object('user_id', :O1, 'amount', 40), jsonb_build_object('user_id', :KIM, 'amount', 40))) is not null as created;
select test.eq('outside guest: Kim owes 40', test.bal(:KIM), 40);
select public.guest_link(:KIM) as kim_link \gset
select test.raises('outside guest: not claimed by whoever sent it', format('select public.claim_guest_link(%L)', :'kim_link'));
select test.login(:O2);
select test.eq('outside guest: the link says who', (select count(*) from public.peek_guest_link(:'kim_link') where guest_name = 'Kim'), 1);
select public.claim_guest_link(:'kim_link');
select test.raises('outside guest: a link works once', format('select public.claim_guest_link(%L)', :'kim_link'));
select test.login(:O1);
select test.eq('outside guest: Kim''s debt is O2''s now', test.bal(:O2), 40);
select test.eq('outside guest: O1 is told', (select count(*) from public.notifications where user_id = :O1 and type = 'member_joined'), 1);
reset role;
select test.eq('outside guest: the guest login is gone', (select count(*) from auth.users where id = :KIM), 0);
update public.users set guest_of = :O2 where id = :O1;  -- as the owner: allowed
set role authenticated;
select test.login(:O1);
update public.users set guest_of = null, is_guest = true where id = :O1;
reset role;
select test.eq('pinned: guest_of', (select count(*) from public.users where id = :O1 and guest_of = :O2 and not is_guest), 1);

reset role;
\echo 'money tests: all passed'
