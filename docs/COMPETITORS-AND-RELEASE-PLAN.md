# ChipIn: Competitor Analysis + Free PWA Release Plan

*Written 2026-12-06. Prices come from App Store listings and third-party roundups. Most "best Splitwise alternative" articles are written by a competing app, so check prices before quoting them anywhere.*

## The pitch

**Every paid feature from Splitwise Pro, Settle Up Premium and SuperSplit Pro, free. No ads, no daily limit, nothing to install.**

Being free is not unique on its own. Tricount, Spliit, Kittysplit and Splid are already free. ChipIn wins by being free **and** having what the free apps lack:
- AI receipt itemization
- Expenses that really repeat (rent, utilities)
- Push notifications
- Interac and Canadian bank shortcuts
- Friends who can join without an account
- A polished UI

## Market map

| App | Price | Free-tier catch | Standout | Weakness | Steal this |
|---|---|---|---|---|---|
| **Splitwise** | Free + Pro (~US$4.99/mo or $39.99/yr) | ~3–5 expenses/day, ads | The default; debt simplification, comments | Paywall on basics (search, conversion, scanning) | "Paid by **you** and split **equally**" sentence UI; per-friend balance list |
| **Tricount** (bunq) | Free | Reviews say ads came back and some features (export) were removed | 20M+ users, try without signing up, offline | Pushes bunq's bank card | Balances tab with bars; "Who are you?" join-by-name screen |
| **Settle Up** | Free + Premium (~CA$26.99/yr, group lifetime CA$199.99) | Ads; no recurring, reminders, charts or categories | Complex splits, offline, read-only share links | Premium is pricey | Read-only share link; future-dated payments |
| **Splid** | Free (small upgrade) | Not clear | No sign-up, offline, 150+ currencies, PDF/Excel export | Plain UI | PDF export; offline groups |
| **Spliit** | Free, open source, donations | None | No account, receipt images, AI scan (beta), Next.js web app | No push, no recurring, thin features | **Closest rival to a free PWA.** We need more depth than it has |
| **Kittysplit** | Free core, ~€3 one-off per group | Paid extras | Browser groups by link, no password | Basic | Link-only groups with fewest-payments settle-up |
| **Splitser** | Free + Premium (~€2–10) | Ads; export is paid | Recurring, reminders, insights per person, "round" coin tracker | EU-focused | Invite via WhatsApp; round tracker |
| **SuperSplit** | Free, Pro $19.99/yr | Currency conversion and scanning are Pro | No daily limit | Viewers must sign in | (We beat it on guest access) |
| **SplitPro** | Free, open source, self-hosted | You run the server | Splitwise import, multiple currencies | Needs self-hosting | Splitwise import |
| **Venmo Groups** | Free (US only) | US only | Pay inside the app | No itemizing, not in Canada | Settle-up button right next to the balance |
| **Tab** | Free | iPhone only | Live receipt item-claiming | One bill at a time only | **Live claim-your-items** screen |
| **HippoSplit / SplitFast** | Free | Lives inside chat apps | Log expenses from Telegram or chat | No real app | Type-a-sentence quick add (we already have `QuickTextParser`) |

**Not possible for free:**
- **Card transaction import** (Splitwise Pro, US only) needs a paid bank-data service like Plaid. Instead, let people import their bank's CSV export.
- **Paying inside the app** (Venmo) needs a money-transmitter licence. Instead, keep the Interac links and bank-app shortcuts.

## Every paid feature, free: status in ChipIn

✅ built in iOS (needs a port) · ⚠️ partly built · ❌ missing

| Feature | Paid in | ChipIn now | Release |
|---|---|---|---|
| Unlimited expenses, no ads | Splitwise | ✅ | R1 |
| Equal / % / exact / shares splits | everyone | ✅ | R1 |
| Simplify debts (fewest payments) | Splitwise, Kittysplit | ✅ | R1 |
| Correct settle-up + payment history | everyone | ⚠️ **buggy** | R0 |
| Friends without an account (guest by name, claim later) | Tricount, Spliit, Kittysplit | ❌ | R1 |
| Share link: read-only + "Who are you?" join | Settle Up, Tricount | ❌ | R1 |
| Expense date (backdate) | everyone | ❌ | R1 |
| Invite via WhatsApp / iMessage (share sheet) | Splitser | ⚠️ invite link | R1 |
| Receipt scanning + itemization | Splitwise Pro, SuperSplit Pro | ✅ | R2 |
| Live item-claiming on a shared bill | Tab | ❌ | R2 |
| Currency conversion | Splitwise Pro, SuperSplit Pro | ✅ | R2 |
| Search | Splitwise Pro | ✅ | R2 |
| Charts by category and by person | Splitwise Pro, Settle Up Premium, Splitser | ⚠️ category only | R2 |
| Expenses that really repeat | Settle Up Premium, Splitr Premium | ⚠️ reminder only | R2 |
| Payment reminders (push + email) | Settle Up Premium | ⚠️ push nudge | R2 |
| Default split per group | Splitwise Pro | ❌ | R2 |
| Split adjustment (+/− on top of equal) | Splitwise | ❌ | R2 |
| Notes + photo on an expense | Splitwise, Spliit | ⚠️ `receipt_url` column, no UI | R2 |
| Refunds / money received (negative expense) | Tricount | ❌ | R2 |
| Custom categories | Settle Up Premium | ❌ (6 fixed) | R2 |
| CSV export | Splitser Premium, Settle Up | ✅ | R2 |
| PDF / Excel export, JSON backup | Splid, Splitser Premium, Splitwise | ❌ | R3 |
| Import from Splitwise (CSV) | Tricount, SplitPro | ❌ | R1 balances, R2 history |
| Auto-add from Uber receipt (iOS Shortcuts) | none | ❌ | R1 confirm sheet, R2 silent |
| Import a bank CSV (instead of Plaid) | Splitwise Pro | ❌ | R3 |
| Works offline, syncs later | Tricount, Splid, Settle Up | ❌ | R3 |
| Several people paid one expense | Splitwise | ❌ (schema change) | R3 |
| Rounds tracker ("whose turn to buy") | Splitser | ❌ | R3 |
| Quick add by typing a sentence | HippoSplit | ✅ `QuickTextParser` | R3 |
| Year in review (Wrapped) | none | ✅ | R3 |

