// @ts-check
// #6596: ARRANGE (js/ui/screen-placement.js) has no safe-area clamp. Bryce's saved screen placement (his
// 2026-11-25 export, unchanged in the newest one) moved, widened and heightened the garage, Photo Studio and lighting tuner into the iPhone 15
// insets: portrait garage CAMERA / PHOTO / ACTIVE AERO 26 px into the 34 px home-indicator band, landscape
// #cs-options 16 px into the right inset, Photo Studio CAPTURE / DONE 17 px into the bottom inset, lighting
// FREE CAMERA 15 px into the right inset. The applied sheet now caps sizes at the safe box and a measured
// shift pulls a moved region back inside; the stored values are never rewritten.
//
// Chromium emulation, not Safari on the device: real env() insets through CDP
// (Emulation.setSafeAreaInsetsOverride), iPhone 15 windows from tests/data/phone-windows.json, his export seeded
// the way a boot reads it (tools/lib/bryce-phone.mjs ownerStore). DPR 1: CSS geometry does not depend on it.
import { BRYCE_WINDOWS, newestLiveExport, ownerStore } from "../../tools/lib/bryce-phone.mjs";
import { uiTestOptions } from "../../tools/lib/ui-device-profile.mjs";
import { test, expect, BOOT_MS, TRACK_MS, clickLive, bootApex } from "../helpers/fixtures.js";

const EXPORT = newestLiveExport();   // his current export; 11-25 and 11-26 carry the same screenPlacement (#7607)
const GARAGE = ["cs-cam", "cs-photo", "cs-aero", "cs-options", "cs-done"];
// #ps-focus-camera (MOVE CAMERA) is the circuit studio's: the garage studio hides it (js/ui/photo-studio-ui.js
// `focusCamera.hidden = isGarage()`), so this garage walk has no rect for it. Every control the garage studio draws is here.
const STUDIO = ["ps-capture", "ps-close", "ps-panel"];
const TUNER = ["lt-close", "pc-toggle", "lt-rows"];

async function boot(page, geo) {
  const { store } = ownerStore({ file: EXPORT });
  const placement = store.json.screenPlacement;
  expect(placement?.screens?.carsetup, "his export carries the garage placement under test").toBeTruthy();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: geo.insets });
  await page.addInitScript(({ json, raw }) => {
    try {
      for (const [k, v] of Object.entries(json)) localStorage.setItem("apex26." + k, JSON.stringify(v));
      for (const [k, v] of Object.entries(raw)) localStorage.setItem("apex26." + k, v);
      localStorage.setItem("apex26.portraitOk", "1");
    } catch (_) { /* storage off: the placement read-back below fails loudly */ }
  }, store);
  await page.goto("/");
  await page.waitForFunction(() => window.__apex && window.__apex.race && document.documentElement.hasAttribute("data-booted"), null, { polling: 100, timeout: BOOT_MS });
  return placement;
}

/** In-page: each id's rect and how far it sits inside each inset (0 = clear), in CSS px. */
function rectsInPage(ids) {
  const cs = getComputedStyle(document.documentElement);
  const inset = (n) => parseFloat(cs.getPropertyValue(n)) || 0;
  const box = { left: inset("--sal"), top: inset("--sat"), right: innerWidth - inset("--sar"), bottom: innerHeight - inset("--sab") };
  const out = {};
  for (const id of ids) {
    const el = document.getElementById(id);
    const r = el && el.getBoundingClientRect();
    if (!r || !r.width || !r.height) { out[id] = null; continue; }
    out[id] = {
      rect: [r.left, r.top, r.right, r.bottom].map((v) => Math.round(v)),
      into: Math.round(Math.max(box.left - r.left, r.right - box.right, box.top - r.top, r.bottom - box.bottom, 0)),
    };
  }
  return { box, out };
}

async function expectInside(page, ids, label) {
  // A placed region is clamped once it has a size (ResizeObserver), so poll until the layout settles.
  let last = null;
  await expect.poll(async () => {
    last = await page.evaluate(rectsInPage, ids);
    return ids.filter((id) => !last.out[id] || last.out[id].into > 1);
  }, { timeout: 20000, message: label }).toEqual([]);
  test.info().annotations.push({ type: "rects", description: `${label}: ${JSON.stringify(last)}` });
  console.log(`[arrange-safe-area] ${label} ${JSON.stringify(last)}`);
}

