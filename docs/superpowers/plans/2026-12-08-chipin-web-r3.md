# ChipIn Web R3 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (Native: Deepak asked on 2026-12-08 to "implement all the features as planned and keep testing and pushing"). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make ChipIn work for a real group of ~10 friends: payments that settle the right group, undoable payments, account recovery, notifications, one-off splits with a friend, repeating bills, an install prompt, lock-screen alerts, receipt photos, other currencies, guests, and deleting groups and accounts.

**Architecture:** React 19 PWA in `web/` on Supabase. Every money and permission rule lives in Postgres (SECURITY DEFINER RPCs plus per-operation RLS); the client only selects and calls RPCs. Notifications are rows written by database triggers. The app refreshes when one arrives (Supabase Realtime), and a push Edge Function sends the same rows to phones.

**Tech Stack:** Vite 8, React 19, TypeScript, supabase-js 2, vite-plugin-pwa (generateSW), Postgres 17 (Supabase), pg_cron, Supabase Edge Functions (Deno, WebCrypto).

**Spec:** the 2026-12-08 gap analysis in the conversation, reproduced as "Scope" below.

## Scope (the analysis, as a user)

1. Paying someone from Home or their page must clear the debt in the group where it was owed.
2. A payment recorded by mistake can be removed.
3. Forgot password, set a new password, change password.
4. In-app notifications (who added, edited or deleted what; payments; comments; joins), with a dot on Activity and a live refresh.
5. The app refreshes when you come back to it.
6. Split with one friend outside any group.
7. Repeating expenses (weekly, monthly, yearly).
8. "Install app" on Android and desktop; an Add to Home Screen how-to on iPhone.
9. Lock-screen push notifications.
10. Keep the receipt photo with the expense.
11. Expenses in other currencies.
12. Guests: people without an account yet, who can later claim their place.
13. Delete a group; delete your account.
14. Keep the free Supabase project from pausing (Vercel cron; goes live with the deploy, which still needs Deepak).

## Global Constraints

- Look is locked: dark base, orange `--accent` for anything you tap, blue `--pos` owed to you, red `--neg` you owe, violet `--violet` groups, people and spending, gold `--gold` score, budgets and highlights.
- Money: integer cents in the client, `numeric(10,2)` in Postgres. Balances only from `get_balances` / `group_balances` (CAD).
- No new npm dependencies. Edge Functions use WebCrypto only.
- No secret values in the repo, notes or chat. Never print the anon key or `.env.local`.
- Every migration must run on the local PG17 runner (`sh supabase/tests/run.sh`). Guard Supabase-only objects (storage, pg_cron, the realtime publication) with existence checks.
- The frozen iOS app must keep working. It reads `settlements` and `groups`, inserts `groups` and `group_members`, and calls `create_expense`, `settle_up`, `get_balances`, `group_balances`, `join_group`, `search_users` and `find_user_by_email`. Those signatures and writes stay.
- Live DB: `supabase db query --linked -f <file>`, then `supabase migration repair --status applied NNN --linked`, then verify with queries.
- After every phase: `npx tsc -b`, `npx vitest run`, `npx vite build`, `npx oxlint src`, `sh supabase/tests/run.sh`, a demo-mode check (`/?mock`, 390×844), commit, then push `pwa-rebuild`.

## Review Focus

1. A payment made outside a group when the two people share 0, 1 or several groups, or overpay. Each group should move by exactly what was owed there, the rest stays outside groups, and the global balance is unchanged. Test: Task 2.
2. Editing an expense deletes and re-inserts its splits. That must notify the others as "edited" (not "added") and must never notify the person editing. Test: Task 6.
3. Deleting a group cascades to its expenses. Members should get one "deleted the group" notice, not one per expense. Test: Task 6.
4. A different person signing in on the same phone must not get the previous person's push alerts. Test: Task 12 (`save_push_subscription` moves the endpoint).
5. Foreign-currency expenses: every "your share" figure uses CAD (`owed × cad_amount / total_amount`), while the expense page and the edit form use the original currency. Test: Task 14.

---

## File map

