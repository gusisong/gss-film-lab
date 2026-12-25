import { expect, Page, test } from "@playwright/test";

function attachErrorGuards(page: Page) {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });
  return {
    assertZeroErrors: () => {
      expect(pageErrors, `Uncaught page errors: ${pageErrors.join(" | ")}`).toEqual([]);
      expect(consoleErrors, `Console errors: ${consoleErrors.join(" | ")}`).toEqual([]);
    },
  };
}

async function openDryCabinet(page: Page) {
  await page.goto("/");
  const doorLeaf = page.locator(".cabinet-glass-door-leaf");
  await expect(doorLeaf).toBeVisible();
  await doorLeaf.click();
  await expect(page.locator(".cabinet-door-overlay")).toBeHidden({ timeout: 5000 });
  await expect(page.locator(".canister-card").first()).toBeVisible();
}

async function openFirstDevelopedRoll(page: Page) {
  await openDryCabinet(page);
  const kyotoCanister = page.locator(".canister-card", { hasText: /KYOTO/i }).first();
  await expect(kyotoCanister).toBeVisible();
  await kyotoCanister.click();
  await expect(page.locator('[data-testid="sleeve-frame-01A"]')).toBeVisible();
}

async function assertUnifiedDrawerHandle(dialog: ReturnType<Page["getByRole"]>) {
  const handle = dialog.locator(".drawer-handle-bar");
  await expect(handle).toBeVisible();
  const metrics = await handle.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const before = getComputedStyle(el, "::before");
    const hasChildPill = el.querySelector(".drawer-handle-pill") !== null;
    return {
      height: rect.height,
      beforeContent: before.content,
      beforeWidth: parseFloat(before.width),
      beforeHeight: parseFloat(before.height),
      hasChildPill,
    };
  });
  expect(metrics.height).toBeCloseTo(20, 0);
  const pillVisible =
    metrics.hasChildPill ||
    (metrics.beforeContent !== "none" && metrics.beforeWidth >= 30 && metrics.beforeHeight >= 3);
  expect(pillVisible).toBe(true);
}

