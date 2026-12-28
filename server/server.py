"""ProxyLume backend: serves the static site and proxies ProxyUniverse API calls.

Why a backend at all: the partner API token must never live in frontend
JavaScript. This tiny stdlib-only server keeps the token in server/.env
and exposes three safe endpoints to the browser:

  GET  /api/health    -> { ok, hasToken }
  GET  /api/catalog   -> aggregated live catalog (cached 5 min):
                         GET /v1/categories, then per category
                         GET /v1/categories/{id}/subcategories
                         (and /items first page for per_item categories).
                         Each entry carries the cheapest in-stock
                         price.final as unitPrice, plus its subId.
  GET  /api/balance   -> partner balance from GET /v1/balance
  POST /api/purchase  -> { subId, amount, ipv4?, idempotencyKey? }
                         forwards to POST /v1/purchase with the token

Run from the proxy-site folder:  python server/server.py
Then open http://localhost:8080/products.html

Docs: https://api.proxyuniverse.org/docs
"""

import hashlib
import hmac
import json
import math
import mimetypes
import os
import re
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parent.parent  # proxy-site folder


def load_env(path: Path):
    """Tiny .env loader (KEY=value lines), real environment wins."""
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip())


load_env(Path(__file__).resolve().parent / ".env")

TOKEN = os.environ.get("PU_API_TOKEN", "").strip()
# Password for the owner dashboard and for purchase/balance endpoints.
# Set it in server/.env. While empty, admin endpoints stay disabled.
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "").strip()
# Frontend origins allowed to call this API with credentials (comma separated,
# for example https://proxylume.vercel.app,https://proxylume.com).
# Same-origin requests always work, including localhost development.
ALLOWED_ORIGINS = {
    o.strip() for o in os.environ.get("ALLOWED_ORIGINS", "").split(",") if o.strip()
}
# Selling price = wholesale cost x markup. Must match PP_MARKUP in
# js/api-config.js, js/order.js and js/live-catalog.js.
PRICE_MARKUP = float(os.environ.get("PRICE_MARKUP") or 1.15)
ANNOUNCEMENT_PATH = Path(__file__).resolve().parent / "announcement.json"
AUDIT_PATH = Path(__file__).resolve().parent / "audit.json"
DEFAULT_ANNOUNCEMENT = {
    "text": "Prices last updated 25 Dec 2026 · 23 networks, one balance · Pay with BTC, USDT or ETH",
    "enabled": True,
}
API_BASE = os.environ.get("PU_API_BASE", "https://api.proxyuniverse.org").rstrip("/")
CATEGORIES_PATH = os.environ.get("PU_CATALOG_PATH", "/v1/categories")
BALANCE_PATH = os.environ.get("PU_BALANCE_PATH", "/v1/balance")
PORT = int(os.environ.get("PORT", "8080"))

# Crypto checkout (fill wallet addresses in .env, keep them server side only)
WALLETS = {
    "BTC": os.environ.get("BTC_WALLET_ADDRESS", "").strip(),
    "USDT": os.environ.get("USDT_TRC20_WALLET_ADDRESS", "").strip(),
    "ETH": os.environ.get("ETH_WALLET_ADDRESS", "").strip(),
}
CRYPTO_NETWORKS = {
    "BTC": "Bitcoin (BTC)",
    "USDT": "Tether USDT (TRC20 network only)",
    "ETH": "Ethereum (ETH, native coin only)",
}
TRONGRID_API_KEY = os.environ.get("TRONGRID_API_KEY", "").strip()
# Owner notifications: a Telegram message lands on the owner's phone
# whenever a crypto order is created or paid. Create a bot with
# @BotFather, put its token here, and set your chat id.
TELEGRAM_BOT_TOKEN = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
TELEGRAM_CHAT_ID = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
MANUAL_RATES = {
    "BTC": float(os.environ.get("BTC_USD_RATE") or 0),
    "ETH": float(os.environ.get("ETH_USD_RATE") or 0),
    "USDT": 1.0,
}
ORDERS_PATH = Path(__file__).resolve().parent / "orders.json"
CONTACTS_PATH = Path(__file__).resolve().parent / "contacts.json"
USERS_PATH = Path(__file__).resolve().parent / "users.json"
SESSIONS_PATH = Path(__file__).resolve().parent / "sessions.json"
PBKDF2_ITERATIONS = 200000
SESSION_TTL_SECONDS = 30 * 24 * 60 * 60
_orders_lock = threading.Lock()
_rates_cache = {"rates": None, "expires_at": 0.0}

# Simple in-memory rate limit for public POST endpoints (per client IP).
_rate_hits = {}
_rate_lock = threading.Lock()


def rate_limited(ip, bucket, limit, window_seconds):
    now = time.time()
    with _rate_lock:
        key = (ip, bucket)
        hits = [t for t in _rate_hits.get(key, []) if now - t < window_seconds]
        if len(hits) >= limit:
            _rate_hits[key] = hits
            return True
        hits.append(now)
        _rate_hits[key] = hits
        return False

_cache = {"catalog": None, "expires_at": 0.0}
CACHE_TTL_SECONDS = 300


def upstream(method, path, body=None, extra_headers=None):
    """Call ProxyUniverse API. Returns (status, parsed_json_or_text)."""
    url = API_BASE + path
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {
        "Authorization": f"Bearer {TOKEN}",
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
    }
    if data is not None:
        headers["Content-Type"] = "application/json"
    if extra_headers:
        headers.update(extra_headers)
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            raw = resp.read().decode("utf-8", "replace")
            return resp.status, parse_body(raw)
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "replace")
        return e.code, parse_body(raw)
    except urllib.error.URLError as e:
        return 502, {"error": f"Upstream request failed: {e.reason}"}


def parse_body(raw):
    try:
        return json.loads(raw)
    except (ValueError, TypeError):
        return {"raw": raw}


def lang_text(value):
    """Category names come as {en, ru, zh}. Prefer en, else first value."""
    if isinstance(value, dict):
        return value.get("en") or next(iter(value.values()), "")
    return str(value or "")


def short_name(full_name):
    """'9Proxy - Residential SOCKS5 IPs' -> '9Proxy' (first segment)."""
    parts = re.split(r"\s[\u2014\u2013-]\s", full_name or "", maxsplit=1)
    return parts[0].strip() if parts else (full_name or "")


def slugify(text):
    return re.sub(r"[^a-z0-9]", "", (text or "").lower())


