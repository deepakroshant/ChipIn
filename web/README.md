# ChipIn web (PWA)

Free, installable web app for ChipIn. Same Supabase backend as the iOS app.

## Run it

```bash
cp .env.example .env.local   # fill in your Supabase URL + anon key
npm install
npm run dev                  # http://localhost:5173
npm test                     # money math + Shortcut parsing
```

**Demo mode:** open http://localhost:5173/?mock to click through every screen with fake roommates.
No login, no database. It is dev-only and is never in the production build.

## One-time Supabase setup

1. **Migrations:** in the Supabase SQL editor, run `supabase/migrations/018` → `019` → `020` → `021` in order.
   The web app needs 020 and 021. Database tests: `sh ../supabase/tests/run.sh`.
2. **Auth → URL Configuration:** add `http://localhost:5173/**` and your deployed URL (e.g. `https://chipin.vercel.app/**`)
   to Redirect URLs. Magic links and Google sign-in return there.
3. **Google sign-in (optional):** Auth → Providers → Google. The email magic link works without it.

## Deploy (free)

```bash
npx vercel            # first time: link the project, root = web/
npx vercel env add VITE_SUPABASE_URL
npx vercel env add VITE_SUPABASE_ANON_KEY
npx vercel --prod
```

`vercel.json` sends every path to `index.html`, so `/g/<id>`, `/add?…` and `/join/<invite>` links work.

## Uber → roommates, automatically (iOS Shortcuts)

ChipIn opens a pre-filled "Add expense" screen from a link:
`/add?title=…&group=<group id>&amount=…` or `&text=<receipt text>`. With `text`, ChipIn finds the Total itself,
ignoring the Subtotal. The group id is the last part of the group's URL (`/g/<id>`).

1. Shortcuts → **Automation** → **+** → **Email**. Sender contains `uber.com`, Subject contains `trip`.
   Choose **Run Immediately** if your iOS version offers it.
2. Add these actions (names may differ slightly by iOS version):
   - **Get Details of Mail** → *Body* (from Shortcut Input)
   - **URL Encode** → the Body
   - **Text**: `https://YOUR-CHIPIN-URL/add?title=Uber%20to%20work&group=YOUR-GROUP-ID&text=` followed by the URL-encoded Body
   - **Open URLs** → the Text
3. Book a ride. When the receipt email lands, ChipIn opens with the amount, the group and an equal split filled in. Tap **Save**.

Whoever's phone runs it is the payer, so set it up on both roommates' phones.
