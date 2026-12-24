/* ============================================================
   ProxyLume account page
   Requires a logged in session (redirects to login else).
   Shows the customer's own orders and delivered keys.
   ============================================================ */

document.addEventListener("DOMContentLoaded", async () => {
  const nameEl = document.getElementById("account-name");
  const emailEl = document.getElementById("account-email");
  const sinceEl = document.getElementById("account-since");
  const msgEl = document.getElementById("account-msg");
  const ordersBody = document.getElementById("account-orders-body");

  function setMessage(text, kind) {
    if (!msgEl) return;
    msgEl.textContent = text;
    msgEl.className = "crypto-msg " + (kind || "info");
    msgEl.style.display = text ? "block" : "none";
  }

  function makeCell(text, className) {
    const td = document.createElement("td");
    td.textContent = text === null || text === undefined || text === "" ? "-" : String(text);
    if (className) td.className = className;
    return td;
  }

  let me = null;
  try {
    const resp = await fetch(`${window.PP_API_BASE || ""}/api/auth/me`, { headers: { Accept: "application/json" }, credentials: "include" });
    if (!resp.ok) throw new Error("not logged in");
    const data = await resp.json();
    me = data.user;
  } catch (e) {
    location.href = "login.html?next=" + encodeURIComponent("/account.html");
    return;
  }

  if (nameEl) nameEl.textContent = me.name || "there";
  if (emailEl) emailEl.textContent = me.email || "-";
  if (sinceEl && me.createdAt) {
    const d = new Date(me.createdAt);
    sinceEl.textContent = Number.isNaN(d.getTime()) ? "-" : d.toLocaleDateString();
  }

  try {
    const resp = await fetch(`${window.PP_API_BASE || ""}/api/my-orders`, { headers: { Accept: "application/json" }, credentials: "include" });
    if (!resp.ok) throw new Error("Could not load your orders.");
    const data = await resp.json();
    const items = data.items || [];

    ordersBody.innerHTML = "";
    if (!items.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 5;
      td.style.textAlign = "center";
      td.textContent = "No orders yet. Your purchases will appear here with their keys.";
      tr.appendChild(td);
      ordersBody.appendChild(tr);
      return;
    }

    items.forEach((order) => {
      const tr = document.createElement("tr");
      const date = order.createdAt ? new Date(order.createdAt) : null;
      tr.appendChild(makeCell(date && !Number.isNaN(date.getTime()) ? date.toLocaleString() : "-"));
      tr.appendChild(makeCell(order.purpose || "-", "strong"));
      tr.appendChild(makeCell(`$${Number(order.usdAmount || 0).toFixed(2)} (${Number(order.cryptoAmount || 0)} ${order.currency || ""})`, "price-cell"));

      const statusTd = makeCell(order.status || "-", "strong");
      if (order.status === "paid") statusTd.style.color = "#E8531F";
      if (order.status === "fulfilled") statusTd.style.color = "#0B7A6F";
      tr.appendChild(statusTd);

      let delivery = "Waiting for payment";
      if (order.purchase && Array.isArray(order.purchase.products) && order.purchase.products.length) {
        delivery = order.purchase.products
          .map((p) => (typeof p === "string" ? p : p.key || p.proxy || ""))
          .filter(Boolean)
          .join(" | ");
      } else if (order.status === "paid") {
        delivery = "Preparing your keys, check back soon";
      } else if (order.status === "fulfilled") {
        delivery = "Delivered, message us if keys are not shown";
      }
      tr.appendChild(makeCell(delivery, "admin-key"));
      ordersBody.appendChild(tr);
    });
  } catch (e) {
    setMessage(e.message || "Could not load your orders.", "err");
  }
});