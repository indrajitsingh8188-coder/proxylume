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

window.PP_API_BASE = "https://proxylume.onrender.com";

// Centralized site settings. Change them here only.
window.PP_MARKUP = 1.15; // selling price = wholesale cost x markup
window.PP_TELEGRAM = ""; // support handle without @, e.g. "proxylume_support"
window.PP_SUPPORT_EMAIL = "support@proxylume.com";