## UI elements to borrow

- **Splitwise:** in Add Expense, a tappable sentence: "Paid by **you** and split **equally**". Expense rows show the date stacked on the left and "you lent $X" (green) or "you borrowed $X" (orange) on the right. The friends list shows balances right-aligned and color-coded.
- **Tricount:** each group gets three tabs: **Expenses | Balances | Photos**. Balances shows one bar per person, green to the right and red to the left of zero, with a "Settle" list underneath. The header shows "My total / Group total". Joining is a "Who are you?" screen where you pick your name from the member list.
- **Tab:** a receipt screen where each person taps the items they had. Avatars appear on items as people claim them, live for everyone.
- **Venmo:** the Settle button sits right next to every balance, never two taps away.
- **ChipIn's own:** keep the accent color picker, the confetti on settle, and the count-up balance. Drop the score, mascot and streak from v1.

## Automation: Uber ride → roommate split, hands-free

**The case:** you or your roommate books an Uber for work every day, and it's split 50/50. Nobody should have to type it in.

**How it works with iOS Shortcuts.** This needs no native app and works with the PWA:
1. Uber emails a receipt after every trip. On iPhone, go to Shortcuts → Automation → **Email** trigger, with sender containing `uber.com` and subject containing `trip`. (The **Message** trigger works the same way for SMS-style alerts.)
2. The shortcut does three things:
   - Get the email body.
   - **Match Text** with `(?:Total|CA\$)\s*CA?\$?\s?(\d+\.\d{2})` to pull out the total.
   - **Open URL** `https://<chipin>/add?amount=<total>&title=Uber&group=<roommates-id>&split=equal&src=shortcut`.
3. ChipIn opens a small, pre-filled confirm sheet ("Uber · $23.45 · Roommates · split equally · paid by you"). **One tap: Add.** The payer is whoever's phone ran the shortcut.
4. If iOS asks before running the automation, you get a notification to tap. Set it to "Run Immediately" where iOS allows that.

**Phase 2 (silent):** Settings → Automations → "Create shortcut token". The shortcut then sends the expense straight to a `quick-add` Edge Function with that token, and nothing opens. Rules decide where it goes, e.g. "Uber → Roommates, equal split".
- The app gives you a ready-made shortcut link with your group already filled in.
- Android users can do the same with MacroDroid or Tasker.
- Verify the Uber receipt regex against 3 real receipts before shipping. Uber changes its email layout.

## Import from Splitwise (start with your real balances)

In Splitwise, open a group → ⚙ → **Export as spreadsheet**. You get a CSV with the columns `Date, Description, Category, Cost, Currency, <one column per member>`, and the last row is the total balance. (Verify this on a real export.)
- **R1: starting balances only.** Read the last row and create one "Opening balance from Splitwise" entry per pair. Done in seconds.
- **R2: full history.** Every row becomes an expense with exact splits, so search and charts work on old data too.
- A matching screen maps each Splitwise name to a ChipIn user or guest.

## Design spec: clean and minimal (Tricount-style patterns, ChipIn's own look)

This takes Tricount's *patterns* (list-first, calm, one accent), not its brand or assets.

| Token | Light | Dark |
|---|---|---|
| Background | `#FFFFFF` | `#0E0F11` |
| Surface (cards, sheets) | `#F5F6F8` | `#17191C` |
| Text | `#111418` | `#F2F3F5` |
| Secondary text | `#6B7280` | `#9CA3AF` |
| Divider | `#E5E7EB` | `#26292E` |
| Accent / positive (owed to you) | `#15803D` | `#22C55E` |
| Negative (you owe) | `#DC2626` | `#F87171` |

