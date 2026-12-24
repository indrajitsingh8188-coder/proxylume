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

  /* ---------- Animated counters ---------- */
  const counters = document.querySelectorAll("[data-count]");
  const animateCounter = (el) => {
    const target = parseFloat(el.dataset.count);
    const suffix = el.dataset.suffix || "";
    const decimals = (el.dataset.count.split(".")[1] || "").length;
    const duration = 1600;
    const start = performance.now();
    const tick = (now) => {
      const progress = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      const value = target * eased;
      el.textContent =
        decimals > 0 ? value.toFixed(decimals) + suffix : Math.round(value).toLocaleString() + suffix;
      if (progress < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  if ("IntersectionObserver" in window && counters.length) {
    const counterIO = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            animateCounter(entry.target);
            counterIO.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.4 }
    );
    counters.forEach((el) => counterIO.observe(el));
  }

  /* ---------- Product filters + search ---------- */
  const filterTabs = document.querySelectorAll(".filter-tab");
  const productCards = document.querySelectorAll("[data-category]");
  const searchInput = document.getElementById("product-search");
  const noResults = document.getElementById("no-results");
  let activeFilter = "all";

  const applyFilters = () => {
    const query = searchInput ? searchInput.value.trim().toLowerCase() : "";
    let visibleCount = 0;

    productCards.forEach((card) => {
      const matchesFilter = activeFilter === "all" || card.dataset.category === activeFilter;
      const text = card.textContent.toLowerCase();
      const matchesSearch = !query || text.includes(query);
      const show = matchesFilter && matchesSearch;

      card.style.display = show ? "" : "none";
      if (show) {
        visibleCount++;
        card.classList.add("visible");
      }
    });

    if (noResults) noResults.classList.toggle("show", visibleCount === 0);
  };

  if (filterTabs.length && productCards.length) {
    filterTabs.forEach((tab) => {
      tab.addEventListener("click", () => {
        filterTabs.forEach((t) => t.classList.remove("active"));
        tab.classList.add("active");
        activeFilter = tab.dataset.filter;
        applyFilters();
      });
    });

    if (searchInput) searchInput.addEventListener("input", applyFilters);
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

  /* ---------- Hero order card gentle tilt (desktop pointers only) ---------- */
  const heroVisual = document.querySelector(".hero-visual");
  const orderCard = document.querySelector(".order-card");
  if (heroVisual && orderCard && window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
    heroVisual.addEventListener("pointermove", (e) => {
      const r = heroVisual.getBoundingClientRect();
      const dx = (e.clientX - r.left) / r.width - 0.5;
      const dy = (e.clientY - r.top) / r.height - 0.5;
      orderCard.style.transform = `rotate(1.2deg) perspective(800px) rotateY(${dx * 7}deg) rotateX(${-dy * 7}deg)`;
    });
    heroVisual.addEventListener("pointerleave", () => {
      orderCard.style.transform = "rotate(1.2deg)";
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