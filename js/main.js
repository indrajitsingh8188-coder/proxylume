/* ============================================================
   ProxyLume, Main JavaScript
   Navbar, mobile menu, scroll reveal, counters,
   product filters + search, FAQ accordion, contact form
   ============================================================ */

document.addEventListener("DOMContentLoaded", () => {
  /* ---------- Navbar shadow on scroll ---------- */
  const nav = document.querySelector(".nav");
  const onScroll = () => nav.classList.toggle("scrolled", window.scrollY > 20);
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  /* ---------- Dark mode toggle ---------- */
  const themeBtn = document.createElement("button");
  themeBtn.type = "button";
  themeBtn.className = "btn btn-ghost btn-sm theme-toggle";
  themeBtn.id = "theme-toggle";

  function paintThemeBtn() {
    const dark = document.documentElement.getAttribute("data-theme") === "dark";
    const compact = window.matchMedia("(max-width: 640px)").matches;
    themeBtn.textContent = compact ? (dark ? "☀" : "☾") : dark ? "☀ Light" : "☾ Dark";
    themeBtn.setAttribute("aria-pressed", dark ? "true" : "false");
    themeBtn.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? "#0B1220" : "#182A46");
  }

  paintThemeBtn();
  window.addEventListener("resize", paintThemeBtn);
  themeBtn.addEventListener("click", () => {
    const dark = document.documentElement.getAttribute("data-theme") !== "dark";
    if (dark) {
      document.documentElement.setAttribute("data-theme", "dark");
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
    try { localStorage.setItem("pp_theme", dark ? "dark" : "light"); } catch (e) {}
    paintThemeBtn();
  });
  const navCta = document.querySelector(".nav-cta");
  if (navCta) navCta.insertBefore(themeBtn, navCta.firstChild);

  /* ---------- Mobile menu ---------- */
  const hamburger = document.querySelector(".hamburger");
  const navLinks = document.querySelector(".nav-links");
  if (hamburger && navLinks) {
    hamburger.addEventListener("click", () => {
      hamburger.classList.toggle("open");
      navLinks.classList.toggle("open");
    });
    navLinks.querySelectorAll("a").forEach((link) =>
      link.addEventListener("click", () => {
        hamburger.classList.remove("open");
        navLinks.classList.remove("open");
      })
    );
  }

  /* ---------- Active nav link ---------- */
  const currentPage = location.pathname.split("/").pop() || "index.html";
  document.querySelectorAll(".nav-links a").forEach((a) => {
    const href = a.getAttribute("href");
    if (href === currentPage || (currentPage === "" && href === "index.html")) {
      a.classList.add("active");
    }
  });

  /* ---------- Scroll reveal ---------- */
  const revealEls = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("visible");
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.1, rootMargin: "0px 0px -30px 0px" }
    );
    revealEls.forEach((el) => io.observe(el));
  } else {
    revealEls.forEach((el) => el.classList.add("visible"));
  }

  /* ---------- Product filters, search, sort, favourites ---------- */
  const filterTabs = document.querySelectorAll(".filter-tab");
  const productCards = document.querySelectorAll("[data-category]");
  const searchInput = document.getElementById("product-search");
  const noResults = document.getElementById("no-results");
  const sortSelect = document.getElementById("sort-select");
  const priceSelect = document.getElementById("price-filter");
  const clearBtn = document.getElementById("clear-filters");
  const gridEl = document.getElementById("product-grid");
  let activeFilter = "all";
  let sortMode = "featured";
  let priceRange = "any";

  const favKey = "pp_favs";
  let favs = [];
  try { favs = JSON.parse(localStorage.getItem(favKey) || "[]"); } catch (e) { favs = []; }
  if (!Array.isArray(favs)) favs = [];

  productCards.forEach((card, index) => { card._origIndex = index; });

  function slugOf(card) {
    const n = card.querySelector(".provider-name");
    return n ? n.textContent.trim().toLowerCase().replace(/[^a-z0-9]/g, "") : "";
  }

  function cardPrice(card) {
    const a = card.querySelector(".provider-price .amount");
    return a ? parseFloat(a.textContent.replace(/[^0-9.]/g, "")) || 0 : 0;
  }

  function cardRating(card) {
    const t = (card.querySelector(".provider-rating") || {}).textContent || "";
    const m = t.match(/(\d\.\d)/);
    return m ? parseFloat(m[1]) : 0;
  }

  productCards.forEach((card) => {
    const top = card.querySelector(".provider-top");
    if (!top || card.querySelector(".fav-btn")) return;
    const slug = slugOf(card);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "fav-btn" + (favs.includes(slug) ? " is-fav" : "");
    btn.textContent = favs.includes(slug) ? "♥" : "♡";
    btn.setAttribute("aria-pressed", favs.includes(slug) ? "true" : "false");
    btn.setAttribute("aria-label", "Add to favourites");
    btn.addEventListener("click", () => {
      const i = favs.indexOf(slug);
      if (i >= 0) favs.splice(i, 1); else favs.push(slug);
      try { localStorage.setItem(favKey, JSON.stringify(favs)); } catch (e) {}
      const on = favs.includes(slug);
      btn.textContent = on ? "♥" : "♡";
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      btn.classList.toggle("is-fav", on);
      applyFilters();
    });
    top.appendChild(btn);
  });

  function priceMatches(card) {
    const p = cardPrice(card);
    if (priceRange === "under1") return p < 1;
    if (priceRange === "1to2") return p >= 1 && p < 2;
    if (priceRange === "2to5") return p >= 2 && p < 5;
    if (priceRange === "over5") return p >= 5;
    return true;
  }

  function sortCards() {
    if (!gridEl) return;
    const sorted = [...productCards].sort((a, b) => {
      if (sortMode === "price-asc") return cardPrice(a) - cardPrice(b);
      if (sortMode === "price-desc") return cardPrice(b) - cardPrice(a);
      if (sortMode === "rating") return cardRating(b) - cardRating(a);
      if (sortMode === "name") return (a.querySelector(".provider-name")?.textContent || "").localeCompare((b.querySelector(".provider-name")?.textContent || ""));
      return a._origIndex - b._origIndex;
    });
    sorted.forEach((card) => gridEl.appendChild(card));
  }

  function syncUrl() {
    try {
      const params = new URLSearchParams();
      if (activeFilter !== "all") params.set("cat", activeFilter);
      const q = searchInput ? searchInput.value.trim() : "";
      if (q) params.set("q", q);
      if (sortMode !== "featured") params.set("sort", sortMode);
      if (priceRange !== "any") params.set("price", priceRange);
      const qs = params.toString();
      history.replaceState(null, "", location.pathname + (qs ? "?" + qs : ""));
    } catch (e) {}
  }

  function applyFilters() {
    const query = searchInput ? searchInput.value.trim().toLowerCase() : "";
    let visibleCount = 0;

    productCards.forEach((card) => {
      const matchesFilter = activeFilter === "fav"
        ? favs.includes(slugOf(card))
        : (activeFilter === "all" || card.dataset.category === activeFilter);
      const matchesSearch = !query || card.textContent.toLowerCase().includes(query);
      const show = matchesFilter && matchesSearch && priceMatches(card);
      card.style.display = show ? "" : "none";
      if (show) {
        visibleCount++;
        card.classList.add("visible");
      }
    });

    if (noResults) noResults.classList.toggle("show", visibleCount === 0);
    syncUrl();
  }

  function setFilter(value) {
    activeFilter = value;
    filterTabs.forEach((t) => t.classList.toggle("active", t.dataset.filter === value));
  }

  if (filterTabs.length && productCards.length) {
    try {
      const params = new URLSearchParams(location.search);
      if (params.get("cat")) setFilter(params.get("cat"));
      if (searchInput && params.get("q")) searchInput.value = params.get("q");
      if (sortSelect && params.get("sort")) { sortSelect.value = params.get("sort"); sortMode = sortSelect.value; }
      if (priceSelect && params.get("price")) { priceSelect.value = params.get("price"); priceRange = priceSelect.value; }
    } catch (e) {}

    filterTabs.forEach((tab) => {
      tab.addEventListener("click", () => { setFilter(tab.dataset.filter); applyFilters(); });
    });
    if (searchInput) searchInput.addEventListener("input", applyFilters);
    if (sortSelect) sortSelect.addEventListener("change", () => { sortMode = sortSelect.value; sortCards(); applyFilters(); });
    if (priceSelect) priceSelect.addEventListener("change", () => { priceRange = priceSelect.value; applyFilters(); });
    if (clearBtn) {
      clearBtn.addEventListener("click", () => {
        setFilter("all");
        if (searchInput) searchInput.value = "";
        sortMode = "featured";
        if (sortSelect) sortSelect.value = "featured";
        priceRange = "any";
        if (priceSelect) priceSelect.value = "any";
        sortCards();
        applyFilters();
      });
    }
    sortCards();
    applyFilters();
  }

  /* ---------- Product compare (max 3) + "/" focuses search ---------- */
  document.addEventListener("keydown", (e) => {
    if (e.key !== "/" || !searchInput) return;
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target && e.target.isContentEditable)) return;
    e.preventDefault();
    searchInput.focus();
  });

  const compareModal = document.getElementById("compare-modal");
  if (gridEl && productCards.length && compareModal) {
    const selected = [];
    const bar = document.createElement("div");
    bar.className = "compare-bar";
    bar.hidden = true;
    bar.innerHTML = '<span class="compare-bar-names"></span><span class="compare-bar-msg" role="status"></span><button type="button" class="btn btn-primary btn-sm" id="compare-open">Compare now</button> <button type="button" class="btn btn-ghost btn-sm" id="compare-clear">Clear</button>';
    document.body.appendChild(bar);
    const namesEl = bar.querySelector(".compare-bar-names");
    const msgEl = bar.querySelector(".compare-bar-msg");

    function paintBar() {
      bar.hidden = selected.length === 0;
      namesEl.textContent = selected
        .map((c) => (c.querySelector(".provider-name")?.textContent || "").trim())
        .join("  ·  ");
    }

    function resetCompareBtn(btn) {
      btn.textContent = "+ Compare";
      btn.setAttribute("aria-pressed", "false");
      btn.classList.remove("is-selected");
    }

    productCards.forEach((card) => {
      const orderBtn = card.querySelector(".order-btn");
      if (!orderBtn) return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-ghost btn-sm compare-btn";
      btn.textContent = "+ Compare";
      btn.setAttribute("aria-pressed", "false");
      btn.setAttribute("aria-label", "Add to compare");
      btn.addEventListener("click", () => {
        const i = selected.indexOf(card);
        if (i >= 0) {
          selected.splice(i, 1);
          resetCompareBtn(btn);
        } else {
          if (selected.length >= 3) {
            msgEl.textContent = "Compare up to 3 products. Remove one first.";
            return;
          }
          selected.push(card);
          btn.textContent = "✓ Compare";
          btn.setAttribute("aria-pressed", "true");
          btn.classList.add("is-selected");
        }
        paintBar();
      });
      orderBtn.after(btn);
    });

    bar.querySelector("#compare-clear").addEventListener("click", () => {
      selected.length = 0;
      msgEl.textContent = "";
      document.querySelectorAll(".compare-btn.is-selected").forEach(resetCompareBtn);
      paintBar();
    });

    bar.querySelector("#compare-open").addEventListener("click", () => {
      if (selected.length < 2) {
        msgEl.textContent = "Pick at least 2 products to compare.";
        return;
      }
      const tbody = document.getElementById("compare-body");
      tbody.innerHTML = "";
      selected.forEach((card) => {
        const tr = document.createElement("tr");
        const values = [
          (card.querySelector(".provider-name")?.textContent || "-").trim(),
          (card.querySelector(".provider-cat")?.textContent || "-").trim(),
          (card.querySelector(".provider-price")?.textContent || "-").trim().replace(/\s+/g, " ").replace(/from\$/, "from $"),
          (card.querySelector(".provider-rating")?.textContent || "-").trim().replace(/\s+/g, " "),
        ];
        values.forEach((v, idx) => {
          const td = document.createElement("td");
          td.textContent = v;
          if (idx === 0) td.className = "strong";
          if (idx === 2) td.className = "price-cell";
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
      compareModal.hidden = false;
    });

    const compareClose = document.getElementById("compare-close");
    if (compareClose) compareClose.addEventListener("click", () => { compareModal.hidden = true; });
    compareModal.addEventListener("click", (e) => {
      if (e.target === compareModal) compareModal.hidden = true;
    });
  }

  /* ---------- FAQ accordion ---------- */
  document.querySelectorAll(".faq-item").forEach((item) => {
    const q = item.querySelector(".faq-q");
    const a = item.querySelector(".faq-a");
    if (!q || !a) return;

    q.addEventListener("click", () => {
      const isOpen = item.classList.contains("open");
      document.querySelectorAll(".faq-item.open").forEach((openItem) => {
        if (openItem !== item) {
          openItem.classList.remove("open");
          openItem.querySelector(".faq-a").style.maxHeight = "0px";
        }
      });
      item.classList.toggle("open", !isOpen);
      a.style.maxHeight = isOpen ? "0px" : a.scrollHeight + "px";
    });
  });

  /* ---------- Contact form ---------- */
  const contactForm = document.getElementById("contact-form");
  if (contactForm) {
    contactForm.addEventListener("submit", async (e) => {
      e.preventDefault();

      let valid = true;
      contactForm.querySelectorAll("[required]").forEach((field) => {
        if (!field.value.trim()) {
          field.style.borderColor = "#E8531F";
          field.style.boxShadow = "3px 3px 0 #E8531F";
          valid = false;
          setTimeout(() => {
            field.style.borderColor = "";
            field.style.boxShadow = "";
          }, 2500);
        }
      });
      if (!valid) return;

      const btn = contactForm.querySelector("button[type='submit']");
      const originalText = btn.textContent;
      btn.textContent = "Sending…";
      btn.disabled = true;

      const errorEl = document.getElementById("form-error");
      if (errorEl) errorEl.classList.remove("show");
      const fieldVal = (id) => {
        const el = document.getElementById(id);
        return el ? el.value.trim() : "";
      };

      try {
        const resp = await fetch(`${window.PP_API_BASE || ""}/api/contact`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: fieldVal("name"),
            email: fieldVal("email"),
            interest: fieldVal("interest"),
            qty: fieldVal("qty"),
            message: fieldVal("message"),
          }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(data.error || "send failed");

        contactForm.reset();
        const success = document.getElementById("form-success");
        if (success) {
          success.classList.add("show");
          setTimeout(() => success.classList.remove("show"), 6000);
        }
      } catch (err) {
        if (errorEl) {
          errorEl.textContent =
            "Could not send right now (" + err.message + "). Message us on Telegram instead.";
          errorEl.classList.add("show");
          setTimeout(() => errorEl.classList.remove("show"), 8000);
        }
      } finally {
        btn.textContent = originalText;
        btn.disabled = false;
      }
    });
  }

  /* ---------- Central site config: support links + announcement ---------- */
  (function applySiteConfig() {
    const tg = window.PP_TELEGRAM || "";
    document.querySelectorAll('a[href="https://t.me/"]').forEach((a) => {
      if (tg) {
        a.href = "https://t.me/" + tg;
        a.target = "_blank";
        a.rel = "noopener";
      } else {
        a.href = "contact.html";
        a.removeAttribute("target");
      }
    });

    const em = window.PP_SUPPORT_EMAIL || "";
    if (em) {
      document.querySelectorAll('a[href^="mailto:"]').forEach((a) => {
        a.href = "mailto:" + em;
        if (a.textContent.includes("@")) {
          a.textContent = a.textContent.replace(/[^@\s]+@[^@\s]+/, em);
        }
      });
    }

    fetch(`${window.PP_API_BASE || ""}/api/announcement`, { headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const bar = document.querySelector(".topbar");
        if (!bar || !data) return;
        if (data.enabled && data.text) {
          bar.textContent = data.text;
          bar.style.display = "";
        } else if (!data.enabled) {
          bar.style.display = "none";
        }
      })
      .catch(() => {});
  })();

  /* ---------- Pricing calculator (home) ---------- */
  const calcProduct = document.getElementById("calc-product");
  if (calcProduct) {
    const CALC_MARKUP = Number(window.PP_MARKUP) || 1.15;
    const CALC_GB = {
      "9Proxy GB": [[1, 1.15], [2, 2.3], [5, 5.75], [10, 11.5], [15, 17.25], [20, 23], [25, 28], [30, 34.5], [35, 40.25], [50, 57.5], [100, 115], [200, 230]],
      "NovProxy GB": [[1, 0.99], [2, 1.96], [5, 4.85], [10, 9.5], [15, 14.1], [20, 18.6], [25, 23.1], [30, 27.6], [35, 32], [50, 45], [100, 88], [200, 170]],
      "711Proxy GB": [[1, 1.13], [2, 2.21], [5, 5.4], [10, 10.58], [15, 15.53], [20, 20.25], [25, 24.75], [30, 29.03], [35, 33.08], [50, 46.13], [100, 90], [200, 175.5]],
      "LokiProxy GB": [[1, 1.41], [2, 2.8], [5, 6.7], [10, 13], [15, 19], [20, 25], [25, 31], [30, 36.5], [50, 60], [100, 120]],
      "Swift Proxy": [[1, 1.15], [2, 2.3], [5, 5.75], [10, 11.5], [15, 17.25], [20, 23], [25, 28], [30, 34.5], [35, 40.25], [50, 57.5], [100, 115], [200, 230]],
      "Rola Proxy": [[1, 1.1], [2, 2.2], [5, 5.4], [10, 10.5], [15, 15], [20, 19.6], [25, 24], [30, 28.2], [50, 45], [100, 85]],
      "IPdunar GB": [[1, 0.89], [2, 1.7], [5, 4.1], [15, 11.85], [20, 15.6], [25, 19.25], [30, 22.8], [35, 26.25], [50, 37], [100, 72]],
      "Proxy001": [[1, 0.85], [2, 1.69], [5, 4.19], [10, 8.29], [15, 12.39], [20, 16.39], [25, 20.39], [30, 24.39], [35, 28.29], [50, 40.29], [200, 158.99]],
      "IProcket Premium": [[2, 2.25], [10, 10.8], [20, 21], [30, 31], [50, 50.5], [100, 98.5]],
      "Universe Residential GB": [[1, 2], [2, 3.5], [5, 7.5], [10, 13], [15, 18], [20, 22], [25, 25], [30, 28.5], [40, 35], [50, 40], [75, 54], [100, 65], [150, 87], [200, 100]]
    };
    const calcPack = document.getElementById("calc-pack");
    const calcKeys = document.getElementById("calc-keys");
    const calcTotal = document.getElementById("calc-total");
    const calcYouGet = document.getElementById("calc-youget");

    Object.keys(CALC_GB).forEach((name) => {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = name;
      calcProduct.appendChild(opt);
    });

    function calcUpdate() {
      const packs = CALC_GB[calcProduct.value] || [];
      const pack = packs[calcPack.selectedIndex] || packs[0];
      const keys = Math.max(1, parseInt(calcKeys.value, 10) || 1);
      if (calcTotal && pack) calcTotal.textContent = "$" + (pack[1] * CALC_MARKUP * keys).toFixed(2);
      if (calcYouGet && pack) calcYouGet.textContent = `${pack[0] * keys} GB total (${keys} x ${pack[0]} GB pack)`;
    }

    function calcFillPacks() {
      const packs = CALC_GB[calcProduct.value] || [];
      calcPack.innerHTML = "";
      packs.forEach(([amount, final]) => {
        const opt = document.createElement("option");
        opt.value = String(amount);
        opt.textContent = `${amount} GB, $${(final * CALC_MARKUP).toFixed(2)}`;
        calcPack.appendChild(opt);
      });
      calcUpdate();
    }

    calcProduct.addEventListener("change", calcFillPacks);
    calcPack.addEventListener("change", calcUpdate);
    const calcMinus = document.getElementById("calc-keys-minus");
    const calcPlus = document.getElementById("calc-keys-plus");
    if (calcMinus) calcMinus.addEventListener("click", () => { calcKeys.value = Math.max(1, (parseInt(calcKeys.value, 10) || 1) - 1); calcUpdate(); });
    if (calcPlus) calcPlus.addEventListener("click", () => { calcKeys.value = Math.min(100, (parseInt(calcKeys.value, 10) || 1) + 1); calcUpdate(); });
    calcKeys.addEventListener("change", calcUpdate);
    calcFillPacks();
  }

  /* ---------- Scroll progress + back to top ---------- */
  const progressEl = document.getElementById("scroll-progress");
  const backTopBtn = document.getElementById("back-to-top");

  const updateScrollUi = () => {
    const max = document.documentElement.scrollHeight - window.innerHeight;
    const pct = max > 0 ? (window.scrollY / max) * 100 : 0;
    if (progressEl) progressEl.style.width = pct + "%";
    if (backTopBtn) backTopBtn.classList.toggle("show", window.scrollY > 600);
  };
  window.addEventListener("scroll", updateScrollUi, { passive: true });
  updateScrollUi();

  if (backTopBtn) {
    backTopBtn.addEventListener("click", () => {
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  /* ---------- Auth nav state ---------- */
  fetch(`${window.PP_API_BASE || ""}/api/auth/me`, { headers: { Accept: "application/json" }, credentials: "include" })
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      document.body.classList.toggle("logged-in", !!(data && data.user));
    })
    .catch(() => {});

  document.querySelectorAll(".js-logout").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.preventDefault();
      try {
        await fetch(`${window.PP_API_BASE || ""}/api/auth/logout`, { method: "POST", credentials: "include" });
      } catch (err) {
        // Still clear the UI state below.
      }
      document.body.classList.remove("logged-in");
      if (location.pathname.includes("account.html")) {
        location.href = "login.html";
      } else {
        location.reload();
      }
    });
  });

  /* ---------- Footer year ---------- */
  const yearEl = document.getElementById("year");
  if (yearEl) yearEl.textContent = new Date().getFullYear();
});