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
  const loadingEl = document.getElementById("admin-loading");
  const toastEl = document.getElementById("admin-toast");
  let toastTimer = null;

  function toast(message, kind) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.className = "admin-toast show" + (kind === "err" ? " err" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.className = "admin-toast"; }, 3500);
  }

  function setLoading(on) {
    if (loadingEl) loadingEl.hidden = !on;
    if (refreshBtn) refreshBtn.classList.toggle("refreshing", on);
  }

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
  let initialScrollDone = false;
  let allUsers = [];
  let customerSearch = "";
  let allAudit = [];
  let auditSearch = "";
  let orderFilterStatus = "all";
  let orderSearch = "";

  const STORAGE_KEY = "proxylum_admin_pw";
  const API_BASE = window.PP_API_BASE || "";

  // Already unlocked in this tab: show the dashboard shell instantly
  // instead of flashing the login gate while data loads.
  if (sessionStorage.getItem(STORAGE_KEY)) {
    gate.hidden = true;
    dashboard.hidden = false;
    setLoading(true);
  }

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
    if (!purchasesBody) return;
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
    if (!operationsBody) return;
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
    document.querySelectorAll(".status-chip").forEach((chip) => {
      const st = chip.dataset.status;
      const n = st === "all" ? allOrders.length : allOrders.filter((o) => o.status === st).length;
      const countEl = chip.querySelector(".chip-count");
      if (countEl) countEl.textContent = "(" + n + ")";
      chip.classList.toggle("active", st === orderFilterStatus);
    });
    const pendingBadge = document.getElementById("nav-pending-count");
    if (pendingBadge) {
      const pending = allOrders.filter((o) => o.status === "paid").length;
      pendingBadge.textContent = pending ? String(pending) : "";
      pendingBadge.style.display = pending ? "" : "none";
    }
    const banner = document.getElementById("needs-delivery-banner");
    if (banner) {
      const n = allOrders.filter((o) => o.status === "paid").length;
      banner.hidden = n === 0;
      const bt = document.getElementById("needs-delivery-text");
      if (bt) bt.textContent = n === 1 ? "1 order needs keys delivery" : n + " orders need keys delivery";
    }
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
      const pill = document.createElement("span");
      pill.className = "status-pill status-" + status;
      pill.textContent = status;
      statusTd.textContent = "";
      statusTd.appendChild(pill);
      tr.appendChild(statusTd);
      if (status === "paid") tr.classList.add("row-needs-delivery");

      const deliveryTd = document.createElement("td");
      if (order.purchase && Array.isArray(order.purchase.products) && order.purchase.products.length) {
        const text = order.purchase.products
          .map((p) => (typeof p === "string" ? p : p.key || p.proxy || ""))
          .filter(Boolean)
          .join(" | ");
        const keySpan = document.createElement("span");
        keySpan.textContent = text || "-";
        deliveryTd.appendChild(keySpan);
        deliveryTd.className = "admin-key";
        if (text) {
          const copyBtn = document.createElement("button");
          copyBtn.type = "button";
          copyBtn.className = "btn btn-ghost btn-sm";
          copyBtn.style.marginLeft = "8px";
          copyBtn.textContent = "Copy keys";
          copyBtn.addEventListener("click", async (e) => {
            e.stopPropagation();
            try {
              await navigator.clipboard.writeText(text.split(" | ").join("\n"));
              copyBtn.textContent = "Copied ✓";
            } catch (err) {
              copyBtn.textContent = "Copy failed";
            }
            setTimeout(() => { copyBtn.textContent = "Copy keys"; }, 1800);
          });
          deliveryTd.appendChild(copyBtn);
        }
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
            toast("Delivered ✓ Keys are live in the customer account.", "ok");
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
            toast("Order cancelled.", "ok");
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
            toast("Marked as refunded.", "ok");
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

      const detailTr = document.createElement("tr");
      detailTr.className = "order-detail-row";
      detailTr.hidden = true;
      const detailTd = document.createElement("td");
      detailTd.colSpan = 7;
      [
        "Order ID: " + (order.id || "-"),
        "Customer: " + (order.customerContact || "-"),
        "TxID: " + (order.txid || "-"),
        "Amount: $" + Number(order.usdAmount || 0).toFixed(2) + " (" + Number(order.cryptoAmount || 0) + " " + (order.currency || "") + ")",
        "Created: " + fmtDate(order.createdAt),
        "Status: " + status,
      ].forEach((line, i) => {
        if (i) detailTd.appendChild(document.createElement("br"));
        const s = document.createElement("span");
        s.textContent = line;
        detailTd.appendChild(s);
      });
      const detailKeys = order.purchase && Array.isArray(order.purchase.products)
        ? order.purchase.products.map((p) => (typeof p === "string" ? p : p.key || p.proxy || "")).filter(Boolean).join("\n")
        : "";
      if (detailKeys) {
        detailTd.appendChild(document.createElement("br"));
        const kb = document.createElement("button");
        kb.type = "button";
        kb.className = "btn btn-ghost btn-sm";
        kb.style.marginTop = "8px";
        kb.textContent = "Copy keys";
        kb.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(detailKeys);
            kb.textContent = "Copied ✓";
          } catch (e) {
            kb.textContent = "Copy failed";
          }
          setTimeout(() => { kb.textContent = "Copy keys"; }, 1800);
        });
        detailTd.appendChild(kb);
      }
      detailTr.appendChild(detailTd);
      ordersBody.appendChild(detailTr);
      tr.classList.add("order-row-clickable");
      tr.title = "Click for order details";
      tr.addEventListener("click", (e) => {
        if (e.target.closest("button, input, select, textarea, a")) return;
        detailTr.hidden = !detailTr.hidden;
        if (!detailTr.hidden) detailTr.classList.add("open");
      });
    });
  }

  function renderUsers(items) {
    if (!usersBody) return;
    allUsers = items || [];
    const cq = customerSearch.trim().toLowerCase();
    const filteredUsers = cq
      ? allUsers.filter((u) => `${u.name || ""} ${u.email || ""}`.toLowerCase().includes(cq))
      : allUsers;
    usersBody.innerHTML = "";
    if (!filteredUsers.length) {
      emptyRow(usersBody, 5, cq ? "No customers match your search." : "No customer accounts yet. They appear here after signup on the site.");
      return;
    }
    filteredUsers.forEach((user) => {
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
          toast("Customer removed.", "ok");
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
      emptyRow(contactsBody, 6, "No contact messages yet.");
      return;
    }
    items.forEach((msg) => {
      const tr = document.createElement("tr");
      tr.appendChild(makeCell(fmtDate(msg.receivedAt)));
      tr.appendChild(makeCell(msg.name || "-", "strong"));
      tr.appendChild(makeCell(msg.email || "-", "admin-key"));
      tr.appendChild(makeCell(msg.interest || "-"));
      const msgTd = makeCell(msg.message || "-", "admin-key");
      if (Array.isArray(msg.replies) && msg.replies.length) {
        const last = msg.replies[msg.replies.length - 1];
        const rep = document.createElement("div");
        rep.style.marginTop = "6px";
        rep.style.color = "var(--teal-dark)";
        rep.style.fontWeight = "700";
        rep.textContent = "Your reply: " + (last.text || "");
        msgTd.appendChild(rep);
      }
      tr.appendChild(msgTd);

      const actionTd = document.createElement("td");
      const replyBtn = document.createElement("button");
      replyBtn.type = "button";
      replyBtn.className = "btn btn-primary btn-sm";
      replyBtn.textContent = "Reply";
      const mailLink = document.createElement("a");
      mailLink.className = "btn btn-ghost btn-sm";
      mailLink.style.marginLeft = "8px";
      mailLink.textContent = "Email";
      mailLink.href = "mailto:" + (msg.email || "")
        + "?subject=" + encodeURIComponent("Re: your ProxyLume message")
        + "&body=" + encodeURIComponent("Hi " + (msg.name || "") + ",\n\nThank you for contacting ProxyLume.\n\n");
      actionTd.appendChild(replyBtn);
      actionTd.appendChild(mailLink);
      tr.appendChild(actionTd);
      contactsBody.appendChild(tr);

      const detailTr = document.createElement("tr");
      detailTr.className = "order-detail-row";
      detailTr.hidden = true;
      const detailTd = document.createElement("td");
      detailTd.colSpan = 6;
      const ta = document.createElement("textarea");
      ta.rows = 3;
      ta.placeholder = "Type your reply... customer will see it in Account > My messages";
      ta.setAttribute("aria-label", "Reply text");
      ta.style.cssText = "width:100%;padding:10px 12px;border:2px solid var(--ink);border-radius:10px;font-family:var(--font-body);font-size:16px;background:var(--white);color:var(--ink);";
      const sendBtn = document.createElement("button");
      sendBtn.type = "button";
      sendBtn.className = "btn btn-primary btn-sm";
      sendBtn.style.marginTop = "8px";
      sendBtn.textContent = "Send reply";
      sendBtn.addEventListener("click", async () => {
        const reply = ta.value.trim();
        if (!reply) { ta.focus(); return; }
        sendBtn.disabled = true;
        sendBtn.textContent = "Sending…";
        try {
          const resp = await fetch(`${API_BASE}/api/admin/contact-reply`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Admin-Password": sessionStorage.getItem(STORAGE_KEY) || "",
            },
            body: JSON.stringify({ email: msg.email, receivedAt: msg.receivedAt, reply }),
          });
          if (!resp.ok) throw new Error("failed");
          toast("Reply sent ✓ Customer will see it in their account.", "ok");
          await loadAll();
        } catch (err) {
          sendBtn.disabled = false;
          sendBtn.textContent = "Failed, retry";
          toast("Reply nahi gaya. Dobara try karo.", "err");
        }
      });
      detailTd.appendChild(ta);
      detailTd.appendChild(document.createElement("br"));
      detailTd.appendChild(sendBtn);
      detailTr.appendChild(detailTd);
      contactsBody.appendChild(detailTr);

      replyBtn.addEventListener("click", () => {
        detailTr.hidden = !detailTr.hidden;
        if (!detailTr.hidden) {
          detailTr.classList.add("open");
          ta.focus();
        }
      });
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
    allAudit = items || [];
    const aq = auditSearch.trim().toLowerCase();
    const filteredAudit = aq
      ? allAudit.filter((i) => `${i.action || ""} ${i.detail || ""}`.toLowerCase().includes(aq))
      : allAudit;
    tbody.innerHTML = "";
    if (!filteredAudit.length) {
      emptyRow(tbody, 3, aq ? "No audit events match your search." : "No audit events yet.");
      return;
    }
    filteredAudit.forEach((item) => {
      const tr = document.createElement("tr");
      tr.appendChild(makeCell(fmtDate(item.at)));
      tr.appendChild(makeCell(item.action || "-", "strong"));
      tr.appendChild(makeCell(item.detail || "-", "admin-key"));
      tbody.appendChild(tr);
    });
  }

  function renderQuickStats(ordersItems, usersItems) {
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    const revenue = ordersItems
      .filter((o) => o.status === "paid" || o.status === "fulfilled")
      .reduce((sum, o) => sum + Number(o.usdAmount || 0), 0);
    const today = new Date().toDateString();
    const todayCount = ordersItems.filter((o) => o.createdAt && new Date(o.createdAt).toDateString() === today).length;
    set("qs-revenue", money(revenue));
    set("qs-today", String(todayCount));
    set("qs-pending", String(ordersItems.filter((o) => o.status === "paid").length));
    set("qs-customers", String((usersItems || []).length));
  }

  function renderOverviewExtras(ordersItems) {
    const chart = document.getElementById("revenue-chart");
    const topBox = document.getElementById("top-products");
    if (!chart && !topBox) return;
    const paidDone = (o) => o.status === "paid" || o.status === "fulfilled";

    if (chart) {
      const days = [];
      for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        days.push({ date: d, label: d.toLocaleDateString(undefined, { weekday: "narrow" }), total: 0 });
      }
      ordersItems.filter(paidDone).forEach((o) => {
        if (!o.createdAt) return;
        const hit = days.find((x) => x.date.toDateString() === new Date(o.createdAt).toDateString());
        if (hit) hit.total += Number(o.usdAmount || 0);
      });
      const max = Math.max(...days.map((d) => d.total), 1);
      chart.innerHTML = "";
      days.forEach((d) => {
        const col = document.createElement("div");
        col.className = "chart-col";
        const amt = document.createElement("span");
        amt.className = "chart-count";
        amt.textContent = "$" + d.total.toFixed(2);
        const bar = document.createElement("div");
        bar.className = "chart-bar";
        bar.style.height = Math.max(4, Math.round((d.total / max) * 100)) + "%";
        bar.title = d.date.toDateString() + ": $" + d.total.toFixed(2);
        const lbl = document.createElement("span");
        lbl.className = "chart-lbl";
        lbl.textContent = d.label;
        col.appendChild(amt);
        col.appendChild(bar);
        col.appendChild(lbl);
        chart.appendChild(col);
      });
    }

    if (topBox) {
      const agg = new Map();
      ordersItems.forEach((o) => {
        const key = o.purpose || "Order";
        const cur = agg.get(key) || { count: 0, revenue: 0 };
        cur.count++;
        if (paidDone(o)) cur.revenue += Number(o.usdAmount || 0);
        agg.set(key, cur);
      });
      const top = [...agg.entries()]
        .sort((a, b) => b[1].count - a[1].count || b[1].revenue - a[1].revenue)
        .slice(0, 5);
      topBox.innerHTML = "";
      if (!top.length) {
        const p = document.createElement("p");
        p.style.color = "var(--muted)";
        p.textContent = "No orders yet.";
        topBox.appendChild(p);
      } else {
        top.forEach(([name, v]) => {
          const row = document.createElement("div");
          row.className = "order-invoice-line";
          const k = document.createElement("span");
          k.className = "k";
          k.textContent = name;
          const val = document.createElement("span");
          val.className = "v";
          val.textContent = v.count + (v.count === 1 ? " order · " : " orders · ") + money(v.revenue);
          row.appendChild(k);
          row.appendChild(val);
          topBox.appendChild(row);
        });
      }
    }
  }

  function renderTopCustomers(usersItems) {
    const box = document.getElementById("top-customers");
    if (!box) return;
    const top = [...(usersItems || [])]
      .sort((a, b) => Number(b.ordersCount || 0) - Number(a.ordersCount || 0))
      .slice(0, 5);
    box.innerHTML = "";
    if (!top.length) {
      const p = document.createElement("p");
      p.style.color = "var(--muted)";
      p.textContent = "No customers yet.";
      box.appendChild(p);
      return;
    }
    top.forEach((u) => {
      const row = document.createElement("div");
      row.className = "order-invoice-line";
      const k = document.createElement("span");
      k.className = "k";
      k.textContent = u.name || u.email || "Customer";
      const v = document.createElement("span");
      v.className = "v";
      const n = Number(u.ordersCount || 0);
      v.textContent = n + (n === 1 ? " order" : " orders");
      row.appendChild(k);
      row.appendChild(v);
      box.appendChild(row);
    });
  }

  async function loadAll() {
    setLoading(true);
    const now = new Date();
    const from = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const analyticsQuery =
      `?from=${encodeURIComponent(from.toISOString())}` +
      `&to=${encodeURIComponent(now.toISOString())}`;

    const timed = (path) => Promise.race([
      fetchJson(path),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 6000)),
    ]);
    const settled = await Promise.allSettled([
      timed("/api/balance"),
      timed("/api/analytics" + analyticsQuery),
      timed("/api/purchases?limit=20&offset=0"),
      timed("/api/operations?limit=20&offset=0"),
      timed("/api/orders"),
      timed("/api/admin/status"),
      timed("/api/admin/users"),
      timed("/api/admin/contacts"),
      timed("/api/admin/audit"),
    ]);
    // Only our own admin endpoints (indices 4+) signal a wrong admin
    // password. An upstream 401 (balance/analytics/purchases/operations)
    // is a partial failure, not a logout reason.
    const authFail = settled.slice(4).find((r) => r.status === "rejected" && r.reason && r.reason.status === 401);
    if (authFail) throw authFail.reason;
    const failures = settled.filter((r) => r.status === "rejected").length;
    if (failures === settled.length) {
      throw new Error("Could not load the dashboard. Is the backend running at this origin?");
    }
    const val = (i, fallback) => (settled[i].status === "fulfilled" ? settled[i].value : fallback);
    const balance = val(0, {});
    const analytics = val(1, {});
    const purchases = val(2, { items: [] });
    const operations = val(3, { items: [] });
    const orders = val(4, { items: [] });
    const status = val(5, {});
    const users = val(6, { items: [] });
    const contacts = val(7, { items: [] });
    const audit = val(8, { items: [] });
    if (failures > 0) {
      setTimeout(() => toast("Kuch sections load nahi hue. Refresh dabao.", "err"), 60);
    }

    if (balanceEl && settled[0].status === "fulfilled") balanceEl.textContent = money(balance.partnerBalance);
    if (purchasesCountEl) purchasesCountEl.textContent = analytics.purchases ?? "-";
    if (spentEl) spentEl.textContent = money(analytics.spent);
    if (transfersEl) transfersEl.textContent = `${money(analytics.transfersIn)} / ${money(analytics.transfersOut)}`;

    renderPurchases(purchases.items || purchases.purchases || []);
    renderOperations(operations.items || operations.operations || []);
    renderOrders(orders.items || []);
    renderUsers(users.items || []);
    renderContacts(contacts.items || []);
    renderAudit(audit.items || []);
    renderStatus(status, settled[0].status === "fulfilled" ? balance.partnerBalance : 999);

    try {
      const ann = await fetchJson("/api/announcement");
      const ta = document.getElementById("admin-announcement-text");
      const cb = document.getElementById("admin-announcement-enabled");
      if (ta) ta.value = ann.text || "";
      if (cb) cb.checked = ann.enabled !== false;
    } catch (e) {
      // Announcement editor is optional, dashboard data above already loaded.
    }

    renderQuickStats(orders.items || [], users.items || []);
    renderOverviewExtras(orders.items || []);
    renderTopCustomers(users.items || []);
    const lr = document.getElementById("admin-last-refresh");
    if (lr) lr.textContent = "Last refreshed " + new Date().toLocaleTimeString();
    setLoading(false);
    gate.hidden = true;
    dashboard.hidden = false;
    if (!initialScrollDone) {
      initialScrollDone = true;
      requestAnimationFrame(() => {
        let el = document.querySelector("#admin-dashboard > .admin-subnav")?.nextElementSibling;
        while (el && (el.offsetParent === null || el.getBoundingClientRect().height === 0)) {
          el = el.nextElementSibling;
        }
        el?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  }

  function lock(message, kind) {
    setLoading(false);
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
      setLoading(false);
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
    tryUnlock().then(() => {
      if (!dashboard.hidden) toast("Dashboard refreshed ✓", "ok");
    }).catch(() => {});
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

  /* ---------- Smooth dashboard: chips, auto-refresh, subnav, theme ---------- */
  document.querySelectorAll(".status-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      orderFilterStatus = chip.dataset.status || "all";
      const sel = document.getElementById("orders-filter-status");
      if (sel) sel.value = orderFilterStatus;
      renderOrders(allOrders);
    });
  });

  const autoRefreshToggle = document.getElementById("admin-autorefresh");
  let autoRefreshTimer = null;
  if (autoRefreshToggle) {
    autoRefreshToggle.addEventListener("change", () => {
      if (autoRefreshToggle.checked) {
        toast("Auto-refresh on (every 30s)", "ok");
        autoRefreshTimer = setInterval(() => {
          if (!document.hidden && !dashboard.hidden) tryUnlock().catch(() => {});
        }, 30000);
      } else {
        clearInterval(autoRefreshTimer);
        autoRefreshTimer = null;
        toast("Auto-refresh off", "info");
      }
    });
  }

  const needsBtn = document.getElementById("needs-delivery-btn");
  if (needsBtn) {
    needsBtn.addEventListener("click", () => {
      orderFilterStatus = "paid";
      const sel = document.getElementById("orders-filter-status");
      if (sel) sel.value = "paid";
      renderOrders(allOrders);
      document.getElementById("admin-orders-section")?.scrollIntoView({ behavior: "smooth" });
    });
  }

  const custSearch = document.getElementById("customers-search");
  if (custSearch) {
    custSearch.addEventListener("input", () => {
      customerSearch = custSearch.value;
      renderUsers(allUsers);
    });
  }

  const auditSearchInput = document.getElementById("audit-search");
  if (auditSearchInput) {
    auditSearchInput.addEventListener("input", () => {
      auditSearch = auditSearchInput.value;
      renderAudit(allAudit);
    });
  }

  const subnavMore = document.getElementById("subnav-more");
  const moreTools = document.getElementById("more-tools");
  if (subnavMore && moreTools) {
    subnavMore.addEventListener("click", () => { moreTools.open = true; });
  }

  if (autoRefreshToggle && autoRefreshToggle.checked) {
    autoRefreshToggle.dispatchEvent(new Event("change"));
  }

  const subnavLinks = document.querySelectorAll(".admin-subnav a");
  if ("IntersectionObserver" in window && subnavLinks.length && (subnavLinks[0].getAttribute("href") || "").startsWith("#")) {
    const sectionIO = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          subnavLinks.forEach((a) => a.classList.toggle("active", a.getAttribute("href") === "#" + entry.target.id));
        }
      });
    }, { rootMargin: "-40% 0px -55% 0px" });
    ["admin-overview", "admin-orders-section", "more-tools"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) sectionIO.observe(el);
    });
  }

  const themeBtn = document.createElement("button");
  themeBtn.type = "button";
  themeBtn.id = "theme-toggle";
  themeBtn.className = "btn btn-ghost btn-sm theme-toggle";
  function paintAdminThemeBtn() {
    const darkMode = document.documentElement.getAttribute("data-theme") === "dark";
    const compact = window.matchMedia("(max-width: 640px)").matches;
    themeBtn.textContent = compact ? (darkMode ? "☀" : "☾") : darkMode ? "☀ Light" : "☾ Dark";
    themeBtn.setAttribute("aria-pressed", darkMode ? "true" : "false");
    themeBtn.setAttribute("aria-label", darkMode ? "Switch to light mode" : "Switch to dark mode");
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", darkMode ? "#0B1220" : "#182A46");
  }
  paintAdminThemeBtn();
  window.addEventListener("resize", paintAdminThemeBtn);
  themeBtn.addEventListener("click", () => {
    const darkMode = document.documentElement.getAttribute("data-theme") !== "dark";
    if (darkMode) document.documentElement.setAttribute("data-theme", "dark");
    else document.documentElement.removeAttribute("data-theme");
    try { localStorage.setItem("pp_theme", darkMode ? "dark" : "light"); } catch (e) {}
    paintAdminThemeBtn();
  });
  const adminNavCta = document.querySelector(".admin-side-foot") || document.querySelector(".nav-cta");
  if (adminNavCta) adminNavCta.insertBefore(themeBtn, adminNavCta.firstChild);

  // Auto unlock when this tab already unlocked earlier
  if (sessionStorage.getItem(STORAGE_KEY)) {
    tryUnlock();
  }
});