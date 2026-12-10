# ChipIn R4: live updates, bank links, search, split-with picker

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Screens stay current on their own (no pop-up needed, no lag), bank buttons open the real bank apps, and adding, finding and reading expenses is quicker.

**Architecture:** All web (`web/src`), no new dependencies. One small migration only if Task 1's check needs it (it doesn't as planned). Pure helpers (`when()`, `matches()`) get vitest checks; the rest is checked in demo mode (`/?mock`) and on Deepak's iPhone.

**Tech Stack:** React 19, Vite 8, supabase-js (Realtime), vite-plugin-pwa.

**Spec:** Deepak's notes, 2026-12-09 (this session): refresh without relying on pop-ups, faster and not laggy; bank links (only Scotia opens); copy the amount too; italic "3 days ago" style times; search by text, date, person, group; "No group" should not feel secondary, groups easy to find; explain the mascot face.

## Global Constraints

- Theme locked: dark base, orange taps, blue owed-to-you, red you-owe, violet groups, gold score.
- Push only `pwa-rebuild`; never print keys. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Checks: `cd web && npx tsc -b && npx vitest run && npx oxlint src && npx vite build`.
- Times follow the phone's own 12/24-hour setting (`toLocaleTimeString` with no forced `hour12`).

## Review Focus

1. Phone locked for an hour, then ChipIn opened: the screen updates within a second or two, without a pop-up and without a blank flash.
2. Two changes land at once (a burst of notices): one refetch, not one per notice.
3. A bank that isn't installed: tapping it opens the bank's website, never a Safari "cannot open the page" error.
4. An expense dated last week but added today: the row shows "Dec 2", not today's time.
5. Someone with 15 groups: the group they want is two taps away.

---

### Task 1: Live updates that don't depend on pop-ups

**What's wrong today (found 2026-12-09):** screens only refetch when a notice row arrives over Realtime, or when the app comes back to the front. iPhone pauses the Realtime connection when ChipIn is in the background and it doesn't replay what it missed, and nothing reconnects it, so updates can stop until a reload. There's no pull-to-refresh.

**Files:** `web/src/App.tsx` (the `notices-…` channel), `web/src/ui.tsx` (`refresh`, `useLoad`, new `usePullToRefresh`), `web/src/Tabs.tsx` (pop-up setting), `web/src/index.css`.

- [ ] **Watch for changes cheaply.** While the app is on screen, every 15 s fetch only the newest notice id (`notifications select id order by created_at desc limit 1`, one tiny row). If it changed since the last look, call `refresh()`. Never refetch whole screens on a timer. `// ponytail: polls one id; a per-user change counter if changes I make on another phone must show live too.`
- [ ] **Come back instantly.** On `visibilitychange` (visible), `pageshow` and `online`: run that check at once, and if the channel isn't `joined`, remove and re-subscribe it.
- [ ] **Pull to refresh** on Home, Activity, group and person lists: drag down at the top more than 70 px, a small spinner shows, `refresh()` runs, and it hides when the reload settles.
- [ ] **Pop-ups optional.** A Profile switch, "Pop-ups inside the app", on by default (`localStorage 'popups'`). Off means the screens still update silently, and the Activity dot and coin sound still work.
- [ ] **No laggy redraws.** A background refetch must not replay the list entry animation or the number count-up when nothing changed: animate only rows that are new, and count up only when the value moved.
- [ ] Verify in demo mode: insert a notice from the console and confirm the list updates within 15 s with pop-ups off. Commit.

### Task 2: Bank buttons that open the real apps

**Found 2026-12-09:** the app links were guesses (`tdct://`, `bmo://` …). Safari can't open the wrong ones, so it shows an error, and the 1.5 s website fallback gets stuck behind it. Each bank's public `/.well-known/apple-app-site-association` file says which web addresses open its app:

