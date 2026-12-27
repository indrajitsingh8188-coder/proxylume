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
      const deliveryTd = makeCell("", "admin-key");
      const deliveryText = document.createElement("span");
      deliveryText.textContent = delivery;
      deliveryTd.appendChild(deliveryText);
      const hasKeys = !!(order.purchase && Array.isArray(order.purchase.products) && order.purchase.products.length && delivery);
      if (hasKeys) {
        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "btn btn-ghost btn-sm";
        copyBtn.style.margin = "8px 8px 0 0";
        copyBtn.textContent = "Copy keys";
        copyBtn.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(delivery);
            copyBtn.textContent = "Copied ✓";
          } catch (e) {
            copyBtn.textContent = "Copy failed";
          }
          setTimeout(() => { copyBtn.textContent = "Copy keys"; }, 2000);
        });
        const dlBtn = document.createElement("button");
        dlBtn.type = "button";
        dlBtn.className = "btn btn-ghost btn-sm";
        dlBtn.style.marginTop = "8px";
        dlBtn.textContent = "Download .txt";
        dlBtn.addEventListener("click", () => {
          const blob = new Blob([delivery.split(" | ").join("\n")], { type: "text/plain" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = "proxylume-keys-" + (order.id || "order") + ".txt";
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
        });
        deliveryTd.appendChild(document.createElement("br"));
        deliveryTd.appendChild(copyBtn);
        deliveryTd.appendChild(dlBtn);
      }
      tr.appendChild(deliveryTd);
      ordersBody.appendChild(tr);
    });
  } catch (e) {
    setMessage(e.message || "Could not load your orders.", "err");
  }
});
/* ---------- Change password + my messages ---------- */
document.addEventListener("DOMContentLoaded", async () => {
  const pwForm = document.getElementById("change-password-form");
  const pwMsg = document.getElementById("pw-msg");

  function pwSetMessage(text, kind) {
    if (!pwMsg) return;
    pwMsg.textContent = text;
    pwMsg.className = "crypto-msg " + (kind || "info");
    pwMsg.style.display = text ? "block" : "none";
  }

  if (pwForm) {
    pwForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const currentPassword = document.getElementById("pw-current").value;
      const newPassword = document.getElementById("pw-new").value;
      const confirmPassword = document.getElementById("pw-confirm").value;

      if (newPassword !== confirmPassword) {
        pwSetMessage("New passwords do not match.", "err");
        return;
      }
      if (newPassword.length < 8) {
        pwSetMessage("New password must be at least 8 characters.", "err");
        return;
      }

      const btn = pwForm.querySelector("button[type='submit']");
      const original = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Updating…";
      try {
        const resp = await fetch(`${window.PP_API_BASE || ""}/api/auth/change-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ currentPassword, newPassword }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(data.error || "Could not change password.");
        pwForm.reset();
        pwSetMessage("Password changed. Your other sessions were signed out.", "ok");
      } catch (err) {
        pwSetMessage(err.message, "err");
      } finally {
        btn.disabled = false;
        btn.textContent = original;
      }
    });
  }

  const contactsBody = document.getElementById("account-contacts-body");
  if (contactsBody) {
    try {
      const resp = await fetch(`${window.PP_API_BASE || ""}/api/my-contacts`, {
        headers: { Accept: "application/json" },
        credentials: "include",
      });
      if (!resp.ok) return;
      const data = await resp.json();
      const items = data.items || [];
      contactsBody.innerHTML = "";
      if (!items.length) {
        const tr = document.createElement("tr");
        const td = document.createElement("td");
        td.colSpan = 3;
        td.style.textAlign = "center";
        td.textContent = "No messages yet.";
        tr.appendChild(td);
        contactsBody.appendChild(tr);
        return;
      }
      items.forEach((msg) => {
        const tr = document.createElement("tr");
        const dateTd = document.createElement("td");
        const d = msg.receivedAt ? new Date(msg.receivedAt) : null;
        dateTd.textContent = d && !Number.isNaN(d.getTime()) ? d.toLocaleString() : "-";
        const interestTd = document.createElement("td");
        interestTd.textContent = msg.interest || "-";
        interestTd.className = "strong";
        const messageTd = document.createElement("td");
        messageTd.textContent = msg.message || "-";
        messageTd.className = "admin-key";
        tr.appendChild(dateTd);
        tr.appendChild(interestTd);
        tr.appendChild(messageTd);
        contactsBody.appendChild(tr);
      });
    } catch (e) {
      // Messages section is optional, orders above still work.
    }
  }
});
