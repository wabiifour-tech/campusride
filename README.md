# CampusRide

**Campus rides, the Nigerian way.** A student transportation and ride booking
platform for university campuses: fixed university fares (₦150/₦200 per
passenger on shared rides, approved whole-vehicle charter fares by vehicle
type), drivers you can hold accountable, live campus map tracking, background
push notifications and an installable PWA — with animated Nigerian campus
flair (keke napeps, campus taxis, okadas and danfo buses).

Built for three groups: **students** who need rides, **drivers** who provide
them, and **campus transport staff** who oversee the service — plus a
strictly separated **Owner & Developer Console** for the platform owner.

## Features

- **Fixed university fares** — the backend is the single source of truth
  (₦150 standard / ₦200 higher-fare per passenger; approved charter fares by
  vehicle type). Fare tampering from the client is rejected; every confirmed
  booking stores a fare snapshot.
- **Real-time** — Server-Sent Events (`/api/events`) push every state change
  (new ride request, acceptance, driver position…) to connected clients
  instantly, with a polling backstop; Web Push delivers device notifications
  even when the app is closed.
- **PWA** — installable (Add to Home Screen / Install app), works offline
  with a branded offline page; the launcher icon **is the CampusRide logo**.
- **Accountability** — rider matriculation-number sign-in
  (`RUN/DEP/YY/12345`), student journey lookup, administrative audit logs,
  financial ledger and driver settlements.
- **Campus directory** — verified destination register with categories,
  aliases, pickup/dropoff eligibility and fare classification, managed by
  transport staff.
- **Payments** — Paystack **or** Flutterwave (pick via env vars, no code
  changes) with backend verification and idempotent processing; falls back
  to a clearly-labelled simulate mode when no secret key is configured. No
  cash option.

## Tech stack

Next.js 16 (App Router, standalone output) · Prisma (SQLite by default,
Postgres for Vercel) · TypeScript · Tailwind CSS · Web Push (VAPID) ·
Paystack / Flutterwave. No demo or hardcoded data — every account, ride and
payment is a real user record; the campus directory is the verified
university register.

## Quick start (local)

```bash
npm install
cp .env.example .env        # fill in AUTH_SECRET, VAPID keys (see the file)
npm run db:bootstrap        # creates db/custom.db from the Prisma schema
npm run dev                 # http://localhost:3000
```

## Environment variables

See [.env.example](.env.example). Summary:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | `file:db/custom.db` (SQLite, default) or a hosted Postgres URL (Vercel) |
| `AUTH_SECRET` | session signing secret — `openssl rand -hex 32` |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Web Push keypair (generation command in `.env.example`) |
| `RD_OWNER_CODE` | one-time claim code for the Owner & Developer Console |
| `PAYSTACK_SECRET_KEY` | live payments via Paystack (Option A) |
| `FLUTTERWAVE_SECRET_KEY` / `FLUTTERWAVE_SECRET_HASH` | live payments via Flutterwave (Option B — hash is set in the Flutterwave webhook settings) |
| `PAYMENT_GATEWAY` | optional `paystack` \| `flutterwave` — force one when both keys exist |
| `SITE_URL` | public origin of this deployment (canonical URLs, sitemap, robots) |

## Payments — Paystack or Flutterwave (either one, zero code changes)

Both Nigerian gateways are fully integrated behind one flow: initialize →
hosted checkout → signed webhook → server-side re-verification → seat
confirmation. **Pick either by setting its key in the environment — nothing
else changes.** With no key the app runs in a clearly-labelled simulate mode.

**Option A · Paystack**
1. Dashboard → Settings → API Keys & Webhooks → copy the **secret key**.
2. Set `PAYSTACK_SECRET_KEY=sk_live_…`.
3. Webhook URL: `https://<your-domain>/api/payments/webhook`.

**Option B · Flutterwave**
1. Dashboard → Settings → API Keys → copy the **secret key**.
2. Generate a strong random hash: `openssl rand -hex 24`.
3. Set `FLUTTERWAVE_SECRET_KEY=FLWSECK-…` **and**
   `FLUTTERWAVE_SECRET_HASH=<that same hash>`.
4. Dashboard → Settings → Webhooks → URL
   `https://<your-domain>/api/payments/webhook`, **Secret hash** = the same
   string (Flutterwave echoes it in the `verif-hash` header, which the
   webhook verifies timing-safely before re-querying the verify endpoint).

If both keys are set, `PAYMENT_GATEWAY=paystack|flutterwave` forces one
(default: Paystack). The rider-facing checkout is the gateway's own hosted
page (card / transfer / USSD / NQR), so PCI scope stays with the gateway and
no card data ever touches CampusRide servers.

## Deploy to Vercel

1. Push the repo to GitHub (see below).
2. Create a hosted Postgres database ([Neon](https://neon.tech) or
   [Supabase](https://supabase.com) free tiers work) and copy its
   connection string.
3. In Vercel: **New Project → import the GitHub repo**. `vercel.json` and
   `scripts/vercel-build.sh` already configure the build — the script
   detects the Postgres `DATABASE_URL`, switches Prisma to Postgres,
   pushes the schema and builds. The campus directory seeds itself in-app
   on the first request.
4. Set the environment variables (Production + Preview): `DATABASE_URL`
   (the Postgres URL), `AUTH_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`,
   `RD_OWNER_CODE`, and `SITE_URL=https://<your-project>.vercel.app`
   (or your custom domain).
5. Deploy. The first build creates the tables; the app starts empty (zero
   accounts) — create your transport-staff and rider accounts in-app.

> On Vercel, realtime updates use per-instance SSE with a polling backstop.
> For a single deployment with modest traffic this is effectively instant;
> device notifications (Web Push) are outbound and always immediate. For
> heavy multi-instance autoscaling, add a shared pub/sub (e.g. Redis) —
> `src/lib/rundrive/realtime.ts` is the single place to plug it in.

## Push to GitHub

```bash
git remote add origin git@github.com:<you>/campusride.git
git push -u origin main
```

The repo ships with a clean single-commit history and no secrets: `.env`,
databases, owner codes and build artifacts are all gitignored
(see [.gitignore](.gitignore)). `.env.example` documents every variable.

## ZCode Sites deployment (current hosting)

```bash
npm run db:bootstrap                       # if db/custom.db is missing
bash scripts/zcode-build-stage.sh          # build + assemble .zcode-site/stage
node skills/site-deploy/scripts/zcode-site.mjs deploy .zcode-site/stage --site <site-id>
```

`scripts/zcode-start.sh` (bundled into the stage) provisions the data
directory, database, session secret, VAPID keys and owner code on each
instance. SQLite data persists for the life of the instance; a recycle
restores the pristine template (schema + campus directory, zero accounts).

## Testing

The `scripts/` directory contains the project's test suites (shared-ride
e2e, matric auth, accountability, owner console, task-6 directory/fare
security, production smoke tests). Run the local suites against a dev
server, e.g. `node scripts/test-shared-ride-fix.mjs`.

## Project structure

```
prisma/            schema (SQLite default; Postgres switch at Vercel build)
src/app/           App Router: page, layout, API routes (incl. /api/events SSE)
src/components/    rundrive/* panels, animated Hero, Logo, MapView…
src/lib/rundrive/  auth, realtime bus, push, fees, directory, settle…
public/            PWA icons (= the logo), manifest, service worker
scripts/           builds, tests, asset generators, Vercel build
```
