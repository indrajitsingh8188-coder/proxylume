# ProxyLume

A proxy reselling website built around the ProxyUniverse catalog (23 listings: 9Proxy, LokiProxy, 711Proxy, NovProxy, CLiProxy, Hide Proxy, Swift Proxy, Proxy001, DataImpulse, Rola, IPdunar, Pia, IProcket, US Mobile, IPv4, VLESS VPN, and more).

## Pricing note for the owner

Prices on the site are shown at cost plus a 15 percent margin (see `PRICE_MARKUP` in `js/live-catalog.js` and `ORDER_MARKUP` in `js/order.js`). Example: 9Proxy GB costs $1.15 per GB and is listed at $1.32 per GB here. The static card prices in `products.html` and `index.html` were regenerated at this margin, so update them together if you change it. Ratings shown on the catalog page come from the provider listings (checked 22 Dec 2026), so refresh them when they change.

There is no pricing page and no wallet system. Orders are per order, paid in crypto from the catalog order modal.

## Pages

| File | Contents |
| --- | --- |
| `index.html` | Home: mascot hero, provider marquee, how it works, featured networks, per GB price table, direct vs ProxyLume comparison, testimonials |
| `products.html` | Full catalog: 23 products, category filters (per IP, per GB, Mobile, IPv4, VPN), live search, mascot empty state |
| `about.html` | Founder story in first person, sample Telegram chat, timeline |
| `contact.html` | Contact channels and form (posts to the backend, see below) |
| `status.html` | Customer order status lookup by order ID |
| `terms.html` / `privacy.html` | Legal pages linked from the footer |
| `404.html` | Branded not found page (served by the backend for unknown paths) |

## Design

- Cream paper background, ink navy borders, coral, teal and yellow solid colors. No gradients.
- Cartoon mascot "Lumo" the fox in `assets/mascot.svg`, logo in `assets/logo.svg`. Used in the hero, CTA banners, and the empty search state.
- Handwritten notes (Caveat font), sticker badges, hard shadow cards.
- Animations: scroll reveal, bobbing mascot, wiggling stickers, animated counters, marquee.
- Fully responsive with a mobile menu.

## Customize before launch

1. In `contact.html` and the footers, replace the Telegram links with your real handle.
2. Replace `support@proxylume.com` with your real email across all pages.
3. Set your own margins in `js/live-catalog.js` and `js/order.js`, then regenerate the static card prices to match.
4. Replace the sample testimonials with real customer quotes over time.
5. Fill the crypto wallet addresses and Telegram bot settings in `server/.env` (see `server/README.md`).

## Deploy

Split deployment (recommended):

1. **Backend on Render:** connect this GitHub repo, Render reads `render.yaml`. Set every `sync: false` variable: `PU_API_TOKEN`, `ADMIN_PASSWORD`, wallet addresses, Telegram bot values, and `ALLOWED_ORIGINS` with your future Vercel domain (for example `https://proxylume.vercel.app,https://proxylume.com`).
2. **Frontend on Vercel:** import the same repo (root directory is the repo root, framework preset Other). `vercel.json` and `.vercelignore` are already set up, and the `server/` folder is excluded from the frontend upload.
3. **Connect them:** put the Render backend URL in `js/api-config.js` (`window.PP_API_BASE = "https://your-service.onrender.com";`), commit and push. Vercel redeploys automatically.
4. Custom domain: point `proxylume.com` at Vercel, and add `https://proxylume.com` to `ALLOWED_ORIGINS` on the backend.

## Live catalog sync via API (server folder)

The `server/` folder contains a small Python backend (no installs needed) that keeps the ProxyUniverse partner token server side and serves live catalog prices to the products page.

Status right now: the partner token is configured in `server/.env` and live sync works (verified in the browser: green banner, prices update from the API). Partner balance still needs funding in the cabinet before purchases can go through.

1. Put the token in `server/.env` as `PU_API_TOKEN`.
2. Run `python server/server.py` from this folder and open the products page. A green banner confirms sync, and prices update from the API times the markup in `js/live-catalog.js`.
3. If the backend is offline, the page keeps showing the static prices already in the HTML.

Owner dashboard: set `ADMIN_PASSWORD` in `server/.env`, restart the server, then open `/admin.html` on the backend origin. It shows partner balance, purchase history with keys, purse operations, and 30 day analytics. The manual purchase endpoint and those admin APIs stay disabled until the password is set.

Full steps are in `server/README.md`.

## Order flow (catalog page)

Products page Order buttons open an order modal (like the buy flow on ProxyUniverse): product name, quantity (GB or count), live unit price, and total update instantly.

Payment inside the modal is crypto only: BTC, USDT (TRC20) or ETH invoice created by the backend. After the customer pays and pastes the transaction ID, the backend verifies on chain and, when the invoice carries a product subId (live synced cards do), buys automatically with the order id as idempotency key and shows the keys in the modal. Needs a funded partner balance, wallet addresses in `server/.env`, and the backend online. The owner also gets a Telegram notification for new and paid orders (configure the bot in `server/.env`, see `server/README.md`). The Static Residential product is per item stock and stays manual.

## Contact form backend

The form posts to `POST /api/contact` on the backend. Messages are saved in `server/contacts.json` and sent to the owner on Telegram when the bot is configured. Rate limited to 5 messages per minute per IP. If the backend is offline (static-only hosting), the form shows an error and tells the visitor to use Telegram instead.
