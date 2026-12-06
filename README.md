# SG Delivery + GoRideSG — merged customer app (standalone)

A publicly hostable standalone port of the SG Delivery Customer app
(customer-only delivery booking, Lalamove-style) **merged with GoRideSG
ride-hailing in one customer app**: the booking home has a Ride /
Delivery switch (Grab-style), and the bottom nav gains a My Rides tab.
Node.js 20 + Express server serving the API and the built Vite/React
client from the same origin, backed by the same Supabase project
(`paylater-sg`). Delivery uses the same `delivery_*` tables as the live
app; rides use one new table, `ride_orders` (see below). No schema
changes to delivery, no data migration.

> **Status: built, not deployed.** The live delivery customer app, its
> Render service and its GitHub repo are untouched — this folder is a
> separate copy. Before rides can be requested, the SQL file
> `supabase-schema-ride-orders.sql` (in `workspace/android/sg-delivery/`)
> must be checked by Jayson and run in the Supabase SQL Editor. Until
> then the Ride tab shows a plain "ride booking is being set up" note
> and requesting a ride fails with that same message — nothing crashes.
> The driver side is NOT merged: a requested ride stays "Finding your
> driver…" until the driver side is connected. No fake driver is ever
> invented.

## Rides (GoRideSG)

- **Booking:** same OneMap + Photon address search as delivery, Level +
  Unit boxes on both ends, rider name/contact prefilled from the account
  (required), 4 tiers (Economy / Comfort / Premium / XL) with live
  distance-based fares, Cash / Card, then Request ride.
- **Fares** (`server/rideFare.js`): haversine × 1.3 road factor, distance
  rounded to 0.1 km first — Economy $5.00 base + $0.90/km (min $6.00),
  Comfort $7.00 + $1.10/km (min $8.00), Premium $10.00 + $1.50/km (min
  $12.00), XL $9.00 + $1.40/km (min $11.00). Card fee 2.8% + $0.50, the
  same rule as delivery. A typed address with no matched suggestion is
  quoted as an estimate from central Singapore. **The old RideSG v3 fare
  numbers were not recoverable** (the artifact is gone and no file in
  the workspace still holds the tier table), so these are reconstructed
  to the documented v3 design — retune the four numbers in
  `server/rideFare.js` if Jayson has the old fares.
- **My Rides:** trip history with live status (searching → assigned →
  arrived → started → completed), Cancel (cancelled rides show $0.00,
  the same rule as delivery orders), and a 1–5 star rating after a
  completed trip.
- **Card rides are NOT charged at request time:** there is no driver and
  no trip yet, so Card is recorded as the payment method only and no
  card details are collected. Nothing is charged until a trip happens.
- **Server actions:** `getRideQuote`, `requestRide`, `listMyRides`,
  `getRide`, `cancelRide`, `rateRide` — all behind the existing customer
  login, rides stamped with the signed-in `customer_id`.

## Run it

```bash
npm install
npm run build        # builds the client into client/dist
npm start            # starts the server: node server/index.js
```

Then open http://localhost:3000 (or `$PORT`).

Development (server with watch + Vite dev server):

```bash
npm run dev
```

## First run — setup (do this on the public URL after deploy)

1. Open the app. It opens on a setup screen asking for the Supabase
   **Publishable key**. Paste it and save — the server tests the key
   against Supabase first and only saves it if Supabase accepts it.
2. Sign up / sign in as a customer and book. The app works fully now.
3. For real card checkout, paste the HitPay API key + salt in Settings
   (see below). Without them, card payments are recorded in-app only.
4. Optionally set `LLM_API_KEY` (below) for Message Admin AI auto-replies.

## Environment variables

All optional. Copy `.env.example` to `.env` for local runs; on a host,
set them in the host's environment settings instead.

| Variable | Purpose |
| --- | --- |
| `PORT` | Server port (default `3000`). |
| `LLM_API_KEY` | OpenAI-compatible API key for Message Admin AI auto-replies. **Without it, auto-reply is off**: messages are stored and flagged `needs_admin` for the admin; nothing is invented. |
| `LLM_BASE_URL` | OpenAI-compatible base URL (default `https://api.openai.com/v1`). |
| `LLM_MODEL` | Chat model (default `gpt-4o-mini`). |
| `SUPABASE_PUBLISHABLE_KEY` | Optional deploy-time override for the Supabase Publishable key. Takes precedence over the key saved on the setup screen. Publishable key only. |