- **Type:** system font stack, sizes 13 / 15 / 17 / 22 / 34. Amounts use `font-variant-numeric: tabular-nums`. Contrast is at least 4.5:1 everywhere.
- **Shape:** 4/8/12/16/24 spacing, 12px card radius, pill buttons, **1px dividers instead of shadows**, no gradients.
- **Motion:** 150–200ms ease-out, no bounce. The only celebration is confetti on a full settle.
- **Icons:** Lucide (free, MIT licence).
- **Screens:**
  - *Home:* groups list, each row showing the name and your balance in green or red.
  - *Group:* a header with "My total · Group total", then Expenses / Balances tabs and a round **+** button at the bottom right.
  - *Balances:* one bar per person centred on zero, with a "How to settle" list under it where each line has a **Settle** button.
  - *Add Expense:* a full-height sheet with a big amount on top, then the title, the "Paid by **you** · split **equally**" sentence, and a "For whom" checklist with per-person amounts updating live. Save is the sticky bottom button.
  - *Join:* "Who are you?" → tap your name.

## How each feature gets tested (definition of done)

1. **Logic** (money math, parsing): a unit test in the same commit.
2. **Flow:** one step added to the Playwright smoke run.
3. **Device:** tried on an installed iPhone PWA and Android Chrome.
4. **Real use:** used for real by you and your roommate before it counts as done. Any wrong balance blocks the release.

## Release plan

Each release ships to production on Vercel from `main`. Every branch gets its own preview link. Tag each release `v0.x.0`.

### R0: Fix the money logic (backend only, before any web UI)
- Migration `020`: Postgres functions `create_expense` (all-or-nothing, checks permissions), `settle_up(to_user, amount, group?)` and `get_balances()` (counts payments). Replace the open insert rules from 018/019.
- Point the iOS app at these functions so it stays correct while frozen.
- Also fix: the app offers a `yearly` repeat, but the database only allows daily, weekly, biweekly or monthly, so yearly saves fail. Balances convert each share to CAD.
- **Tests:** a SQL fixture with 3 users and assertions. "Settling $5 with A doesn't touch B." "A non-member can't insert a split." "Balances net to zero."
- **Exit:** tests pass against local Supabase; the iOS app shows correct balances after a partial payment.

### R1 (v0.1): Roommate beta, the core loop
- Scaffold `web/`: Vite + React + TS + supabase-js + vite-plugin-pwa; installable, with light/dark following the phone.
- Sign in with a magic link and Google. Groups, friends, guest members, share link with read-only view and "Who are you?" join.
- Add Expense with amount first and the Splitwise sentence; expense date; four split types.
- Group screen with Expenses | Balances tabs (Tricount bars); simplify debts; settle up through Interac links.
- `/add?amount=&title=&group=` pre-filled confirm sheet + an Uber shortcut setup guide (automation, first version).
- Splitwise import: starting balances.
- **Tests:** Vitest for split rounding and debt simplification; one Playwright smoke test (sign in → add expense → balance shows → settle → zero).
- **Device check:** installed on iPhone Safari, Android Chrome and desktop Chrome.
- **Exit:** Anshul and Mihir use it for 1 week of real roommate costs. **Any wrong balance blocks the release.** Cross-check against a spreadsheet.

### R2 (v0.2): Splitwise Pro parity, free
- Receipt scan + itemization (reuse the `parse-receipt` function) + live item-claiming over Supabase Realtime.
- Currency conversion, search, charts by category and by person, custom categories.
- Recurring expenses created automatically by Supabase's free scheduler (pg_cron); Web Push (VAPID) for new expenses, settles and reminders.
- Default split per group, +/− adjustment, notes + photo, refunds, comments, activity feed, CSV export.
- Silent quick-add (shortcut token + `quick-add` function + rules); Splitwise full history import.
- **Tests:** add Vitest cases for item splitting with tax and for recurring dates; extend the Playwright smoke test with receipt (fixture image) and recurring.
- **Exit:** 2–3 friend groups outside the house; no wrong balances; push arrives on an installed iPhone PWA.

### R3 (v1.0): Beat them all, public launch
- Works offline (queue saved in the browser, syncs on reconnect), bank CSV import, PDF/Excel/JSON export.
- Several payers per expense, rounds tracker, sentence quick add, Wrapped returns, two-column desktop layout.
- Email reminders through Resend's free tier.
- **Launch:** a landing page with a "Free alternative to Splitwise Pro" comparison table, plus posts on r/PersonalFinanceCanada, r/UBC and Product Hunt.
- **Exit:** Lighthouse scores 90+ for PWA and accessibility; Splitwise import tested on a real export.

## Staying free (your costs)

| Service | Free limit to watch | Guardrail |
|---|---|---|
| Supabase | 500 MB database, 1 GB storage, pauses after 7 days of inactivity | Compress receipt photos before upload |
| Gemini (receipt scanning) | Rate-limited free tier | Soft cap of ~20 scans per user per day, set in the function |
| Vercel Hobby | Non-commercial use only | If donations are ever added, re-check the terms or move to Cloudflare Pages |
| Frankfurter (currency rates) | Free, no key | Cache rates per day |

## What happens to the iOS app

Freeze it. Ship the R0 backend fixes into it, commit the current uncommitted work, and stop adding features there. The PWA becomes the product.
