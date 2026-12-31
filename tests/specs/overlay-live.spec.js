// @ts-check
// Live overlay feed (#1551): a race page publishes OverlayFeed frames over
// BroadcastChannel and overlay.html, opened as a second page of the SAME context
// (same origin and storage partition), paints the tower from them. The tower must
// follow __apex.field() within 0.5 s, and an #announce card must reach the
// overlay's caption.
//
// The tower and caption checks are sequence-based, not wall-time: the publisher samples on a
// 250 ms timer, so a field change waits up to one tick (more on a loaded runner,
// or wherever the game tab's timers are throttled) before any frame carries it.
// The spec reads OverlayPublisher.lastSeq() in the same turn as the move, waits
// for the first frame past that seq to reach the overlay, and only then gives the
// paint 0.5 s. The move-to-frame latency is recorded as an annotation.
import { test, expect, BOOT_MS, bootApex } from "../helpers/fixtures.js";

const LANDSCAPE = { width: 844, height: 390 };

// The overlay's visible rows in tower order: "pos:code".
const towerOf = (overlay) => overlay.evaluate(() => Array.from(document.querySelectorAll(".ov-row:not([hidden])"))
  .map((r) => ({ pos: Number(r.querySelector(".ov-pos").textContent), code: r.querySelector(".ov-code").textContent }))
  .sort((a, b) => a.pos - b.pos).map((r) => r.pos + ":" + r.code).join(" "));
// The field in race order, clipped to the tower's 22 rows (OverlayRender.MAX_ROWS).
const fieldOf = (page) => page.evaluate(() => window.__apex.field().positions.slice(0, 22).map((r) => r.pos + ":" + r.code).join(" "));

test.describe("stream overlay — live same-browser feed", () => {
  test.use({ viewport: LANDSCAPE });

  test("overlay rows follow __apex.field() within 0.5 s and captions arrive", async ({ page, context }) => {
    await bootApex(page);
    await page.evaluate(() => window.__apex.headless(true));   // nothing below reads a pixel
    await page.evaluate(() => window.__apex.race("monza"));
    await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
    const sectors = await page.evaluate(() => window.__apex.sectorState());
    expect(Array.isArray(sectors.fieldBest) && sectors.fieldBest.length).toBe(3);

    const overlay = await context.newPage();
    await overlay.setViewportSize({ width: 1280, height: 720 });
    await overlay.goto("/overlay.html");
    // A tap on the overlay's own channel: the newest frame seq it has received, and when.
    await overlay.evaluate(() => {
      const w = /** @type {any} */ (window);
      w.__ovSeen = { seq: 0, at: 0 };
      const ch = new BroadcastChannel(OverlayBridge.CHANNEL);
      ch.onmessage = (e) => {
        const m = e.data;
        if (m && m.type === "frame" && m.frame && m.frame.seq > w.__ovSeen.seq) w.__ovSeen = { seq: m.frame.seq, at: Date.now() };
      };
    });
    // Connect: the overlay's hello starts the publisher; its first full frame paints the tower.
    await expect.poll(() => towerOf(overlay), { timeout: 10_000, intervals: [100] }).toBe(await fieldOf(page));
    await expect(overlay.locator(".ov-caption")).toBeHidden();   // the "waiting" card is gone

    // Move the last car to the front of the order: the tower follows within 0.5 s.
    const before = await fieldOf(page);
    const mark = await page.evaluate(() => {
      const A = window.__apex, rows = A.field().positions, last = rows[rows.length - 1];
      const idx = A.field({ detail: "full" }).positions.find((r) => r.code === last.code).id;
      const leadFrac = A.field({ detail: "full" }).positions[0].frac;
      // Halfway between the leader and the line: past the line at lap 0 would be a lap down.
      A.aiPlace(idx, leadFrac + (1 - leadFrac) / 2, 0);
      // Same turn as the move: every frame past this seq was built from the moved field.
      return { seq: OverlayPublisher.lastSeq(), at: Date.now() };
    });
    const moved = await fieldOf(page);
    expect(moved.split(" ")[0]).not.toBe(before.split(" ")[0]);   // the order really changed
    // The feed's cadence: wait for a frame built after the move (seq, not wall time).
    await overlay.waitForFunction((s) => /** @type {any} */ (window).__ovSeen.seq > s, mark.seq, { polling: 25, timeout: 10_000 });
    const seen = await overlay.evaluate(() => /** @type {any} */ (window).__ovSeen);
    test.info().annotations.push({ type: "overlay-latency", description: `move→frame ${seen.at - mark.at} ms (seq ${mark.seq}→${seen.seq})` });
    // The paint: that frame repaints the tower in the same message turn; 0.5 s is generous.
    await expect.poll(() => towerOf(overlay), { timeout: 500, intervals: [50] }).toBe(moved);

    // A radio card on #announce reaches the overlay caption (MutationObserver tap).
    // The caption rides the same 250 ms frame tick as the tower, so the same rule:
    // mark the seq once the observer has run, wait for a later frame, then 0.5 s to paint.
    const capMark = await page.evaluate(async () => {
      document.getElementById("announce-num").textContent = "16";
      document.getElementById("announce-who").textContent = "LEC";
      document.getElementById("announce-text").textContent = "Box, box";
      document.getElementById("announce").dataset.kind = "radio";
      document.getElementById("announce").hidden = false;
      await new Promise((r) => setTimeout(r, 0));   // the observer's microtask has delivered the caption
      return OverlayPublisher.lastSeq();
    });
    await overlay.waitForFunction((s) => /** @type {any} */ (window).__ovSeen.seq > s, capMark, { polling: 25, timeout: 10_000 });
    await expect(overlay.locator(".ov-caption")).toBeVisible({ timeout: 500 });
    await expect(overlay.locator(".ov-caption span")).toHaveText("Box, box");
    await expect(overlay.locator(".ov-caption strong")).toHaveText(/16\s+LEC/);
    await overlay.close();
  });
});

