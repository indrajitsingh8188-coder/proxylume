/* ============================================================
   ProxyLume order flow (home + catalog pages)
   Quantity is a pack choice:
   GB packs (1 GB, 2 GB, 5 GB...), IP packs (5 IPs, 10 IPs,
   25 IPs...), US Mobile by days. Cards carry a pack select,
   the order modal shows pack buttons with the card choice
   preselected, and Available updates per selected pack.

   Payment: crypto only (BTC, USDT TRC20, ETH). The backend
   creates the invoice and, after on-chain verification,
   buys the exact pack with the partner token
   (needs a funded partner balance).
   ============================================================ */

const ORDER_API_BASE = window.PP_API_BASE || ""; // set in js/api-config.js
const ORDER_MARKUP = 1.15; // keep in sync with PRICE_MARKUP in live-catalog.js

// Cheapest in-stock subcategory ids from the live API (synced 22 Dec 2026).
const SUBID_BY_SLUG = {
  "9proxy": 331, "iprocketpremium": 99, "9proxygb": 106, "cliproxy": 151,
  "swiftproxy": 164, "novproxy": 176, "711proxy": 217, "711proxygb": 231,
  "lokiproxy": 332, "usmobileproxies": 256, "hideproxy": 276, "proxy001": 291,
  "lokiproxygb": 307, "rolaproxy": 320, "universeresidentialgb": 333,
  "ipdunargb": 347, "novproxygb": 364,
};

