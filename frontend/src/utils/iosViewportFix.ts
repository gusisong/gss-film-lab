/**
 * Guards against the iOS 18/26 Standalone PWA viewport truncation bug where
 * `viewport-fit=cover` + `black-translucent` causes `100dvh` and `fixed; bottom: 0`
 * to stop `safe-area-inset-top` (~59-62pt) short of the physical bottom edge.
 */

export interface IosViewportInput {
  isIosStandalone: boolean;
  screenW: number;
  screenH: number;
  isLandscape: boolean;
  innerHeight: number;
  hasFocusedTextInput: boolean;
}

export function computeIosStandaloneAppHeight(input: IosViewportInput): number | null {
  if (!input.isIosStandalone || input.hasFocusedTextInput) {
    return null;
  }
  const physicalH = input.isLandscape
    ? Math.min(input.screenW, input.screenH)
    : Math.max(input.screenW, input.screenH);
  const diff = physicalH - input.innerHeight;
  // WebKit chin bug leaves 10..100pt short; software keyboard shrinks ~250-400pt.
  if (diff > 10 && diff <= 100) {
    return Math.round(physicalH);
  }
  return null;
}

function detectIosStandalone(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  if (nav.standalone === true) return true;
  const isStandaloneDisplay =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches;
  if (!isStandaloneDisplay) return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

function isTextInputFocused(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

export function initIosStandaloneViewportFix(): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return () => {};
  }
  const isIosStandalone = detectIosStandalone();
  if (!isIosStandalone) {
    return () => {};
  }

  let settleTimer: number | null = null;
  const apply = () => {
    const isLandscape =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(orientation: landscape)").matches
        : window.innerWidth > window.innerHeight;
    const overridePx = computeIosStandaloneAppHeight({
      isIosStandalone,
      screenW: window.screen.width,
      screenH: window.screen.height,
      isLandscape,
      innerHeight: window.innerHeight,
      hasFocusedTextInput: isTextInputFocused(),
    });
    if (overridePx !== null) {
      document.documentElement.style.setProperty("--app-vh", `${overridePx}px`);
    } else {
      document.documentElement.style.removeProperty("--app-vh");
    }
  };

  const scheduleApply = () => {
    apply();
    if (settleTimer !== null) window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(() => {
      settleTimer = null;
      apply();
    }, 120);
  };

  apply();
  requestAnimationFrame(apply);
  settleTimer = window.setTimeout(() => {
    settleTimer = null;
    apply();
  }, 120);

  const onVisibility = () => {
    if (document.visibilityState === "visible") scheduleApply();
  };

  window.addEventListener("resize", scheduleApply, { passive: true });
  window.addEventListener("orientationchange", scheduleApply, { passive: true });
  window.addEventListener("pageshow", scheduleApply, { passive: true });
  document.addEventListener("visibilitychange", onVisibility, { passive: true });
  document.addEventListener("focusout", scheduleApply, { passive: true });

  return () => {
    if (settleTimer !== null) window.clearTimeout(settleTimer);
    window.removeEventListener("resize", scheduleApply);
    window.removeEventListener("orientationchange", scheduleApply);
    window.removeEventListener("pageshow", scheduleApply);
    document.removeEventListener("visibilitychange", onVisibility);
    document.removeEventListener("focusout", scheduleApply);
  };
}