async function openGarage(page) {
  await page.evaluate(() => document.getElementById("mb-garage").click());
  await expect(page.locator("#carsetup")).toBeVisible({ timeout: BOOT_MS });
  await page.waitForFunction(() => { const b = document.getElementById("cs-aero"); return b && b.getBoundingClientRect().width > 0; }, null, { polling: 100, timeout: BOOT_MS });
}

const PORTRAIT = BRYCE_WINDOWS.portrait, LANDSCAPE = BRYCE_WINDOWS.standalone;
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("apex26.screenPlacement") || "null"));

test.describe(`#6596 his placement, portrait ${PORTRAIT.width}x${PORTRAIT.height}`, () => {
  test.use({ viewport: { width: PORTRAIT.width, height: PORTRAIT.height }, hasTouch: true, isMobile: true });

  test("garage: CAMERA / PHOTO / ACTIVE AERO clear the home indicator", async ({ page }) => {
    test.setTimeout(240_000);
    const placement = await boot(page, PORTRAIT);
    await openGarage(page);
    await expectInside(page, ["cs-cam", "cs-photo", "cs-aero"], "garage portrait");
    expect(await stored(page), "the stored arrangement is unchanged").toEqual(placement);
  });
});

test.describe(`#6596 his placement, landscape ${LANDSCAPE.width}x${LANDSCAPE.height}`, () => {
  test.use({ viewport: { width: LANDSCAPE.width, height: LANDSCAPE.height }, hasTouch: true, isMobile: true });

  test("garage and its Photo Studio clear the side and bottom insets", async ({ page }) => {
    test.setTimeout(240_000);
    const placement = await boot(page, LANDSCAPE);
    await openGarage(page);
    await expectInside(page, GARAGE, "garage landscape");
    // A tab switch swaps the options panel after apply; the clamp follows it (#6596 lists every garage tab).
    await page.evaluate(() => document.getElementById("cs-tab-team")?.click());
    await expectInside(page, GARAGE, "garage landscape, TEAM tab");
    await page.evaluate(() => document.getElementById("cs-photo").click());
    await page.waitForFunction(() => { const s = document.getElementById("photo-studio"); const b = document.getElementById("ps-capture"); return s && !s.hidden && b && b.getBoundingClientRect().width > 0; }, null, { polling: 100, timeout: BOOT_MS });
    await expectInside(page, STUDIO, "photo studio landscape");
    expect(await stored(page), "the stored arrangement is unchanged").toEqual(placement);
  });

  test("lighting tuner: DONE, FREE CAMERA and its rows clear the right inset", async ({ page }) => {
    test.setTimeout(300_000);
    await boot(page, LANDSCAPE);
    await page.evaluate(() => { window.__apex.headless(true); window.__apex.race("bahrain"); });
    await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: TRACK_MS });
    // The walk tests/specs/lighting-tuner-grade.spec.js uses: #pm-lighting is enabled only in the race state.
    await page.evaluate(() => { window.__apex.go(); window.__apex.park(0.1); });
    await page.waitForFunction(() => { const b = document.getElementById("pausebtn"); return !!b && !b.hidden; }, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => {
      document.getElementById("pausebtn").click();
      document.getElementById("pm-settings").click();
      document.getElementById("pm-open-visual").click();
      document.getElementById("pm-lighting").click();
    });
    await page.waitForFunction(() => !document.getElementById("lighting").hidden, null, { polling: 100, timeout: BOOT_MS });
    await expectInside(page, TUNER, "lighting tuner landscape");
  });
});

/** Pause → SETTINGS → DISPLAY → ARRANGE HUD (#11327 H9/H10 browser proofs, #12992). */
async function openArrangeHud(page) {
  await page.evaluate(() => window.__apex.headless(true));
  await page.evaluate(() => window.__apex.race("bahrain"));
  await page.waitForFunction(() => {
    const info = window.__apex?.info();
    return info != null && info.track != null;
  }, null, { polling: 100, timeout: TRACK_MS });
  await page.evaluate(() => { window.__apex.go(); window.__apex.park(0.1); });
  await page.waitForFunction(() => {
    const b = document.getElementById("pausebtn");
    return !!b && !b.hidden;
  }, null, { polling: 100, timeout: BOOT_MS });
  await clickLive(page, "pausebtn");
  await page.waitForFunction(() => !document.getElementById("pausemenu").hidden, null, { polling: 100, timeout: BOOT_MS });
  await page.locator("#pm-settings").click();
  await page.locator("#pmsettings").waitFor({ state: "visible" });
  await page.locator("#pm-open-display").click();
  await page.locator("#pm-hud-details > summary").click();
  await page.locator("#pm-hud-arrange").click();
  await page.waitForFunction(() => document.body.hasAttribute("data-hud-arrange"), null, { polling: 100, timeout: BOOT_MS });
}

