// @ts-check
// BUTTON SIZE IN A PORTRAIT RACE (#5061). RACE IN PORTRAIT on the rotate gate is a shipped path, and
// every --hud-btn-scale rule sat inside the landscape media block: the portrait ladder painted
// 76 / 84 px at any setting. css/touch-controls.css now sizes the ladder from the slider relative to
// the touch default (1.25), and js/ui/hud.js (capPortrait) keeps the gear cluster and TYRES between
// the button columns as they grow.
//
// The sizes below are EXACT: a ladder px is 76 (pedals, taps) or 84 (steer arrows) times
// slider / 125, and neither phone here reaches the --btn-room cap at 143 % (the owner's setting,
// tests/data/settings-live-export-2026-11-10.json). Landscape is not measured here: nothing in the
// landscape block changed, and hud-layout.spec.js / touch-buttons.spec.js hold it.
//
// Keep this file under 10 tests (tests/helpers/touch-input.js says why).
import fs from "node:fs";
import { test, expect } from "@playwright/test";
import { BOOT_MS } from "../helpers/fixtures.js";
import { analyzeOverlap, probeHudElements } from "../../tools/lib/hud-geometry.mjs";
import { HUD_TARGETS } from "../../tools/lib/hud-survey-matrix.mjs";
import { BRYCE_WINDOWS } from "../../tools/lib/bryce-phone.mjs";

const PHONES = [
  { name: "phone-portrait-390", w: 390, h: 844, sal: 0, sar: 0, sat: 47, sab: 34 },
  { name: "phone-portrait-360", w: 360, h: 740, sal: 0, sar: 0, sat: 0, sab: 0 },
];
const HELD = ["btn-throttle", "btn-brake", "btn-steer-left", "btn-steer-right"];
const BASE = { "btn-throttle": 76, "btn-brake": 76, "btn-steer-left": 84, "btn-steer-right": 84 };
const LADDER_SCALE = 1.25;   // base units of the original portrait ladder

/** A portrait race the player chose (RACE IN PORTRAIT), steer BUTTONS, chase camera, HUD frozen. */
async function portraitRace(page, v, btnScale, seed = {}) {
  await page.addInitScript(([btn, extra]) => {
    try { for (const [k, val] of Object.entries(extra)) localStorage.setItem("apex26." + k, JSON.stringify(val)); } catch (_) { /* storage blocked */ }
    try {
      localStorage.setItem("apex26.portraitOk", "1");
      localStorage.setItem("apex26.steerMode", JSON.stringify("buttons"));
      localStorage.setItem("apex26.manual", "false");
      localStorage.setItem("apex26.textSize", '"normal"');
      localStorage.setItem("apex26.uiContrast", '"off"');
      localStorage.setItem("apex26.homeScene", '"garage"');
      localStorage.setItem("apex26.camMode", "3");
      localStorage.setItem("apex26.radioChat", JSON.stringify("off"));
      localStorage.setItem("apex26.commentary", JSON.stringify("off"));
      if (btn != null) localStorage.setItem("apex26.hudBtnScale", JSON.stringify(btn));
    } catch (_) { /* storage blocked */ }
  }, [btnScale, seed]);
  await page.goto("/");
  await page.waitForFunction(() => window.__apex != null && window.__apex.race, null, { polling: 100, timeout: BOOT_MS });
  await page.addStyleTag({ content: `:root{--sal:${v.sal}px;--sar:${v.sar}px;--sat:${v.sat}px;--sab:${v.sab}px;}` });
  await page.evaluate(() => window.__apex.race("monza"));
  await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: BOOT_MS });
  await page.evaluate(() => {
    const a = window.__apex;
    a.go(); a.freeze(true); a.headless(true); a.camera("chase");
    document.body.classList.add("rotate-ok");
    if (a.tyres) a.tyres({ level: "real" });
  });
  await refit(page);
}

/** Force the HUD fit (updateHud returns early while frozen) and wait until every held control has a box. */
async function refit(page) {
  await page.waitForFunction((ids) => {
    const tyre = document.getElementById("hud-tyre");
    if (tyre) tyre.hidden = false;
    try { GameHud.invalidateFit(); window.__apex.jump(0.15, 60, 0); } catch (_) { return false; }
    return ids.every((id) => { const e = document.getElementById(id); return e && !e.hidden && e.getBoundingClientRect().width > 0; });
  }, HELD, { polling: 100, timeout: 30_000 });
  // Two more fits: the cap pass and the paint pass each read what the other published.
  for (let i = 0; i < 2; i++) await page.evaluate(() => { GameHud.invalidateFit(); window.__apex.jump(0.15, 60, 0); });
}

const sizes = (page) => page.evaluate((ids) => Object.fromEntries(ids.map((id) => {
  const r = document.getElementById(id).getBoundingClientRect();
  return [id, [r.width, r.height]];
})), HELD);

async function setButtonSize(page, pct) {
  await page.evaluate((p) => window.__apex.btnScale(p), pct);
  await refit(page);
}

