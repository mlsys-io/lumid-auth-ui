import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { Toaster } from "sonner";
import App from "./App";
import "./index.css";
import { reloadOnceForStaleBuild } from "@/lib/lazy-with-reload";

// Router basename — env-driven so the same bundle can ship to lum.id
// (no prefix, default) AND xp.io/go/ (prefix=/go) without duplicating
// route declarations. Set at build time via
// VITE_ROUTER_BASE_PATH=/go (see /proj/infra/compose/lumid_ui_go/).
const ROUTER_BASE = (import.meta.env.VITE_ROUTER_BASE_PATH || "").replace(/\/$/, "");

// Vite's own module-preload failures (same stale-build cause as above) arrive
// as a window event rather than a rejected lazy import.
window.addEventListener("vite:preloadError", (event) => {
  if (reloadOnceForStaleBuild((event as Event & { payload?: unknown }).payload ?? new Error("Failed to fetch dynamically imported module"))) {
    event.preventDefault();
  }
});

// The entry bundle loaded: index.html's release retry stands down (see there).
(window as Window & { __lumidMounted?: boolean }).__lumidMounted = true;
try { sessionStorage.removeItem("lumid:entry-retry"); } catch { /* storage off */ }

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter basename={ROUTER_BASE || undefined}>
      <App />
      {/* Under the 56 px header, not on it: a toast covered the header's Guide button (2026-12-20 pass). */}
      <Toaster richColors position="top-right" offset={{ top: 68, right: 16 }} mobileOffset={{ top: 64 }} />
    </BrowserRouter>
  </StrictMode>
);
