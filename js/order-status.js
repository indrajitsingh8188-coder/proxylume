/* ============================================================
   ProxyLume order status page
   Looks up GET /api/crypto/status/{orderId} and renders the
   payment and delivery state. Fulfilled orders show their
   keys here once, keep the order ID private.
   ============================================================ */

document.addEventListener("DOMContentLoaded", () => {
  const form = document.getElementById("status-form");
  const input = document.getElementById("status-order-id");
  const msgEl = document.getElementById("status-msg");
  const resultBox = document.getElementById("status-result");
  const linesEl = document.getElementById("status-lines");
  const keysEl = document.getElementById("status-keys");
  const btn = form ? form.querySelector("button[type='submit']") : null;

  if (!form || !input) return;

  function setMessage(text, kind) {
    if (!msgEl) return;
    msgEl.textContent = text;
    msgEl.className = "crypto-msg " + (kind || "info");
    msgEl.style.display = text ? "block" : "none";
  }

  function addLine(label, value) {
    const row = document.createElement("div");
    row.className = "order-invoice-line";
    const k = document.createElement("span");
    k.className = "k";
    k.textContent = label;
    const v = document.createElement("span");
    v.className = "v";
    v.textContent = value;
    row.appendChild(k);
    row.appendChild(v);
    linesEl.appendChild(row);
  }

  function money(value) {
    return "$" + Number(value || 0).toFixed(2);
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const orderId = input.value.trim();
    if (!orderId) {
      setMessage("Paste your order ID first. It looks like a long code with dashes.", "err");
      return;
    }

    btn.disabled = true;
    const original = btn.textContent;
    btn.textContent = "Checking…";
    setMessage("", "");
    resultBox.style.display = "none";
    keysEl.style.display = "none";
    keysEl.textContent = "";
    linesEl.innerHTML = "";

    try {
      const resp = await fetch(`${window.PP_API_BASE || ""}/api/crypto/status/${encodeURIComponent(orderId)}`);
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setMessage(data.error || "Order not found. Check the ID and try again.", "err");
        return;
      }

      addLine("Order", data.orderId || orderId);
      addLine("Status", data.status || "-");
      addLine("Amount", `${money(data.usdAmount)} (${data.cryptoAmount} ${data.currency || ""})`);
      if (data.txid) addLine("Transaction", String(data.txid).slice(0, 20) + "…");
      resultBox.style.display = "block";

      if (data.purchase && Array.isArray(data.purchase.products) && data.purchase.products.length) {
        const lines = data.purchase.products.map((p) => {
          if (typeof p === "string") return p;
          return p.key || p.proxy || p.connection || JSON.stringify(p);
        });
        keysEl.textContent = "Your proxies / activation keys:\n" + lines.join("\n");
        keysEl.style.display = "block";
        setMessage("Delivered. Save your keys above, they are shown only together with this order ID.", "ok");
      } else if (data.status === "paid") {
        setMessage("Payment confirmed. Your keys are being prepared, message us on Telegram with this order ID if it takes a while.", "ok");
      } else if (data.status === "pending_payment") {
        setMessage(data.message || "Waiting for payment. Pay the exact amount from your invoice, then paste the transaction ID there to verify.", "info");
      } else if (data.status === "fulfilled") {
        setMessage("Delivered. If the keys box is empty, message us on Telegram with this order ID.", "ok");
      } else {
        setMessage(data.message || "Status updated below.", "info");
      }
      if (data.fulfillmentError && data.status === "paid") {
        setMessage("Payment confirmed, delivery hit a supplier issue. Message us on Telegram with this order ID and we will complete it manually.", "err");
      }
    } catch (err) {
      setMessage("Could not reach the status service. Try again in a minute, or message us on Telegram with your order ID.", "err");
    } finally {
      btn.disabled = false;
      btn.textContent = original;
    }
  });
});