| File | Responsibility |
|---|---|
| `supabase/migrations/024_payments_and_groups.sql` | settle_up allocation, delete_settlement, delete_group, settlements/groups RLS |
| `supabase/migrations/025_notifications.sql` | notification columns, triggers, RLS, realtime |
| `supabase/migrations/026_recurring.sql` | run_recurring, pg_cron job, set_expense_repeat, expenses RLS tightening |
| `supabase/migrations/027_push.sql` | push_subscriptions, save_push_subscription, notifications.pushed_at |
| `supabase/migrations/028_receipts.sql` | receipts bucket + policies, set_expense_receipt |
| `supabase/migrations/029_currency_edit.sql` | update_expense with currency |
| `supabase/migrations/030_accounts_and_guests.sql` | users.is_guest, prepare_account_deletion, claim_guest |
| `supabase/functions/push/{index,webpush}.ts` | send pending notifications as Web Push (RFC 8291/8292) |
| `supabase/functions/delete-account/index.ts` | soft-delete the auth user after prepare_account_deletion |
| `supabase/functions/guest/index.ts` | create a guest user in a group |
| `supabase/tests/money_test.sql` | sections 15–21 |
| `web/src/supabase.ts` | api additions below |
| `web/src/ui.tsx` | PaymentSheet, PasswordForm, refresh(), useInstall, TabBar dot |
| `web/src/push.ts` | client push subscribe/flush |
| `web/public/push-sw.js` | push + notificationclick handlers (importScripts into the generated SW) |
| `web/api/keepalive.ts`, `web/vercel.json` | daily Supabase ping once deployed |
| Screens | App (password recovery, realtime), Home (install card), Tabs (notices, payments, profile), Group (delete), AddExpense (no group, repeat, currency, receipt), Expense (repeat, receipt, currency), Person (payments, CAD shares), More (join/claim) |

## Interfaces (names every task uses)

```ts
// supabase.ts
api.deleteSettlement(id: string): Promise<void>            // rpc delete_settlement
api.deleteGroup(id: string): Promise<void>                 // rpc delete_group
type Notice = { id: string; type: string; reference_id: string | null; actor_id: string | null; body: string | null; is_read: boolean; created_at: string }
api.notices(limit?: number): Promise<Notice[]>; api.unread(): Promise<number>; api.markRead(): Promise<void>
api.friends(me: string): Promise<AppUser[]>                // me + everyone I share a group or balance with
type Repeat = '' | 'weekly' | 'monthly' | 'yearly'
ExpenseInput: + groupId: string | null; repeat?: Repeat; currency?: string; cadCents?: Cents
api.setRepeat(id: string, interval: Repeat): Promise<void> // rpc set_expense_repeat
api.uploadReceipt(expenseId: string, jpeg: Blob): Promise<void>; api.receiptUrl(path: string): Promise<string>
api.rate(from: string): Promise<number>                    // CAD per 1 unit, Frankfurter
api.addGuest(groupId: string, name: string): Promise<AppUser>; api.claimGuest(invite: string, guest: string): Promise<string>
api.deleteAccount(): Promise<void>
// ui.tsx
refresh(): void                                            // window 'chipin:refresh'; useLoad reloads on it and on returning to the app
PaymentSheet({ me, s, who, groupName, onClose, onDone })
PasswordForm({ cta, onDone })
useInstall(): { show: boolean; ios: boolean; prompt(): Promise<void> }
// money.ts
formatMoney(c: Cents, currency?: string): string; toCadCents(c: Cents, rate: number): Cents
// push.ts
pushSupported(): boolean; pushOn(): Promise<boolean>; enablePush(): Promise<void>; disablePush(): Promise<void>; flushPush(): void
```

SQL: `settle_up` (signature unchanged), `delete_settlement(p_id uuid) returns void`, `delete_group(p_id uuid) returns void`, `run_recurring() returns int`, `set_expense_repeat(p_id uuid, p_interval text) returns void`, `save_push_subscription(p_endpoint text, p_p256dh text, p_auth text) returns void`, `set_expense_receipt(p_id uuid, p_path text) returns void`, `update_expense(..., p_currency text default 'CAD', p_cad_amount numeric default null)`, `prepare_account_deletion() returns void`, `claim_guest(p_invite uuid, p_guest uuid) returns uuid`.

---

## Phase 0

### Task 1: Ship what is already built

- [x] Commit the uncommitted R2 web work, the recolour, migrations 022/023, their tests and this plan. Leave out `.omc/`, `supabase/.temp/` and `ChipIn/ChipIn/.claude/`.
- [x] Push `pwa-rebuild`.