for (const v of PHONES) {
  test.describe(`portrait race BUTTON SIZE (${v.name})`, () => {
    test.setTimeout(300_000);
    test.use({ viewport: { width: v.w, height: v.h }, hasTouch: true });

    test("the default matches the phone export and older explicit values retain their exact size", async ({ page }) => {
      await portraitRace(page, v, null);
      expect(await page.evaluate(() => document.body.classList.contains("steer-buttons"))).toBe(true);
      const unset = await sizes(page);
      await setButtonSize(page, 143.25);
      expect(await sizes(page), "the unset phone paints the exported 143.25% physical size").toEqual(unset);

      await setButtonSize(page, 100);
      const at100 = await sizes(page);
      await setButtonSize(page, 143);
      const at143 = await sizes(page);
      for (const id of HELD) {
        const want100 = BASE[id] * 1 / LADDER_SCALE, want143 = BASE[id] * 1.43 / LADDER_SCALE;
        // 1/64 px is Chromium's layout unit: the only slack an exact size can need.
        expect(Math.abs(at100[id][0] - want100), `${id} width at 100 %: ${at100[id][0]} vs ${want100}`).toBeLessThanOrEqual(1 / 64);
        expect(Math.abs(at143[id][0] - want143), `${id} width at 143 %: ${at143[id][0]} vs ${want143}`).toBeLessThanOrEqual(1 / 64);
        expect(at100[id][1], `${id} is round at 100 %`).toBe(at100[id][0]);
        expect(at143[id][1], `${id} is round at 143 %`).toBe(at143[id][0]);
        expect(at143[id][0]).toBeGreaterThan(at100[id][0]);
      }
    });

    for (const hud of [100, 150]) {
      test(`143 % at HUD ${hud} %: every control and readout on screen, none overlapping`, async ({ page }) => {
        await portraitRace(page, v, 143);
        await page.evaluate((h) => window.__apex.hudScale(h), hud);
        await refit(page);
        const recs = await page.evaluate(probeHudElements, { targets: HUD_TARGETS.map((t) => ({ ...t })), fonts: true });
        const r = analyzeOverlap(recs, v.w, v.h, v);
        const boxes = recs.filter((e) => e.visible).map((e) => `${e.key} ${e.x.toFixed(1)},${e.y.toFixed(1)},${e.r.toFixed(1)},${e.b.toFixed(1)}`);
        expect(r.count, "the five-high column, both arrows, CAM and PAUSE are measured").toBeGreaterThanOrEqual(9);
        expect(r.overlaps, JSON.stringify(boxes)).toEqual([]);
        expect(r.hudClash, JSON.stringify(boxes)).toEqual([]);
        expect(r.unsafe, JSON.stringify(boxes)).toEqual([]);
      });
    }
  });
}

// BRYCE'S PORTRAIT CELL (#8623 N2): 393x852, his live export's custom dock (120 % steer pair, the taps column beside
// the pedals) at the factory BUTTON SIZE (at 130 the docks never meet, so the cell would prove nothing). The two docks
// were 402 px on a 393 px row (OT / AERO on STEER RIGHT) and the squeezed gear row's cap painted SPEED / ERS / OT /
// AERO at 6.9 px. The phone's shipped HudElements hide those readouts, so every element is switched on (as hud-survey
// does). The fit must hold one fixed point (js/ui/hud.js fitPortraitDocks: DockLayout's re-clamp once made it cycle
// 0.94 <-> off), no control or readout may overlap, and the seeded readouts paint at the 10 px READABLE_Z floor.
test.describe("portrait race on Bryce's custom dock (bryce-portrait)", () => {
  const win = BRYCE_WINDOWS.portrait, n = win.insets;
  const v = { name: "bryce-portrait", w: win.width, h: win.height, sal: n.left, sar: n.right, sat: n.top, sab: n.bottom };
  const live = JSON.parse(fs.readFileSync(new URL("../data/settings-live-export-2026-11-26.json", import.meta.url), "utf8")).settings;
  test.setTimeout(300_000);
  test.use({ viewport: { width: v.w, height: v.h }, hasTouch: true });
  test("the docks share the row and the readouts paint >= 10 px", async ({ page }) => {
    await portraitRace(page, v, null, { dockLayout: live.driving.dockLayout, hudLayout: live.hud.hudLayout });
    await page.evaluate(() => { for (const [id] of HudElements.ELEMENTS) HudElements.set(id, true); });
    const state = () => page.evaluate(() => JSON.stringify([document.documentElement.style.getPropertyValue("--hud-z-dock-p"),
      ...["btn-ot", "btn-aero", "btn-steer-left", "btn-steer-right", "btn-throttle", "btn-brake"].map((id) => {
        const r = document.getElementById(id).getBoundingClientRect();
        return [Math.round(r.left), Math.round(r.right), Math.round(r.top)];
      })]));
    const seen = [];
    for (let i = 0; i < 8; i++) { await refit(page); seen.push(await state()); }
    expect(new Set(seen.slice(-4)).size, `the dock fit settles on one fixed point: ${seen.join(" / ")}`).toBe(1);
    const recs = await page.evaluate(probeHudElements, { targets: HUD_TARGETS.map((t) => ({ ...t })), fonts: true });
    const r = analyzeOverlap(recs, v.w, v.h, v);
    const boxes = recs.filter((e) => e.visible).map((e) => `${e.key} ${e.x.toFixed(1)},${e.y.toFixed(1)},${e.r.toFixed(1)},${e.b.toFixed(1)} ${e.minFontPx}`);
    expect(await page.evaluate(() => !!document.querySelector("#dock-right[data-dock-custom]")), "the export's dock is custom").toBe(true);
    expect(r.overlaps, JSON.stringify(boxes)).toEqual([]);
    expect(r.hudClash, JSON.stringify(boxes)).toEqual([]);
    for (const key of ["speed", "energy", "ot", "aero"]) {
      const e = recs.find((x) => x.key === key && x.visible);
      expect(e, `${key} is painted: ${JSON.stringify(boxes)}`).toBeTruthy();
      expect(e.minFontPx, `${key} "${e.minFontText}" paints >= 10 px`).toBeGreaterThanOrEqual(10);
    }
  });
});