test.describe("UI/UX Gesture & Visual Language Regression Suite", () => {
  test("Unified drawer headers, handle pills & zero blur on drawer backdrops", async ({ page }) => {
    const errors = attachErrorGuards(page);
    await openDryCabinet(page);

    // Dry Cabinet canisters must not use per-card CSS blur filters
    const canisterBlurs = await page.evaluate(() => {
      const selectors = [
        ".canister-cast-shadow",
        ".canister-contact-ao",
        ".canister-deck-reflection",
      ];
      return selectors.map((sel) => {
        const el = document.querySelector(sel);
        return el ? getComputedStyle(el).filter : "missing";
      });
    });
    for (const f of canisterBlurs) {
      expect(f).not.toContain("blur(");
    }

    // 1. ModalStatusDrawer: unified header, no redundant h1, zero backdrop-filter blur
    await page.getByRole("button", { name: /Modal Channel/i }).click();
    const statusDialog = page.getByRole("dialog", { name: "Modal Channel and Ledger" });
    await expect(statusDialog).toBeVisible();
    await assertUnifiedDrawerHandle(statusDialog);
    await expect(statusDialog.locator(".drawer-head-bar")).toBeVisible();
    await expect(statusDialog.locator("h1")).toHaveCount(0);
    await expect(statusDialog.locator(".drawer-head-bar").getByText(/Modal 账单/)).toBeVisible();
    const statusBackdropFilter = await statusDialog.evaluate((el) =>
      getComputedStyle(el).backdropFilter
    );
    expect(statusBackdropFilter === "none" || statusBackdropFilter === "").toBe(true);
    await page.keyboard.press("Escape");
    await expect(statusDialog).toBeHidden();

    // 2. Archive Yearbook drawer in Shadowbox
    await page.getByRole("button", { name: "Switch to Collector Shadowbox" }).click();
    await page.getByRole("button", { name: /Archive Plaque/i }).click();
    const yearbook = page.getByRole("dialog", { name: "Archive Yearbook" });
    await expect(yearbook).toBeVisible();
    await assertUnifiedDrawerHandle(yearbook);
    await expect(yearbook.locator(".drawer-head-bar")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(yearbook).toBeHidden();

    // 3. FilmStockDrawer & PrinterNoteDrawer inside roll workspace
    await page.getByRole("button", { name: "Switch to Dry Cabinet" }).click();
    await page.locator(".canister-card", { hasText: /KYOTO/i }).first().click();
    await expect(page.locator('[data-testid="sleeve-frame-01A"]')).toBeVisible();

    await page.getByRole("button", { name: "Change Film Stock Recipe" }).click();
    const stockDrawer = page.getByRole("dialog", { name: "RE-ROLL" });
    await expect(stockDrawer).toBeVisible();
    await assertUnifiedDrawerHandle(stockDrawer);
    await expect(stockDrawer.locator(".drawer-head-bar")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(stockDrawer).toBeHidden();

    await page.getByRole("button", { name: /PRINTER'S NOTE/i }).click();
    const noteDialog = page.getByRole("dialog", { name: "Printer's Note" });
    await expect(noteDialog).toBeVisible();
    await assertUnifiedDrawerHandle(noteDialog);
    await expect(noteDialog.locator(".drawer-head-bar")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(noteDialog).toBeHidden();

    errors.assertZeroErrors();
  });

  test("PrintLightboxModal double-tap zoom survives cleanMode toggle and closes cleanly", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await openFirstDevelopedRoll(page);

    await page.getByRole("tab", { name: "24M Print Box" }).click();
    await page.locator(".drying-print-card").first().click();

    const lightbox = page.locator(".print-lb-backdrop");
    await expect(lightbox).toBeVisible();

    const viewport = lightbox.locator(".print-lb-viewport");
    const sheet = lightbox.locator(".print-lb-sheet");
    const box = await viewport.boundingBox();
    expect(box).not.toBeNull();
    const cx = box!.x + box!.width / 2;
    const cy = box!.y + box!.height / 2;

    const getSheetWidth = async () =>
      sheet.evaluate((el) => el.getBoundingClientRect().width);

    const baseWidth = await getSheetWidth();
    expect(baseWidth).toBeGreaterThan(100);

    // Double-tap to zoom in (use 2.6x Retina resample)
    await page.mouse.click(cx, cy);
    await page.waitForTimeout(60);
    await page.mouse.click(cx, cy);
    await page.waitForTimeout(350);

    const zoomedWidth = await getSheetWidth();
    expect(zoomedWidth / baseWidth).toBeGreaterThan(1.8);
    await expect(lightbox.locator(".print-lb-meta")).toContainText("2.6×");

    // Wait past double-tap window, then single-tap to toggle cleanMode
    await page.waitForTimeout(360);
    await page.mouse.click(cx, cy);
    await page.waitForTimeout(300);

    await expect(lightbox).toHaveClass(/is-clean/);
    const widthAfterCleanToggle = await getSheetWidth();
    expect(widthAfterCleanToggle / baseWidth).toBeGreaterThan(1.8);
    await expect(lightbox.locator(".print-lb-meta")).toContainText("2.6×");

    // Single-tap again to reveal chrome, then close while zoomed
    await page.waitForTimeout(320);
    await page.mouse.click(cx, cy);
    await page.waitForTimeout(280);
    await expect(lightbox).not.toHaveClass(/is-clean/);

    await page.getByRole("button", { name: "Back to Drying Line" }).click();
    await expect(lightbox).toBeHidden({ timeout: 3000 });
    errors.assertZeroErrors();
  });

  test("RollWorkspace overflow menu dismisses on outside click and Contact Sheet preview is zoom-ready", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await openFirstDevelopedRoll(page);

    const moreBtn = page.getByRole("button", { name: "Roll Danger Actions" });
    await moreBtn.click();
    const menu = page.locator(".overflow-menu");
    await expect(menu).toBeVisible();

    // Outside click dismisses overflow menu cleanly
    await page.mouse.click(20, 120);
    await expect(menu).toBeHidden();

    // Open Contact Sheet Export and verify zoom-ready preview frame
    await page.getByRole("button", { name: "Export Contact Sheet" }).click();
    const sheetDialog = page.getByRole("dialog", { name: "PrintFile 35-6B Contact Sheet Export" });
    await expect(sheetDialog).toBeVisible();
    await expect(sheetDialog.locator(".contact-sheet-preview-img")).toBeVisible({ timeout: 10000 });

    const touchAction = await sheetDialog
      .locator(".contact-sheet-preview-frame")
      .evaluate((el) => getComputedStyle(el).touchAction);
    expect(touchAction).toBe("none");

    await sheetDialog.getByRole("button", { name: "Close Contact Sheet Export" }).click();
    await expect(sheetDialog).toBeHidden();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(overflow).toBe(true);
    errors.assertZeroErrors();
  });

  test("PrintLightboxModal locks frame geometry (no tiny white box) and Loupe virtualizes distant strips", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);

    // Delay any real HTTP print requests if present
    await page.route("**/print*", async (route) => {
      await new Promise((r) => setTimeout(r, 800));
      await route.continue();
    });

    await openFirstDevelopedRoll(page);

    // 1. Loupe virtualization: non-nearby strips (|sIdx - 0| > 1) must not mount eager <img> tags
    await page.locator('[data-testid="sleeve-frame-01A"]').click();
    const stripModal = page.locator(".strip-modal-backdrop");
    await expect(stripModal).toBeVisible();

    const stripStats = await stripModal.evaluate((modal) => {
      const tablePages = Array.from(modal.querySelectorAll<HTMLElement>(".l2-strip-page"));
      const magPages = Array.from(modal.querySelectorAll<HTMLElement>(".l2-mag-strip-page"));
      const distantTableImgs = tablePages
        .slice(2)
        .reduce((acc, el) => acc + el.querySelectorAll("img").length, 0);
      const distantMagImgs = magPages
        .slice(2)
        .reduce((acc, el) => acc + el.querySelectorAll("img").length, 0);
      return {
        totalTablePages: tablePages.length,
        distantTableImgs,
        distantMagImgs,
      };
    });
    expect(stripStats.distantTableImgs).toBe(0);
    expect(stripStats.distantMagImgs).toBe(0);

    await page.getByRole("button", { name: "Close Strip View" }).click();
    await expect(stripModal).toBeHidden();

    // 2. PrintLightboxModal geometry lock on initial open and right after ArrowRight
    await page.getByRole("tab", { name: "24M Print Box" }).click();
    await page.locator(".drying-print-card").first().click();

    const lightbox = page.locator(".print-lb-backdrop");
    const sheet = lightbox.locator(".print-lb-sheet");
    const photoFrame = lightbox.locator(".print-lb-photo-frame");
    await expect(lightbox).toBeVisible();

    // Neighbor peek slide must be pre-mounted for zero-flash continuous carousel swipe
    await expect(lightbox.locator(".print-lb-sheet-peek")).toHaveCount(1);

    const initialSheetBox = await sheet.boundingBox();
    const initialFrameBox = await photoFrame.boundingBox();
    expect(initialSheetBox).not.toBeNull();
    expect(initialFrameBox).not.toBeNull();
    expect(initialSheetBox!.width).toBeGreaterThanOrEqual(220);
    expect(initialSheetBox!.height).toBeGreaterThanOrEqual(150);
    expect(initialFrameBox!.width).toBeGreaterThanOrEqual(180);

    // Navigate to next print after L2 loads and assert demoted peek slide keeps visible L0/L1 underlay
    const assertPeekSlidesHaveVisibleImg = async () => {
      const peekImgs = await lightbox.evaluate((lb) => {
        const peeks = Array.from(lb.querySelectorAll<HTMLElement>(".print-lb-sheet-peek"));
        return peeks.map((peek) => {
          const imgs = Array.from(peek.querySelectorAll<HTMLImageElement>("img"));
          return imgs.some(
            (img) => img.naturalWidth > 0 && parseFloat(getComputedStyle(img).opacity) >= 0.9
          );
        });
      });
      expect(peekImgs.length).toBeGreaterThanOrEqual(1);
      for (const ok of peekImgs) {
        expect(ok).toBe(true);
      }
    };

    await page.waitForTimeout(350);
    await assertPeekSlidesHaveVisibleImg();

    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(350);
    const nextSheetBox = await sheet.boundingBox();
    expect(nextSheetBox).not.toBeNull();
    expect(nextSheetBox!.width).toBeGreaterThanOrEqual(220);
    expect(nextSheetBox!.height).toBeGreaterThanOrEqual(150);
    await assertPeekSlidesHaveVisibleImg();

    await page.keyboard.press("ArrowLeft");
    await page.waitForTimeout(350);
    await assertPeekSlidesHaveVisibleImg();

    await page.getByRole("button", { name: "Back to Drying Line" }).click();
    await expect(lightbox).toBeHidden({ timeout: 3000 });
    errors.assertZeroErrors();
  });
});
