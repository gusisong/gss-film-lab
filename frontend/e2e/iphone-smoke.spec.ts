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

test.describe("iPhone 390x844 Darkroom Workflow Smoke Suite", () => {
  test("Dry Cabinet, Shadowbox & Archive Yearbook (EMULSIONS / OPTICS)", async ({ page }) => {
    const errors = attachErrorGuards(page);
    await openDryCabinet(page);

    const overflowShelf = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(overflowShelf).toBe(true);

    // Switch to Collector Shadowbox
    await page.getByRole("button", { name: "Switch to Collector Shadowbox" }).click();
    await expect(page.getByRole("region", { name: "Collector Shadowbox" })).toBeVisible();

    // Open Archive Yearbook drawer via bottom plaque
    await page.getByRole("button", { name: /Archive Plaque/i }).click();
    const yearbook = page.getByRole("dialog", { name: "Archive Yearbook" });
    await expect(yearbook).toBeVisible();
    await expect(yearbook.locator(".breakdown-row").first()).toBeVisible();
    await expect(yearbook.locator(".breakdown-keeper-tag").first()).toBeVisible();

    // Switch to OPTICS tab and verify Leica aperture histogram
    await yearbook.getByRole("button", { name: "OPTICS" }).click();
    const firstOpticsCard = yearbook.locator(".optics-card").first();
    await expect(firstOpticsCard).toBeVisible();
    await expect(firstOpticsCard.locator(".optics-hist-col")).toHaveCount(6);
    await expect(firstOpticsCard.locator(".optics-stock-chip").first()).toBeVisible();

    const overflowOptics = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(overflowOptics).toBe(true);

    // Close drawer via backdrop edge
    await page.mouse.click(10, 10);
    await expect(yearbook).toBeHidden();
    errors.assertZeroErrors();
  });

  test("PrintFile 35-6B Workspace, Roll Rename & Level 2 Optical Loupe", async ({ page }) => {
    const errors = attachErrorGuards(page);
    await openFirstDevelopedRoll(page);

    const renameBtn = page.getByRole("button", { name: "Rename Roll" });
    await expect(renameBtn).toBeVisible();
    await expect(page.getByRole("button", { name: "ADD DNG" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Export Contact Sheet" })).toBeVisible();

    // Rename roll via index card modal
    await renameBtn.click();
    const renameDialog = page.getByRole("dialog", { name: "RENAME ROLL" });
    await expect(renameDialog).toBeVisible();
    const input = renameDialog.locator("input[type='text']");
    await input.fill("KYOTO E2E TEST");
    await renameDialog.getByRole("button", { name: "SAVE" }).click();
    await expect(renameDialog).toBeHidden();
    await expect(renameBtn).toContainText("KYOTO E2E TEST");

    // Open Level 2 Loupe from 01A cell and verify full-viewport framing
    await page.locator('[data-testid="sleeve-frame-01A"]').click();
    const stripModal = page.locator(".strip-modal-backdrop");
    await expect(stripModal).toBeVisible();
    const stripBox = await stripModal.boundingBox();
    expect(stripBox).not.toBeNull();
    expect(stripBox!.width).toBeGreaterThanOrEqual(389);
    expect(stripBox!.height).toBeGreaterThanOrEqual(840);

    await page.getByRole("button", { name: "Close Strip View" }).click();
    await expect(stripModal).toBeHidden();
    errors.assertZeroErrors();
  });

  test("24MP Drying Room & Portal PrintLightboxModal Geometry", async ({ page }) => {
    const errors = attachErrorGuards(page);
    await openFirstDevelopedRoll(page);

    await page.getByRole("tab", { name: "24M Print Box" }).click();
    const firstCard = page.locator(".drying-print-card").first();
    await expect(firstCard).toBeVisible();

    await firstCard.click();
    const lightbox = page.locator(".print-lb-backdrop");
    await expect(lightbox).toBeVisible();

    const metrics = await lightbox.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return {
        isBodyDirectChild: el.parentElement === document.body,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      };
    });
    expect(metrics.isBodyDirectChild).toBe(true);
    expect(Math.abs(metrics.top)).toBeLessThanOrEqual(1);
    expect(metrics.width).toBeGreaterThanOrEqual(389);
    expect(metrics.height).toBeGreaterThanOrEqual(840);

    const backBtn = page.getByRole("button", { name: "Back to Drying Line" });
    await expect(backBtn).toBeVisible();
    await backBtn.click();
    await expect(lightbox).toBeHidden();
    errors.assertZeroErrors();
  });

  test("AI Printer's Note Card Centering, Print Log Fold & Test Strip Modal", async ({ page }) => {
    const errors = attachErrorGuards(page);
    await openFirstDevelopedRoll(page);

    await page.getByRole("button", { name: /PRINTER'S NOTE/i }).click();
    const noteDialog = page.getByRole("dialog", { name: "Printer's Note" });
    await expect(noteDialog).toBeVisible();

    const activeCard = noteDialog.locator(".printer-deck-card.is-active");
    await expect(activeCard).toBeVisible({ timeout: 10000 });

    // Wait briefly for initial synchronous centering & layout settle
    const cardGeometry = await noteDialog.evaluate((dialog) => {
      const body = dialog.querySelector<HTMLElement>(".printer-note-body");
      const card = dialog.querySelector<HTMLElement>(".printer-deck-card.is-active");
      const foot = card?.querySelector<HTMLElement>(".printer-note-card-foot");
      const stripBtn = dialog.querySelector<HTMLElement>(".printer-note-strip-btn");
      const devBtn = dialog.querySelector<HTMLElement>(".printer-note-dev-btn");
      const bRect = body?.getBoundingClientRect();
      const cRect = card?.getBoundingClientRect();
      const fRect = foot?.getBoundingClientRect();
      const sRect = stripBtn?.getBoundingClientRect();
      const dRect = devBtn?.getBoundingClientRect();
      return {
        viewportMidX: window.innerWidth / 2,
        cardCenterX: cRect ? cRect.left + cRect.width / 2 : null,
        cardH: cRect?.height ?? 0,
        bodyScrollH: body?.scrollHeight ?? 0,
        bodyClientH: body?.clientHeight ?? 0,
        bodyBottom: bRect?.bottom ?? 0,
        cardFootBottom: fRect?.bottom ?? 0,
        stripW: sRect?.width ?? 0,
        stripH: sRect?.height ?? 0,
        devW: dRect?.width ?? 0,
        devH: dRect?.height ?? 0,
      };
    });
    expect(cardGeometry.cardCenterX).not.toBeNull();
    expect(Math.abs(cardGeometry.cardCenterX! - cardGeometry.viewportMidX)).toBeLessThanOrEqual(24);
    expect(cardGeometry.bodyScrollH).toBeLessThanOrEqual(cardGeometry.bodyClientH + 1);
    expect(cardGeometry.cardFootBottom).toBeLessThanOrEqual(cardGeometry.bodyBottom + 1);
    expect(cardGeometry.cardH).toBeGreaterThanOrEqual(cardGeometry.bodyClientH * 0.65);
    expect(Math.abs(cardGeometry.stripW - cardGeometry.devW)).toBeLessThanOrEqual(2);
    expect(Math.abs(cardGeometry.stripH - cardGeometry.devH)).toBeLessThanOrEqual(2);

    // Unfold Darkroom Print Log and fold back with etched icon button
    const openLogBtn = noteDialog.getByRole("button", { name: "Open Darkroom Print Log" });
    await expect(openLogBtn).toBeVisible();
    await openLogBtn.click();
    await expect(noteDialog.locator(".printer-journal-paper")).toBeVisible();
    const foldBtn = noteDialog.getByRole("button", { name: "Fold archival letter" });
    await expect(foldBtn).toBeVisible();
    await foldBtn.click();
    await expect(activeCard).toBeVisible();

    // Open 3-Stock Test Strip comparator
    await noteDialog.locator(".printer-note-strip-btn").click();
    const testStripDialog = page.getByRole("dialog", { name: "3-Stock Darkroom Test Strip" });
    await expect(testStripDialog).toBeVisible();
    await testStripDialog.getByRole("button", { name: "Close Test Strip" }).click();
    await expect(testStripDialog).toBeHidden();
    errors.assertZeroErrors();
  });

  test("PrintFile 35-6B Contact Sheet Export & Immich Cover Sync Toast", async ({ page }) => {
    const errors = attachErrorGuards(page);
    await openFirstDevelopedRoll(page);

    await page.getByRole("button", { name: "Export Contact Sheet" }).click();
    const sheetDialog = page.getByRole("dialog", { name: "PrintFile 35-6B Contact Sheet Export" });
    await expect(sheetDialog).toBeVisible();
    await expect(sheetDialog.locator(".contact-sheet-preview-img")).toBeVisible({ timeout: 10000 });

    await sheetDialog.getByRole("tab", { name: "CLEAN" }).click();
    await expect(sheetDialog.locator(".contact-sheet-preview-img")).toBeVisible({ timeout: 10000 });

    const immichBtn = sheetDialog.getByRole("button", { name: "IMMICH" });
    await expect(immichBtn).toBeEnabled();
    await immichBtn.click();
    await expect(sheetDialog.getByText("SYNCED COVER TO IMMICH")).toBeVisible({ timeout: 10000 });

    await sheetDialog.getByRole("button", { name: "Close Contact Sheet Export" }).click();
    await expect(sheetDialog).toBeHidden();
    errors.assertZeroErrors();
  });

  test("Single-tap Back to Dry Cabinet stays exited during active dev polling", async ({ page }) => {
    const errors = attachErrorGuards(page);
    await openFirstDevelopedRoll(page);

    // Open Printer's Note and trigger RE-ROLL (starts in-flight contact polling in Demo mode)
    await page.getByRole("button", { name: /PRINTER'S NOTE/i }).click();
    const noteDialog = page.getByRole("dialog", { name: "Printer's Note" });
    await expect(noteDialog).toBeVisible();
    await expect(noteDialog.locator(".printer-deck-card.is-active")).toBeVisible({ timeout: 10000 });
    await noteDialog.getByRole("tab", { name: "CHARACTER" }).click();
    const devBtn = noteDialog.locator(".printer-note-dev-btn");
    await expect(devBtn).toBeEnabled();
    await devBtn.click();
    await expect(noteDialog).toBeHidden({ timeout: 10000 });

    // Single tap on top-left Back must exit cleanly and NOT bounce back after polling ticks
    await page.getByRole("button", { name: "Back to Dry Cabinet" }).click();
    await expect(page.locator(".canister-card").first()).toBeVisible();
    await page.waitForTimeout(2200);
    await expect(page.locator(".roll-workspace")).toHaveCount(0);
    await expect(page.locator(".canister-card").first()).toBeVisible();
    errors.assertZeroErrors();
  });

  test("Modal Status Drawer iOS Push Preferences Persist Across Reload", async ({ page }) => {
    const errors = attachErrorGuards(page);
    await openDryCabinet(page);

    await page.getByRole("button", { name: /Modal Channel/i }).click();
    const statusDialog = page.getByRole("dialog", { name: "Modal Channel and Ledger" });
    await expect(statusDialog).toBeVisible();
    await expect(statusDialog.getByText("iOS 后台推送通知")).toBeVisible();

    const singlePrintSwitch = statusDialog.getByRole("switch", { name: "SINGLE 24M" });
    await expect(singlePrintSwitch).toHaveAttribute("aria-checked", "true");
    await singlePrintSwitch.click();
    await expect(singlePrintSwitch).toHaveAttribute("aria-checked", "false");

    const overflowStatus = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(overflowStatus).toBe(true);

    // Reload PWA and verify persisted preference remains off
    await openDryCabinet(page);
    await page.getByRole("button", { name: /Modal Channel/i }).click();
    const statusDialogAfter = page.getByRole("dialog", { name: "Modal Channel and Ledger" });
    await expect(
      statusDialogAfter.getByRole("switch", { name: "SINGLE 24M" })
    ).toHaveAttribute("aria-checked", "false");
    errors.assertZeroErrors();
  });

  test("Push deep link resumes from SW cache handoff and dismisses blocking overlays", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await openDryCabinet(page);

    // 1. Simulate iOS wakeup where postMessage was dropped: only Cache Storage holds intent.
    await page.evaluate(async () => {
      const cache = await caches.open("filmlab-nav-v1");
      await cache.put(
        "/__pending_nav__",
        new Response(
          JSON.stringify({ id: "nav-status-1", url: "/?drawer=status", ts: Date.now() }),
          { headers: { "Content-Type": "application/json" } }
        )
      );
      window.dispatchEvent(new Event("focus"));
    });

    const statusDialog = page.getByRole("dialog", { name: "Modal Channel and Ledger" });
    await expect(statusDialog).toBeVisible({ timeout: 5000 });

    const remainingAfterConsume = await page.evaluate(async () => {
      const cache = await caches.open("filmlab-nav-v1");
      return Boolean(await cache.match("/__pending_nav__"));
    });
    expect(remainingAfterConsume).toBe(false);

    // Close status drawer and open Kyoto roll with a blocking Printer's Note overlay.
    await page.keyboard.press("Escape");
    await expect(statusDialog).toBeHidden();

    const kyotoCanister = page.locator(".canister-card", { hasText: /KYOTO/i }).first();
    await kyotoCanister.click();
    await expect(page.locator('[data-testid="sleeve-frame-01A"]')).toBeVisible();

    await page.getByRole("button", { name: /PRINTER'S NOTE/i }).click();
    const noteDialog = page.getByRole("dialog", { name: "Printer's Note" });
    await expect(noteDialog).toBeVisible();

    // 2. Deep link to Print Box must dismiss Printer's Note and switch to prints tab.
    await page.evaluate(async () => {
      const cache = await caches.open("filmlab-nav-v1");
      await cache.put(
        "/__pending_nav__",
        new Response(
          JSON.stringify({
            id: "nav-prints-2",
            url: "/?roll=roll-kyoto-01&tab=prints",
            ts: Date.now(),
          }),
          { headers: { "Content-Type": "application/json" } }
        )
      );
      window.dispatchEvent(new Event("focus"));
    });

    await expect(noteDialog).toBeHidden({ timeout: 5000 });
    await expect(page.getByRole("tab", { name: "24M Print Box" })).toHaveAttribute(
      "aria-selected",
      "true"
    );

    // 3. Replaying same navId must be deduplicated cleanly (stay on Print Box).
    await page.evaluate(async () => {
      const cache = await caches.open("filmlab-nav-v1");
      await cache.put(
        "/__pending_nav__",
        new Response(
          JSON.stringify({
            id: "nav-prints-2",
            url: "/?roll=roll-kyoto-01&drawer=note",
            ts: Date.now(),
          }),
          { headers: { "Content-Type": "application/json" } }
        )
      );
      window.dispatchEvent(new Event("focus"));
    });
    await page.waitForTimeout(300);
    await expect(noteDialog).toBeHidden();
    await expect(page.getByRole("tab", { name: "24M Print Box" })).toHaveAttribute(
      "aria-selected",
      "true"
    );

    errors.assertZeroErrors();
  });

  test("Darkroom pilot lamps light up for unread completions and clear on view", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await openDryCabinet(page);

    // First load must seed baseline with zero false-positive green lamps.
    await expect(page.locator('[data-testid="canister-lamp-roll-kyoto-01"]')).toHaveCount(0);

    // Simulate a newly finished 24MP print completed while the user was away.
    await page.evaluate(() => {
      const raw = window.localStorage.getItem("filmlab:seen_tasks_v1");
      const parsed = raw ? JSON.parse(raw) : {};
      const kyoto = parsed["roll-kyoto-01"] || {
        contactReadyCount: 0,
        printReadyCount: 0,
        seenJobIds: [],
      };
      kyoto.printReadyCount = Math.max(0, (kyoto.printReadyCount || 0) - 1);
      parsed["roll-kyoto-01"] = kyoto;
      window.localStorage.setItem("filmlab:seen_tasks_v1", JSON.stringify(parsed));
    });

    await openDryCabinet(page);
    const canisterLamp = page.locator('[data-testid="canister-lamp-roll-kyoto-01"]');
    await expect(canisterLamp).toBeVisible();
    await expect(canisterLamp).toHaveClass(/is-ready/);

    // Enter Kyoto roll -> 24M Print Box tab carries jade-green ready lamp.
    await page.locator(".canister-card", { hasText: /KYOTO/i }).first().click();
    await expect(page.locator('[data-testid="sleeve-frame-01A"]')).toBeVisible();
    const printTabLamp = page.locator('[data-testid="print-tab-lamp"]');
    await expect(printTabLamp).toBeVisible();
    await expect(printTabLamp).toHaveClass(/is-ready/);

    // Viewing 24M Print Box clears the lamp both inside the roll and back in Dry Cabinet.
    await page.getByRole("tab", { name: "24M Print Box" }).click();
    await expect(printTabLamp).toHaveCount(0);
    await page.getByRole("button", { name: "Back to Dry Cabinet" }).click();
    await expect(page.locator(".canister-card").first()).toBeVisible();
    await expect(page.locator('[data-testid="canister-lamp-roll-kyoto-01"]')).toHaveCount(0);

    // Status drawer timer bell preview button works cleanly with zero errors.
    await page.getByRole("button", { name: /Modal Channel/i }).click();
    const statusDialog = page.getByRole("dialog", { name: "Modal Channel and Ledger" });
    await expect(statusDialog).toBeVisible();
    const previewBtn = statusDialog.getByRole("button", { name: "试听" });
    await expect(previewBtn).toBeVisible();
    await previewBtn.click();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(overflow).toBe(true);
    errors.assertZeroErrors();
  });
});
