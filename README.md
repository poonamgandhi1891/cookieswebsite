# CakeCart — cakes & cookies store (Blinkit-style)

A quick-commerce bakery platform: a customer storefront with category rails, search, cart and
checkout; an add-to-cart → order → pay → track flow; and an admin backend where you manage menu
items (price, description, stock) and orders. Payments are integrated with **Stripe** (credit/debit
card + Google Pay wallet button) and **Paytm** Payment Gateway, with a clearly labelled demo path
when no gateway keys are configured.

Built with Node.js + Express, a zero-dependency JSON document store (`data/db.json`, atomic writes)
and a plain ES-module frontend (no build step, no native modules).

## Run locally

```bash
npm install
npm start            # http://localhost:3000  → storefront
                     # http://localhost:3000/admin → admin panel
npm test             # node:test API regression suite (13 tests)
npm run build        # syntax + asset presence check
```

Data is stored at `data/db.json` (override the folder with `DATA_DIR`). On first start the file
is seeded with a starter menu of 17 cakes, cookies, cupcakes, brownies and hampers.

## Admin panel (`/admin`)

- Sign in with the admin password (`ADMIN_PASSWORD` env var; defaults to `admin123` — set your own
  before going live, the panel warns you while the default is active).
- **Products tab** — add items with name, category, selling price, optional MRP, pack/weight,
  emoji or image URL, **description** and stock. Edit or delete any item; hide items without
  deleting. Changes appear on the storefront immediately because the catalog is read from the
  database on every request.
- **Orders tab** — see every order with customer, address, items and payment status; move orders
  through Placed → Confirmed → Packing → Out for delivery → Delivered (or Cancelled). Customers
  see the updated status on their tracking page.
- **Overview tab** — menu size, out-of-stock count, orders, paid orders, collected revenue and the
  live configuration status of Stripe / Paytm.

Admin sessions are HMAC-signed tokens (`Authorization: Bearer …`, 12-hour expiry). The login route
and order routes are rate limited.

## Storefront

Blinkit-inspired layout: green top bar with location, delivery ETA and search; horizontally
scrollable category rail with emoji cards; promo banners; product grid with price, MRP strikethrough,
discount %, stock/out-of-stock state, emoji or image art, and the **Add** / quantity stepper.
A sticky cart bar shows item count and total; the cart sheet adjusts quantities and applies free
delivery above ₹499 (otherwise ₹29). Checkout collects name, phone, address and delivery notes,
then offers the payment methods available in your environment. After payment the customer gets an
order code (`CC-XXXXXX`) and a tracking page.

## Payment methods

| Method | Provider | Env vars required |
| --- | --- | --- |
| Credit / debit card | Stripe Checkout (`payment_method_types: ['card']`) | `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY` |
| Google Pay | Google Pay wallet button surfaced by Stripe Checkout on supported browsers | same as Stripe |
| Paytm (UPI, wallets, cards, netbanking) | Paytm Payment Gateway JS Checkout (`initiateTransaction` → `displayTxnToken` → callback verification → order status API) | `PAYTM_MID`, `PAYTM_MERCHANT_KEY`, `PAYTM_WEBSITE` |
| Demo (test) | Built-in, **labelled as test** — only active when no gateway keys are set | none |

Optional: `PAYTM_ENV=prod` for production Paytm (default is staging, callbacks verified from
`paytmchecksum.verifySignature`), `STRIPE_WEBHOOK_SECRET` to verify webhooks, `PUBLIC_BASE_URL`
to pin the origin used for return URLs.

Set these in **Settings → Environment variables** in AppJet (or your `.env` locally). As soon as
Stripe keys exist, card + Google Pay become live and demo hides for those methods; as soon as
Paytm keys exist, Paytm becomes live. When neither gateway is configured the storefront shows only
the demo method with a visible "Test mode" label, so ordering can still be exercised end to end.

Payment flow notes:

- Prices are always taken from the server-side catalog — amounts sent by the client are ignored.
- Stock is reserved when payment succeeds (idempotent: paying twice does not double-decrement).
- Stripe return URL is `/track/:code`; the server confirms the session with Stripe on return and
  via the webhook `POST /api/payments/stripe/webhook`.
- Paytm callback is `POST /api/payments/paytm/callback` (returns HTML that closes the popup or
  redirects back to tracking); the server verifies the checksum, checks `RESULTSTATUS`, and
  reconciles with the Paytm order status API.
- Order and admin APIs never expose internal payment references (Stripe session ids, txn tokens).

## API surface

Public: `GET /api/products?category=&q=`, `GET /api/products/:id`, `GET /api/config`,
`GET /api/health`, `POST /api/orders`, `GET /api/orders/:code`, `POST /api/orders/:code/pay`,
`POST /api/orders/:code/confirm-stripe`, `POST /api/orders/:code/paytm-status`.

Admin (Bearer token): `POST /api/admin/login`, `GET /api/admin/session`,
`GET/POST /api/admin/products`, `PUT/DELETE /api/admin/products/:id`,
`GET /api/admin/orders`, `PATCH /api/admin/orders/:code/status`, `GET /api/admin/stats`.

Payments: `POST /api/payments/stripe/webhook`, `POST /api/payments/paytm/callback`.

## Deploy

The included `Dockerfile` runs the server on Node LTS Alpine, serves the API and static frontend
from one process on `0.0.0.0:$PORT`, and keeps OS packages current. No build step is needed at
container start. Data lives on the container filesystem (`data/db.json`) by default; attach a
persistent volume mounted at `/app/data` if you want the catalog and orders to survive redeploys.
