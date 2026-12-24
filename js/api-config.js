/* ============================================================
   ProxyLume API base configuration
   Empty string means the backend runs on the same origin
   (local development and the single-server Render deploy).
   When the frontend is hosted separately (for example on
   Vercel) and the backend on Render, set this ONE line to
   the backend URL, for example:
     window.PP_API_BASE = "https://proxylum.onrender.com";
   The backend must list this frontend origin in its
   ALLOWED_ORIGINS environment variable.
   ============================================================ */

window.PP_API_BASE = "";
