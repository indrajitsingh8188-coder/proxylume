/* ============================================================
   ProxyLume login / signup forms
   Posts to the backend auth endpoints. Passwords are hashed
   server side with PBKDF2, sessions use HttpOnly cookies.
   ============================================================ */

document.addEventListener("DOMContentLoaded", () => {
  const msgEl = document.getElementById("auth-msg");

  function setMessage(text, kind) {
    if (!msgEl) return;
    msgEl.textContent = text;
    msgEl.className = "crypto-msg " + (kind || "info");
    msgEl.style.display = text ? "block" : "none";
  }

  function nextUrl() {
    try {
      const next = new URLSearchParams(location.search).get("next") || "";
      if (next.startsWith("/") && !next.startsWith("//")) return next;
    } catch (e) {
      // Fall through to the default below.
    }
    return "account.html";
  }

  async function postJson(path, payload) {
    const resp = await fetch(`${window.PP_API_BASE || ""}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || "Something went wrong. Try again.");
    return data;
  }

  const signupForm = document.getElementById("signup-form");
  if (signupForm) {
    signupForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = document.getElementById("signup-name").value.trim();
      const email = document.getElementById("signup-email").value.trim();
      const password = document.getElementById("signup-password").value;
      const confirm = document.getElementById("signup-confirm").value;

      if (password !== confirm) {
        setMessage("Passwords do not match.", "err");
        return;
      }
      if (password.length < 8) {
        setMessage("Password must be at least 8 characters.", "err");
        return;
      }

      const btn = signupForm.querySelector("button[type='submit']");
      const original = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Creating account…";
      setMessage("", "");

      try {
        await postJson("/api/auth/signup", { name, email, password });
        location.href = nextUrl();
      } catch (err) {
        setMessage(err.message, "err");
        btn.disabled = false;
        btn.textContent = original;
      }
    });
  }

  const loginForm = document.getElementById("login-form");
  if (loginForm) {
    loginForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = document.getElementById("login-email").value.trim();
      const password = document.getElementById("login-password").value;

      const btn = loginForm.querySelector("button[type='submit']");
      const original = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Logging in…";
      setMessage("", "");

      try {
        await postJson("/api/auth/login", { email, password });
        location.href = nextUrl();
      } catch (err) {
        setMessage(err.message, "err");
        btn.disabled = false;
        btn.textContent = original;
      }
    });
  }
});