# ProxyLume API backend (live catalog sync)

This folder holds a small Python server (standard library only, nothing to install). It serves the website and keeps your ProxyUniverse partner token on the server side, so the token never appears in browser files.

## Step 1: Create the partner cabinet (one time, by you)

1. Create or log in to your ProxyUniverse account and open the panel.
2. Go to Panel, then Partner, and copy your API token.
3. Top up your main balance with any payment method, then move the amount to the partner balance. Purchases are paid from the partner balance.
4. Optional but recommended: message the manager on Telegram at https://t.me/ProxyUniverse to agree your reseller discount. Your personal discount grows with volume.
5. Open the API docs at https://api.proxyuniverse.org/docs and confirm two things:
   - the exact catalog endpoint path (currently assumed `PU_CATALOG_PATH=/v1/catalog` in `.env`)
   - the exact balance endpoint path (currently assumed `PU_BALANCE_PATH=/v1/balance`)
   Adjust those two values in `.env` if the docs use different paths.

## Step 2: Put the token in .env

In this folder, `.env` already exists with empty values. Set:

```
PU_API_TOKEN=your_real_token_here
```

Never paste the token into HTML or JavaScript files, and never commit `.env` (it is already gitignored here).

## Step 3: Run it

From the `proxy-site` folder:

```
python server/server.py
```

Then open http://localhost:8080/products.html

Checks you can run in the browser:

- http://localhost:8080/api/health returns `hasToken: true` once the token is set.
- http://localhost:8080/api/balance shows your partner balance once the balance path is confirmed.
- The products page shows a green "Live catalog connected" banner and prices update from upstream times your margin (markup is set in `js/live-catalog.js`, default 1.3).

If the token is empty or a path is wrong, the catalog page simply keeps showing the static prices that are already in the HTML. Nothing breaks.

## Endpoints provided by this server

| Route | What it does |
| --- | --- |
| `GET /api/health` | Server status and whether a token is configured |
| `GET /api/catalog` | Live catalog from ProxyUniverse, cached for 5 minutes |
| `GET /api/balance` | Partner balance. Admin password required |
| `GET /api/purchases?limit=20&offset=0` | API purchase history with activation keys. Admin password required |
| `GET /api/operations?limit=20&offset=0` | Partner purse operations (purchase, transfer_in, transfer_out). Admin password required |
| `GET /api/analytics?from=ISO&to=ISO` | Purchase count, spent, transfers in and out for the period (max 366 days). Admin password required |
| `POST /api/purchase` | Admin password required. Body `{subId, amount (1 to 100), ipv4?, code?, elusive?, item?, idempotencyKey?}`, forwards to `POST /v1/purchase` with your token and an idempotency key, returns the ready proxy strings or keys |

The purchase endpoint is included but not wired into the shop flow yet. Wire it up after the catalog sync is confirmed and a payment step exists.

## Security notes

- `server/` is never served over HTTP (it holds `.env` with the API token, admin password and crypto wallets). Hidden files are blocked too. Verified: `/server/.env` returns 404.
- Admin endpoints (balance, purchases, operations, analytics, manual purchase) require the `X-Admin-Password` header.
- Public POST endpoints are rate limited (10 invoices and 30 verifications per minute per IP).
- The API token was shared in chat once. Rotate it in the cabinet when convenient, then update `.env`.
- If you host this publicly, put it behind HTTPS (for example a reverse proxy). The admin password travels in a header and must not go over plain HTTP on a public network.

## Owner dashboard (/admin.html)

Open http://localhost:8080/admin.html and unlock it with your `ADMIN_PASSWORD` (set it in `.env`, then restart the server). It shows partner balance, last 30 days analytics, recent API purchases with activation keys, and partner purse operations.

Admin endpoints (balance, purchases, operations, analytics, and manual purchase) require the `X-Admin-Password` header and stay disabled with a 503 message while `ADMIN_PASSWORD` is empty. This is deliberate: the purchase endpoint spends real partner balance, so it must never be public. Crypto checkout fulfillment is server internal and does not go through the HTTP purchase endpoint.

## Owner notifications (Telegram)

When a customer creates an invoice or a payment verifies, you get a Telegram message on your phone, so you can deliver the keys yourself:

1. Message @BotFather on Telegram, send /newbot, and copy the bot token.
2. Message your new bot once, then open `https://api.telegram.org/bot<TOKEN>/getUpdates` and copy your chat id.
3. Put both in `.env` as `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`, restart the server.

Messages look like: "New order fc492f48…, Order: 9Proxy GB, 1 keys x 1 GB, $1.32 = 1.32 USDT, Waiting for payment" and on payment: "PAID, manual delivery needed" with the TxID, or "PAID and delivered" with the keys when auto delivery worked.

The dashboard (/admin.html) also lists every crypto order with its status: `pending_payment`, `paid` (money arrived, deliver manually) or `fulfilled` (keys delivered automatically).

## Crypto payments (BTC, USDT, ETH)

The catalog order modal has the crypto checkout (there is no pricing page anymore). The flow is: customer picks a pack and number of keys, then a coin, the server creates an invoice with one of your wallet addresses and the exact crypto amount (live CoinGecko rate, cached 1 minute), customer pays, then pastes the transaction ID and the server verifies it on chain.

1. Paste YOUR receiving addresses in `.env`:
   - `BTC_WALLET_ADDRESS`
   - `USDT_TRC20_WALLET_ADDRESS` (Tron TRC20 network)
   - `ETH_WALLET_ADDRESS` (native ETH only, not ERC20 USDT)
   Leave a currency empty to disable it. If all three are empty, the checkout shows a "message us on Telegram" fallback instead of breaking.
2. Optional: set `TRONGRID_API_KEY` (free at trongrid.io) for faster USDT checks, and `BTC_USD_RATE` / `ETH_USD_RATE` as manual fallbacks if the rate API is down.
3. Restart the server after changing `.env`.

Endpoints:

| Route | What it does |
| --- | --- |
| `POST /api/crypto/invoice` | Body `{currency, usdAmount, purpose?, subId?, purchaseAmount?, ipv4?}`. Returns order id, wallet address, exact crypto amount, 30 minute expiry. Orders are stored in `server/orders.json` (gitignored). |
| `POST /api/crypto/verify` | Body `{orderId, txHash}`. Verifies BTC via blockstream.info, USDT TRC20 via TronGrid, ETH via a public RPC. On success the order becomes `paid`. If the invoice included a `subId`, the server then buys from ProxyUniverse using the order id as the idempotency key and stores the result as `fulfilled`. |
| `GET /api/crypto/status/{orderId}` | Order state. The order id works like a private link, treat it as a secret. |

Important: proxy auto delivery after crypto payment needs a funded partner balance. Fund the partner balance in the cabinet first, otherwise verified orders will sit in `paid` state with a fulfillment error and can be completed manually from Telegram. Orders without a product subId are also completed manually: the Telegram notification gives you the product, amount and TxID.

## Hosting the backend for the public site

Static-only hosting (for example a drag and drop deploy) cannot hold the token safely, so live sync needs this server running somewhere public.

- Keep it simple: deploy `server/server.py` on any small Python host (Render, Railway, or a small VPS), set the same environment variables there, and set `LIVE_API_BASE` at the top of `js/live-catalog.js` to that backend URL.
- The token then lives only in that server environment. The public website just reads prices through `/api/catalog`.