## Phase 1: money correctness and accounts

### Task 2: Migration 024, payments and groups

**Files:** create `supabase/migrations/024_payments_and_groups.sql`; test `supabase/tests/money_test.sql` §15–16.

- [x] **Tests first (§15)**: new users X, Y; groups G1 and G2, both {X,Y}. X pays 40 in G1 (20/20) and 10 in G2 (5/5). Y records `settle_up(Y, X, 30)` with no group.
  - `test.gbal(G1, Y) = 0`, `test.gbal(G2, Y) = 0`
  - X sees Y at −5 (overpaid)
  - 3 settlement rows: 20 in G1, 5 in G2, 5 with no group
  - X's `delete_settlement` on the no-group row puts X's view of Y back to 0
  - stranger S cannot delete it, raising `not your payment`
  - a direct `insert into settlements` is rejected
- [x] **Tests (§16)**:
  - `delete_group(G1)` succeeds once every net is 0, and removes its expenses and payments
  - `delete_group` raises `settle up first` while anyone has a balance
  - a plain `delete from groups` by a member leaves the row
  - a non-member's `delete_group` raises
- [x] **settle_up**: same signature. When `p_group_id` is null, it works out the pairwise debt p_from→p_to per group where both are members: splits plus settlements in that group, CAD-converted, kept only when > 0. It allocates largest-first in one `INSERT … SELECT`, so a later statement-level trigger sees the whole payment at once. Any leftover goes in a no-group row. Keep the `is_settled` tick. Return the first row.
- [x] **delete_settlement**: the caller must be `from` or `to`. Delete the row, then clear `is_settled` for that pair if they are no longer square.
- [x] **delete_group**: the caller must be a member and every `group_balances` net must be 0. Delete the group's settlements, then the group (the cascades take expenses, members and invites).
- [x] **RLS**:
  - drop `settlements_access`; add `settlements_select` (from or to = me)
  - drop `groups_access`; add `groups_select` (creator or member), `groups_insert` (`created_by = auth.uid()`) and `groups_update` (member)
  - no delete policies
- [x] Run `sh supabase/tests/run.sh`. It should print ALL OK.

### Task 3: Undo a payment, delete a group (client)

**Files:** `web/src/{supabase,ui,Tabs,Person,Group,devMock}.ts(x)`.

- [x] `api.deleteSettlement`, `api.deleteGroup`.
- [x] `PaymentSheet`: shows who paid whom, the amount, the date and the group (or "outside groups"). It has a red "Delete payment" button with the confirm copy "Balances go back to how they were before this payment. This can't be undone."
- [x] Wire `PaymentSheet` into Activity, Person and Insights payment rows (turn them into buttons), and show the group name in each payment's sub-line.
- [x] Group settings: add a "Delete group" button, enabled only when every net is 0, with a confirm sheet. It calls `api.deleteGroup` and then `go('/groups')`.
- [x] devMock: handle the `delete_settlement` and `delete_group` RPCs.
- [x] Demo check: deleting a payment changes the balance; Delete group is disabled while balances are open.

### Task 4: Passwords

**Files:** `web/src/{App,ui,Tabs,devMock}.tsx`.

- [x] Login (sign-in mode) gets a "Forgot password?" link, which calls `supabase.auth.resetPasswordForEmail(email, { redirectTo: location.origin + '/' })`. On success: "Check your email for a reset link."
- [x] App: `onAuthStateChange` event `PASSWORD_RECOVERY` shows a "Set a new password" screen built from `PasswordForm`, which calls `supabase.auth.updateUser({ password })`.
- [x] Profile: a "Change password" card built from `PasswordForm`. Rules: 6+ characters, both boxes match.
- [x] devMock: `PUT /auth/v1/user` and `POST /auth/v1/recover`.

### Task 5: Ship phase 1

- [x] All checks pass.
- [x] Apply 024 live and repair the migration log.
- [x] Verify the live policies and that row counts are unchanged.
- [x] Commit and push.

## Phase 2: staying in sync

### Task 6: Migration 025, notifications

**Files:** create `025_notifications.sql`; test §17.

