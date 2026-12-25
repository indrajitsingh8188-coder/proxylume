/* ============================================================
   ProxyLume owner dashboard
   Calls admin protected backend endpoints with the
   X-Admin-Password header. The password stays in
   sessionStorage only, never in a file the public can read.
   Backend: server/server.py (/api/balance, /api/purchases,
   /api/operations, /api/analytics)
   ============================================================ */

document.addEventListener("DOMContentLoaded", () => {
  const gate = document.getElementById("admin-gate");
  const dashboard = document.getElementById("admin-dashboard");
  const form = document.getElementById("admin-form");
  const passwordInput = document.getElementById("admin-password");
  const msgEl = document.getElementById("admin-msg");
  const refreshBtn = document.getElementById("admin-refresh");
  const logoutBtn = document.getElementById("admin-logout");

  const balanceEl = document.getElementById("stat-balance");
  const purchasesCountEl = document.getElementById("stat-purchases");
  const spentEl = document.getElementById("stat-spent");
  const transfersEl = document.getElementById("stat-transfers");
  const purchasesBody = document.getElementById("purchases-body");
  const operationsBody = document.getElementById("operations-body");
  const ordersBody = document.getElementById("orders-body");
  const usersBody = document.getElementById("users-body");
  const contactsBody = document.getElementById("contacts-body");

  let allOrders = [];
  let orderFilterStatus = "all";
  let orderSearch = "";

  const STORAGE_KEY = "proxylum_admin_pw";
  const API_BASE = window.PP_API_BASE || "";

  function setGateMessage(text, kind) {
    msgEl.textContent = text;
    msgEl.className = "crypto-msg " + (kind || "info");
    msgEl.style.display = text ? "block" : "none";
  }

  function money(value) {
    const num = Number(value || 0);
    return "$" + num.toFixed(2);
  }

  function fmtDate(value) {
    if (!value) return "-";
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString();
  }

  function makeCell(text, className) {
    const td = document.createElement("td");
    td.textContent = text === null || text === undefined || text === "" ? "-" : String(text);
    if (className) td.className = className;
    return td;
  }

  function emptyRow(tbody, colSpan, text) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = colSpan;
    td.textContent = text;
    td.style.textAlign = "center";
    tr.appendChild(td);
    tbody.appendChild(tr);
  }

  async function fetchJson(path) {
    const password = sessionStorage.getItem(STORAGE_KEY) || "";
    const resp = await fetch(`${API_BASE}${path}`, {
      headers: { "X-Admin-Password": password, Accept: "application/json" },
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const err = new Error(data.error || `Request failed (${resp.status})`);
      err.status = resp.status;
      throw err;
    }
    return data;
  }

  function renderPurchases(items) {
    purchasesBody.innerHTML = "";
    if (!items.length) {
      emptyRow(purchasesBody, 5, "No API purchases yet. Orders paid by crypto will appear here after delivery.");
      return;
    }
    items.forEach((item) => {
      const tr = document.createElement("tr");
      tr.appendChild(makeCell(fmtDate(item.createdAt)));
      tr.appendChild(makeCell(item.categoryName || item.categoryId || "-", "strong"));
      tr.appendChild(makeCell(item.key || item.payload || "-", "admin-key"));
      tr.appendChild(makeCell(fmtDate(item.endDate)));
      const op = item.operationId ? String(item.operationId) : "-";
      tr.appendChild(makeCell(op.length > 14 ? op.slice(0, 14) + "…" : op, "admin-key"));
      purchasesBody.appendChild(tr);
    });
  }

  function renderOperations(items) {
    operationsBody.innerHTML = "";
    if (!items.length) {
      emptyRow(operationsBody, 5, "No partner purse operations yet.");
      return;
    }
    items.forEach((item) => {
      const tr = document.createElement("tr");
      tr.appendChild(makeCell(fmtDate(item.createdAt)));
      tr.appendChild(makeCell(item.kind || "-", "strong"));
      tr.appendChild(makeCell(item.type || "-"));
      tr.appendChild(makeCell(money(item.amount), "price-cell"));
      tr.appendChild(makeCell(item.status || "-"));
      operationsBody.appendChild(tr);
    });
  }

  function renderOrders(items) {
    if (!ordersBody) return;
    allOrders = items || [];
    const q = orderSearch.trim().toLowerCase();
    const filtered = allOrders.filter((o) => {
      if (orderFilterStatus !== "all" && o.status !== orderFilterStatus) return false;
      if (!q) return true;
      const hay = `${o.id || ""} ${o.purpose || ""} ${o.customerContact || ""} ${o.status || ""}`.toLowerCase();
      return hay.includes(q);
    });
    ordersBody.innerHTML = "";
    if (!filtered.length) {
      emptyRow(ordersBody, 7, allOrders.length ? "No orders match this filter." : "No crypto orders yet. They appear here the moment a customer creates an invoice.");
      return;
    }
    filtered.forEach((order) => {
      const tr = document.createElement("tr");
      tr.appendChild(makeCell(fmtDate(order.createdAt)));
      tr.appendChild(makeCell(String(order.id || "").slice(0, 8), "admin-key"));
      tr.appendChild(makeCell(order.purpose || "-", "strong"));
      tr.appendChild(makeCell(order.customerContact || "-", "admin-key"));
      const cryptoAmt = `${Number(order.cryptoAmount || 0)} ${order.currency || ""}`;
      tr.appendChild(makeCell(`$${Number(order.usdAmount || 0).toFixed(2)} (${cryptoAmt})`, "price-cell"));
      const status = order.status || "-";
      const statusTd = makeCell(status, "strong");
      if (status === "paid") statusTd.style.color = "#E8531F";
      if (status === "fulfilled") statusTd.style.color = "#0B7A6F";
      tr.appendChild(statusTd);

      const deliveryTd = document.createElement("td");
      if (order.purchase && Array.isArray(order.purchase.products) && order.purchase.products.length) {
        const text = order.purchase.products
          .map((p) => (typeof p === "string" ? p : p.key || p.proxy || ""))
          .filter(Boolean)
          .join(" | ");
        deliveryTd.textContent = text || "-";
        deliveryTd.className = "admin-key";
      } else if (status === "paid") {
        // Manual drop: paste the keys here, customer sees them on the status page.
        const inp = document.createElement("input");
        inp.type = "text";
        inp.placeholder = "Paste keys, one per line";
        inp.className = "admin-deliver-input";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn btn-primary btn-sm";
        btn.textContent = "Mark delivered";
        btn.addEventListener("click", async () => {
          const keys = inp.value.trim();
          if (!keys) {
            btn.textContent = "Paste keys first";
            setTimeout(() => { btn.textContent = "Mark delivered"; }, 1800);
            return;
          }
          btn.disabled = true;
          btn.textContent = "Saving…";
          try {
            const resp = await fetch(`${API_BASE}/api/orders/${encodeURIComponent(order.id)}/fulfill`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-Admin-Password": sessionStorage.getItem(STORAGE_KEY) || "",
              },
              body: JSON.stringify({ keys }),
            });
            if (!resp.ok) throw new Error("failed");
            await loadAll();
          } catch (e) {
            btn.disabled = false;
            btn.textContent = "Failed, retry";
            setTimeout(() => { btn.textContent = "Mark delivered"; }, 1800);
          }
        });
        deliveryTd.appendChild(inp);
        deliveryTd.appendChild(btn);
      } else if (status === "pending_payment") {
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "btn btn-ghost btn-sm";
        cancelBtn.textContent = "Cancel order";
        cancelBtn.addEventListener("click", async () => {
          if (!confirm("Cancel this unpaid order?")) return;
          cancelBtn.disabled = true;
          cancelBtn.textContent = "Cancelling…";
          try {
            const resp = await fetch(`${API_BASE}/api/orders/${encodeURIComponent(order.id)}/cancel`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-Admin-Password": sessionStorage.getItem(STORAGE_KEY) || "",
              },
              body: JSON.stringify({}),
            });
            if (!resp.ok) throw new Error("failed");
            await loadAll();
          } catch (e) {
            cancelBtn.disabled = false;
            cancelBtn.textContent = "Failed, retry";
          }
        });
        deliveryTd.appendChild(cancelBtn);
      } else if (order.fulfillmentError) {
        deliveryTd.textContent = "Auto delivery failed, do it manually";
      } else {
        deliveryTd.textContent = "-";
      }
      if (status === "paid" || status === "fulfilled") {
        const refundBtn = document.createElement("button");
        refundBtn.type = "button";
        refundBtn.className = "btn btn-ghost btn-sm";
        refundBtn.style.marginLeft = "8px";
        refundBtn.textContent = "Mark refunded";
        refundBtn.addEventListener("click", async () => {
          if (!confirm("Mark this order as refunded? Send the crypto back to the customer yourself first.")) return;
          refundBtn.disabled = true;
          refundBtn.textContent = "Saving…";
          try {
            const resp = await fetch(`${API_BASE}/api/orders/${encodeURIComponent(order.id)}/refund`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-Admin-Password": sessionStorage.getItem(STORAGE_KEY) || "",
              },
              body: JSON.stringify({}),
            });
            if (!resp.ok) throw new Error("failed");
            await loadAll();
          } catch (e) {
            refundBtn.disabled = false;
            refundBtn.textContent = "Failed, retry";
          }
        });
        deliveryTd.appendChild(document.createElement("br"));
        deliveryTd.appendChild(refundBtn);
      }
      tr.appendChild(deliveryTd);
      ordersBody.appendChild(tr);
    });
  }

  function renderUsers(items) {
    if (!usersBody) return;
    usersBody.innerHTML = "";
    if (!items.length) {
      emptyRow(usersBody, 5, "No customer accounts yet. They appear here after signup on the site.");
      return;
    }
    items.forEach((user) => {
      const tr = document.createElement("tr");
      tr.appendChild(makeCell(user.name || "-", "strong"));
      tr.appendChild(makeCell(user.email || "-", "admin-key"));
      tr.appendChild(makeCell(fmtDate(user.createdAt)));
      tr.appendChild(makeCell(user.ordersCount ?? 0));
      const actionTd = document.createElement("td");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-ghost btn-sm";
      btn.textContent = "Remove";
      btn.addEventListener("click", async () => {
        if (!confirm(`Remove customer ${user.email}? Their login will stop working. Orders stay for records.`)) return;
        btn.disabled = true;
        btn.textContent = "Removing…";
        try {
          const resp = await fetch(`${API_BASE}/api/admin/users/delete`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Admin-Password": sessionStorage.getItem(STORAGE_KEY) || "",
            },
            body: JSON.stringify({ email: user.email }),
          });
          if (!resp.ok) throw new Error("failed");
          await loadAll();
        } catch (e) {
          btn.disabled = false;
          btn.textContent = "Failed, retry";
        }
      });
      actionTd.appendChild(btn);
      tr.appendChild(actionTd);
      usersBody.appendChild(tr);
    });
  }

  function renderContacts(items) {
    if (!contactsBody) return;
    contactsBody.innerHTML = "";
    if (!items.length) {
      emptyRow(contactsBody, 5, "No contact messages yet.");
      return;
    }
    items.forEach((msg) => {
      const tr = document.createElement("tr");
      tr.appendChild(makeCell(fmtDate(msg.receivedAt)));
      tr.appendChild(makeCell(msg.name || "-", "strong"));
      tr.appendChild(makeCell(msg.email || "-", "admin-key"));
      tr.appendChild(makeCell(msg.interest || "-"));
      tr.appendChild(makeCell(msg.message || "-", "admin-key"));
      contactsBody.appendChild(tr);
    });
  }

  function renderStatus(status, balanceValue) {
    const setText = (id, text) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };
    setText("sys-server", "Online");
    setText("sys-token", status.tokenConfigured ? "Configured" : "Not configured");
    const walletNames = Object.entries(status.wallets || {})
      .filter(([, on]) => on)
      .map(([name]) => name);
    setText("sys-wallets", walletNames.length ? walletNames.join(", ") : "None configured, checkout shows setup message");
    setText("sys-telegram", status.telegramConfigured ? "On" : "Off (set bot token + chat ID in .env)");
    setText("sys-pending", status.ordersPending ?? "-");
    setText("sys-paid", status.ordersPaidAwaitingDelivery ?? "-");
    setText("sys-markup", status.markup ? "x" + status.markup : "-");

    const warn = document.getElementById("low-balance-warning");
    if (warn) {
      if (Number(balanceValue || 0) < 10) {
        warn.textContent = `Partner balance is low (${money(balanceValue)}). Auto delivery will fail until you fund it in the cabinet. Manual delivery from this dashboard still works.`;
        warn.style.display = "block";
      } else {
        warn.textContent = "";
        warn.style.display = "none";
      }
    }
  }

  function renderAudit(items) {
    const tbody = document.getElementById("audit-body");
    if (!tbody) return;
    tbody.innerHTML = "";
    if (!items.length) {
      emptyRow(tbody, 3, "No audit events yet.");
      return;
    }
    items.forEach((item) => {
      const tr = document.createElement("tr");
      tr.appendChild(makeCell(fmtDate(item.at)));
      tr.appendChild(makeCell(item.action || "-", "strong"));
      tr.appendChild(makeCell(item.detail || "-", "admin-key"));
      tbody.appendChild(tr);
    });
  }

  async function loadAll() {
    const now = new Date();
    const from = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const analyticsQuery =
      `?from=${encodeURIComponent(from.toISOString())}` +
      `&to=${encodeURIComponent(now.toISOString())}`;

    const [balance, analytics, purchases, operations, orders, status, users, contacts, audit] = await Promise.all([
      fetchJson("/api/balance"),
      fetchJson("/api/analytics" + analyticsQuery),
      fetchJson("/api/purchases?limit=20&offset=0"),
      fetchJson("/api/operations?limit=20&offset=0"),
      fetchJson("/api/orders"),
      fetchJson("/api/admin/status"),
      fetchJson("/api/admin/users"),
      fetchJson("/api/admin/contacts"),
      fetchJson("/api/admin/audit"),
    ]);

    balanceEl.textContent = money(balance.partnerBalance);
    purchasesCountEl.textContent = analytics.purchases ?? "-";
    spentEl.textContent = money(analytics.spent);
    transfersEl.textContent = `${money(analytics.transfersIn)} / ${money(analytics.transfersOut)}`;

    renderPurchases(purchases.items || purchases.purchases || []);
    renderOperations(operations.items || operations.operations || []);
    renderOrders(orders.items || []);
    renderUsers(users.items || []);
    renderContacts(contacts.items || []);
    renderAudit(audit.items || []);
    renderStatus(status, balance.partnerBalance);

    try {
      const ann = await fetchJson("/api/announcement");
      const ta = document.getElementById("admin-announcement-text");
      const cb = document.getElementById("admin-announcement-enabled");
      if (ta) ta.value = ann.text || "";
      if (cb) cb.checked = ann.enabled !== false;
    } catch (e) {
      // Announcement editor is optional, dashboard data above already loaded.
    }

    gate.hidden = true;
    dashboard.hidden = false;
  }

  function lock(message, kind) {
    sessionStorage.removeItem(STORAGE_KEY);
    dashboard.hidden = true;
    gate.hidden = false;
    passwordInput.value = "";
    if (message) setGateMessage(message, kind || "err");
  }

  async function tryUnlock() {
    setGateMessage("", "");
    try {
      await loadAll();
      setGateMessage("", "");
    } catch (e) {
      dashboard.hidden = true;
      gate.hidden = false;
      if (e.status === 401) {
        sessionStorage.removeItem(STORAGE_KEY);
        setGateMessage("Wrong password. Check ADMIN_PASSWORD in server/.env and try again.", "err");
      } else if (e.status === 503) {
        setGateMessage(e.message, "err");
      } else {
        setGateMessage(e.message || "Could not load the dashboard. Is the backend running at this origin?", "err");
      }
    }
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const password = passwordInput.value.trim();
    if (!password) {
      setGateMessage("Enter the admin password first.", "err");
      return;
    }
    sessionStorage.setItem(STORAGE_KEY, password);
    tryUnlock();
  });

  refreshBtn.addEventListener("click", () => {
    tryUnlock().catch(() => {});
  });

  logoutBtn.addEventListener("click", () => {
    lock("Locked. Your password was cleared from this tab.", "info");
  });

  const announcementSaveBtn = document.getElementById("admin-announcement-save");
  if (announcementSaveBtn) {
    announcementSaveBtn.addEventListener("click", async () => {
      const ta = document.getElementById("admin-announcement-text");
      const cb = document.getElementById("admin-announcement-enabled");
      const msg = document.getElementById("announcement-msg");
      announcementSaveBtn.disabled = true;
      try {
        const resp = await fetch(`${API_BASE}/api/admin/announcement`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Admin-Password": sessionStorage.getItem(STORAGE_KEY) || "",
          },
          body: JSON.stringify({ text: ta ? ta.value : "", enabled: cb ? cb.checked : true }),
        });
        if (!resp.ok) throw new Error("failed");
        if (msg) msg.textContent = "Saved ✓";
      } catch (e) {
        if (msg) msg.textContent = "Save failed";
      }
      announcementSaveBtn.disabled = false;
      setTimeout(() => { if (msg) msg.textContent = ""; }, 2500);
    });
  }

  /* ---------- Orders filter, search, export, copy links ---------- */
  const filterSel = document.getElementById("orders-filter-status");
  if (filterSel) {
    filterSel.addEventListener("change", () => {
      orderFilterStatus = filterSel.value;
      renderOrders(allOrders);
    });
  }

  const searchInput = document.getElementById("orders-search");
  if (searchInput) {
    searchInput.addEventListener("input", () => {
      orderSearch = searchInput.value;
      renderOrders(allOrders);
    });
  }

  const exportBtn = document.getElementById("orders-export");
  if (exportBtn) {
    exportBtn.addEventListener("click", () => {
      const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const rows = [["Date", "Order ID", "Product", "Customer", "USD", "Crypto", "Status", "TxID"]];
      allOrders.forEach((o) => {
        rows.push([
          o.createdAt || "", o.id || "", o.purpose || "", o.customerContact || "",
          o.usdAmount ?? "", `${o.cryptoAmount ?? ""} ${o.currency || ""}`.trim(),
          o.status || "", o.txid || "",
        ]);
      });
      const csv = rows.map((r) => r.map(esc).join(",")).join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "proxylum-orders.csv";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    });
  }

  document.querySelectorAll("[data-copy-link]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const url = location.origin + btn.dataset.copyLink;
      try {
        await navigator.clipboard.writeText(url);
        const original = btn.textContent;
        btn.textContent = "Copied ✓";
        setTimeout(() => { btn.textContent = original; }, 1600);
      } catch (e) {
        // Clipboard needs permission or HTTPS, ignore failures quietly.
      }
    });
  });

  // Auto unlock when this tab already unlocked earlier
  if (sessionStorage.getItem(STORAGE_KEY)) {
    tryUnlock();
  }
});