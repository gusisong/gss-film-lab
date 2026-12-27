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

    // Unified Anodized Black-Aluminum Control Deck (ADR-052: FilmStockDrawer benchmark)
    const deck = stripModal.locator(".l2-anodized-deck");
    await expect(deck).toBeVisible();
    await expect(stripModal.getByRole("button", { name: "EV Exposure Bracket" })).toHaveCount(0);
    await expect(stripModal.getByRole("button", { name: /^PROOF$/i })).toHaveCount(0);
    await expect(stripModal.locator('[data-testid="loupe-inspect-24m-btn"]')).toHaveCount(0);
    await expect(stripModal.getByRole("button", { name: /ENLARGE/i })).toHaveCount(0);
    await expect(stripModal.locator(".strip-external-exif")).toHaveCount(0);
    await expect(stripModal.locator(".strip-crayon-btn")).toHaveCount(1);
    await expect(stripModal.locator(".strip-crayon-btn")).toContainText("CULL");
    await expect(stripModal.locator('[data-testid="loupe-ev-reset-btn"]')).toBeVisible();

    const deckMetrics = await stripModal.evaluate((modal) => {
      const vp = modal.querySelector<HTMLElement>(".l2-middle-viewport")?.getBoundingClientRect();
      const dk = modal.querySelector<HTMLElement>(".strip-external-dock")?.getBoundingClientRect();
      const wheel = modal.querySelector<HTMLElement>(".ev-wheel-window")?.getBoundingClientRect();
      const cull = modal.querySelector<HTMLElement>(".strip-crayon-btn")?.getBoundingClientRect();
      const immich = modal.querySelector<HTMLElement>(".l2-immich-btn")?.getBoundingClientRect();
      return {
        vpTop: vp?.top ?? 0,
        vpBottom: vp?.bottom ?? 0,
        dkTop: dk?.top ?? 0,
        dkBottom: dk?.bottom ?? 0,
        wheelWidth: wheel?.width ?? 0,
        cullWidth: cull?.width ?? 0,
        immichWidth: immich?.width ?? 0,
        vh: window.innerHeight,
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
      };
    });
    expect(deckMetrics.overflowX).toBe(false);
    expect(deckMetrics.vpBottom).toBeLessThanOrEqual(deckMetrics.dkTop + 1);
    expect(deckMetrics.dkBottom).toBeLessThanOrEqual(deckMetrics.vh + 1);
    expect(deckMetrics.wheelWidth).toBeGreaterThanOrEqual(280);
    expect(Math.abs(deckMetrics.cullWidth - deckMetrics.immichWidth)).toBeLessThanOrEqual(2);
    const centerRatio = (deckMetrics.vpTop + deckMetrics.vpBottom) / 2 / deckMetrics.vh;
    expect(centerRatio).toBeGreaterThanOrEqual(0.42);
    expect(centerRatio).toBeLessThanOrEqual(0.55);

    // Persistent A/B press-and-hold directly on the Loupe film frame toggles BEFORE pill in topbar
    const vpBox = await stripModal.locator(".l2-middle-viewport").boundingBox();
    expect(vpBox).not.toBeNull();
    await page.mouse.move(vpBox!.x + vpBox!.width / 2, vpBox!.y + vpBox!.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(260);
    await expect(stripModal.locator('[data-testid="loupe-before-pill"]')).toBeVisible();
    await page.mouse.up();
    await expect(stripModal.locator('[data-testid="loupe-before-pill"]')).toBeHidden();

    // Knurled EV wheel stays interactive directly on the deck
    const evWheel = deck.locator(".ev-wheel-window, [role='slider']").first();
    await expect(evWheel).toBeVisible();

    // 12-o'clock Loupe jewel stays locked inside its circular bezel (no SVG origin swing bug)
    const jewelStats = await stripModal.locator(".l2-loupe-jewel-core").evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        transformBox: cs.transformBox,
        animName: cs.animationName,
        transform: cs.transform,
      };
    });
    expect(jewelStats.transformBox).toBe("fill-box");
    expect(jewelStats.animName).not.toContain("pilot-lamp-pulse");
    expect(jewelStats.transform).toBe("none");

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

    // Fixed 50/50 row offers CULL + permanent synchronous immich:// anchor (no 1:1 INSPECT / ENLARGE 24M)
    await expect(stripModal.locator('[data-testid="loupe-inspect-24m-btn"]')).toHaveCount(0);
    await expect(stripModal.getByRole("button", { name: /ENLARGE/i })).toHaveCount(0);
    const loupeImmichLink = stripModal.locator('[data-testid="loupe-immich-link"]');
    await expect(loupeImmichLink).toBeVisible();
    const loupeHref = await loupeImmichLink.getAttribute("href");
    expect(loupeHref).toMatch(/^immich:\/\//);

    // Enter embedded Z-4 1:1 24MP Enlarger Inspection Layer via double-tap gesture
    const vpBox = await stripModal.locator(".l2-middle-viewport").boundingBox();
    expect(vpBox).not.toBeNull();
    await page.mouse.dblclick(vpBox!.x + vpBox!.width / 2, vpBox!.y + vpBox!.height / 2);
    const inspectLayer = page.locator('[data-testid="loupe-enlarger-inspect"]');
    await expect(inspectLayer).toBeVisible();
    await expect(inspectLayer.getByRole("button", { name: /ENLARGE/i })).toHaveCount(0);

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

  test("AI Printer's Note Card Centering, Print Log Fold & retired Test Strip", async ({ page }) => {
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
      const bRect = body?.getBoundingClientRect();
      const cRect = card?.getBoundingClientRect();
      const fRect = foot?.getBoundingClientRect();
      return {
        viewportMidX: window.innerWidth / 2,
        cardCenterX: cRect ? cRect.left + cRect.width / 2 : null,
        cardH: cRect?.height ?? 0,
        bodyScrollH: body?.scrollHeight ?? 0,
        bodyClientH: body?.clientHeight ?? 0,
        bodyBottom: bRect?.bottom ?? 0,
        cardFootBottom: fRect?.bottom ?? 0,
      };
    });
    expect(cardGeometry.cardCenterX).not.toBeNull();
    expect(Math.abs(cardGeometry.cardCenterX! - cardGeometry.viewportMidX)).toBeLessThanOrEqual(24);
    expect(cardGeometry.bodyScrollH).toBeLessThanOrEqual(cardGeometry.bodyClientH + 1);
    expect(cardGeometry.cardFootBottom).toBeLessThanOrEqual(cardGeometry.bodyBottom + 1);
    expect(cardGeometry.cardH).toBeGreaterThanOrEqual(cardGeometry.bodyClientH * 0.65);

    // TEST STRIP is retired in ADR-050
    await expect(noteDialog.locator(".printer-note-strip-btn")).toHaveCount(0);
    await expect(noteDialog.getByRole("button", { name: /TEST STRIP/i })).toHaveCount(0);

    const openLogBtn = noteDialog.getByRole("button", { name: "Open Darkroom Print Log" });
    await expect(openLogBtn).toBeVisible();
    await openLogBtn.click();
    await expect(noteDialog.locator(".printer-journal-paper")).toBeVisible();
    const foldBtn = noteDialog.getByRole("button", { name: "Fold archival letter" });
    await expect(foldBtn).toBeVisible();
    await foldBtn.click();
    await expect(activeCard).toBeVisible();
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

  test("3-Tab Lab Console iOS Push Preferences Persist Across Reload (PREFS tab)", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await openDryCabinet(page);

    await page.locator('[data-testid="dry-cabinet-plinth"]').click();
    const statusDialog = page.getByRole("dialog", { name: "Modal Channel and Ledger" });
    await expect(statusDialog).toBeVisible();

    // Pinned 3-Tab SegmentedSwitch: LOCAL | CLOUD | PREFS
    await statusDialog.getByRole("button", { name: "PREFS", exact: true }).click();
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
    await statusDialogAfter.getByRole("button", { name: "PREFS", exact: true }).click();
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

    await page.locator('[data-testid="topbar-status-lamp"]').click();
    const statusDialog = page.getByRole("dialog", { name: "Modal Channel and Ledger" });
    await expect(statusDialog).toBeVisible();
    await statusDialog.getByRole("button", { name: "PREFS", exact: true }).click();
    const previewBtn = statusDialog.getByRole("button", { name: "试听" });
    await expect(previewBtn).toBeVisible();
    await previewBtn.click();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(overflow).toBe(true);
    errors.assertZeroErrors();
  });

  test("ADR-051 stateless local engine panel, zero offline badges, clamped quick bar & eager PrintFile thumbs", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await openDryCabinet(page);

    // Zero offline/cloud/sync badges on TopBar or Dry Cabinet canisters
    await expect(page.locator('[data-testid="topbar-offline-badge"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="canister-mode-"]')).toHaveCount(0);
    await expect(page.locator(".core-pack-gate")).toHaveCount(0);

    // Open 3-Tab Lab Console -> default LOCAL tab renders lean LocalEnginePanel (no cache hydrator)
    await page.locator('[data-testid="topbar-status-lamp"]').click();
    const statusDialog = page.getByRole("dialog", { name: "Modal Channel and Ledger" });
    await expect(statusDialog).toBeVisible();
    const enginePanel = statusDialog.locator('[data-testid="local-engine-panel"]');
    await expect(enginePanel).toBeVisible();
    await expect(enginePanel).toContainText("STATELESS RAM");
    await expect(statusDialog.locator('[data-testid="offline-lab-hydrator"]')).toHaveCount(0);

    const warmBtn = enginePanel.locator('[data-testid="local-engine-warm-btn"]');
    await warmBtn.click();
    await expect(enginePanel).toContainText("DEMO");

    const drawerOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(drawerOverflow).toBe(true);
    await page.keyboard.press("Escape");
    await expect(statusDialog).toBeHidden();

    // Long-press the 3rd (right-column) canister: quick bar clamps cleanly & omits DOWNLOAD/CLEAR/SYNC
    const thirdCard = page.locator(".canister-card").nth(2);
    const thirdBox = await thirdCard.boundingBox();
    expect(thirdBox).not.toBeNull();
    await thirdCard.evaluate((el, coords) => {
      const touch = new Touch({
        identifier: 1,
        target: el,
        clientX: coords.x,
        clientY: coords.y,
        pageX: coords.x,
        pageY: coords.y,
      });
      el.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, cancelable: true, touches: [touch], targetTouches: [touch], changedTouches: [touch] }));
    }, { x: thirdBox!.x + thirdBox!.width / 2, y: thirdBox!.y + thirdBox!.height / 2 });
    const quickBar = page.locator(".canister-quick-bar");
    await expect(quickBar).toBeVisible({ timeout: 3000 });
    await expect(quickBar).not.toContainText(/DOWNLOAD|CLEAR|SYNC/i);
    await page.waitForTimeout(80);
    const qbBox = await quickBar.boundingBox();
    expect(qbBox).not.toBeNull();
    expect(qbBox!.x).toBeGreaterThanOrEqual(10);
    expect(qbBox!.x + qbBox!.width).toBeLessThanOrEqual(380);
    await thirdCard.evaluate((el) => {
      el.dispatchEvent(new TouchEvent("touchend", { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [] }));
    });
    await page.locator(".canister-quick-backdrop").click({ position: { x: 10, y: 10 } });
    await expect(quickBar).toBeHidden();

    // Enter Kyoto roll: no DOWNLOAD PACK gate, no offline badge, eager single-layer thumbnails
    await openFirstDevelopedRoll(page);
    await expect(page.locator('[data-testid="printfile-download-pack-btn"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="workspace-offline-badge"]')).toHaveCount(0);

    const thumbCheck = await page.evaluate(() => {
      const imgs = Array.from(document.querySelectorAll<HTMLImageElement>(".sleeve-thumb-img"));
      const lazyCount = imgs.filter((i) => i.loading === "lazy").length;
      const underlayCount = document.querySelectorAll(".sleeve-latent-underlay").length;
      return { total: imgs.length, lazyCount, underlayCount };
    });
    expect(thumbCheck.total).toBeGreaterThan(0);
    expect(thumbCheck.lazyCount).toBe(0);
    expect(thumbCheck.underlayCount).toBe(0);

    // Loupe EV wheel is immediately usable without packing
    await page.locator('[data-testid="sleeve-frame-01A"]').click();
    const stripModal = page.locator(".strip-modal-backdrop");
    await expect(stripModal).toBeVisible();
    await expect(stripModal).not.toContainText(/PACK TO ADJUST/i);
    await page.keyboard.press("Escape");
    await expect(stripModal).toBeHidden();

    errors.assertZeroErrors();
  });

  test("Client-side PAPER and 35MM local export compositor works offline with print fallback", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await openFirstDevelopedRoll(page);

    await page.locator('[data-testid="sleeve-frame-01A"]').click();
    const stripModal = page.locator(".strip-modal-backdrop");
    await expect(stripModal).toBeVisible();
    const vpBox = await stripModal.locator(".l2-middle-viewport").boundingBox();
    expect(vpBox).not.toBeNull();
    await page.mouse.dblclick(vpBox!.x + vpBox!.width / 2, vpBox!.y + vpBox!.height / 2);

    const inspectLayer = page.locator('[data-testid="loupe-enlarger-inspect"]');
    await expect(inspectLayer).toBeVisible();
    const exportBtn = inspectLayer.locator('[data-testid="inspect-local-export-btn"]');
    await expect(exportBtn).toBeVisible();
    await expect(inspectLayer.getByRole("button", { name: /ENLARGE/i })).toHaveCount(0);

    // Simulate missing/offline /print endpoint to verify contact fallback export
    await page.route("**/print*", (route) => route.abort());

    const assertFixedGridAndNoOverflow = async (mode: "FULL" | "PAPER" | "35MM") => {
      await inspectLayer.getByRole("button", { name: mode, exact: true }).click();
      await page.waitForTimeout(160);
      const overflowX = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      expect(overflowX).toBe(false);

      const gridStats = await inspectLayer.evaluate((layer) => {
        const grid = layer.querySelector<HTMLElement>(".inspect-action-grid-3");
        if (!grid) return { ok: false, saveX: 0, immichX: 0, count: 0 };
        const kids = Array.from(grid.children) as HTMLElement[];
        const r = grid.getBoundingClientRect();
        return {
          ok: grid.scrollWidth <= grid.clientWidth + 1 && r.right <= window.innerWidth + 1,
          count: kids.length,
          saveX: kids[1]?.getBoundingClientRect().left ?? 0,
          immichX: kids[2]?.getBoundingClientRect().left ?? 0,
        };
      });
      expect(gridStats.ok).toBe(true);
      expect(gridStats.count).toBe(3);
      return gridStats;
    };

    const fullStats = await assertFixedGridAndNoOverflow("FULL");
    const paperStats = await assertFixedGridAndNoOverflow("PAPER");
    const filmStats = await assertFixedGridAndNoOverflow("35MM");
    // Fixed blind-tap slot positions must not shift by even 1px across format switches
    expect(Math.abs(fullStats.saveX - paperStats.saveX)).toBeLessThanOrEqual(1);
    expect(Math.abs(paperStats.saveX - filmStats.saveX)).toBeLessThanOrEqual(1);
    expect(Math.abs(fullStats.immichX - filmStats.immichX)).toBeLessThanOrEqual(1);

    // Tapping SAVE triggers synchronous share/download (no ugly inspect-export-sheet modal)
    await exportBtn.click();
    await expect(inspectLayer.locator('[data-testid="inspect-export-sheet"]')).toHaveCount(0);
    await expect(exportBtn).toContainText(/SAVED|TAP SAVE|SAVE|\.\.\./);

    errors.assertZeroErrors();
  });
});
