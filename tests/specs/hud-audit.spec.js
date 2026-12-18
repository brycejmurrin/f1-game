// @ts-check
import { test, expect } from "@playwright/test";
import { BOOT_MS } from "../helpers/fixtures.js";
import { galleryPath } from "../helpers/output-paths.js";

// iPhone 15 (AGENTS.md §Critical conventions): 852×393 CSS px, both ways up.
const LS = { width: 852, height: 393 };
const PT = { width: 393, height: 852 };

async function waitReady(page) {
  // BOOT_MS, not a hand-rolled 10 s: a SwiftShader boot here measures 11-33 s (2026-09-01).
  await page.waitForFunction(() => window.__apex && window.__apex.race, null, { polling: 100, timeout: BOOT_MS });
}
async function startParked(page) {
  await page.evaluate(() => window.__apex.race("bahrain"));
  await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
  await page.evaluate(() => { const e = document.getElementById("rotate-device"); if (e) e.hidden = true; });
  await page.evaluate(() => window.__apex.park(0.25));
  // Park has landed when the HUD is up in race — not after a fixed 600 ms.
  await page.waitForFunction(() => {
    const hud = document.getElementById("hud");
    return !!(hud && !hud.hidden && window.__apex.info().state === "race");
  }, null, { polling: 50, timeout: BOOT_MS });
}

// Seed preferences before one boot. These are HUD DOM/canvas checks: headless
// leaves HUD updates live but skips the unrelated 3D render and rig/mirror warm.
async function loadWithMode(page, steerMode, manual = false) {
  // JSON values: store.get parses each key, and a bare `tilt` is a corrupt key it
  // drops for the default BUTTONS, so every mode used to run as BUTTONS.
  await page.addInitScript(({ sm, m }) => {
    localStorage.setItem("apex26.steerMode", JSON.stringify(sm));
    localStorage.setItem("apex26.manual", JSON.stringify(!!m));
  }, { sm: steerMode, m: manual });
  await page.goto("/");
  await waitReady(page);
  await page.evaluate(() => window.__apex.headless(true));
  await startParked(page);
}

async function shot(page, name) {
  // The 3D canvas is intentionally frozen: these captures establish HUD/control
  // layout only, not renderer or world-camera coverage. assertHud already waited
  // for #hud (and mode controls); no fixed 200 ms settle before the PNG.
  await page.screenshot({ path: galleryPath("hud-audit", `hud-audit-${name}.png`), fullPage: false });
}

// Each steer mode's on-screen control set, read off showTouchControls() in
// js/game.js with the defaults these tests seed (auto-throttle option off):
// GAS shows unless TOUCH auto-throttles, BRAKE always, the arrows only in
// BUTTONS, the shifters only in TILT with manual gears (BUTTONS and TOUCH have
// no free thumb for one). BOOST/OT/AERO are left out: they follow the car,
// the circuit and the aero preference, not the steer mode.
const CONTROLS = ["#btn-throttle", "#btn-brake", "#btn-steer-left", "#btn-steer-right", "#shift-up", "#shift-down"];
function modeControls(steerMode, manual) {
  const on = ["#btn-brake"];
  if (steerMode !== "touch") on.push("#btn-throttle");
  if (steerMode === "buttons") on.push("#btn-steer-left", "#btn-steer-right");
  if (steerMode === "tilt" && manual) on.push("#shift-up", "#shift-down");
  return on;
}

// Assert the HUD actually rendered (not a blank/broken canvas that screenshots
// silently), and that the mode's whole control set is on screen, the rest of
// CONTROLS is not, and no two shown controls sit on top of each other. Without
// hasTouch:true (on the describes below) the game applies body.desktop and
// HIDES the steer/gas buttons, so these shots used to capture the wrong thing.
// The old check was `.first()` of "#btn-steer-left, #btn-throttle": any ONE of
// them visible passed, so a mode that lost its GAS pedal still went green.
async function assertHud(page, steerMode, manual = false) {
  await expect(page.locator("#hud")).toBeVisible();
  const on = modeControls(steerMode, manual);
  for (const sel of CONTROLS) {
    if (on.includes(sel)) await expect(page.locator(sel), `${steerMode}: ${sel} shown`).toBeVisible();
    else await expect(page.locator(sel), `${steerMode}: ${sel} not shown`).toBeHidden();
  }
  const boxes = await page.evaluate((sels) => sels.map((sel) => {
    const r = document.querySelector(sel).getBoundingClientRect();
    return { sel, l: r.left, t: r.top, r: r.right, b: r.bottom };
  }), on);
  for (const box of boxes) expect(box.r - box.l, `${box.sel} width`).toBeGreaterThan(0);
  const overlaps = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], c = boxes[j];
      const w = Math.min(a.r, c.r) - Math.max(a.l, c.l), h = Math.min(a.b, c.b) - Math.max(a.t, c.t);
      if (w > 0.5 && h > 0.5) overlaps.push(`${a.sel} × ${c.sel} (${w.toFixed(1)}×${h.toFixed(1)})`);
    }
  }
  expect(overlaps, `${steerMode}: shown controls overlap`).toEqual([]);
}