// Real pack options per product from the live API, synced 22 Dec 2026.
// Format per pack: [subId, amount, wholesale pack price in USD].
// Used before live sync finishes, and on plain file:// opens.
const PACKS_BY_SLUG = {
  "9proxy": [[331, 5, 0.4], [28, 10, 0.8], [29, 25, 2], [31, 50, 3.6], [32, 100, 6], [33, 200, 11], [34, 300, 16.5], [35, 400, 22], [36, 800, 43], [37, 1200, 65], [38, 1600, 85.5], [39, 2200, 116], [40, 3000, 156], [41, 4000, 205], [42, 5000, 255]],
  "iprocketpremium": [[99, 2, 2.25], [101, 10, 10.8], [102, 20, 21], [103, 30, 31], [104, 50, 50.5], [105, 100, 98.5]],
  "9proxygb": [[106, 1, 1.15], [107, 2, 2.3], [108, 5, 5.75], [109, 10, 11.5], [110, 15, 17.25], [111, 20, 23], [112, 25, 28], [113, 30, 34.5], [114, 35, 40.25], [115, 50, 57.5], [116, 100, 115], [117, 200, 230]],
  "cliproxy": [[151, 10, 0.65], [385, 25, 1.65], [386, 50, 3.07], [387, 100, 6], [388, 200, 11.7], [389, 300, 16.65], [390, 400, 21.6], [391, 800, 42], [392, 1000, 48], [393, 1200, 55.8], [394, 1600, 73.5], [395, 2200, 100], [396, 3000, 130.5]],
  "swiftproxy": [[164, 1, 1.15], [165, 2, 2.3], [166, 5, 5.75], [167, 10, 11.5], [168, 15, 17.25], [169, 20, 23], [170, 25, 28], [171, 30, 34.5], [172, 35, 40.25], [173, 50, 57.5], [174, 100, 115], [175, 200, 230]],
  "novproxy": [[176, 10, 0.42], [177, 25, 1.1], [178, 50, 2.1], [179, 100, 4.1], [180, 200, 7.9], [181, 300, 11.5], [182, 400, 15.1], [183, 800, 29.5], [184, 1000, 36], [185, 1200, 42], [186, 1600, 54], [187, 2200, 70]],
  "711proxy": [[217, 5, 0.36], [218, 10, 0.65], [219, 25, 1.6], [220, 50, 3.07], [221, 100, 6], [222, 200, 11.7], [223, 300, 16.65], [224, 400, 21.6], [225, 800, 42], [226, 1000, 48], [227, 1200, 55.8], [228, 1600, 73.5], [229, 2200, 100], [230, 3000, 130.5]],
  "711proxygb": [[231, 1, 1.13], [232, 2, 2.21], [233, 5, 5.4], [234, 10, 10.58], [235, 15, 15.53], [236, 20, 20.25], [237, 25, 24.75], [238, 30, 29.03], [239, 35, 33.08], [240, 50, 46.13], [241, 100, 90], [242, 200, 175.5]],
  "lokiproxy": [[332, 5, 0.3], [243, 10, 0.6], [244, 25, 1.5], [245, 50, 2.75], [246, 100, 5.3], [247, 200, 10.5], [248, 300, 15.5], [249, 400, 20], [250, 800, 39], [252, 1200, 55], [253, 1600, 71], [254, 2200, 96], [255, 3000, 127]],
  "usmobileproxies": [[256, 1, 1.04], [257, 3, 3.12], [258, 7, 7.28], [259, 14, 14.56], [260, 30, 31.2]],
  "staticresidentialproxy": [[261, 1, 2.5]],
  "hideproxy": [[276, 5, 0.36], [262, 10, 0.7], [263, 25, 1.75], [264, 50, 3.5], [265, 100, 6.8], [266, 200, 13.5], [267, 300, 19.5], [268, 400, 25.5], [269, 800, 49], [270, 1200, 70], [271, 1600, 92], [272, 2200, 123], [273, 3000, 165], [274, 4000, 376], [275, 5000, 460]],
  "proxy001": [[291, 1, 0.85], [292, 2, 1.69], [293, 5, 4.19], [294, 10, 8.29], [295, 15, 12.39], [296, 20, 16.39], [297, 25, 20.39], [298, 30, 24.39], [299, 35, 28.29], [300, 50, 40.29], [302, 200, 158.99]],
  "lokiproxygb": [[307, 1, 1.41], [308, 2, 2.8], [309, 5, 6.7], [310, 10, 13], [311, 15, 19], [312, 20, 25], [313, 25, 31], [314, 30, 36.5], [318, 50, 60], [319, 100, 120]],
  "rolaproxy": [[320, 1, 1.1], [321, 2, 2.2], [322, 5, 5.4], [323, 10, 10.5], [324, 15, 15], [325, 20, 19.6], [326, 25, 24], [327, 30, 28.2], [328, 50, 45], [329, 100, 85]],
  "universeresidentialgb": [[333, 1, 2], [334, 2, 3.5], [335, 5, 7.5], [336, 10, 13], [337, 15, 18], [338, 20, 22], [339, 25, 25], [340, 30, 28.5], [341, 40, 35], [342, 50, 40], [343, 75, 54], [344, 100, 65], [345, 150, 87], [346, 200, 100]],
  "ipdunargb": [[347, 1, 0.89], [348, 2, 1.7], [349, 5, 4.1], [351, 15, 11.85], [352, 20, 15.6], [353, 25, 19.25], [354, 30, 22.8], [355, 35, 26.25], [356, 50, 37], [357, 100, 72]],
  "novproxygb": [[364, 1, 0.99], [365, 2, 1.96], [366, 5, 4.85], [367, 10, 9.5], [368, 15, 14.1], [369, 20, 18.6], [370, 25, 23.1], [371, 30, 27.6], [372, 35, 32], [373, 50, 45], [374, 100, 88], [375, 200, 170]],
};

// Per-item stock product needs a specific proxyId per purchase, so crypto
// checkout for it stays manual (invoice is a manual order, delivery by chat).
const MANUAL_ONLY_SLUGS = ["staticresidentialproxy"];

