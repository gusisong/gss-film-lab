import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./tokens/tokens.css";
import "./styles/darkroom.css";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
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
