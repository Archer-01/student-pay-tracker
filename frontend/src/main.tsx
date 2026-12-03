import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "./index.css";
import "./i18n";
import App from "./App.tsx";
import { ThemeProvider } from "./lib/theme.tsx";
import { AuthProvider } from "./lib/auth.tsx";
import { watchForNewVersion } from "./lib/appUpdate.ts";
import { writesPending } from "./api/client.ts";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  </StrictMode>,
);

// Offline support (sw/service-worker.js, built into dist/sw.js). Production only: in `vite dev` a
// worker would serve stale files over the live ones, and tests run without one.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js")
      .then((registration) =>
        // A deploy reaches the installed app at its next return to the front (decision 0025).
        watchForNewVersion({
          container: navigator.serviceWorker,
          registration,
          doc: document,
          path: () => window.location.pathname,
          online: () => navigator.onLine,
          writing: writesPending,
          reload: () => window.location.reload(),
        }),
      )
      .catch(() => {
        // Offline support is a bonus; the app works the same without it.
      });
  });
}