def fetch_live_catalog():
    """Aggregate categories + subcategories into one flat, frontend ready list."""
    status, cats_data = upstream("GET", CATEGORIES_PATH)
    if status != 200:
        return status, cats_data

    categories = cats_data.get("items") or []
    items = []

    for cat in categories:
        cat_id = cat.get("id")
        purchase = cat.get("purchase") or {}
        pricing = purchase.get("pricing") or ""
        full_name = lang_text(cat.get("name"))
        entry = {
            "categoryId": cat_id,
            "name": full_name,
            "shortName": short_name(full_name),
            "slug": slugify(short_name(full_name)),
            "section": cat.get("section"),
            "format": cat.get("format"),
            "pricing": pricing,
            "requires": purchase.get("requires") or [],
            "ipv4Types": purchase.get("ipv4Types"),
            "maxAmount": purchase.get("maxAmount"),
            "deliveryType": (cat.get("delivery") or {}).get("type"),
            "activationUrl": (cat.get("delivery") or {}).get("activationUrl"),
            "subId": None,
            "unitPrice": None,
            "basePrice": None,
            "discountPercent": None,
            "cheapestAmount": None,
            "available": None,
            "inStock": False,
            "variants": None,
            "options": [],
        }

        sub_status, subs_data = upstream("GET", f"/v1/categories/{cat_id}/subcategories")
        subs = (subs_data.get("items") or []) if sub_status == 200 else []

        if pricing == "per_item":
            # Price lives on individual stock rows. Take the cheapest row
            # from the first page (100 rows), that is what the site shows.
            query = urllib.parse.urlencode({"page": 0, "pageSize": 100})
            item_status, items_data = upstream("GET", f"/v1/categories/{cat_id}/items?{query}")
            rows = (items_data.get("items") or []) if item_status == 200 else []
            finals = []
            for row in rows:
                price = row.get("price") or {}
                if price.get("final") is not None:
                    finals.append((price["final"], price.get("base"), price.get("percent")))
            if finals:
                finals.sort(key=lambda x: x[0])
                entry["unitPrice"] = finals[0][0]
                entry["basePrice"] = finals[0][1]
                entry["discountPercent"] = finals[0][2]
                entry["inStock"] = True
                entry["available"] = items_data.get("count", len(rows))
            if subs:
                entry["subId"] = subs[0].get("id")
                entry["cheapestAmount"] = subs[0].get("amount")
            if entry["unitPrice"] is not None:
                entry["options"] = [{
                    "subId": entry["subId"],
                    "amount": 1,
                    "final": entry["unitPrice"],
                    "available": entry["available"],
                }]
            items.append(entry)
            continue

        candidates = []
        total_available = 0
        any_available_known = False
        for sub in subs:
            if sub.get("available") is not None:
                any_available_known = True
                if sub.get("inStock"):
                    total_available += sub["available"]
            if not sub.get("inStock"):
                continue
            price = sub.get("price") or {}
            if price.get("final") is not None:
                candidates.append({
                    "final": price["final"],
                    "base": price.get("base"),
                    "percent": price.get("percent"),
                    "subId": sub.get("id"),
                    "amount": sub.get("amount"),
                    "available": sub.get("available"),
                    "variants": sub.get("variants"),
                })

        if candidates:
            candidates.sort(key=lambda x: x["final"])
            best = candidates[0]
            entry["unitPrice"] = best["final"]
            entry["basePrice"] = best["base"]
            entry["discountPercent"] = best["percent"]
            entry["subId"] = best["subId"]
            entry["cheapestAmount"] = best["amount"]
            entry["inStock"] = True
            if best.get("variants"):
                entry["variants"] = [
                    {
                        "type": v.get("type"),
                        "available": v.get("available"),
                        "final": (v.get("price") or {}).get("final"),
                    }
                    for v in best["variants"]
                ]
        entry["options"] = [
            {
                "subId": c["subId"],
                "amount": c["amount"],
                "final": c["final"],
                "available": c["available"],
            }
            for c in sorted(candidates, key=lambda x: (x["amount"], x["final"]))
        ]
        entry["available"] = total_available if any_available_known else None
        items.append(entry)

    return 200, {
        "syncedAt": datetime.now(timezone.utc).isoformat(),
        "count": len(items),
        "items": items,
    }


def notify_owner(text):
    """Send a Telegram message to the owner. Never blocks the HTTP response."""
    if not TELEGRAM_BOT_TOKEN or not TELEGRAM_CHAT_ID:
        return

    def worker():
        try:
            urllib.request.urlopen(
                urllib.request.Request(
                    f"https://api.telegram.org/bot{TELEGRAM_BOT_TOKEN}/sendMessage",
                    data=json.dumps({"chat_id": TELEGRAM_CHAT_ID, "text": text}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                ),
                timeout=15,
            )
        except Exception:
            pass  # notification must never break an order

    threading.Thread(target=worker, daemon=True).start()


def load_json_list(path):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except (OSError, ValueError):
        return []


def save_json_list(path, items):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(items, indent=1), encoding="utf-8")
    tmp.replace(path)


def audit_log(action, detail=""):
    try:
        logs = load_json_list(AUDIT_PATH)
        logs.append({
            "at": datetime.now(timezone.utc).isoformat(),
            "action": str(action)[:60],
            "detail": str(detail)[:300],
        })
        save_json_list(AUDIT_PATH, logs[-200:])
    except Exception:
        pass  # audit failures must never break the request


def load_announcement():
    try:
        data = json.loads(ANNOUNCEMENT_PATH.read_text(encoding="utf-8"))
        if isinstance(data, dict) and "text" in data:
            return {
                "text": str(data.get("text") or "")[:300],
                "enabled": bool(data.get("enabled", True)),
                "updatedAt": data.get("updatedAt"),
            }
    except (OSError, ValueError):
        pass
    return dict(DEFAULT_ANNOUNCEMENT)


def load_orders():
    try:
        data = json.loads(ORDERS_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save_orders(orders):
    tmp = ORDERS_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(orders, indent=1), encoding="utf-8")
    tmp.replace(ORDERS_PATH)


def load_contacts():
    try:
        data = json.loads(CONTACTS_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except (OSError, ValueError):
        return []


def save_contacts(contacts):
    tmp = CONTACTS_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(contacts, indent=1), encoding="utf-8")
    tmp.replace(CONTACTS_PATH)


def load_users():
    try:
        data = json.loads(USERS_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save_users(users):
    tmp = USERS_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(users, indent=1), encoding="utf-8")
    tmp.replace(USERS_PATH)


def load_sessions():
    try:
        data = json.loads(SESSIONS_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save_sessions(sessions):
    tmp = SESSIONS_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(sessions, indent=1), encoding="utf-8")
    tmp.replace(SESSIONS_PATH)


def hash_password(password, salt=None):
    if salt is None:
        salt = os.urandom(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS)
    return salt.hex(), digest.hex()