- [x] **Columns**: `notifications.actor_id uuid references users on delete set null`, `notifications.body text`.
- [x] **RLS**: own rows only for select, update and delete; no insert policy.
- [x] **Helpers**: `short_name(uuid)` (first name, else username, else the part of the email before @) and `money_text(numeric)` (e.g. `$1,234.50`).
- [x] **Triggers** (all SECURITY DEFINER; actor = `coalesce(auth.uid(), expenses.created_by)`):
  - `expense_splits` after insert, per row: type `expense_added` when `expenses.created_at = now()`, otherwise `expense_edited`. Body `Anshul added “Groceries” · your share $20.00`; for the payer, `· you paid $60.00`. Skip the actor.
  - `expenses` before delete, per row: tell participants `X deleted “T”`. Skip when the `chipin.quiet` setting is `on`.
  - `groups` before delete: set `chipin.quiet` on for the transaction and tell the other members `X deleted the group “N”`.
  - `comments` after insert: tell the payer and participants except the author `X commented on “T”: <first 60 chars>`.
  - `settlements` after insert and after delete, per statement with transition tables: one notice per pair to the other party (`X recorded paying you $50.00`, `X marked your $50.00 payment as received`, `X removed a $50.00 payment`).
  - `group_members` after insert: tell the added person `X added you to “N”`, and the other members `Y joined “N”`.
- [x] **Realtime**: add `notifications` to `supabase_realtime` if that publication exists.
- [x] **Tests (§17)**:
  - B gets 1 `expense_added` and A gets 0
  - an edit gives B an `expense_edited` and gives A nothing
  - a comment notifies the payer
  - a payment notifies the other party
  - deleting a group gives exactly 1 notice per other member, none per expense
  - a user cannot insert a notification
  - a user can mark their own as read

### Task 7: Notices in the app + live refresh

**Files:** `web/src/{supabase,ui,App,Tabs,devMock}.tsx`.

- [x] Add `api.notices`, `api.unread` (head count of unread) and `api.markRead`.
- [x] `useLoad` reloads on `chipin:refresh` and when the page becomes visible again. `refresh()` dispatches the event.
- [x] App: subscribe to `postgres_changes` INSERT on `notifications` filtered to `user_id=eq.<me>` and call `refresh()` (skip in demo mode).
- [x] TabBar: an orange dot on Activity while unread > 0. Set `navigator.setAppBadge(n)` / `clearAppBadge()` where supported.
- [x] Activity: a "For you" list (latest 20, unread in bold) above the feed. Icon by type. Tapping opens `/e/<reference_id>`, otherwise `/p/<actor_id>`. Once loaded, `markRead()` runs and the dot updates.

### Task 8: Split with a friend outside any group

**Files:** `web/src/{AddExpense,supabase,devMock}.tsx`.

- [x] `api.friends(me)`.
- [x] In AddExpense, a `NONE = 'none'` chip "👤 No group" sits before "＋ New group". Choosing it lists `api.friends`, with only you ticked.
- [x] `groupId: null` is sent when NONE.
- [x] Editing or duplicating an expense with no group opens with NONE.
- [x] After saving, go to `/p/<other>` when there's one other person, otherwise `/`.
- [x] Hint when you have no friends yet: "You haven't split with anyone yet. Make a group and invite them first."

### Task 9: Migration 026 + repeating expenses

**Files:** create `026_recurring.sql`; test §18; `web/src/{AddExpense,Expense,supabase,devMock}.tsx`.

- [x] **`next_due(date, text)`**: weekly = +7 days, biweekly = +14, monthly = +1 month, yearly = +1 year, daily = +1.
- [x] **`run_recurring()`**: loops until nothing is due.
  - For each `is_recurring` expense whose next date ≤ `current_date`, copy the row (same creator, payer, group, amounts, currency, category, `spent_on` = the next date) and its splits.
  - Clear the flag on the old row; the newest copy carries it.
  - Stop the chain (clear the flag) if any participant has left the group.
  - Return the number of copies.