test("broadcast tower Width reflows a painted timing row", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  // Let the first paint happen before the last deferred script arrives.
  await page.route("**/js/ui/screen-arranger.js*", async route => {
    await page.waitForFunction(() => "ScreenRegions" in window, null, { polling: 25 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await route.continue();
  });
  await page.goto("/overlay.html?arrange=broadcast");
  const editor = page.locator("#screen-arranger");
  await editor.getByRole("button", { name: "Tools", exact: true }).click();
  await editor.getByLabel("Region", { exact: true }).selectOption("tower");
  const width = () => page.locator(".ov-row:visible").first().evaluate(row => row.getBoundingClientRect().width);
  const shipped = await width();
  await editor.getByRole("button", { name: "Width +", exact: true }).click();
  await expect.poll(width).toBeGreaterThan(shipped);
  await editor.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByRole("link", { name: "Back to Appearance" })).toBeVisible();
  await page.reload();
  await expect.poll(width).toBeGreaterThan(shipped);
});

test("?scale= keeps every visible widget inside the viewport, on both sides (#16093)", async ({ page }) => {
  for (const [width, height] of [[1920, 1080], [1280, 720], [852, 393], [393, 852]]) {
    await page.setViewportSize({ width, height });
    for (const side of ["left", "right"]) for (const scale of [0.5, 1, 1.5, 2]) {
      await page.goto(`/overlay.html?arrange=broadcast&side=${side}&scale=${scale}`);
      const got = await page.evaluate(() => {
        const outside = [], seen = [];
        for (const el of document.querySelectorAll(".ov-tower, .ov-battle, .ov-sectors, .ov-sectors span, .ov-caption")) {
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) continue;
          if (el.classList.length) seen.push(el.classList[0]);   // the editor adds its own class to the selected one
          if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5)
            outside.push([el.className || el.textContent, r.left, r.top, r.right, r.bottom].join(" "));
        }
        return { outside, seen: seen.sort() };
      });
      const at = `${width}x${height} side=${side} scale=${scale}`;
      expect(got.outside, at).toEqual([]);
      expect(got.seen, at).toEqual(["ov-battle", "ov-caption", "ov-sectors", "ov-tower"]);
    }
  }
});
