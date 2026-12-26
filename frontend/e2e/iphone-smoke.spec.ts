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
  test("Dry Cabinet Z-axis spatial transition, scoped Status LED & Shadowbox Yearbook", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await openDryCabinet(page);

    const overflowShelf = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(overflowShelf).toBe(true);

    // Status LED is visible in Dry Cabinet and dehumidifier plinth is interactive
    await expect(page.locator('[data-testid="topbar-status-lamp"]')).toBeVisible();
    await expect(page.locator('[data-testid="dry-cabinet-plinth"]')).toBeVisible();

    // Switch to Collector Shadowbox via TopBar spatial depth micro-track
    const depthTrack = page.locator('[data-testid="topbar-depth-track"]');
    await expect(depthTrack).toBeVisible();
    await depthTrack.click();

    const spatialStage = page.locator(".home-spatial-stage");
    await expect(spatialStage).toHaveClass(/is-view-shadowbox/);
    // Status LED is completely stripped from Shadowbox
    await expect(page.locator('[data-testid="topbar-status-lamp"]')).toHaveCount(0);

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

    // Close drawer via backdrop edge and return to Dry Cabinet
    await page.mouse.click(10, 10);
    await expect(yearbook).toBeHidden();
    await depthTrack.click();
    await expect(spatialStage).toHaveClass(/is-view-shelf/);
    await expect(page.locator('[data-testid="topbar-status-lamp"]')).toBeVisible();
    errors.assertZeroErrors();
  });

  test("Single-surface PrintFile 35-6B, zero retired controls, zero text badges & Optical Loupe", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await openFirstDevelopedRoll(page);

    // Retired features MUST NOT exist anywhere in the workspace
    await expect(page.getByRole("tab", { name: "24M Print Box" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Export Contact Sheet" })).toHaveCount(0);
    await expect(page.locator('input[type="file"]')).toHaveCount(0);
    await expect(page.locator(".punch-24m")).toHaveCount(0);
    await expect(page.locator(".punch-adj")).toHaveCount(0);

    const renameBtn = page.getByRole("button", { name: "Rename Roll" });
    await expect(renameBtn).toBeVisible();
    await expect(page.getByRole("button", { name: "ADD DNG" })).toBeVisible();

    // Rename roll via index card modal
    await renameBtn.click();
    const renameDialog = page.getByRole("dialog", { name: "RENAME ROLL" });
    await expect(renameDialog).toBeVisible();
    const input = renameDialog.locator("input[type='text']");
    await input.fill("KYOTO E2E TEST");
    await renameDialog.getByRole("button", { name: "SAVE" }).click();
    await expect(renameDialog).toBeHidden();
    await expect(renameBtn).toContainText("KYOTO E2E TEST");

    // Verify subtle AE badge on Kyoto roll and AUTO METER toggle inside RE-ROLL FilmStockDrawer
    await expect(page.locator('[data-testid="roll-ae-badge"]')).toBeVisible();
    await page.getByRole("button", { name: "Change Film Stock Recipe" }).click();
    const stockDrawer = page.getByRole("dialog", { name: "RE-ROLL" });
    await expect(stockDrawer).toBeVisible();
    const aeToggle = stockDrawer.locator('[data-testid="film-drawer-auto-meter"]');
    await expect(aeToggle).toBeVisible();
    await expect(aeToggle).toHaveAttribute("aria-checked", "true");
    await aeToggle.click();
    await expect(aeToggle).toHaveAttribute("aria-checked", "false");
    await aeToggle.click();
    await expect(aeToggle).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
    await expect(stockDrawer).toBeHidden();

    // Verify zero-text bottom-left amber wax dot on pre-adjusted demo frames (02A, 06A)
    const adjDot02 = page.locator('[data-testid="sleeve-adj-02A"]');
    await expect(adjDot02).toBeVisible();
    expect((await adjDot02.innerText()).trim()).toBe("");
    await expect(page.locator('[data-testid="sleeve-adj-06A"]')).toBeVisible();

    // Open Level 2 Loupe from 06A (adjusted +0.7 EV)
    await page.locator('[data-testid="sleeve-frame-06A"]').click();
    const stripModal = page.locator(".strip-modal-backdrop");
    await expect(stripModal).toBeVisible();
    const stripBox = await stripModal.boundingBox();
    expect(stripBox).not.toBeNull();
    expect(stripBox!.width).toBeGreaterThanOrEqual(389);
    expect(stripBox!.height).toBeGreaterThanOrEqual(840);
    const appVhValue = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--app-vh").trim()
    );
    expect(appVhValue).not.toBe("");

    // 12-o'clock optical jewel state attribute is present on the loupe
    await expect(stripModal.locator(".l2-loupe-4x-layer")).toHaveAttribute(
      "data-optical-state",
      /^(empty|latent|active|proofed|printed|dirty|failed)$/
    );

    // 2-line Leica top header (short stock name · frame · YY/MM/DD HH:MM / EXIF), no STRIP or C-41
    const topbarText = (await stripModal.locator(".l2-top-engraving").innerText()).replace(/\s+/g, " ");
    expect(topbarText).toContain("PORTRA 160");
    expect(topbarText).toContain("06A");
    expect(topbarText).toMatch(/\d{2}\/\d{2}\/\d{2}\s\d{2}:\d{2}/);
    expect(topbarText).toContain("f/2.8 · 1/250s · ISO 200");
    expect(topbarText).not.toContain("STRIP 1/");
    expect(topbarText).not.toContain("C-41");

    // Embedded 2-row deck visible directly; status text removed from EV line
    const deck = stripModal.locator(".l2-embedded-deck");
    await expect(deck).toBeVisible();
    await expect(stripModal.locator(".strip-crayon-btn")).toHaveCount(1);
    await expect(stripModal.locator(".strip-crayon-btn")).toContainText("CULL");
    const crayonBox = await stripModal.locator(".strip-crayon-btn").boundingBox();
    expect(crayonBox?.width ?? 0).toBeGreaterThanOrEqual(100);
    await expect(stripModal.locator('[data-testid="loupe-adj-badge"]')).toContainText("+0.7 EV");
    const statusLineText = await stripModal.locator(".strip-external-exif").innerText();
    expect(statusLineText).not.toMatch(/\b(24M|RE-DEV|LATENT|PROOF)\b/);

    // Verify unobstructed loupe fits cleanly above embedded deck and is optically centered vertically
    const loupeLayout = await stripModal.evaluate((modal) => {
      const vp = modal.querySelector<HTMLElement>(".l2-middle-viewport")?.getBoundingClientRect();
      const dk = modal.querySelector<HTMLElement>(".l2-embedded-deck")?.getBoundingClientRect();
      return {
        vpTop: vp?.top ?? 0,
        vpBottom: vp?.bottom ?? 0,
        dkTop: dk?.top ?? 0,
        dkBottom: dk?.bottom ?? 0,
        vh: window.innerHeight,
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
      };
    });
    expect(loupeLayout.overflowX).toBe(false);
    expect(loupeLayout.vpBottom).toBeLessThanOrEqual(loupeLayout.dkTop + 1);
    expect(loupeLayout.dkBottom).toBeLessThanOrEqual(loupeLayout.vh + 1);
    const centerRatio = (loupeLayout.vpTop + loupeLayout.vpBottom) / 2 / loupeLayout.vh;
    expect(centerRatio).toBeGreaterThanOrEqual(0.43);
    expect(centerRatio).toBeLessThanOrEqual(0.51);

    // Persistent A/B press-and-hold directly on the Loupe film frame toggles BEFORE · ORIG pill
    const vpBox = await stripModal.locator(".l2-middle-viewport").boundingBox();
    expect(vpBox).not.toBeNull();
    await page.mouse.move(vpBox!.x + vpBox!.width / 2, vpBox!.y + vpBox!.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(260);
    await expect(stripModal.locator('[data-testid="loupe-before-pill"]')).toBeVisible();
    await page.mouse.up();
    await expect(stripModal.locator('[data-testid="loupe-before-pill"]')).toBeHidden();

    // Open EV Exposure Bracket modal, render 7 stops, assert vertical +1.0..-1.0 strip anchored on BASE 0.0 EV
    await stripModal.getByRole("button", { name: "EV Exposure Bracket" }).click();
    const brkDialog = page.getByRole("dialog", { name: "EV Exposure Bracket" });
    await expect(brkDialog).toBeVisible();
    await expect(brkDialog.getByRole("tab", { name: "STRIP" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    await brkDialog.getByRole("button", { name: /RUN 6-STOP BRACKET/i }).click();
    const verticalTrack = brkDialog.locator('[data-testid="ev-bracket-vertical-track"]');
    const vernierRail = brkDialog.locator('[data-testid="ev-bracket-vernier-rail"]');
    await expect(verticalTrack).toBeVisible({ timeout: 5000 });
    await expect(vernierRail).toBeVisible();

    const stripMetrics = await brkDialog.evaluate((dialog) => {
      const track = dialog.querySelector<HTMLElement>('[data-testid="ev-bracket-vertical-track"]');
      const trackRect = track?.getBoundingClientRect();
      const cards = Array.from(
        dialog.querySelectorAll<HTMLElement>('[data-testid="ev-bracket-vertical-track"] .ev-bracket-strip-card')
      );
      const stops = cards.map((el) => el.getAttribute("data-testid") ?? "");
      const rects = cards.map((el) => el.getBoundingClientRect());
      const baseIdx = stops.indexOf("bracket-stop-0.0");
      const baseRect = baseIdx >= 0 ? rects[baseIdx] : null;
      return {
        stops,
        strictlyDescendingTop: rects.every((r, i) => i === 0 || r.top > rects[i - 1].top),
        minCardWidth: Math.min(...rects.map((r) => r.width)),
        baseIsSelected: baseIdx >= 0 ? cards[baseIdx].classList.contains("is-selected") : false,
        baseCenterOffset:
          baseRect && trackRect
            ? Math.abs(
                baseRect.top + baseRect.height / 2 - (trackRect.top + trackRect.height / 2)
              )
            : 999,
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
      };
    });
    expect(stripMetrics.stops).toEqual([
      "bracket-stop-+1.0",
      "bracket-stop-+0.7",
      "bracket-stop-+0.3",
      "bracket-stop-0.0",
      "bracket-stop--0.3",
      "bracket-stop--0.7",
      "bracket-stop--1.0",
    ]);
    expect(stripMetrics.strictlyDescendingTop).toBe(true);
    expect(stripMetrics.minCardWidth).toBeGreaterThanOrEqual(280);
    expect(stripMetrics.baseIsSelected).toBe(true);
    expect(stripMetrics.baseCenterOffset).toBeLessThanOrEqual(8);
    expect(stripMetrics.overflowX).toBe(false);

    // Jump to -0.3 EV via right-edge vernier rail, wait for smooth scroll settle, then apply
    await brkDialog.locator('[data-testid="vernier-stop--0.3"]').click();
    await page.waitForTimeout(450);
    await expect(brkDialog.locator('[data-testid="bracket-stop--0.3"]')).toHaveClass(/is-selected/);
    await brkDialog.getByRole("button", { name: /APPLY -0\.3 EV/i }).click();
    await expect(brkDialog).toBeHidden();
    await expect(stripModal.locator('[data-testid="loupe-adj-badge"]')).toContainText("-0.3 EV");

    await page.getByRole("button", { name: "Close Strip View" }).click();
    await expect(stripModal).toBeHidden();
    errors.assertZeroErrors();
  });

  test("Optical Loupe 1:1 24MP Inspect Layer: editions, sync latch & immich:// handoff", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await openFirstDevelopedRoll(page);

    // Open frame 01A (print_ready in Demo mode) in 4× Loupe
    await page.locator('[data-testid="sleeve-frame-01A"]').click();
    const stripModal = page.locator(".strip-modal-backdrop");
    await expect(stripModal).toBeVisible();

    // Row 2 offers 1:1 INSPECT + synchronous immich:// anchor
    const inspectBtn = stripModal.locator('[data-testid="loupe-inspect-24m-btn"]');
    await expect(inspectBtn).toBeVisible();
    const loupeImmichLink = stripModal.locator('[data-testid="loupe-immich-link"]');
    await expect(loupeImmichLink).toBeVisible();
    const loupeHref = await loupeImmichLink.getAttribute("href");
    expect(loupeHref).toMatch(/^immich:\/\//);

    // Enter embedded Z-4 1:1 24MP Enlarger Inspection Layer
    await inspectBtn.click();
    const inspectLayer = page.locator('[data-testid="loupe-enlarger-inspect"]');
    await expect(inspectLayer).toBeVisible();

    const metrics = await inspectLayer.evaluate((el) => {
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

    // Switch preview to PAPER, toggle edition sync latch ON, verify pilot lights up
    await inspectLayer.getByRole("button", { name: "PAPER" }).click();
    const paperLatch = inspectLayer.locator('[data-testid="edition-sync-latch-paper"]');
    await expect(paperLatch).toBeVisible();
    await paperLatch.click();
    await expect(paperLatch).toHaveAttribute("aria-pressed", "true");
    await expect(inspectLayer.locator('[data-testid="edition-pilot-paper"]')).toHaveClass(/is-on/);

    // Switch preview to 35MM, toggle edition sync latch ON independently
    await inspectLayer.getByRole("button", { name: "35MM" }).click();
    const film35Latch = inspectLayer.locator('[data-testid="edition-sync-latch-35mm"]');
    await expect(film35Latch).toBeVisible();
    await film35Latch.click();
    await expect(film35Latch).toHaveAttribute("aria-pressed", "true");
    await expect(inspectLayer.locator('[data-testid="edition-pilot-paper"]')).toHaveClass(/is-on/);
    await expect(inspectLayer.locator('[data-testid="edition-pilot-35mm"]')).toHaveClass(/is-on/);

    // Synchronous immich:// link is present inside inspect layer
    const inspectImmichLink = inspectLayer.locator('[data-testid="inspect-immich-link"]');
    await expect(inspectImmichLink).toBeVisible();
    expect(await inspectImmichLink.getAttribute("href")).toMatch(/^immich:\/\//);

    // Exit inspect layer back to 4× Loupe, then close back to sleeve with zero-text edition markers
    await inspectLayer.getByRole("button", { name: "Back to 4× Loupe" }).click();
    await expect(inspectLayer).toBeHidden();
    await expect(stripModal).toBeVisible();

    await page.getByRole("button", { name: "Close Strip View" }).click();
    await expect(stripModal).toBeHidden();
    await expect(page.locator('[data-testid="sleeve-editions-01A"]')).toBeVisible();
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

    const openLogBtn = noteDialog.getByRole("button", { name: "Open Darkroom Print Log" });
    await expect(openLogBtn).toBeVisible();
    await openLogBtn.click();
    await expect(noteDialog.locator(".printer-journal-paper")).toBeVisible();
    const foldBtn = noteDialog.getByRole("button", { name: "Fold archival letter" });
    await expect(foldBtn).toBeVisible();
    await foldBtn.click();
    await expect(activeCard).toBeVisible();

    await noteDialog.locator(".printer-note-strip-btn").click();
    const testStripDialog = page.getByRole("dialog", { name: "3-Stock Darkroom Test Strip" });
    await expect(testStripDialog).toBeVisible();
    await testStripDialog.getByRole("button", { name: "Close Test Strip" }).click();
    await expect(testStripDialog).toBeHidden();
    errors.assertZeroErrors();
  });

  test("Single-tap Back to Dry Cabinet stays exited during active dev polling", async ({ page }) => {
    const errors = attachErrorGuards(page);
    await openFirstDevelopedRoll(page);

    await page.getByRole("button", { name: /PRINTER'S NOTE/i }).click();
    const noteDialog = page.getByRole("dialog", { name: "Printer's Note" });
    await expect(noteDialog).toBeVisible();
    await expect(noteDialog.locator(".printer-deck-card.is-active")).toBeVisible({ timeout: 10000 });
    await noteDialog.getByRole("tab", { name: "CHARACTER" }).click();
    const devBtn = noteDialog.locator(".printer-note-dev-btn");
    await expect(devBtn).toBeEnabled();
    await devBtn.click();
    await expect(noteDialog).toBeHidden({ timeout: 10000 });

    await page.getByRole("button", { name: "Back to Dry Cabinet" }).click();
    await expect(page.locator(".canister-card").first()).toBeVisible();
    await page.waitForTimeout(2200);
    await expect(page.locator(".roll-workspace")).toHaveCount(0);
    await expect(page.locator(".canister-card").first()).toBeVisible();
    errors.assertZeroErrors();
  });

  test("Modal Status Drawer iOS Push Preferences Persist Across Reload (accessible via Plinth)", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await openDryCabinet(page);

    await page.locator('[data-testid="dry-cabinet-plinth"]').click();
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

    await openDryCabinet(page);
    await page.locator('[data-testid="topbar-status-lamp"]').click();
    const statusDialogAfter = page.getByRole("dialog", { name: "Modal Channel and Ledger" });
    await expect(
      statusDialogAfter.getByRole("switch", { name: "SINGLE 24M" })
    ).toHaveAttribute("aria-checked", "false");
    errors.assertZeroErrors();
  });

  test("Push deep link inspect=24m opens Loupe 1:1 inspect layer and dismisses blocking overlays", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await openDryCabinet(page);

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

    await page.keyboard.press("Escape");
    await expect(statusDialog).toBeHidden();

    const kyotoCanister = page.locator(".canister-card", { hasText: /KYOTO/i }).first();
    await kyotoCanister.click();
    await expect(page.locator('[data-testid="sleeve-frame-01A"]')).toBeVisible();

    await page.getByRole("button", { name: /PRINTER'S NOTE/i }).click();
    const noteDialog = page.getByRole("dialog", { name: "Printer's Note" });
    await expect(noteDialog).toBeVisible();

    await page.evaluate(async () => {
      const cache = await caches.open("filmlab-nav-v1");
      await cache.put(
        "/__pending_nav__",
        new Response(
          JSON.stringify({
            id: "nav-inspect-2",
            url: "/?roll=roll-kyoto-01&inspect=24m",
            ts: Date.now(),
          }),
          { headers: { "Content-Type": "application/json" } }
        )
      );
      window.dispatchEvent(new Event("focus"));
    });

    await expect(noteDialog).toBeHidden({ timeout: 5000 });
    await expect(page.locator('[data-testid="loupe-enlarger-inspect"]')).toBeVisible({
      timeout: 5000,
    });

    // Replaying same navId must be deduplicated cleanly
    await page.evaluate(async () => {
      const cache = await caches.open("filmlab-nav-v1");
      await cache.put(
        "/__pending_nav__",
        new Response(
          JSON.stringify({
            id: "nav-inspect-2",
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
    await expect(page.locator('[data-testid="loupe-enlarger-inspect"]')).toBeVisible();

    errors.assertZeroErrors();
  });

  test("Darkroom pilot lamps light up for unread completions and clear on roll view", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await openDryCabinet(page);

    await expect(page.locator('[data-testid="canister-lamp-roll-kyoto-01"]')).toHaveCount(0);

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

    // Entering Kyoto roll clears both contact & print unseen pilot lamps on unified PrintFile workspace
    await page.locator(".canister-card", { hasText: /KYOTO/i }).first().click();
    await expect(page.locator('[data-testid="sleeve-frame-01A"]')).toBeVisible();
    await page.getByRole("button", { name: "Back to Dry Cabinet" }).click();
    await expect(page.locator(".canister-card").first()).toBeVisible();
    await expect(page.locator('[data-testid="canister-lamp-roll-kyoto-01"]')).toHaveCount(0);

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

  test("Offline-first CLOUD/LOCAL badges, auto-preload switches & roll packing", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await openDryCabinet(page);

    // Global TopBar badge and developed canister badge start in CLOUD mode
    const topBadge = page.locator('[data-testid="topbar-offline-badge"]');
    await expect(topBadge).toBeVisible();
    await expect(topBadge.locator("[data-offline-mode]")).toHaveAttribute("data-offline-mode", "cloud");

    const kyotoMode = page.locator('[data-testid="canister-mode-roll-kyoto-01"]');
    await expect(kyotoMode).toBeVisible();
    await expect(kyotoMode).toHaveAttribute("data-offline-mode", "cloud");

    // Zero horizontal overflow at 390x844 with CLOUD pill next to Status LED
    const shelfOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(shelfOverflow).toBe(true);

    // Open Offline Lab Hydrator inside ModalStatusDrawer
    await topBadge.click();
    const statusDialog = page.getByRole("dialog", { name: "Modal Channel and Ledger" });
    await expect(statusDialog).toBeVisible();
    const hydrator = statusDialog.locator('[data-testid="offline-lab-hydrator"]');
    await expect(hydrator).toBeVisible();

    // Both auto-preload toggle switches default OFF
    const baseToggle = hydrator.locator('[data-testid="toggle-auto-base-pack"]');
    const rollToggle = hydrator.locator('[data-testid="toggle-auto-roll-packs"]');
    await expect(baseToggle).toHaveAttribute("aria-checked", "false");
    await expect(rollToggle).toHaveAttribute("aria-checked", "false");

    // Manual base pack hydration (Demo mode) flips badge to LOCAL & updates CTA label
    await hydrator.getByRole("button", { name: "下载基础包" }).click();
    await expect(hydrator.locator('[data-testid="hydrator-status-badge"]')).toHaveAttribute(
      "data-offline-mode",
      "local",
      { timeout: 5000 }
    );
    await expect(hydrator.getByRole("button", { name: "更新基础包" })).toBeVisible();

    // Pack the Kyoto roll offline via its row button
    const kyotoRow = hydrator.locator(".offline-roll-row", { hasText: /KYOTO/i }).first();
    await expect(kyotoRow).toBeVisible();
    await kyotoRow.getByRole("button", { name: "装袋" }).click();
    await expect(kyotoRow.locator("[data-offline-mode]")).toHaveAttribute(
      "data-offline-mode",
      "local",
      { timeout: 5000 }
    );

    // Toggle both auto-preload switches ON and back OFF cleanly
    await baseToggle.click();
    await expect(baseToggle).toHaveAttribute("aria-checked", "true");
    await rollToggle.click();
    await expect(rollToggle).toHaveAttribute("aria-checked", "true");
    await rollToggle.click();
    await baseToggle.click();
    await expect(baseToggle).toHaveAttribute("aria-checked", "false");
    await expect(rollToggle).toHaveAttribute("aria-checked", "false");

    const drawerOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(drawerOverflow).toBe(true);

    // Close drawer and verify Dry Cabinet canister + workspace header both show LOCAL
    await page.keyboard.press("Escape");
    await expect(statusDialog).toBeHidden();
    await expect(topBadge.locator("[data-offline-mode]")).toHaveAttribute("data-offline-mode", "local");
    await expect(kyotoMode).toHaveAttribute("data-offline-mode", "local");

    await page.locator(".canister-card", { hasText: /KYOTO/i }).first().click();
    await expect(page.locator('[data-testid="workspace-offline-badge"] [data-offline-mode]')).toHaveAttribute(
      "data-offline-mode",
      "local"
    );

    errors.assertZeroErrors();
  });

  test("Client-side PAPER and 35MM local export compositor runs cleanly with zero overflow", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await openFirstDevelopedRoll(page);

    await page.locator('[data-testid="sleeve-frame-01A"]').click();
    const stripModal = page.locator(".strip-modal-backdrop");
    await expect(stripModal).toBeVisible();
    await stripModal.locator('[data-testid="loupe-inspect-24m-btn"]').click();

    const inspectLayer = page.locator('[data-testid="loupe-enlarger-inspect"]');
    await expect(inspectLayer).toBeVisible();
    const exportBtn = inspectLayer.locator('[data-testid="inspect-local-export-btn"]');
    await expect(exportBtn).toBeVisible();

    const fs = await import("node:fs");
    const assertNoOverflowAndExportJpeg = async (mode: "FULL" | "PAPER" | "35MM", expectedSuffix: string) => {
      await inspectLayer.getByRole("button", { name: mode, exact: true }).click();
      await page.waitForTimeout(120);
      const overflowX = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      expect(overflowX).toBe(false);

      // Verify action row fits cleanly inside 390px viewport
      const rowFits = await inspectLayer.evaluate((layer) => {
        const row = layer.querySelector<HTMLElement>(".inspect-action-row");
        if (!row) return false;
        const r = row.getBoundingClientRect();
        return row.scrollWidth <= row.clientWidth + 1 && r.right <= window.innerWidth + 1;
      });
      expect(rowFits).toBe(true);

      const downloadPromise = page.waitForEvent("download");
      await exportBtn.click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toContain(expectedSuffix);
      const dlPath = await download.path();
      expect(dlPath).not.toBeNull();
      const bytes = fs.readFileSync(dlPath!);
      expect(bytes.length).toBeGreaterThan(2000);
      // Assert JPEG SOI magic bytes 0xFF 0xD8
      expect(bytes[0]).toBe(0xff);
      expect(bytes[1]).toBe(0xd8);
      await expect(exportBtn).toContainText("SAVED");
      await page.waitForTimeout(1700);
    };

    await assertNoOverflowAndExportJpeg("PAPER", "_paper.jpg");
    await assertNoOverflowAndExportJpeg("35MM", "_35mm.jpg");

    errors.assertZeroErrors();
  });
});