- [x] **pg_cron**: when available, schedule job `chipin-recurring` at `10 8 * * *` (just after midnight in Vancouver).
- [x] **`set_expense_repeat(p_id, p_interval)`**: '' or null turns repeating off. Allowed callers: the payer, the creator, or a member of the expense's group.
- [x] **Expenses RLS**: today any member can rewrite `cad_amount`, which changes everyone's balance. iOS *does* update expenses directly (`ExpenseService.updateExpense`), so the update policy stays and a `keep_expense_money` BEFORE UPDATE trigger resets amounts, payer, group and repeat on direct client writes (only wording sticks; RPCs run as the owner and pass). Direct update/delete of `expense_splits` and `expense_items` is dropped instead (nothing uses it).
- [x] **Tests (§18)**:
  - a monthly expense dated 2 months back yields 2 copies, with the flag only on the newest
  - running again yields 0
  - a copy's splits equal the original's
  - a direct `update expenses` changes nothing
  - an outsider cannot `set_expense_repeat`
- [x] **Client**:
  - AddExpense: a "Repeats" pill row (Never, Weekly, Monthly, Yearly) feeding `p_is_recurring` / `p_recurrence_interval`; editing calls `api.setRepeat` when it changed
  - Expense page: a "🔁 Repeats monthly · next <date>" line with a Stop button

### Task 10: Install prompt

**Files:** `web/src/{ui,Home,Tabs}.tsx`.

