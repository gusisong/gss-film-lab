/** Blur currently focused element to dismiss iOS keyboard & ^ v ✓ accessory bar before opening drawers. */
export function blurActiveElement(): void {
  if (typeof document === "undefined") return;
  (document.activeElement as HTMLElement | null)?.blur();
}
