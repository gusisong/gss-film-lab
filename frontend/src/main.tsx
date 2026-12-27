import { Component, ReactNode, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@sarap422/font-d-din/font-face.css";
import "@fontsource/kalam/400.css";
import "@fontsource/kalam/700.css";
import "./tokens/tokens.css";
import "./styles/darkroom.css";
import { App } from "./App";
import { initIosStandaloneViewportFix } from "./utils/iosViewportFix";

interface ErrorBoundaryState {
  error: Error | null;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div
        style={{
          minHeight: "var(--app-vh, 100vh)",
          background: "#12110F",
          color: "#EAE3D2",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "24px",
          fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace',
        }}
      >
        <div
          style={{
            width: "min(320px, 100%)",
            padding: "22px 18px",
            borderRadius: "6px",
            border: "1px solid rgba(194, 166, 121, 0.34)",
            background: "#1A1816",
            display: "flex",
            flexDirection: "column",
            gap: "12px",
            textAlign: "center",
          }}
        >
          <div style={{ fontSize: "12px", letterSpacing: "0.14em", color: "#D98A2B" }}>
            DARKROOM RECOVERY
          </div>
          <div style={{ fontSize: "11px", lineHeight: 1.45, color: "#B4AA9A", wordBreak: "break-word" }}>
            {this.state.error.message || "Unexpected runtime error."}
          </div>
          <button
            type="button"
            className="btn btn-primary mono"
            style={{ width: "100%", minHeight: "40px", justifyContent: "center" }}
            onClick={() => window.location.reload()}
          >
            RELOAD
          </button>
        </div>
      </div>
    );
  }
}

function purgeLegacyOfflineStorage(): void {
  try {
    if (typeof indexedDB !== "undefined") {
      indexedDB.deleteDatabase("filmlab-offline-db");
    }
  } catch {
    // Ignore restricted storage contexts.
  }
  try {
    for (const key of [
      "filmlab_offline_prefs_v1",
      "filmlab_offline_prefs_v2",
      "filmlab_base_pack_meta_v1",
      "filmlab_base_pack_meta_v2",
    ]) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore localStorage restrictions.
  }
  try {
    if (typeof navigator !== "undefined" && typeof navigator.storage?.getDirectory === "function") {
      void navigator.storage
        .getDirectory()
        .then((root) => root.removeEntry("rolls", { recursive: true }))
        .catch(() => {});
    }
  } catch {
    // Ignore OPFS restrictions.
  }
}

initIosStandaloneViewportFix();
purgeLegacyOfflineStorage();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>
);

const splash = document.getElementById("boot-splash");
if (splash) {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  requestAnimationFrame(() => {
    if (reducedMotion) {
      splash.remove();
      return;
    }
    splash.classList.add("is-leaving");
    window.setTimeout(() => splash.remove(), 240);
  });
}