test.describe("#12992 Arrange HUD drag — Chromium", () => {
  test.describe("#11315 H9: touch drag survives capture loss on a removed leaf", () => {
    test.use({ ...uiTestOptions({ touch: true, viewport: LANDSCAPE, deviceScaleFactor: 1 }) });

    test("keeps the moved layout and continues the gesture", async ({ page, context }) => {
      test.setTimeout(240_000);
      await bootApex(page, { pre: async (p) => p.addInitScript(() => localStorage.removeItem("apex26.hudLayout")) });
      await page.waitForFunction(() => document.documentElement.hasAttribute("data-booted"), null, { polling: 100, timeout: BOOT_MS });
      await openArrangeHud(page);
      // The finger lands on a real child of the piece and that child leaves mid-drag, so the browser fires its own
      // lostpointercapture (at the document) if the drag captured the leaf and not the piece root (#16046 L7).
      const at = await page.evaluate(() => {
        const root = document.querySelector(".hud-top"), leaf = document.createElement("span");
        leaf.id = "h9-leaf";
        leaf.style.cssText = "position:absolute;inset:0;pointer-events:auto";
        root.appendChild(leaf);
        window.__h9 = [];
        for (const type of ["gotpointercapture", "lostpointercapture"]) {
          document.addEventListener(type, (e) => window.__h9.push([type, e.target === root ? "root" : "other"]), true);
        }
        const r = leaf.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
        return { x, y, hit: document.elementFromPoint(x, y) === leaf };
      });
      expect(at.hit, "the leaf is what the finger lands on").toBe(true);
      const x0 = await page.evaluate(() => HudLayout.get("tower").x);
      const pointerId = 41;
      const { x: cx, y: cy } = at;
      const cdp = await context.newCDPSession(page);
      const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x, y, id: pointerId }],
      });
      await touch("touchStart", cx, cy);
      await touch("touchMove", cx + 80, cy + 20);
      await page.waitForFunction(() => HudLayout.get("tower").x > 1, null, { polling: 50, timeout: BOOT_MS });
      const mid = await page.evaluate(() => HudLayout.get("tower").x);
      expect(mid).toBeGreaterThan(x0 + 1);
      expect(await page.evaluate(() => window.__h9), "the piece root holds the capture").toEqual([["gotpointercapture", "root"]]);
      await page.evaluate(() => {
        document.getElementById("h9-leaf").remove();
        if (typeof GameHud !== "undefined" && GameHud.invalidateFit) GameHud.invalidateFit();
      });
      const afterLoss = await page.evaluate(() => HudLayout.get("tower").x);
      expect(afterLoss).toBeCloseTo(mid, 1);
      await touch("touchMove", cx + 140, cy + 20);
      await touch("touchEnd", cx + 140, cy + 20);
      await page.waitForFunction((prev) => HudLayout.get("tower").x > prev, mid, { polling: 50, timeout: BOOT_MS });
      const settled = await page.evaluate(() => HudLayout.get("tower").x);
      expect(settled).toBeGreaterThan(mid);
      await expect(page.locator("#hud-arrange-undo")).not.toBeDisabled();
    });
  });

  test.describe("#11315 H10: non-primary mouse buttons", () => {
    test.use({ ...uiTestOptions({ touch: false, viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 }) });

    test("right and middle press start no drag; primary still drags", async ({ page }) => {
      test.setTimeout(240_000);
      await bootApex(page, { pre: async (p) => p.addInitScript(() => localStorage.removeItem("apex26.hudLayout")) });
      await page.waitForFunction(() => document.documentElement.hasAttribute("data-booted"), null, { polling: 100, timeout: BOOT_MS });
      await openArrangeHud(page);
      const box = await page.locator("#minimap").boundingBox();
      expect(box).not.toBeNull();
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      const x0 = await page.evaluate(() => HudLayout.get("map").x);
      for (const button of ["right", "middle"]) {
        await page.mouse.move(cx, cy);
        await page.mouse.down({ button });
        await page.mouse.move(cx + 120, cy + 40);
        await page.mouse.up({ button });
        expect(await page.evaluate(() => HudLayout.get("map").x)).toBe(x0);
        await expect(page.locator("#hud-arrange-undo")).toBeDisabled();
      }
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx + 80, cy + 20);
      await page.mouse.up();
      await page.waitForFunction((start) => HudLayout.get("map").x > start + 1, x0, { polling: 50, timeout: BOOT_MS });
    });
  });
});