- [x] `useInstall` captures `beforeinstallprompt` at module load. `show` = not running standalone and (an install prompt is available or it's iOS Safari).
- [x] Home card "📲 Put ChipIn on your home screen" with a dismiss ✕ (stored as `localStorage.installDismissed`). Tapping it calls `prompt()`, or on iOS opens a sheet: Share ⎋ → Add to Home Screen.
- [x] Profile Tools row with the same action.

### Task 11: Ship phase 2

- [x] All checks pass.
- [x] Apply 025 and 026 live; enable pg_cron.
- [x] Verify the triggers, the cron job and the publication.
- [x] Commit and push.

## Phase 3: bigger pieces

### Task 12: Lock-screen push

**Files:** `027_push.sql`, `supabase/functions/push/{index,webpush}.ts`, `web/src/push.ts`, `web/public/push-sw.js`, `web/vite.config.ts` (`workbox.importScripts: ['push-sw.js']`), `web/src/Tabs.tsx` (Profile toggle), `web/src/supabase.ts` (call `flushPush()` after a mutation that notifies someone).

- [x] **027**:
  - `push_subscriptions(endpoint unique, p256dh, auth, user_id)` with RLS for select and delete own
  - `save_push_subscription` deletes any row with that endpoint (any user), then inserts it for me
  - `notifications.pushed_at timestamptz`
- [x] **`webpush.ts`**: aes128gcm encryption (RFC 8291) and a VAPID ES256 JWT (RFC 8292), WebCrypto only. A test checks it against the RFC 8291 §5 example: given the RFC's keys and salt, the body must equal the RFC's ciphertext.
- [x] **`push` function** (JWT required):
  - claim the caller's own notices (`actor_id = caller`, `pushed_at is null`, from the last 10 minutes) by setting `pushed_at`
  - send each one to the recipient's subscriptions
  - delete subscriptions that answer 404 or 410
  - return `{ sent }`
- [x] **VAPID keys**: generated locally with Node crypto. The private key goes only into `supabase secrets`; the public key goes into `.env.local` as `VITE_VAPID_PUBLIC_KEY`.
- [x] **Profile toggle** "Notifications on this phone". On iOS when not installed, show "Add ChipIn to your Home Screen first."
- [x] Known gap: repeating copies made by the nightly job only show in the app (there's no signed-in caller to flush them).

### Task 13: Receipt photos

- [x] **028**:
  - private bucket `receipts`; object path `<expense_id>/receipt.jpg`
  - select, insert and delete allowed only when the expense is visible to the caller
  - `set_expense_receipt(p_id, p_path)`: path must start with `<p_id>/`; same callers as `set_expense_repeat`
- [x] **Client**:
  - a scanned receipt uploads after save
  - Expense page: "📎 Add receipt photo" / show photo (signed URL) / remove
- [x] **Test**: `set_expense_receipt` rejects another expense's path and an outsider.

### Task 14: Other currencies

- [x] **029**: `update_expense` gains `p_currency`, `p_cad_amount`. Same rules as `create_expense`: a non-CAD currency needs `p_cad_amount`. The old 8-argument version is dropped.
- [x] **Tests**: editing a USD expense keeps USD, and balances use the CAD amount.
- [x] **Client**:
  - AddExpense: a currency select (CAD, USD, EUR, GBP, INR, MXN, JPY, AUD, CHF, CNY). The rate is fetched from `api.frankfurter.app` and can be edited.
  - shares are shown in that currency, and the save sends `cadCents`
  - `allSplits` and `myShares` return CAD cents (via `expenses(total_amount,cad_amount)`)
  - the expense page shows splits in the original currency
- [x] **Unit tests**: `formatMoney`, `toCadCents`.

### Task 15: Delete my account

- [x] **030 `prepare_account_deletion()`**:
  - every balance must be 0
  - leave all groups, deleting groups where I'm the only member
  - anonymise the users row (name 'Deleted user'; username, Interac and avatar cleared; email `<id>@deleted.invalid`)
  - delete my subscriptions, templates and notifications
- [x] **`delete-account` function**: calls the RPC as the user, then `auth.admin.deleteUser(id, true)` (soft delete, which keeps foreign keys valid).
- [x] **Profile**: a "Delete my account" button with a confirm sheet, then sign out.

### Task 16: Guests

- [x] **030**: `users.is_guest boolean default false`.
- [x] **`claim_guest(p_invite, p_guest)`**:
  - the invite must be valid, the guest must be a guest member of that group, and the caller must be a member
  - move every reference from the guest to the caller (expenses paid_by/created_by, splits with same-expense merge, items, settlements, comments, reactions, group_members)
  - delete the guest's users row
  - return the group id
- [x] **`guest` function**:
  - the caller must be a group member
  - create an auth user `guest-<uuid>@guest.invalid` (confirmed, no password, name from the request)
  - set `is_guest`, add them to the group
- [x] **Group screen**: "Add someone without the app" (name), with a "guest" tag in lists.
- [x] **Join screen**: when the group has guests, ask "Are you one of these people?", then claim or skip.
- [x] **Tests**: claiming moves the balances and merges duplicate splits; claiming a non-guest or with a bad invite raises.

### Task 17: Keep-alive (deploy-ready)

- [x] `web/api/keepalive.ts` GETs `<SUPABASE_URL>/rest/v1/groups?select=id&limit=1` with the anon key from env.
- [x] `vercel.json`: `crons` at `0 12 * * *`, and the SPA rewrite excludes `/api/`.
- [x] Not deployed: deploying needs Deepak.

### Task 18: Ship phase 3

- [x] All checks pass.
- [x] Apply 027–030; set the VAPID secrets; deploy `push`, `delete-account` and `guest`; verify each.
- [x] Commit and push.

### Task 19: Independent review and wrap-up

- [x] A fresh reviewer reads the whole branch diff, especially the RLS and SECURITY DEFINER functions.
- [x] Fix what holds up, re-run every check, push.
- [x] Update the vault daily note, Active Priorities and memory.

## Phase 4: feels like an app (asked 2026-12-08: "do it all", MDN PWA guide + whatpwacando.today)

Picked from those two sites because they fit a bill-splitter used mostly on iPhone, some Android (Pixel): app shortcuts, share target, launch handler, badging, notifications, offline, persistent storage, vibration (Android only), contact picker (Android only), view transitions (already in). Skipped: geolocation, Bluetooth/NFC/USB, wake lock, file and protocol handling, background fetch, periodic sync, payment request (nothing to buy), passkeys (needs the deployed domain set in Supabase first, so it waits for the deploy). Lazy-loading screens skipped: the whole app is about 155 KB of JS gzipped and precached by the service worker, so splitting saves under 30 ms of parsing. Revisit past ~300 KB.

### Task 20: Alerts arrive without anyone's app open (031)

- [x] **031**: install `pg_net` where available. `poke_push()` AFTER INSERT ON notifications, per statement, at most once per transaction (`chipin.poked`): `net.http_post` to `<project_url>/functions/v1/push` with header `x-push-key`, both read from Vault (`project_url`, `push_hook_key`). Any failure is swallowed so a money write never fails because of alerts. A no-op where `net` or `vault` is missing (local runner).
- [x] **031**: `users.push_mute text[] not null default '{}'`, values among `expenses`, `payments`, `comments`, `groups`. Own row only (existing `users_modify` policy).
- [x] **push function**: only the `x-push-key` header (secret `PUSH_HOOK_KEY`) may call it. Skip a notice when its kind is in the recipient's `push_mute`. Payload carries `count` = the recipient's unread count; the service worker sets the home-screen badge from it.
- [x] **Client**: drop `flush`/`told` (the database pokes now).
- [x] **Live**: apply 031, put both Vault secrets and `PUSH_HOOK_KEY` in place without printing them, deploy push, then check one direct `net.http_post` returns 200 `{"sent":0}` and a call without the key returns 401.
- [x] **Test §24**: 031 runs on the local runner; a user can set their own `push_mute` and not someone else's.

### Task 21: Install, shortcuts, Android steps

- [x] Manifest: `id`, `scope`, `lang`, `orientation: portrait`, `categories: [finance]`, `launch_handler.client_mode: [navigate-existing, auto]`, `shortcuts` (Add expense `/add`, Activity, Groups).
- [x] `useInstall` → `{ show, how: 'ios' | 'android' | null, prompt }`. `InstallSheet({ how })` replaces `IosInstallSheet`. Android without the browser prompt: "Tap ⋮ at the top right of Chrome, then Add to home screen (or Install app), then Install."
- [x] Blocked alerts help per platform (iPhone Settings → Notifications → ChipIn; Android Chrome ⋮ → Settings → Site settings → Notifications, or long-press the app icon → App info → Notifications).
- [x] `navigator.storage.persist()` once signed in. `<link rel="preconnect">` to the Supabase URL in `index.html`.

### Task 22: Pop-ups, badge, haptics

- [x] `toast(text, { url?, icon? })` + `<Toasts/>` in App: top of screen, slides in, 4 s, tap opens `url` or dismisses.
- [x] A realtime notice shows a toast with its body (icon by type, tap opens it), unless alerts are on for this device (the phone shows those itself).
- [x] Toasts after: expense saved/changed/deleted, payment recorded/deleted, invite link copied, guest added, member removed. Group "Remove" uses a confirm sheet instead of `confirm()`/`alert()`.
- [x] `buzz()` = `navigator.vibrate(12)` where it exists (Android); on toasts and saves.
- [x] One `noticeUrl(n)` shared by Activity, toasts and the push function's copy (`urlFor`).

### Task 23: Loading, errors, offline

- [x] `<Skeleton rows/>` (shimmer) replaces every "Loading…".
- [x] `<Oops error retry/>`: "Couldn't load this" + a Try again button; offline errors read "No connection. Check your internet and try again."
- [x] Offline banner while `navigator.onLine` is false: "Offline · showing what was saved".

### Task 24: Offline copy of recent data

- [x] Workbox `runtimeCaching`: GET `/rest/v1/*` NetworkFirst (`api`, 4 s timeout, 300 entries, 7 days); public storage (avatars) CacheFirst (`img`, 60 entries).
- [x] `get_balances` and `group_balances` (both STABLE) called with `{ get: true }` so they cache too.
- [x] Clear the `api` cache whenever the signed-in user changes or signs out.

### Task 25: Profile: photo, default currency, which alerts

- [x] Photo: JPEG 512 px to `avatars/<me>/avatar.jpg` (public bucket, policies 015–017, same path as iOS), `users.avatar_url` = public URL + `?v=<time>`. Remove photo too. `delete-account` also deletes the file.
- [x] `<Avatar user size/>`: the photo, else initials on violet. Used in Profile, Home people rail, Person, Group balances and the Add expense people list.
- [x] Default currency (this device, `localStorage.currency`): preselected for new expenses, today's rate fetched on open.
- [x] Alert kinds (when alerts are on): Expenses, Payments, Comments, Groups → `users.push_mute`.

### Task 26: Share a receipt into ChipIn (Android), contacts

- [x] Manifest `share_target` POST multipart `receipt` (image/*) to `/share-receipt`. `push-sw.js` fetch handler stores the file in cache `share` and redirects 303 to `/add?shared=1`, which takes it and runs the scan.
- [x] Group "Add by name": a "From contacts" button where `navigator.contacts` exists (Android Chrome); each picked name becomes a guest.

### Task 27: Ship phase 4

- [x] Fix what the Task 19 review found that holds up.
- [x] All checks pass; demo check at 390×844 and a `vite preview` build check for the service worker (offline reload, share target).
- [x] Commit and push after each task.