// ── LANDSCAPE ────────────────────────────────────────────
test.describe("HUD landscape", () => {
  test.use({ viewport: LS, hasTouch: true });

  test("tilt auto-gear", async ({ page }) => {
    await loadWithMode(page, "tilt", false);
    await assertHud(page, "tilt"); await shot(page, "ls-tilt-auto");
  });
  test("tilt manual-gear", async ({ page }) => {
    await loadWithMode(page, "tilt", true);
    await assertHud(page, "tilt", true); await shot(page, "ls-tilt-manual");
  });
  test("buttons", async ({ page }) => {
    await loadWithMode(page, "buttons", false);
    await assertHud(page, "buttons"); await shot(page, "ls-buttons");
  });
  test("touch", async ({ page }) => {
    await loadWithMode(page, "touch", false);
    await assertHud(page, "touch"); await shot(page, "ls-touch");
  });

  test("colourblind minimap labels follow the live preference without a reload", async ({ page }) => {
    await page.addInitScript(() => {
      const labels = new WeakMap(), ids = new WeakMap();
      const probe = { background: 0, draws: 0, labels: [] };
      let nextId = 0;
      Object.defineProperty(window, "__minimapCueProbe", { value: probe });
      const fillText = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
        if (text === "S1" || text === "S2" || text === "S3" || text === "AERO") {
          const seen = labels.get(this.canvas) || [];
          if (seen.length < 12) seen.push(text);
          labels.set(this.canvas, seen);
        }
        return Reflect.apply(fillText, this, [text, ...args]);
      };
      const drawImage = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (image, ...args) {
        const target = this.canvas;
        if (target instanceof HTMLCanvasElement && target.id === "minimap" && image instanceof HTMLCanvasElement
            && image.width === target.width && image.height === target.height && image !== target) {
          if (!ids.has(image)) ids.set(image, ++nextId);
          probe.background = ids.get(image); probe.draws++;
          probe.labels = Array.from(labels.get(image) || []);
        }
        return Reflect.apply(drawImage, this, [image, ...args]);
      };
    });
    await loadWithMode(page, "touch", false);
    await page.evaluate(() => window.__apex.freeze(false)); // park freezes HUD refreshes; this case exercises live preference redraws.
    await assertHud(page, "touch");
    await expect(page.locator("#minimap")).toBeVisible();
    await page.evaluate("A11yOpts.setCb('off')");
    await page.waitForFunction(() => {
      const p = Reflect.get(window, "__minimapCueProbe");
      return p.draws > 0 && p.labels.length === 0;
    }, null, { polling: 100, timeout: BOOT_MS });
    const off = await page.evaluate(() => ({ ...Reflect.get(window, "__minimapCueProbe") }));
    expect(off.labels).toEqual([]);

    await page.evaluate("A11yOpts.setCb('on')");
    await expect(page.locator("html")).toHaveAttribute("data-cb-cues", "on");
    await page.waitForFunction((previous) => {
      const p = Reflect.get(window, "__minimapCueProbe");
      return p.background !== previous && p.labels.slice(0, 3).join(",") === "S1,S2,S3" && p.labels.includes("AERO");
    }, off.background, { polling: 100, timeout: BOOT_MS });
    const on = await page.evaluate(() => ({ ...Reflect.get(window, "__minimapCueProbe") }));
    expect(on.draws).toBeGreaterThan(off.draws);
    await shot(page, "ls-cues-on");

    await page.evaluate("A11yOpts.setCb('off')");
    await expect(page.locator("html")).not.toHaveAttribute("data-cb-cues", "on");
    await page.waitForFunction((previous) => {
      const p = Reflect.get(window, "__minimapCueProbe");
      return p.background !== previous && p.labels.length === 0;
    }, on.background, { polling: 100, timeout: BOOT_MS });
    const restored = await page.evaluate(() => ({ ...Reflect.get(window, "__minimapCueProbe") }));
    expect(restored.draws).toBeGreaterThan(on.draws);
    await shot(page, "ls-cues-off-restored");
  });
});

// ── PORTRAIT ─────────────────────────────────────────────
test.describe("HUD portrait", () => {
  test.use({ viewport: PT, hasTouch: true });

  test("tilt auto-gear", async ({ page }) => {
    await loadWithMode(page, "tilt", false);
    await assertHud(page, "tilt"); await shot(page, "pt-tilt-auto");
  });
  test("tilt manual-gear", async ({ page }) => {
    await loadWithMode(page, "tilt", true);
    await assertHud(page, "tilt", true); await shot(page, "pt-tilt-manual");
  });
  test("buttons", async ({ page }) => {
    await loadWithMode(page, "buttons", false);
    await assertHud(page, "buttons"); await shot(page, "pt-buttons");
  });
  test("touch", async ({ page }) => {
    await loadWithMode(page, "touch", false);
    await assertHud(page, "touch"); await shot(page, "pt-touch");
  });
});