The Supabase project URL is hardcoded server-side
(`https://odoayumfghogyxpruvzy.supabase.co`), exactly as the live app does.

## Keys and security — read this

- **Publishable key only.** The server sends the key only in the `apikey`
  header, never in `Authorization`. It never stores, accepts, logs or
  transmits a Supabase Secret (`service_role`) key: the setup form refuses
  `sb_secret_` keys and legacy JWTs with `role: "service_role"`, and any
  legacy `supabase_secret_key` entry found in the store is deleted.
- **Changing a saved key.** Once a key is saved, the API refuses to replace
  it (a signed-in customer must not be able to re-point the app at another
  project). To change it: delete `server/data/store.json` on the server (or
  set `SUPABASE_PUBLISHABLE_KEY`) and save the new key on the setup screen.
- The server's own store is `server/data/store.json` (created on first
  save, atomic write, never committed — see `.gitignore`). It holds only:
  the saved Supabase Publishable key, the HitPay API key + salt, the AI
  auto-reply on/off flag, and parked HitPay bookings. It never holds
  customer passwords, card numbers or CVCs. API responses never return
  these values — only `keyHint` (last 4 chars of the Supabase key) and
  masked HitPay hints.
- Passwords are stored in Supabase as
  `SHA-256("sg-delivery-customer:<phone>:<password>")` (phone with spaces
  and hyphens stripped). Sessions store only the hash
  `SHA-256("sg-delivery-session:<token>")`, never the raw token.
- Card payments without HitPay: the card number is validated in-app (Luhn,
  expiry, CVC) and only the brand + last 4 digits are recorded. The full
  number and CVC are never stored.

## HitPay

`getPaymentGatewayStatus` reports `hitpayConnected` — true only when both
the HitPay API key and salt are saved in the server store.

- **Save credentials** (new in this standalone; the live app has no such
  flow): Settings → HitPay, paste the API key + salt. The server tests the
  key against HitPay with a read-only list call that creates nothing, and
  saves it only if HitPay accepts it. The key is masked afterwards and can
  be removed from the same section. API: `POST /api/saveHitPayCredentials`,
  `POST /api/getHitPaySettings`, `POST /api/removeHitPayCredentials`.
- The staff app's HitPay credentials live in the staff app's own local
  store and are **not** readable from Supabase (there is no `app_settings`
  table), so this app cannot inherit them — it needs its own saved pair.
- With HitPay connected, Card goes to HitPay hosted checkout
  (`startHitPayPayment` → redirect to `checkoutUrl` → return →
  `completeHitPayPayment`, which only creates the order once HitPay
  reports `completed` for the exact amount and reference). Without it,
  card is recorded in-app only, exactly like the live app today.

## Message Admin AI

`POST /api/sendCustomerAdminMessage` triggers an auto-reply when the
per-app setting is not `"off"` (toggle: `POST /api/setAiAdminReplies`) and
no admin has stepped into the conversation (`admin_present` false). The
reply comes only from the customer's real Supabase data (account + last
15 orders) via an OpenAI-compatible chat-completions call. Cancel /
refund / reassign / payout / account requests get a "the admin will
follow up" reply and the conversation is flagged `needs_admin`. With no
`LLM_API_KEY`, auto-reply is off and every message is flagged for the
admin. The driver side is out of scope here; the customer side keeps the
"SG Delivery assistant · AI" label.

## API

All actions are `POST /api/<camelCaseActionName>` with a JSON body.
Success: `{ok:true, ...data}`. Failure: `{ok:false, error:"..."}` (401 for
a bad/expired session). The 20 actions: `loginCustomer`,
`registerCustomer`, `resetCustomerPassword`, `logoutCustomer`,
`deleteCustomerAccount`, `getSupabaseSettings`, `saveSupabaseKey`,
`getQuote`, `createOrder`, `getPaymentGatewayStatus`,
`startHitPayPayment`, `completeHitPayPayment`, `listCustomerOrders`,
`cancelOrder`, `listMessages`, `sendMessage`, `getCustomerAdminChat`,
`sendCustomerAdminMessage`, `searchAddress`, `reverseGeocode`. Plus the
settings endpoints above and `getAiAdminReplies` / `setAiAdminReplies`.