| Bank | Opens the app | Source |
|---|---|---|
| TD | `https://www.td.com/ul/mb/home` | www.td.com: `/ul/mb/*` → TD app |
| BMO | `https://www1.bmo.com/launch-app` | www1.bmo.com: `/launch-app` → BMO app |
| Tangerine | `https://www.tangerine.ca/applink` | www.tangerine.ca: `/applink` → Tangerine app |
| CIBC | `https://www.cibconline.cibc.com/ebm-resources/online-banking/client/index.html` | www.cibconline.cibc.com: that path → CIBC app |
| Wealthsimple | `https://app.wealthsimple.com/74rd/` (unconfirmed; may only open the website) | app.wealthsimple.com: `/74rd/*` → Wealthsimple app |
| Scotiabank | `scotiabank://` (Deepak confirmed it works) | — |
| RBC | `rbcmobile://` untested; website if it fails | none published |
| EQ Bank | website only | none published |

**Files:** `web/src/ui.tsx` (`BANKS`, `openBank`, `PaymentSheet`), `web/src/Person.tsx` (bank grid).

- [ ] Replace `BANKS` with `[name, href, website]` from the table. Bank buttons become real `<a href>` links. Web app links only open the app from a real tap; a script redirect just opens the website.
- [ ] Drop the 1.5 s `setTimeout` fallback. A web app link falls back to the bank's website by itself.
- [ ] On tap, still copy their Interac contact. Add a **Copy amount** button next to it (copies `12.34`, no `$`) and show both clearly: "Send **$12.34** to **name@email** → Copy email · Copy amount".
- [ ] Verify on Deepak's iPhone with the home-screen app: each installed bank opens its app; any that opens the website instead gets switched to website-only in this table. Commit.

### Task 3: Day and time on every row

**Files:** `web/src/ui.tsx` (new `when()`), every row that shows `ago()` or a date: `Tabs.tsx`, `Group.tsx`, `Person.tsx`, `ui.tsx` (`PaymentRow`), `Expense.tsx`. Test: `web/src/money.test.ts` (or a new `when.test.ts`).

- [ ] **Test first:** `when(day: string, at?: string, now: Date)` returns `"2h ago"` (today, with `at` within today), `"Yesterday 9:10 PM"`, `"Tue 7:05 PM"` (within 6 days), `"Dec 2"` (older), `"Dec 2, 2025"` (other year), and with no `at` (or `at` on another day) just the day part.
- [ ] Implement it with `Intl` only. Rows show it in small italic muted text (`.when { font-style: italic }`). The expense page shows "Tuesday, Dec 8 · added 3:42 PM by Anshul". Commit.

### Task 4: Search with filters

**Files:** new `Search` screen in `web/src/Tabs.tsx` (route `/search`, reached from the Activity search box), `web/src/supabase.ts`.

- [ ] **Test first:** a pure `matches(row, { text, from, to, person, group })` for expenses and payments.
- [ ] One query each for my expenses and payments in the date range (default: last 90 days, "Any time" option), filtered in the browser with `matches`. Filters: text, date range (two `<input type="date">`), person (chips of people I share something with), group (chips incl. "No group").
- [ ] Results mixed by date with Task 3's `when()`; the total for what's shown at the top ("12 results · you paid $340"). Commit.

### Task 5: "Split with" instead of group-first

**Files:** `web/src/AddExpense.tsx`.

- [ ] Replace the Group row with **Split with**: **👤 Friends** first (the current No group), then groups. Recent ones go first; with more than 5 groups, a search box filters them. One tap on Friends shows the people list and Add someone right away.
- [ ] Keep the default as it is (your only group) and the Shortcut's `group=` parameter. Commit.

### Task 6: Explain Chip's face

**Files:** `web/src/ui.tsx` (`Mascot`), `web/src/Home.tsx`.

- [ ] Tapping Chip on Home (it already bounces) also shows one line: "You owe $62 overall, so Chip is stressed. Under $50 either way, Chip is calm; owed over $50, Chip is happy." Commit.

### Finish

- [ ] Full checks, demo click-through of every task, deploy (`cd web && vercel deploy --prod --yes`), confirm the live build ID, push, update the vault (ChipIn guide, daily note, Active Priorities) and memory.
