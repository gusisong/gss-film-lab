import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@sarap422/font-d-din/font-face.css";
import "@fontsource/kalam/400.css";
import "@fontsource/kalam/700.css";
import "./tokens/tokens.css";
import "./styles/darkroom.css";
import { App } from "./App";
import { initIosStandaloneViewportFix } from "./utils/iosViewportFix";

initIosStandaloneViewportFix();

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