def public_json(url, headers=None, body=None, method="GET"):
    """Fetch a public API (rates, blockchains). Returns (status, parsed)."""
    data = json.dumps(body).encode("utf-8") if body is not None else None
    hdrs = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Accept": "application/json"}
    if data is not None:
        hdrs["Content-Type"] = "application/json"
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            return resp.status, parse_body(resp.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as e:
        return e.code, parse_body(e.read().decode("utf-8", "replace"))
    except urllib.error.URLError as e:
        return 502, {"error": f"Public API request failed: {e.reason}"}


def get_usd_rates():
    """Live BTC/ETH prices in USD (CoinGecko, cached 60s), USDT is $1."""
    now = time.time()
    if _rates_cache["rates"] is not None and now < _rates_cache["expires_at"]:
        return _rates_cache["rates"]
    rates = dict(MANUAL_RATES)
    status, data = public_json(
        "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum&vs_currencies=usd"
    )
    if status == 200 and isinstance(data, dict):
        try:
            if data.get("bitcoin", {}).get("usd"):
                rates["BTC"] = float(data["bitcoin"]["usd"])
            if data.get("ethereum", {}).get("usd"):
                rates["ETH"] = float(data["ethereum"]["usd"])
        except (TypeError, ValueError):
            pass
    if any(rates.get(k) for k in ("BTC", "ETH")):
        _rates_cache["rates"] = rates
        _rates_cache["expires_at"] = now + 60
    return rates


def verify_btc(address, txid, expected_sats):
    status, data = public_json(f"https://blockstream.info/api/tx/{txid}")
    if status != 200:
        return "not_found", "Transaction not found on the Bitcoin network yet. It can take a few minutes after sending."
    total = 0
    for vout in data.get("vout", []):
        if vout.get("scriptpubkey_address") == address:
            total += int(vout.get("value") or 0)
    if total < expected_sats:
        return "amount_mismatch", f"This transaction sent {total} sats to our wallet, but {expected_sats} sats are required."
    tx_status = data.get("status") or {}
    if not tx_status.get("confirmed"):
        return "pending", "Payment found. Waiting for 1 confirmation on the Bitcoin network."
    return "paid", "Payment confirmed."


def verify_usdt_trc20(address, txid, expected_usdt):
    query = urllib.parse.urlencode({"only_to": "true", "only_confirmed": "true", "limit": 50})
    headers = {}
    if TRONGRID_API_KEY:
        headers["TRON-PRO-API-KEY"] = TRONGRID_API_KEY
    status, data = public_json(
        f"https://api.trongrid.io/v1/accounts/{address}/transactions/trc20?{query}",
        headers=headers,
    )
    if status != 200:
        return "error", "Could not check the Tron network right now. Try again in a minute."
    for tx in data.get("data", []) if isinstance(data, dict) else []:
        if tx.get("transaction_id") == txid and tx.get("to") == address:
            decimals = int((tx.get("token_info") or {}).get("decimals", 6))
            value = int(tx.get("value") or 0) / (10 ** decimals)
            if value >= expected_usdt * 0.999:
                return "paid", "Payment confirmed."
            return "amount_mismatch", f"This transaction sent {value} USDT, but {expected_usdt} USDT is required."
    return "not_found", "Transaction not found for this wallet yet. It can take a few minutes after sending."


def eth_rpc(method, params):
    status, data = public_json(
        "https://eth.llamarpc.com",
        body={"jsonrpc": "2.0", "id": 1, "method": method, "params": params},
        method="POST",
    )
    if status != 200 or not isinstance(data, dict) or data.get("error"):
        return None
    return data.get("result")


def verify_eth(address, txid, expected_wei):
    receipt = eth_rpc("eth_getTransactionReceipt", [txid])
    if not receipt:
        return "not_found", "Transaction not found on Ethereum yet. It can take a few minutes after sending."
    to_addr = str(receipt.get("to") or "").lower()
    if to_addr != address.lower():
        return "amount_mismatch", "This transaction was not sent to our Ethereum wallet."
    tx = eth_rpc("eth_getTransactionByHash", [txid]) or {}
    value = int(tx.get("value") or "0x0", 16)
    if value < expected_wei:
        return "amount_mismatch", "The amount received is less than required."
    latest_hex = eth_rpc("eth_blockNumber", [])
    if latest_hex and receipt.get("blockNumber"):
        confirmations = int(latest_hex, 16) - int(receipt["blockNumber"], 16) + 1
        if confirmations < 1:
            return "pending", "Payment found. Waiting for confirmation on Ethereum."
    return "paid", "Payment confirmed."


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # keep console quiet
        pass

    # ---------- helpers ----------
    def security_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")

    def send_json(self, status, payload, cookie=None):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.security_headers()
        cors = self.cors_origin()
        if cors:
            self.send_header("Access-Control-Allow-Origin", cors)
            self.send_header("Access-Control-Allow-Credentials", "true")
            self.send_header("Vary", "Origin")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def cookie_secure(self):
        if self.headers.get("X-Forwarded-Proto") == "https":
            return True
        host = self.headers.get("Host") or ""
        return "localhost" not in host and "127.0.0.1" not in host

    def cors_origin(self):
        origin = self.headers.get("Origin") or ""
        if not origin:
            return ""
        if origin in ALLOWED_ORIGINS:
            return origin
        if urlparse(origin).netloc == (self.headers.get("Host") or ""):
            return origin
        return ""

    def is_cross_site(self):
        origin = self.headers.get("Origin") or ""
        return bool(origin) and urlparse(origin).netloc != (self.headers.get("Host") or "")

    def session_cookie(self, token):
        if self.is_cross_site():
            # Split deployment (frontend on Vercel, backend elsewhere):
            # the browser only sends the cookie cross-site with None+Secure.
            return f"session={token}; Path=/; HttpOnly; SameSite=None; Secure; Max-Age={SESSION_TTL_SECONDS}"
        parts = [f"session={token}", "Path=/", "HttpOnly", "SameSite=Lax", f"Max-Age={SESSION_TTL_SECONDS}"]
        if self.cookie_secure():
            parts.append("Secure")
        return "; ".join(parts)

    def clear_session_cookie(self):
        if self.is_cross_site():
            return "session=; Path=/; HttpOnly; SameSite=None; Secure; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT"
        value = "session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT"
        if self.cookie_secure():
            value += "; Secure"
        return value

    def get_session_token(self):
        cookie = self.headers.get("Cookie") or ""
        for part in cookie.split(";"):
            part = part.strip()
            if part.startswith("session="):
                return part.split("=", 1)[1].strip()
        return ""

    def get_session_user(self):
        token = self.get_session_token()
        if not token:
            return None
        token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
        sessions = load_sessions()
        sess = sessions.get(token_hash)
        if not sess:
            return None
        if sess.get("expiresAt", 0) < time.time():
            with _orders_lock:
                sessions = load_sessions()
                sessions.pop(token_hash, None)
                save_sessions(sessions)
            return None
        users = load_users()
        user_id = sess.get("userId") or ""
        direct = users.get(user_id)
        if direct:
            return direct
        return next((u for u in users.values() if u.get("id") == user_id), None)

    def create_session(self, user_id):
        token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
        with _orders_lock:
            sessions = load_sessions()
            sessions[token_hash] = {
                "userId": user_id,
                "createdAt": datetime.now(timezone.utc).isoformat(),
                "expiresAt": time.time() + SESSION_TTL_SECONDS,
            }
            save_sessions(sessions)
        return token

    def same_origin_ok(self):
        origin = self.headers.get("Origin") or ""
        if not origin:
            return True
        if origin in ALLOWED_ORIGINS:
            return True
        return urlparse(origin).netloc == (self.headers.get("Host") or "")

    def admin_required(self):
        """Gate for balance, purchases, operations, analytics and purchase."""
        if not ADMIN_PASSWORD:
            self.send_json(503, {
                "error": "Admin password not configured. Set ADMIN_PASSWORD in server/.env and restart the server."
            })
            return False
        given = self.headers.get("X-Admin-Password") or ""
        if not hmac.compare_digest(given, ADMIN_PASSWORD):
            self.send_json(401, {"error": "Invalid admin password"})
            return False
        return True

    def no_token(self):
        self.send_json(503, {
            "error": "API token not configured. Create the partner cabinet, "
                     "copy .env.example to .env and set PU_API_TOKEN."
        })

    # ---------- routes ----------
    def do_OPTIONS(self):
        cors = self.cors_origin()
        if not cors:
            return self.send_json(403, {"error": "Origin not allowed"})
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", cors)
        self.send_header("Access-Control-Allow-Credentials", "true")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Admin-Password")
        self.send_header("Access-Control-Max-Age", "86400")
        self.send_header("Vary", "Origin")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        path = urlparse(self.path).path

        if path == "/api/health":
            return self.send_json(200, {"ok": True, "hasToken": bool(TOKEN)})

        if path == "/api/auth/me":
            return self.auth_me()

        if path == "/api/my-orders":
            return self.my_orders()

        if path == "/api/announcement":
            return self.announcement_public()

        if path == "/api/my-contacts":
            return self.my_contacts()

        if path == "/api/admin/audit":
            return self.admin_audit()

        if path.startswith("/api/crypto/status/"):
            return self.crypto_status(path.rsplit("/", 1)[-1])

        if path == "/api/catalog":
            if not TOKEN:
                return self.no_token()
            now = time.time()
            if _cache["catalog"] is not None and now < _cache["expires_at"]:
                return self.send_json(200, _cache["catalog"])
            status, data = fetch_live_catalog()
            if status == 200:
                _cache["catalog"] = data
                _cache["expires_at"] = now + CACHE_TTL_SECONDS
            return self.send_json(status, data)

        if path == "/api/orders":
            if not self.admin_required():
                return
            with _orders_lock:
                orders = load_orders()
            items = sorted(orders.values(), key=lambda o: o.get("createdAt") or "", reverse=True)
            # Keys are in purchase.products, the owner may need them to deliver.
            return self.send_json(200, {"items": items[:100], "count": len(items)})

        if path == "/api/admin/status":
            return self.admin_status()

        if path == "/api/admin/users":
            return self.admin_users()

        if path == "/api/admin/contacts":
            return self.admin_contacts()

        if path in ("/api/balance", "/api/purchases", "/api/operations", "/api/analytics"):
            if not TOKEN:
                return self.no_token()
            if not self.admin_required():
                return
            query = urlparse(self.path).query
            if path == "/api/balance":
                status, data = upstream("GET", BALANCE_PATH)
                return self.send_json(status, data)
            if path == "/api/analytics":
                params = urllib.parse.parse_qs(query)
                if not params.get("from") or not params.get("to"):
                    return self.send_json(400, {"error": "from and to query params are required (ISO-8601)"})
                status, data = upstream("GET", f"/v1/analytics?{query}")
                return self.send_json(status, data)
            upstream_path = "/v1/purchases" if path == "/api/purchases" else "/v1/operations"
            if query:
                upstream_path += f"?{query}"
            status, data = upstream("GET", upstream_path)
            return self.send_json(status, data)

        return self.serve_static(path)

    # ---------- crypto checkout ----------
    def read_json_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if not length:
            return {}
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def contact_submit(self):
        ip = self.client_address[0] if self.client_address else "?"
        if rate_limited(ip, "contact", limit=5, window_seconds=60):
            return self.send_json(429, {"error": "Too many messages, wait a minute and try again."})
        try:
            payload = self.read_json_body()
        except (ValueError, UnicodeDecodeError):
            return self.send_json(400, {"error": "Invalid JSON body"})

        def clean(key, limit):
            return str(payload.get(key) or "").strip()[:limit]

        name = clean("name", 100)
        email = clean("email", 200)
        message = clean("message", 2000)
        interest = clean("interest", 100)
        qty = clean("qty", 100)
        if not name or not email or not message:
            return self.send_json(400, {"error": "Name, email and message are required"})
        if "@" not in email or "." not in email.rsplit("@", 1)[-1]:
            return self.send_json(400, {"error": "Enter a valid email address"})

        record = {
            "receivedAt": datetime.now(timezone.utc).isoformat(),
            "name": name,
            "email": email,
            "interest": interest,
            "qty": qty,
            "message": message,
        }
        with _orders_lock:
            contacts = load_contacts()
            contacts.append(record)
            save_contacts(contacts)

        notify_owner(
            "New contact message\n"
            f"Name: {name}\n"
            f"Email: {email}\n"
            f"Interest: {interest or '-'}\n"
            f"Quantity: {qty or '-'}\n"
            f"Message: {message[:500]}"
        )
        return self.send_json(200, {"ok": True})

    # ---------- accounts ----------
    def auth_signup(self):
        ip = self.client_address[0] if self.client_address else "?"
        if rate_limited(ip, "signup", limit=5, window_seconds=60):
            return self.send_json(429, {"error": "Too many signups, wait a minute and try again."})
        if not self.same_origin_ok():
            return self.send_json(403, {"error": "Cross-origin requests are not allowed"})
        try:
            payload = self.read_json_body()
        except (ValueError, UnicodeDecodeError):
            return self.send_json(400, {"error": "Invalid JSON body"})

        name = str(payload.get("name") or "").strip()[:100]
        email = str(payload.get("email") or "").strip().lower()[:200]
        password = str(payload.get("password") or "")
        if not name:
            return self.send_json(400, {"error": "Name is required"})
        if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
            return self.send_json(400, {"error": "Enter a valid email address"})
        if len(password) < 8:
            return self.send_json(400, {"error": "Password must be at least 8 characters"})

        with _orders_lock:
            users = load_users()
            if email in users:
                return self.send_json(409, {"error": "An account with this email already exists. Log in instead."})
            salt_hex, hash_hex = hash_password(password)
            user_id = str(uuid.uuid4())
            users[email] = {
                "id": user_id,
                "name": name,
                "email": email,
                "salt": salt_hex,
                "passwordHash": hash_hex,
                "createdAt": datetime.now(timezone.utc).isoformat(),
            }
            save_users(users)

        audit_log("auth.signup", email)
        token = self.create_session(user_id)
        return self.send_json(200, {"ok": True, "user": {"name": name, "email": email}}, cookie=self.session_cookie(token))

    def auth_login(self):
        ip = self.client_address[0] if self.client_address else "?"
        if rate_limited(ip, "login", limit=10, window_seconds=60):
            return self.send_json(429, {"error": "Too many login attempts, wait a minute and try again."})
        if not self.same_origin_ok():
            return self.send_json(403, {"error": "Cross-origin requests are not allowed"})
        try:
            payload = self.read_json_body()
        except (ValueError, UnicodeDecodeError):
            return self.send_json(400, {"error": "Invalid JSON body"})

        email = str(payload.get("email") or "").strip().lower()[:200]
        password = str(payload.get("password") or "")
        user = load_users().get(email)
        if not user:
            # Keep timing similar to a real password check
            hash_password(password, b"\x00" * 16)
            return self.send_json(401, {"error": "Email or password is incorrect"})
        _salt, candidate = hash_password(password, bytes.fromhex(user["salt"]))
        if not hmac.compare_digest(candidate, user["passwordHash"]):
            return self.send_json(401, {"error": "Email or password is incorrect"})

        audit_log("auth.login", email)
        token = self.create_session(user["id"])
        return self.send_json(200, {"ok": True, "user": {"name": user["name"], "email": user["email"]}}, cookie=self.session_cookie(token))

    def auth_logout(self):
        if not self.same_origin_ok():
            return self.send_json(403, {"error": "Cross-origin requests are not allowed"})
        token = self.get_session_token()
        if token:
            token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
            with _orders_lock:
                sessions = load_sessions()
                sessions.pop(token_hash, None)
                save_sessions(sessions)
        return self.send_json(200, {"ok": True}, cookie=self.clear_session_cookie())

    def auth_me(self):
        user = self.get_session_user()
        if not user:
            return self.send_json(401, {"error": "Not logged in"})
        return self.send_json(200, {"user": {"id": user["id"], "name": user["name"], "email": user["email"], "createdAt": user.get("createdAt")}})

    def my_orders(self):
        user = self.get_session_user()
        if not user:
            return self.send_json(401, {"error": "Not logged in"})
        with _orders_lock:
            orders = load_orders()
        items = [
            o for o in orders.values()
            if o.get("userId") == user["id"] or (o.get("customerContact") or "").lower() == user["email"].lower()
        ]
        items.sort(key=lambda o: o.get("createdAt") or "", reverse=True)
        return self.send_json(200, {"items": items[:100], "count": len(items)})

    def admin_status(self):
        if not self.admin_required():
            return
        with _orders_lock:
            orders = load_orders()
        pending = sum(1 for o in orders.values() if o.get("status") == "pending_payment")
        paid = sum(1 for o in orders.values() if o.get("status") == "paid")
        return self.send_json(200, {
            "ok": True,
            "tokenConfigured": bool(TOKEN),
            "wallets": {k: bool(v) for k, v in WALLETS.items()},
            "telegramConfigured": bool(TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID),
            "ordersPending": pending,
            "ordersPaidAwaitingDelivery": paid,
            "customers": len(load_users()),
            "markup": PRICE_MARKUP,
        })

    def admin_users(self):
        if not self.admin_required():
            return
        users = load_users()
        with _orders_lock:
            orders = load_orders()
        items = []
        for user in users.values():
            count = sum(
                1 for o in orders.values()
                if o.get("userId") == user.get("id")
                or (o.get("customerContact") or "").lower() == (user.get("email") or "").lower()
            )
            items.append({
                "name": user.get("name"),
                "email": user.get("email"),
                "createdAt": user.get("createdAt"),
                "ordersCount": count,
            })
        items.sort(key=lambda u: u.get("createdAt") or "", reverse=True)
        return self.send_json(200, {"items": items, "count": len(items)})

    def admin_contacts(self):
        if not self.admin_required():
            return
        items = sorted(load_contacts(), key=lambda c: c.get("receivedAt") or "", reverse=True)
        return self.send_json(200, {"items": items[:100], "count": len(items)})

    def admin_contact_reply(self):
        if not self.admin_required():
            return
        if not self.same_origin_ok():
            return self.send_json(403, {"error": "Cross-origin requests are not allowed"})
        try:
            payload = self.read_json_body()
        except (ValueError, UnicodeDecodeError):
            return self.send_json(400, {"error": "Invalid JSON body"})
        email = str(payload.get("email") or "").strip().lower()
        received_at = str(payload.get("receivedAt") or "").strip()
        reply = str(payload.get("reply") or "").strip()[:2000]
        if not email or not received_at or not reply:
            return self.send_json(400, {"error": "email, receivedAt and reply are required"})
        with _orders_lock:
            contacts = load_contacts()
            target = None
            for c in contacts:
                if (c.get("email") or "").lower() == email and c.get("receivedAt") == received_at:
                    target = c
                    break
            if not target:
                return self.send_json(404, {"error": "Message not found"})
            target.setdefault("replies", []).append({
                "text": reply,
                "at": datetime.now(timezone.utc).isoformat(),
            })
            save_contacts(contacts)
        audit_log("contact.reply", email)
        return self.send_json(200, {"ok": True})

    def order_cancel(self, order_id):
        if not self.admin_required():
            return
        if not self.same_origin_ok():
            return self.send_json(403, {"error": "Cross-origin requests are not allowed"})
        with _orders_lock:
            orders = load_orders()
            order = orders.get(order_id)
            if not order:
                return self.send_json(404, {"error": "Order not found"})
            if order["status"] != "pending_payment":
                return self.send_json(409, {"error": "Only unpaid orders can be cancelled"})
            order["status"] = "cancelled"
            order["cancelledAt"] = datetime.now(timezone.utc).isoformat()
            orders[order_id] = order
            save_orders(orders)
        audit_log("order.cancel", order_id)
        return self.send_json(200, {"ok": True, "orderId": order_id, "status": "cancelled"})

    def announcement_public(self):
        data = load_announcement()
        return self.send_json(200, {"text": data["text"], "enabled": data["enabled"]})

    def admin_announcement_save(self):
        if not self.admin_required():
            return
        if not self.same_origin_ok():
            return self.send_json(403, {"error": "Cross-origin requests are not allowed"})
        try:
            payload = self.read_json_body()
        except (ValueError, UnicodeDecodeError):
            return self.send_json(400, {"error": "Invalid JSON body"})
        text = str(payload.get("text") or "").strip()[:300]
        enabled = payload.get("enabled", True)
        if not isinstance(enabled, bool):
            enabled = bool(enabled)
        data = {
            "text": text,
            "enabled": enabled,
            "updatedAt": datetime.now(timezone.utc).isoformat(),
        }
        tmp = ANNOUNCEMENT_PATH.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=1), encoding="utf-8")
        tmp.replace(ANNOUNCEMENT_PATH)
        audit_log("announcement.update", text[:120])
        return self.send_json(200, {"ok": True, "announcement": data})

    def admin_audit(self):
        if not self.admin_required():
            return
        items = list(reversed(load_json_list(AUDIT_PATH)))[:50]
        return self.send_json(200, {"items": items, "count": len(items)})

    def admin_delete_user(self):
        if not self.admin_required():
            return
        if not self.same_origin_ok():
            return self.send_json(403, {"error": "Cross-origin requests are not allowed"})
        try:
            payload = self.read_json_body()
        except (ValueError, UnicodeDecodeError):
            return self.send_json(400, {"error": "Invalid JSON body"})
        email = str(payload.get("email") or "").strip().lower()
        if not email:
            return self.send_json(400, {"error": "email is required"})
        with _orders_lock:
            users = load_users()
            user = users.pop(email, None)
            if not user:
                return self.send_json(404, {"error": "User not found"})
            save_users(users)
            sessions = load_sessions()
            sessions = {k: v for k, v in sessions.items() if v.get("userId") != user.get("id")}
            save_sessions(sessions)
        audit_log("user.delete", email)
        return self.send_json(200, {"ok": True})

    def order_refund(self, order_id):
        if not self.admin_required():
            return
        if not self.same_origin_ok():
            return self.send_json(403, {"error": "Cross-origin requests are not allowed"})
        try:
            payload = self.read_json_body()
        except (ValueError, UnicodeDecodeError):
            payload = {}
        with _orders_lock:
            orders = load_orders()
            order = orders.get(order_id)
            if not order:
                return self.send_json(404, {"error": "Order not found"})
            if order["status"] not in ("paid", "fulfilled"):
                return self.send_json(409, {"error": "Only paid or fulfilled orders can be marked refunded"})
            order["status"] = "refunded"
            order["refundedAt"] = datetime.now(timezone.utc).isoformat()
            note = str(payload.get("note") or "").strip()[:200]
            if note:
                order["refundNote"] = note
            orders[order_id] = order
            save_orders(orders)
        audit_log("order.refund", order_id)
        return self.send_json(200, {"ok": True, "orderId": order_id, "status": "refunded"})

    def my_contacts(self):
        user = self.get_session_user()
        if not user:
            return self.send_json(401, {"error": "Not logged in"})
        items = [
            c for c in load_contacts()
            if (c.get("email") or "").lower() == user["email"].lower()
        ]
        items.sort(key=lambda c: c.get("receivedAt") or "", reverse=True)
        return self.send_json(200, {"items": items[:50], "count": len(items)})

    def auth_change_password(self):
        ip = self.client_address[0] if self.client_address else "?"
        if rate_limited(ip, "changepw", limit=5, window_seconds=60):
            return self.send_json(429, {"error": "Too many attempts, wait a minute and try again."})
        if not self.same_origin_ok():
            return self.send_json(403, {"error": "Cross-origin requests are not allowed"})
        user = self.get_session_user()
        if not user:
            return self.send_json(401, {"error": "Not logged in"})
        try:
            payload = self.read_json_body()
        except (ValueError, UnicodeDecodeError):
            return self.send_json(400, {"error": "Invalid JSON body"})
        current_pw = str(payload.get("currentPassword") or "")
        new_pw = str(payload.get("newPassword") or "")
        if len(new_pw) < 8:
            return self.send_json(400, {"error": "New password must be at least 8 characters"})
        _salt, candidate = hash_password(current_pw, bytes.fromhex(user["salt"]))
        if not hmac.compare_digest(candidate, user["passwordHash"]):
            return self.send_json(401, {"error": "Current password is incorrect"})

        salt_hex, hash_hex = hash_password(new_pw)
        with _orders_lock:
            users = load_users()
            stored = users.get(user["email"])
            if not stored:
                return self.send_json(404, {"error": "User not found"})
            stored["salt"] = salt_hex
            stored["passwordHash"] = hash_hex
            users[user["email"]] = stored
            save_users(users)
            # Revoke every other session for this user, keep the current one.
            current_hash = hashlib.sha256(self.get_session_token().encode("utf-8")).hexdigest()
            sessions = load_sessions()
            sessions = {
                k: v for k, v in sessions.items()
                if v.get("userId") != user["id"] or k == current_hash
            }
            save_sessions(sessions)
        audit_log("auth.change_password", user["email"])
        return self.send_json(200, {"ok": True})

    def crypto_invoice(self):
        ip = self.client_address[0] if self.client_address else "?"
        if rate_limited(ip, "invoice", limit=10, window_seconds=60):
            return self.send_json(429, {"error": "Too many invoices, wait a minute and try again."})
        # Payment is account only: the buyer must be logged in first, so
        # the order (and later the delivered keys) stay in their portal.
        if not self.get_session_user():
            return self.send_json(401, {"error": "Please log in or create an account first, then pay."})
        configured = [c for c, a in WALLETS.items() if a]
        if not configured:
            return self.send_json(503, {
                "error": "Crypto checkout is being set up. Message us on Telegram and we will send you wallet details today.",
                "configured": False,
            })
        try:
            payload = self.read_json_body()
        except (ValueError, UnicodeDecodeError):
            return self.send_json(400, {"error": "Invalid JSON body"})

        currency = str(payload.get("currency") or "USDT").upper()
        if currency not in WALLETS:
            return self.send_json(400, {"error": "Unsupported currency. Use BTC, USDT or ETH."})
        if not WALLETS[currency]:
            return self.send_json(400, {
                "error": f"{currency} is not configured yet. Supported right now: {', '.join(configured)}."
            })

        session_user = self.get_session_user()

        try:
            usd_amount = float(payload.get("usdAmount") or payload.get("amountUsd") or payload.get("amount") or 0)
        except (TypeError, ValueError):
            return self.send_json(400, {"error": "usdAmount must be a number"})
        if usd_amount < 1 or usd_amount > 100000:
            return self.send_json(400, {"error": "Amount must be between $1 and $100,000"})

        # Server-side price check for catalog products: never trust the
        # client total. Expected = wholesale pack price x markup x keys.
        sub_id = payload.get("subId")
        if sub_id:
            try:
                purchase_amount = int(payload.get("purchaseAmount") or payload.get("gb") or 1)
            except (TypeError, ValueError):
                return self.send_json(400, {"error": "purchaseAmount must be a positive integer"})
            if purchase_amount < 1 or purchase_amount > 100:
                return self.send_json(400, {"error": "purchaseAmount must be between 1 and 100"})
            live_status, live_data = fetch_live_catalog()
            expected = None
            if live_status == 200:
                for item in live_data.get("items", []):
                    for opt in item.get("options") or []:
                        if opt.get("subId") == sub_id and opt.get("final") is not None:
                            expected = float(opt["final"]) * PRICE_MARKUP * purchase_amount
            if expected is not None and abs(usd_amount - expected) / expected > 0.05:
                return self.send_json(400, {"error": "Price changed. Refresh the catalog and try again."})

        rate = get_usd_rates().get(currency) or 0
        if not rate:
            return self.send_json(502, {"error": "Live crypto rate is unavailable right now. Try again in a minute."})

        decimals = {"BTC": 8, "ETH": 6, "USDT": 2}[currency]
        factor = 10 ** decimals
        crypto_amount = math.ceil((usd_amount / rate) * factor) / factor

        order_id = str(uuid.uuid4())
        now_iso = datetime.now(timezone.utc).isoformat()
        expires = datetime.now(timezone.utc).timestamp() + 30 * 60
        order = {
            "id": order_id,
            "currency": currency,
            "network": CRYPTO_NETWORKS.get(currency, currency),
            "walletAddress": WALLETS[currency],
            "usdAmount": round(usd_amount, 2),
            "cryptoAmount": crypto_amount,
            "rate": rate,
            "status": "pending_payment",
            "purpose": str(payload.get("purpose") or "ProxyLume top up")[:100],
            "customerContact": str(payload.get("customerContact") or (session_user["email"] if session_user else ""))[:200],
            "userId": session_user["id"] if session_user else None,
            "txid": None,
            "subId": payload.get("subId"),
            "purchaseAmount": payload.get("purchaseAmount") or payload.get("gb") or 1,
            "ipv4": payload.get("ipv4") if isinstance(payload.get("ipv4"), dict) else None,
            "code": payload.get("code") if isinstance(payload.get("code"), str) else None,
            "elusive": payload.get("elusive") if isinstance(payload.get("elusive"), dict) else None,
            "createdAt": now_iso,
            "expiresAt": datetime.fromtimestamp(expires, tz=timezone.utc).isoformat(),
            "paidAt": None,
            "purchase": None,
            "fulfillmentError": None,
            "lastCheckMessage": None,
        }
        with _orders_lock:
            orders = load_orders()
            orders[order_id] = order
            save_orders(orders)

        notify_owner(
            f"New order\n"
            f"Order ID: {order_id}\n"
            f"{order['purpose']}\n"
            f"Customer: {order.get('customerContact') or '-'}\n"
            f"${order['usdAmount']:.2f} = {crypto_amount} {currency}\n"
            f"Waiting for payment."
        )

        return self.send_json(200, {
            "orderId": order_id,
            "currency": currency,
            "network": order["network"],
            "address": WALLETS[currency],
            "cryptoAmount": crypto_amount,
            "usdAmount": order["usdAmount"],
            "rate": rate,
            "expiresAt": order["expiresAt"],
            "status": order["status"],
        })

    def crypto_status(self, order_id):
        with _orders_lock:
            orders = load_orders()
        order = orders.get(order_id)
        if not order:
            return self.send_json(404, {"error": "Order not found"})
        return self.send_json(200, {
            "orderId": order["id"],
            "status": order["status"],
            "currency": order["currency"],
            "cryptoAmount": order["cryptoAmount"],
            "usdAmount": order["usdAmount"],
            "purpose": order.get("purpose"),
            "customerContact": order.get("customerContact"),
            "txid": order.get("txid"),
            "purchase": order.get("purchase"),
            "fulfillmentError": order.get("fulfillmentError"),
            "message": order.get("lastCheckMessage"),
        })

    def order_fulfill(self, order_id):
        """Owner manually delivers keys for a paid order (admin only)."""
        if not self.admin_required():
            return
        try:
            payload = self.read_json_body()
        except (ValueError, UnicodeDecodeError):
            return self.send_json(400, {"error": "Invalid JSON body"})

        keys_raw = payload.get("keys")
        lines = []
        if isinstance(keys_raw, str):
            lines = [line.strip() for line in keys_raw.splitlines() if line.strip()]
        elif isinstance(keys_raw, list):
            lines = [str(x).strip() for x in keys_raw if str(x).strip()]
        if not lines:
            return self.send_json(400, {"error": "keys are required (one key per line)"})
        if len(lines) > 100:
            return self.send_json(400, {"error": "Too many keys in one delivery (max 100)"})
        lines = [line[:500] for line in lines]

        with _orders_lock:
            orders = load_orders()
            order = orders.get(order_id)
            if not order:
                return self.send_json(404, {"error": "Order not found"})
            if order["status"] == "pending_payment":
                return self.send_json(409, {"error": "Order is not paid yet"})
            if order["status"] in ("cancelled", "refunded"):
                return self.send_json(409, {"error": "Order is cancelled or refunded"})
            if order["status"] == "fulfilled":
                return self.send_json(409, {"error": "Order already delivered"})
            order["status"] = "fulfilled"
            order["purchase"] = {
                "products": [{"key": line} for line in lines],
                "manual": True,
            }
            order["fulfillmentError"] = None
            order["deliveredAt"] = datetime.now(timezone.utc).isoformat()
            orders[order_id] = order
            save_orders(orders)

        audit_log("order.fulfill_manual", order_id)
        return self.send_json(200, {"ok": True, "orderId": order_id, "status": "fulfilled"})

    def crypto_verify(self):
        ip = self.client_address[0] if self.client_address else "?"
        if rate_limited(ip, "verify", limit=30, window_seconds=60):
            return self.send_json(429, {"error": "Too many checks, wait a minute and try again."})
        try:
            payload = self.read_json_body()
        except (ValueError, UnicodeDecodeError):
            return self.send_json(400, {"error": "Invalid JSON body"})

        order_id = str(payload.get("orderId") or "")
        txid = str(payload.get("txHash") or payload.get("txid") or "").strip()
        if not order_id or not txid:
            return self.send_json(400, {"error": "orderId and txHash are required"})

        with _orders_lock:
            orders = load_orders()
            order = orders.get(order_id)
            if not order:
                return self.send_json(404, {"error": "Order not found"})
            if order["status"] in ("paid", "fulfilled"):
                return self.send_json(200, {
                    "orderId": order_id,
                    "status": order["status"],
                    "paymentStatus": "paid",
                    "message": "This payment is already confirmed.",
                    "purchase": order.get("purchase"),
                })

            currency = order["currency"]
            address = order["walletAddress"]
            expected = float(order["cryptoAmount"])
            if currency == "BTC":
                state, message = verify_btc(address, txid, int(round(expected * 100_000_000)))
            elif currency == "USDT":
                state, message = verify_usdt_trc20(address, txid, expected)
            else:
                expected_wei = int(round(expected * 10 ** 18))
                state, message = verify_eth(address, txid, expected_wei)

            order["txid"] = txid
            order["lastCheckMessage"] = message

            if state == "paid":
                order["status"] = "paid"
                order["paidAt"] = datetime.now(timezone.utc).isoformat()
                # Optional: if this invoice was for a specific proxy product,
                # buy it now from the partner balance using the order id as
                # the idempotency key, so a retry can never charge twice.
                if order.get("subId"):
                    body = {"subId": order["subId"], "amount": int(order.get("purchaseAmount") or 1)}
                    if order.get("ipv4"):
                        body["ipv4"] = order["ipv4"]
                    if order.get("code"):
                        body["code"] = order["code"]
                    if order.get("elusive"):
                        body["elusive"] = order["elusive"]
                    p_status, p_data = upstream(
                        "POST", "/v1/purchase", body=body,
                        extra_headers={"Idempotency-Key": order_id},
                    )
                    if p_status == 200:
                        order["status"] = "fulfilled"
                        order["purchase"] = p_data
                        order["fulfillmentError"] = None
                    else:
                        order["fulfillmentError"] = p_data
                        message = ("Payment confirmed. Proxy delivery failed for now "
                                   "(partner balance may need funding). "
                                   "Send us your order id on Telegram and we will complete it manually.")
                state = "paid"

            orders[order_id] = order
            save_orders(orders)

        if state == "paid":
            if order["status"] == "fulfilled":
                products = (order.get("purchase") or {}).get("products") or []
                keys = []
                for p in products:
                    if isinstance(p, dict):
                        keys.append(str(p.get("key") or p.get("proxy") or "")[:120])
                notify_owner(
                    f"PAID and delivered\n"
                    f"Order ID: {order_id}\n"
                    f"{order['purpose']}\n"
                    f"Customer: {order.get('customerContact') or '-'}\n"
                    f"${order['usdAmount']:.2f} {order['currency']}\n"
                    + ("Keys: " + ", ".join(k for k in keys if k) if keys else "")
                )
            else:
                notify_owner(
                    f"PAID, manual delivery needed\n"
                    f"Order ID: {order_id}\n"
                    f"{order['purpose']}\n"
                    f"Customer: {order.get('customerContact') or '-'}\n"
                    f"${order['usdAmount']:.2f} {order['currency']}\n"
                    f"TxID: {txid[:24]}…\n"
                    f"Buy it in the cabinet, then paste the keys in the dashboard (Mark delivered) or send them to the customer."
                )

        return self.send_json(200, {
            "orderId": order_id,
            "status": order["status"],
            "paymentStatus": state,
            "message": message,
            "purchase": order.get("purchase"),
        })

    def do_POST(self):
        path = urlparse(self.path).path
        if path.startswith("/api/orders/") and path.endswith("/fulfill"):
            return self.order_fulfill(unquote(path.split("/")[3]))
        if path.startswith("/api/orders/") and path.endswith("/cancel"):
            return self.order_cancel(unquote(path.split("/")[3]))
        if path == "/api/admin/users/delete":
            return self.admin_delete_user()
        if path == "/api/auth/signup":
            return self.auth_signup()
        if path == "/api/auth/login":
            return self.auth_login()
        if path == "/api/auth/logout":
            return self.auth_logout()
        if path == "/api/auth/change-password":
            return self.auth_change_password()
        if path == "/api/admin/announcement":
            return self.admin_announcement_save()
        if path == "/api/admin/contact-reply":
            return self.admin_contact_reply()
        if path.startswith("/api/orders/") and path.endswith("/refund"):
            return self.order_refund(unquote(path.split("/")[3]))
        if path == "/api/contact":
            return self.contact_submit()
        if path == "/api/crypto/invoice":
            return self.crypto_invoice()
        if path == "/api/crypto/verify":
            return self.crypto_verify()
        if path != "/api/purchase":
            return self.send_json(404, {"error": "Not found"})

        if not TOKEN:
            return self.no_token()
        # Buying spends real partner balance, so this endpoint is admin only.
        # (Crypto checkout fulfillment calls upstream directly, server side.)
        if not self.admin_required():
            return

        length = int(self.headers.get("Content-Length") or 0)
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8")) if length else {}
        except (ValueError, UnicodeDecodeError):
            return self.send_json(400, {"error": "Invalid JSON body"})

        sub_id = payload.get("subId")
        amount = payload.get("amount", 1)
        if sub_id is None:
            return self.send_json(400, {"error": "subId is required"})
        try:
            amount = int(amount)
            if amount <= 0:
                raise ValueError
        except (TypeError, ValueError):
            return self.send_json(400, {"error": "amount must be a positive integer"})
        if amount < 1 or amount > 100:
            return self.send_json(400, {"error": "amount must be between 1 and 100"})

        body = {"subId": sub_id, "amount": amount}
        if payload.get("ipv4"):
            body["ipv4"] = payload["ipv4"]
        if payload.get("item") is not None:
            body["item"] = payload["item"]
        if payload.get("elusive") is not None:
            body["elusive"] = payload["elusive"]
        if payload.get("code"):
            body["code"] = payload["code"]

        idem = str(payload.get("idempotencyKey") or payload.get("idempotency_key") or "")
        if not idem:
            idem = f"pl-{int(time.time())}-{uuid.uuid4().hex[:8]}"

        status, data = upstream(
            "POST", "/v1/purchase", body=body,
            extra_headers={"Idempotency-Key": idem},
        )
        return self.send_json(status, data)

    # ---------- static site ----------
    def serve_static(self, url_path):
        rel = unquote(url_path).lstrip("/")
        if rel in ("", "/"):
            rel = "index.html"

        # Never serve the backend folder (it holds .env with the API token,
        # the admin password and the crypto wallets) or any hidden file.
        segments = [s for s in rel.replace("\\", "/").split("/") if s]
        if segments and segments[0].lower() == "server":
            return self.send_json(404, {"error": "Not found"})
        if any(s.startswith(".") for s in segments):
            return self.send_json(404, {"error": "Not found"})

        # Markdown files are internal notes, not part of the public site.
        if segments and segments[-1].lower().endswith(".md"):
            return self.send_json(404, {"error": "Not found"})

        target = (ROOT / rel).resolve()
        if ROOT.resolve() not in target.parents and target != ROOT.resolve():
            return self.send_json(403, {"error": "Forbidden"})
        if not target.is_file():
            page404 = ROOT / "404.html"
            if page404.is_file():
                data = page404.read_bytes()
                self.send_response(404)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.security_headers()
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            return self.send_json(404, {"error": "Not found"})
        mime, _ = mimetypes.guess_type(str(target))
        data = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mime or "application/octet-stream")
        self.security_headers()
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"ProxyLume server running at http://localhost:{PORT}")
    print(f"API token configured: {bool(TOKEN)}")
    print("Press Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.shutdown()