Client contract notes (matched to the built client in `client/`):
`getQuote` takes no payment method and returns the fee-inclusive figures
(`cardFeeCents` is the card fee, `totalCents` is fare + fee,
`totalCashCents` is the fare alone). Vehicle catalogue keys are
`courier, car, mpv, van17, van24, lorry10, lorry14, lorry24,
bike_towing, car_towing` — the stored `vehicle` column keeps the client
key so the client can look its label up. Add-on keys are `helper,
door_to_door, trolley, wrapping`. Level/unit arrive both as a composed
unit in the address object (`#09-453`, `#453`, `Level 09`) and as flat
`pickupLevel/pickupUnit/dropoffLevel/dropoffUnit` fields — both are
accepted and stored in the level/unit columns. A typed address with no
coordinates arrives with Singapore-centre coords (1.3521, 103.8198) and
is booked exactly as typed.

Fare model (recomputed server-side): haversine × 1.3 road factor, then the
road distance is rounded to 0.1 km FIRST and the per-km charge uses that
rounded distance (6.05 km → 6.1 km, 6.1 × 85¢ = 519¢ for Car — the live
formula, confirmed by inspection);
Courier $8+$0.55/km, Car $13+$0.85, MPV $18+$1.00, Van 1.7m $28+$1.20,
Van 2.4m $38+$1.50, Lorry 10ft $45+$1.70, Lorry 14ft $65+$2.10,
Lorry 24ft $95+$2.60, Bike Towing $50+$1.20, Car Towing $80+$1.80;
$6 per extra stop; add-ons helper $25, door-to-door $12, trolley $8,
wrapping $10; Priority 1.40×, Regular 1.00×, Pooling 0.775× (only the
speed adjustment is rounded to the nearest 10 cents); card fee 2.8% + $0.50
on card only, on top of the fare (`fare_cents` excludes the fee). A point
without coordinates is replaced by central Singapore (1.3521, 103.8198)
and the quote is flagged `estimated`. Note: the live artifact's
`getQuote.totalCents` is the fare alone (card fee separate); this server's
`getQuote.totalCents` is fare + fee (the figure the client shows for Card)
— the breakdown fields (`baseFeeCents`, `distanceFeeCents`,
`stopsFeeCents`, `addonsFeeCents`, `speedFeeCents`) match the live
artifact exactly, so the two quotes can be compared field by field.

SG order numbers are the creation rank (by `created_at` ascending):
the 1st order ever is SG-00001. Address search merges OneMap (returns
`Unauthorized` without a paid token — tolerated) with OpenStreetMap
Photon, restricted to Singapore.

## Deploy (prepare only — nothing here deploys itself)

- **Docker**: `docker build -t sg-delivery-customer .` then run with
  `-p 3000:3000 -v sg-delivery-data:/app/server/data` (the volume keeps
  the saved keys across restarts) and the env vars above.
- **Render**: `render.yaml` defines the web service (free tier) with a
  persistent disk mounted at `server/data`. Push the repo, create the
  service from the blueprint, set the env vars.
- **Railway**: `railway.toml` defines the service; add a volume mounted
  at `server/data` in the Railway dashboard and set the env vars.
- Free tiers sleep after idle, and sleeping breaks driver new-job alerts
  — use a paid tier for production (Railway Hobby ~US$5/month, Render
  ~US$7/month, as previously quoted).

After deploy: (1) open the public URL, (2) paste the Publishable key on
the setup screen, (3) paste the HitPay key/salt in Settings for real card
checkout, (4) optionally set `LLM_API_KEY` for AI replies. The `.aab`
rebuild with the public URL and the Play listing are separate later steps.

## Known gaps (from the spec)

- Email password-reset link: not built (user chose to wait for the link;
  it needs a public page + a server-issued token). The current direct
  in-app reset flow is kept.
- Booking notes are accepted but not stored, as in the live app.
- The driver and staff apps are not rebuilt here; they keep working
  against the same Supabase tables.
- This app is not connected to Lalamove's real network or payments.

## Layout

- `server/` — `index.js` (entry), `actions.js` (all 20 actions),
  `supabase.js`, `auth.js`, `fare.js`, `search.js`, `hitpay.js`, `ai.js`,
  `store.js` (server-side JSON store), `data/` (created on first save).
- `client/` — Vite + React + Tailwind app; `npm run build` produces
  `client/dist`, served by the server with an SPA fallback.
- `SPEC.md` — the build spec this port was built from.
