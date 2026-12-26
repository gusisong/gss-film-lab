/**
 * Browser/iOS Standalone PWA Web Push lifecycle helpers.
 * Safe no-op in Demo Mode or unsupported environments (never emits noisy console errors).
 */

export function isStandalonePwa(): boolean {
  if (typeof window === "undefined") return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.("(display-mode: standalone)")?.matches === true ||
    nav.standalone === true
  );
}

export function isIosDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  return navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
}

export function isWebPushSupported(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  return (
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

export function getNotificationPermission(): NotificationPermission | "unsupported" {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  return Notification.permission;
}

export function detectDeviceLabel(): string {
  const standalone = isStandalonePwa();
  if (typeof navigator === "undefined") return standalone ? "PWA" : "Web";
  const ua = navigator.userAgent || "";
  if (/iPhone/i.test(ua)) return standalone ? "iPhone · PWA" : "iPhone · Safari";
  if (/iPad/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
    return standalone ? "iPad · PWA" : "iPad · Safari";
  }
  if (/Mac/i.test(ua)) return standalone ? "Mac · PWA" : "Mac · Web";
  return standalone ? "Device · PWA" : "Desktop · Web";
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function ensurePushServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!isWebPushSupported()) return null;
  try {
    const reg = await navigator.serviceWorker.register("/sw.js", {
      scope: "/",
      updateViaCache: "none",
    });
    void reg.update().catch(() => {});
    return reg;
  } catch {
    return null;
  }
}

export async function getCurrentPushSubscription(): Promise<PushSubscription | null> {
  if (!isWebPushSupported()) return null;
  try {
    const reg =
      (await navigator.serviceWorker.getRegistration("/")) ??
      (await ensurePushServiceWorker());
    if (!reg) return null;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function subscribeDevicePush(vapidPublicKey: string): Promise<PushSubscription> {
  if (!isWebPushSupported()) {
    throw new Error("当前浏览器不支持 Web Push 通知。");
  }
  const permission =
    Notification.permission === "granted"
      ? "granted"
      : await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error(
      permission === "denied"
        ? "系统已拒绝通知权限，请在设置中重新开启。"
        : "未授予通知权限。"
    );
  }
  const reg = (await ensurePushServiceWorker()) ?? (await navigator.serviceWorker.ready);
  const existing = await reg.pushManager.getSubscription();
  if (existing) {
    return existing;
  }
  return reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
  });
}

export async function unsubscribeDevicePush(): Promise<string | null> {
  const existing = await getCurrentPushSubscription();
  if (!existing) return null;
  const endpoint = existing.endpoint;
  await existing.unsubscribe().catch(() => {});
  return endpoint;
}

const PENDING_NAV_CACHE = "filmlab-nav-v1";
const PENDING_NAV_KEY = "/__pending_nav__";
const PENDING_NAV_TTL_MS = 60_000;

export interface PendingSwNavigation {
  id: string;
  url: string;
  ts: number;
}

export async function consumePendingSwNavigation(): Promise<PendingSwNavigation | null> {
  if (typeof caches === "undefined") return null;
  try {
    const cache = await caches.open(PENDING_NAV_CACHE);
    const resp = await cache.match(PENDING_NAV_KEY);
    if (!resp) return null;
    await cache.delete(PENDING_NAV_KEY).catch(() => {});
    const parsed = (await resp.json()) as Partial<PendingSwNavigation> | null;
    if (
      !parsed ||
      typeof parsed.id !== "string" ||
      typeof parsed.url !== "string" ||
      typeof parsed.ts !== "number"
    ) {
      return null;
    }
    if (Date.now() - parsed.ts > PENDING_NAV_TTL_MS) {
      return null;
    }
    return { id: parsed.id, url: parsed.url, ts: parsed.ts };
  } catch {
    return null;
  }
}

export async function clearPendingSwNavigation(): Promise<void> {
  if (typeof caches === "undefined") return;
  try {
    const cache = await caches.open(PENDING_NAV_CACHE);
    await cache.delete(PENDING_NAV_KEY);
  } catch {
    // Safe no-op if Cache Storage is unavailable.
  }
}

export interface ParsedDeepLink {
  nonce: number;
  rollId?: string;
  tab?: "contact" | "prints";
  drawer?: "note" | "test-strip" | "status";
  frameId?: string;
  inspect24m?: boolean;
}

export function parseDeepLinkUrl(rawUrl: string): ParsedDeepLink | null {
  try {
    const parsed = new URL(rawUrl, window.location.origin);
    const rollId = parsed.searchParams.get("roll") || undefined;
    const rawTab = parsed.searchParams.get("tab");
    const tab = rawTab === "contact" || rawTab === "prints" ? rawTab : undefined;
    const rawDrawer = parsed.searchParams.get("drawer");
    const drawer =
      rawDrawer === "note" || rawDrawer === "test-strip" || rawDrawer === "status"
        ? rawDrawer
        : undefined;
    const frameId = parsed.searchParams.get("frame") || undefined;
    const inspect24m = parsed.searchParams.get("inspect") === "24m";
    if (!rollId && !drawer) return null;
    return { nonce: Date.now() + Math.random(), rollId, tab, drawer, frameId, inspect24m };
  } catch {
    return null;
  }
}
