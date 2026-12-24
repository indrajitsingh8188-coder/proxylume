/* ============================================================
   ProxyLume live catalog sync (products page)
   Fetches /api/catalog from our backend (server/server.py),
   which aggregates network categories and subcategories
   with the partner token held safely on the server side.
   Each live item has: slug, shortName, name, section, format,
   unitPrice (cheapest in-stock price.final), subId, inStock.

   If the backend or token is not ready, the static prices stay
   as they are and nothing on the page breaks.

   If the site is hosted separately from the backend, set
   LIVE_API_BASE to the backend URL, for example:
   const LIVE_API_BASE = "https://your-backend.example.com";
   ============================================================ */

const LIVE_API_BASE = window.PP_API_BASE || "";
const PRICE_MARKUP = 1.15; // our selling price = cost x 1.15, keep in sync with ORDER_MARKUP in order.js

function normalizeName(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function extractPrice(item) {
  // New backend shape first
  if (typeof item.unitPrice === "number" && item.unitPrice > 0) return item.unitPrice;
  const candidates = [
    item.price, item.fromPrice, item.pricePerGb, item.price_per_gb,
    item.cost, item.amount, item.from, item.minPrice,
  ];
  for (const c of candidates) {
    if (c === null || c === undefined || c === "") continue;
    if (typeof c === "object") {
      if (typeof c.final === "number" && c.final > 0) return c.final;
      const nested = extractPrice(c.amount !== undefined ? { price: c.amount } : c);
      if (nested !== null) return nested;
      continue;
    }
    const num = parseFloat(String(c).replace(/[^0-9.]/g, ""));
    if (!Number.isNaN(num) && num > 0) return num;
  }
  return null;
}

function extractItems(data) {
  if (Array.isArray(data)) return data;
  const keys = ["products", "items", "catalog", "data", "results"];
  for (const k of keys) {
    if (Array.isArray(data && data[k])) return data[k];
  }
  return [];
}

function formatOkForCard(item, cardCategory) {
  if (cardCategory === "residential-gb") return item.format === "GB";
  if (cardCategory === "residential") return item.format === "IPS";
  if (cardCategory === "mobile") return item.section === "mobile";
  return true;
}

function findItemForCard(card, items) {
  const nameEl = card.querySelector(".provider-name");
  const cardKey = normalizeName(nameEl ? nameEl.textContent : "");
  const category = card.dataset.category || "";

  // 1) Exact slug match (backend slug comes from the short category name)
  let found = items.find((i) => i.slug && normalizeName(i.slug) === cardKey);
  if (found) return found;

  // 2) Exact short name match
  found = items.find((i) => normalizeName(i.shortName) === cardKey);
  if (found) return found;

  // 3) Exact full name match
  found = items.find((i) => normalizeName(i.name) === cardKey);
  if (found) return found;

  // 4) Prefix match, restricted to the same pricing format so that
  //    "9Proxy" (per IP) never grabs the "9Proxy GB" price and reverse.
  const prefixMatches = items.filter((i) => {
    const itemKey = normalizeName(i.name) || normalizeName(i.shortName);
    return itemKey.startsWith(cardKey) && formatOkForCard(i, category);
  });
  prefixMatches.sort((a, b) => {
    const la = normalizeName(a.name).length;
    const lb = normalizeName(b.name).length;
    return la - lb;
  });
  if (prefixMatches[0]) return prefixMatches[0];

  // 5) Longest common prefix fallback. Handles label differences like
  //    card "Static Residential 24h" vs live "Static Residential Proxy - 24 Hours".
  function commonPrefixLength(a, b) {
    let n = 0;
    while (n < a.length && n < b.length && a[n] === b[n]) n++;
    return n;
  }
  let best = null;
  let bestScore = 0;
  items.forEach((i) => {
    if (!formatOkForCard(i, category)) return;
    const keys = [normalizeName(i.slug), normalizeName(i.shortName), normalizeName(i.name)];
    keys.forEach((k) => {
      const score = commonPrefixLength(cardKey, k);
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    });
  });
  return bestScore >= 10 ? best : null;
}

async function syncLiveCatalog() {
  const banner = document.getElementById("live-sync-status");
  if (!banner) return; // only on products page

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  let data;
  try {
    const resp = await fetch(`${LIVE_API_BASE}/api/catalog`, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!resp.ok) return; // backend not ready yet, keep static prices
    data = await resp.json();
  } catch (e) {
    return; // offline or no backend, keep static prices
  } finally {
    clearTimeout(timer);
  }

  const items = extractItems(data);
  if (!items.length) return;

  let updated = 0;
  const cards = [...document.querySelectorAll("[data-category]")];
  cards.forEach((card) => {
    const item = findItemForCard(card, items);
    if (!item) return;
    const basePrice = extractPrice(item);
    if (basePrice === null) return;
    const amountEl = card.querySelector(".provider-price .amount");
    if (!amountEl) return;
    const livePrice = basePrice * PRICE_MARKUP;
    amountEl.textContent = "$" + livePrice.toFixed(2);
    amountEl.classList.add("live-updated");
    // Cheapest subcategory can be a multi unit pack (for example
    // 5 IPs for $0.40 total upstream). Say so on the card.
    const unitEl = card.querySelector(".provider-price .unit");
    if (unitEl && item.section === "mobile") {
      unitEl.textContent = "/ day";
    } else if (unitEl && item.cheapestAmount && item.cheapestAmount > 1) {
      unitEl.textContent = `/ ${item.cheapestAmount} pack`;
    }
    if (item.subId !== undefined && item.subId !== null) {
      card.dataset.subId = item.subId;
    }
    card._liveItem = item;
    if (item.inStock === false) {
      card.classList.add("out-of-stock");
    }
    updated++;
  });

  if (updated > 0) {
    banner.textContent =
      "Live catalog connected. Prices synced from our network partners.";
    banner.classList.add("show");
  }
}

document.addEventListener("DOMContentLoaded", syncLiveCatalog);