function slugifyName(text) {
  return String(text || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function unitInfoFor(card, unitText) {
  const text = (unitText || "").toLowerCase();
  const category = (card && card.dataset.category) || "";
  const live = card && card._liveItem;
  if ((live && live.format === "GB") || category === "residential-gb" || text.includes("gb")) {
    return { word: "GB", singular: "GB", perUnitLabel: "GB", question: "", fallback: [1, 2, 5, 10, 20, 50, 100] };
  }
  if ((live && live.section === "mobile") || category === "mobile" || text.includes("day")) {
    return { word: "days", singular: "day", perUnitLabel: "day", question: "", fallback: [1, 3, 7, 14, 30] };
  }
  if (text.includes("month")) {
    return { word: "months", singular: "month", perUnitLabel: "month", question: "", fallback: [1, 3, 6, 12] };
  }
  if (text.includes("24h")) {
    return { word: "IPs", singular: "IP (24 hours)", perUnitLabel: "24h IP", question: "", fallback: [1] };
  }
  return { word: "IPs", singular: "IP", perUnitLabel: "IP", question: "", fallback: [1, 5, 10, 25, 50, 100] };
}

document.addEventListener("DOMContentLoaded", () => {
  const modal = document.getElementById("order-modal");

  /* ---------- Card pack selects (home + catalog) ---------- */
  function bindCardPackSelectors() {
    document.querySelectorAll(".provider-card").forEach((card) => {
      const btn = card.querySelector(".order-btn, a.btn");
      const nameEl = card.querySelector(".provider-name");
      if (!btn || !nameEl) return;

      const slug = slugifyName(nameEl.textContent);
      const unitEl = card.querySelector(".provider-price .unit");
      const amountEl = card.querySelector(".provider-price .amount");
      const baseUnitPrice = amountEl ? parseFloat(amountEl.textContent.replace(/[^0-9.]/g, "")) || 0 : 0;
      const info = unitInfoFor(card, unitEl ? unitEl.textContent : "");

      let sel = card.querySelector(".card-pack-select");
      if (!sel) {
        // Create the select when the card markup does not have one yet
        const embedded = PACKS_BY_SLUG[slug === "usmobile" ? "usmobileproxies" : slug];
        const options = embedded && embedded.length
          ? embedded.map(([subId, amount, final]) => ({ subId, amount, final }))
          : info.fallback.map((amount) => ({ subId: null, amount, final: null }));

        const wrap = document.createElement("div");
        wrap.className = "card-pack-wrap";
        sel = document.createElement("select");
        sel.className = "card-pack-select";
        sel.setAttribute("aria-label", "Quantity");
        options.forEach((option) => {
          const opt = document.createElement("option");
          opt.value = String(option.amount);
          if (option.final !== null && option.final !== undefined) opt.dataset.final = String(option.final);
          const word = option.amount === 1 ? info.singular : info.word;
          const total = option.final !== null && option.final !== undefined
            ? option.final * ORDER_MARKUP
            : baseUnitPrice * option.amount;
          opt.textContent = `${option.amount} ${word}, $${total.toFixed(2)}`;
          sel.appendChild(opt);
        });
        wrap.appendChild(sel);
        btn.parentNode.insertBefore(wrap, btn);
      }

      function syncFromSelect() {
        const opt = sel.options[sel.selectedIndex];
        if (!opt) return;
        const amt = parseFloat(sel.value);
        const final = opt.dataset.final ? parseFloat(opt.dataset.final) : null;
        const total = final !== null && Number.isFinite(final) ? final * ORDER_MARKUP : baseUnitPrice * amt;
        if (amountEl) amountEl.textContent = "$" + total.toFixed(2);
        card._selectedPackAmount = amt;
        if (btn.tagName === "A") {
          const hashSlug = slug === "usmobile" ? "usmobileproxies" : slug;
          btn.href = `products.html#order-${hashSlug}__${amt}`;
        }
      }

      sel.addEventListener("change", syncFromSelect);
      card._selectedPackAmount = parseFloat(sel.value) || 1;
      syncFromSelect();
    });
  }

  // Card quantity selects removed by owner request. Pack choice
  // lives only in the order modal now, so nothing is injected here.

  if (!modal) return;

  const productNameEl = document.getElementById("order-product-name");
  const amountLabel = document.getElementById("order-amount-label");
  const packsEl = document.getElementById("order-packs");
  const availableNote = document.getElementById("order-available-note");
  const unitNoteEl = document.getElementById("order-unit-note");
  const totalEl = document.getElementById("order-total");
  const actionBtn = document.getElementById("order-action");
  const closeBtn = document.getElementById("order-close");
  const cryptoRow = document.getElementById("order-crypto-row");
  const currencySel = document.getElementById("order-currency");
  const cryptoResult = document.getElementById("order-crypto-result");
  const amountDueEl = document.getElementById("order-amount-due");
  const addressEl = document.getElementById("order-address");
  const txidInput = document.getElementById("order-txid");
  const verifyBtn = document.getElementById("order-verify-btn");
  const msgEl = document.getElementById("order-msg");
  const purchaseBox = document.getElementById("order-purchase");
  const qrImg = document.getElementById("order-qr");
  const countdownEl = document.getElementById("order-countdown");
  let countdownTimer = null;

  function setStep(n) {
    document.querySelectorAll("#order-steps span").forEach((s) => {
      s.classList.toggle("active", Number(s.dataset.step) <= n);
    });
  }

  function clearCountdown() {
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
  }

  function startCountdown(expiresAt) {
    clearCountdown();
    if (!countdownEl || !expiresAt) return;
    const target = new Date(expiresAt).getTime();
    if (Number.isNaN(target)) return;
    const tick = () => {
      const left = Math.max(0, target - Date.now());
      const mm = String(Math.floor(left / 60000)).padStart(2, "0");
      const ss = String(Math.floor((left % 60000) / 1000)).padStart(2, "0");
      countdownEl.textContent = left > 0
        ? `Invoice expires in ${mm}:${ss}`
        : "Invoice expired. Create a new invoice to pay.";
      if (left <= 0) clearCountdown();
    };
    tick();
    countdownTimer = setInterval(tick, 1000);
  }
  const keysInput = document.getElementById("order-keys");
  const keysMinus = document.getElementById("order-keys-minus");
  const keysPlus = document.getElementById("order-keys-plus");
  const contactInput = document.getElementById("order-contact");

  let meCache = null;
  function loadMe() {
    if (!meCache) {
      meCache = fetch(`${window.PP_API_BASE || ""}/api/auth/me`, { headers: { Accept: "application/json" }, credentials: "include" })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
    }
    return meCache;
  }
  const keysSummary = document.getElementById("order-keys-summary");

  let current = null;
  let currentOrderId = null;

  function setMessage(text, kind) {
    if (!msgEl) return;
    msgEl.textContent = text;
    msgEl.className = "crypto-msg " + (kind || "info");
    msgEl.style.display = text ? "block" : "none";
  }

  function refreshPaymentUI() {
    // Crypto only: no payment choice to toggle.
    cryptoRow.style.display = "block";
    actionBtn.textContent = "Pay with crypto";
    actionBtn.className = "btn btn-teal";
    actionBtn.style.width = "100%";
  }

  function selectedOption() {
    if (!current || !current.options.length) return { amount: 1, final: null, subId: current ? current.subId : null };
    return current.options[current.selectedIndex || 0] || current.options[0];
  }

  function optionTotal(option) {
    // Live and embedded options: final is the total price of that pack.
    if (option.final !== null && option.final !== undefined) {
      return option.final * ORDER_MARKUP;
    }
    // Generic fallback options: unitPrice is per GB, IP, day or month.
    return current.unitPrice * option.amount;
  }

  function getQty() {
    return selectedOption().amount;
  }

  function getKeys() {
    return current ? current.keys : 1;
  }

  function getTotal() {
    // Pack price times the number of keys (bundles) of that pack.
    return current ? optionTotal(selectedOption()) * getKeys() : 0;
  }

  function refreshTotal() {
    if (!current) return;
    const option = selectedOption();
    const keys = getKeys();
    totalEl.textContent = "$" + getTotal().toFixed(2);
    const perUnit = getTotal() / (option.amount * keys);
    const keysNote = keys > 1 ? ` · ${keys} keys x ${option.amount}` : "";
    unitNoteEl.textContent = `(${perUnit.toFixed(2)} / ${current.perUnitLabel}${keysNote})`;
  }

  function updateAvailableNote() {
    if (!current) return;
    const option = selectedOption();
    let available = null;
    if (option && option.available !== null && option.available !== undefined) {
      available = option.available;
    } else if (current.liveAvailable) {
      available = current.liveAvailable;
    }
    availableNote.textContent = available ? `Available right now: ${available}` : "";
  }

  function selectPack(index) {
    if (!current) return;
    current.selectedIndex = index;
    if (packsEl) {
      packsEl.querySelectorAll(".pack-btn").forEach((btn, i) => {
        const isSelected = i === index;
        btn.classList.toggle("selected", isSelected);
        btn.setAttribute("aria-checked", isSelected ? "true" : "false");
      });
    }
    const option = selectedOption();
    if (keysSummary) {
      keysSummary.textContent = `x ${option.amount} ${option.amount === 1 ? current.unitSingular : current.unitWord}`;
    }
    refreshTotal();
    updateAvailableNote();
  }

  function buildOptions(card, slug, fallbackSubId, info) {
    const live = card._liveItem;
    if (live && Array.isArray(live.options) && live.options.length) {
      return live.options.map((o) => ({
        subId: o.subId, amount: o.amount, final: o.final, available: o.available,
      }));
    }
    const embedded = PACKS_BY_SLUG[slug];
    if (embedded && embedded.length) {
      return embedded.map(([subId, amount, final]) => ({ subId, amount, final, available: null }));
    }
    return info.fallback.map((amount) => ({ subId: fallbackSubId, amount, final: null, available: null }));
  }

  function openModal(card) {
    const nameEl = card.querySelector(".provider-name");
    const amountEl = card.querySelector(".provider-price .amount");
    const unitEl = card.querySelector(".provider-price .unit");
    const name = nameEl ? nameEl.textContent.trim() : "Proxy";
    const slug = slugifyName(name);
    const info = unitInfoFor(card, unitEl ? unitEl.textContent : "");

    // Per unit fallback price, derived from the card price and its selected pack
    const cardSelect = card.querySelector(".card-pack-select");
    const cardPackAmount = cardSelect ? (parseFloat(cardSelect.value) || 1) : 1;
    const cardAmountNow = amountEl ? parseFloat(amountEl.textContent.replace(/[^0-9.]/g, "")) || 0 : 0;
    const fallbackPerUnit = cardPackAmount ? cardAmountNow / cardPackAmount : cardAmountNow;

    let fallbackSubId = null;
    if (card.dataset.subId) {
      fallbackSubId = parseInt(card.dataset.subId, 10);
    } else if (SUBID_BY_SLUG[slug]) {
      fallbackSubId = SUBID_BY_SLUG[slug];
    }
    const isManualOnly = MANUAL_ONLY_SLUGS.includes(slug) || slug.startsWith("staticresidential");
    if (isManualOnly) fallbackSubId = null;

    const options = isManualOnly
      ? [{ subId: null, amount: 1, final: null, available: null }]
      : buildOptions(card, slug, fallbackSubId, info);

    current = {
      name,
      slug,
      unitText: unitEl ? unitEl.textContent.trim() : "",
      unitWord: info.word,
      unitSingular: info.singular,
      perUnitLabel: info.perUnitLabel,
      unitPrice: fallbackPerUnit,
      subId: fallbackSubId,
      options,
      selectedIndex: 0,
      keys: 1,
      maxKeys: Math.min(100, (card._liveItem && card._liveItem.maxAmount) || 100),
      liveAvailable: (card._liveItem && card._liveItem.available) || null,
    };
    currentOrderId = null;

    productNameEl.textContent = name;
    const bestUseEl = document.getElementById("order-bestuse");
    if (bestUseEl) {
      const descEl = card.querySelector(":scope > p");
      bestUseEl.textContent = descEl ? descEl.textContent.trim() : "";
      bestUseEl.style.display = descEl ? "" : "none";
    }
    // No visible quantity heading in the modal by owner request.

    packsEl.innerHTML = "";
    options.forEach((option, index) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pack-btn" + (index === 0 ? " selected" : "");
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", index === 0 ? "true" : "false");
      const word = option.amount === 1 ? info.singular : info.word;
      const amtSpan = document.createElement("span");
      amtSpan.className = "pack-amt";
      amtSpan.textContent = `${option.amount} ${word}`;
      const priceSpan = document.createElement("span");
      priceSpan.className = "pack-price";
      priceSpan.textContent = "$" + optionTotal(option).toFixed(2);
      btn.appendChild(amtSpan);
      btn.appendChild(priceSpan);
      btn.addEventListener("click", () => selectPack(index));
      packsEl.appendChild(btn);
    });
    if (keysSummary) {
      const first = options[0];
      keysSummary.textContent = `x ${first.amount} ${first.amount === 1 ? info.singular : info.word}`;
    }

    // Preselect the pack the customer chose on the card, if any
    if (cardSelect) {
      const wanted = parseFloat(cardSelect.value);
      const idx = options.findIndex((o) => o.amount === wanted);
      if (idx > 0) selectPack(idx);
    }

    cryptoResult.style.display = "none";
    purchaseBox.style.display = "none";
    purchaseBox.textContent = "";
    txidInput.value = "";
    setMessage("", "");
    setStep(1);
    clearCountdown();
    if (qrImg) {
      qrImg.style.display = "none";
      qrImg.removeAttribute("src");
    }
    if (countdownEl) countdownEl.textContent = "";
    if (keysInput) {
      keysInput.value = 1;
      keysInput.max = current.maxKeys;
    }
    if (contactInput) {
      contactInput.value = "";
      loadMe().then((data) => {
        if (data && data.user && contactInput && !contactInput.value) {
          contactInput.value = data.user.email;
        }
      });
    }
    current.keys = 1;
    refreshPaymentUI();
    refreshTotal();
    updateAvailableNote();

    modal.hidden = false;
    document.body.style.overflow = "hidden";
    const firstPack = packsEl.querySelector(".pack-btn.selected");
    if (firstPack) firstPack.focus();
  }

  function closeModal() {
    clearCountdown();
    modal.hidden = true;
    document.body.style.overflow = "";
  }

  document.querySelectorAll(".order-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const card = btn.closest("[data-category]");
      if (card) openModal(card);
    });
  });

  closeBtn.addEventListener("click", closeModal);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !modal.hidden) closeModal();
  });

  /* ---------- Number of keys ---------- */
  function setKeys(value) {
    if (!current) return;
    let k = parseInt(value, 10);
    if (!Number.isFinite(k)) k = 1;
    k = Math.max(1, Math.min(current.maxKeys || 100, k));
    current.keys = k;
    if (keysInput) keysInput.value = k;
    refreshTotal();
  }

  if (keysInput) {
    keysMinus.addEventListener("click", () => setKeys(getKeys() - 1));
    keysPlus.addEventListener("click", () => setKeys(getKeys() + 1));
    keysInput.addEventListener("change", () => setKeys(keysInput.value));
  }
  if (contactInput) {
    contactInput.addEventListener("input", () => {
      if (contactInput.value.trim().length >= 3) setStep(2);
    });
  }


  actionBtn.addEventListener("click", async () => {
    if (!current) return;
    const option = selectedOption();

    // Login first: orders and delivered keys live in the customer account.
    const me = await loadMe();
    if (!me || !me.user) {
      setMessage("Please log in or create an account first, then pay. Your account keeps your orders and keys safe.", "err");
      setTimeout(() => {
        location.href = "login.html?next=" + encodeURIComponent("/products.html");
      }, 900);
      return;
    }

    // Crypto only: invoice for the exact pack chosen above.
    const contact = contactInput ? contactInput.value.trim() : "";
    if (contact.length < 3) {
      setMessage("Add your email or Telegram username so we can deliver your keys to you.", "err");
      if (contactInput) contactInput.focus();
      return;
    }

    actionBtn.disabled = true;
    const original = actionBtn.textContent;
    actionBtn.textContent = "Creating invoice…";
    setMessage("", "");

    const word = getQty() === 1 ? current.unitSingular : current.unitWord;
    const payload = {
      currency: currencySel.value,
      usdAmount: Number(getTotal().toFixed(2)),
      purpose: `Order: ${current.name}, ${getKeys()} keys x ${getQty()} ${word}`,
      customerContact: contact,
    };
    const purchaseSubId = option.subId || current.subId;
    if (purchaseSubId) {
      payload.subId = purchaseSubId;
      // Pack options buy one pack; generic fallback options buy by quantity.
      payload.purchaseAmount = (option.final !== null && option.final !== undefined) ? getKeys() : getQty();
      if (current.slug.includes("mobile")) {
        payload.ipv4 = { type: "cellular" };
      }
    }

    try {
      const resp = await fetch(`${ORDER_API_BASE}/api/crypto/invoice`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setMessage(data.error || "Could not create the crypto invoice. Message us on Telegram and we will sort it out.", "err");
        cryptoResult.style.display = "none";
        return;
      }
      currentOrderId = data.orderId;
      const decimals = data.currency === "BTC" ? 8 : data.currency === "ETH" ? 6 : 2;
      amountDueEl.textContent = `${Number(data.cryptoAmount).toFixed(decimals)} ${data.currency} (about $${Number(data.usdAmount).toFixed(2)})`;
      addressEl.textContent = data.address;
      cryptoResult.style.display = "block";
      setStep(3);
      if (qrImg && data.address) {
        qrImg.src = "https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=" + encodeURIComponent(data.address);
        qrImg.style.display = "block";
      }
      startCountdown(data.expiresAt);
      purchaseBox.style.display = "none";
      purchaseBox.textContent = "";
      setMessage("Invoice created. Pay the exact amount, then paste your transaction ID below to verify.", "info");
    } catch (e) {
      setMessage("Crypto backend is not reachable right now. Message us on Telegram and we will sort it out.", "err");
    } finally {
      actionBtn.disabled = false;
      actionBtn.textContent = original;
    }
  });

  verifyBtn.addEventListener("click", async () => {
    const txid = txidInput.value.trim();
    if (!currentOrderId) {
      setMessage("Create the invoice first by pressing Pay with crypto.", "err");
      return;
    }
    if (!txid) {
      setMessage("Paste your transaction ID first.", "err");
      return;
    }

    verifyBtn.disabled = true;
    const original = verifyBtn.textContent;
    verifyBtn.textContent = "Checking the blockchain…";
    setMessage("", "");

    try {
      const resp = await fetch(`${ORDER_API_BASE}/api/crypto/verify`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: currentOrderId, txHash: txid }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setMessage(data.error || "Verification failed. Try again in a minute.", "err");
        return;
      }

      if (data.purchase && Array.isArray(data.purchase.products) && data.purchase.products.length) {
        const lines = data.purchase.products.map((p) => {
          if (typeof p === "string") return p;
          return p.key || p.proxy || p.proxy || p.connection || JSON.stringify(p);
        });
        purchaseBox.textContent = "Your proxies / activation keys:\n" + lines.join("\n");
        purchaseBox.style.display = "block";
        clearCountdown();
        setMessage("Payment confirmed and your proxies are ready above. Save them now, and keep your order ID safe: " + currentOrderId, "ok");
      } else if (data.paymentStatus === "paid" || data.status === "paid" || data.status === "fulfilled") {
        clearCountdown();
        setMessage(
          (data.message || "Payment confirmed.") +
          ` Keep your order ID and check delivery on the Order Status page (footer link), or message us on Telegram with it: ${currentOrderId}`,
          "ok"
        );
      } else {
        setMessage(data.message || "Payment not confirmed yet. Wait a few minutes and try again.", "info");
      }
    } catch (e) {
      setMessage("Verification backend is not reachable. Wait a minute and try again, or message us on Telegram with your transaction ID.", "err");
    } finally {
      verifyBtn.disabled = false;
      verifyBtn.textContent = original;
    }
  });

  // Deep link from home page cards: products.html#order-9proxygb__5
  // opens that product modal with that pack already selected.
  const hashRaw = decodeURIComponent((location.hash || "").replace(/^#order-/, ""));
  const [hashSlugPart, hashAmountPart] = hashRaw.split("__");
  const hashSlug = slugifyName(hashSlugPart || "");
  const hashAmount = parseFloat(hashAmountPart);
  if (hashSlug) {
    const cards = [...document.querySelectorAll("[data-category]")];
    const target = cards.find((c) => {
      const nameEl = c.querySelector(".provider-name");
      return nameEl && slugifyName(nameEl.textContent) === hashSlug;
    });
    if (target) {
      setTimeout(() => {
        target.scrollIntoView({ block: "center" });
        openModal(target);
        if (Number.isFinite(hashAmount) && current) {
          const idx = current.options.findIndex((o) => o.amount === hashAmount);
          if (idx > 0) selectPack(idx);
        }
      }, 500);
    }
  }
});