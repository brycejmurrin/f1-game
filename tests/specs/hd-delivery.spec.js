// @ts-check
// HD delivery gate (#7919 C0): the owner's iPhone 15 never fetches anything under assets/hd/. Two phone contexts on
// his newest settings export, one as exported and one with APEX forced into storage (gfxPreset extreme + gfxApex, the
// strongest stored ask), boot to the title, open GRAPHICS, load and start a race. Every request either context makes
// is recorded; none may name assets/hd/, and GfxQuality.hdUrl() must answer null in the page. The open path (APEX on
// a desktop-class TLX) and the sw.js exclusions are pinned in node: tests/unit/hd-delivery.test.mjs.
import { test, expect } from "@playwright/test";
import { openBrycePhone } from "../../tools/lib/bryce-phone.mjs";
import { waitApex } from "../helpers/fixtures.js";

const BOOT = 90000;
const HD = /\/assets\/hd\//;

/** One phone run; resolves to the HD requests seen and what the gate said in the page. */
async function runPhone(browser, baseURL, forceApex) {
  const { context, page } = await openBrycePhone(browser, { window: "standalone", dpr: 1, profile: "live" });
  const hd = [];
  context.on("request", (r) => { if (HD.test(r.url())) hd.push(r.url()); });
  // Belt and braces: a request that slips past the listener still never reaches a byte.
  await context.route(HD, (route) => { hd.push(route.request().url()); return route.fulfill({ status: 404, body: "" }); });
  await context.addInitScript((apex) => {
    window.__TEST_MODE = true;
    try {
      localStorage.setItem("apex26.gfxBackend", "webgl2");
      if (apex) { localStorage.setItem("apex26.gfxPreset", JSON.stringify("extreme")); localStorage.setItem("apex26.gfxApex", "true"); }
    } catch (_) { /* storage refused: the gate read below still answers */ }
  }, forceApex);
  page.setDefaultTimeout(30000);
  try {
    await page.goto(String(baseURL), { waitUntil: "domcontentloaded", timeout: BOOT });
    await waitApex(page, () => window.__apex && window.__apex.race && document.documentElement.hasAttribute("data-booted"), { polling: 100, timeout: BOOT });
    const gate = await page.evaluate(() => {
      // A top-level classic-script const: in the global lexical scope, not a property of window.
      // @ts-ignore
      const Q = GfxQuality;
      Q.refresh();   // what opening GRAPHICS repaints
      return { delivery: Q.hdDelivery(), url: Q.hdUrl("pack/probe.ktx2"), mobile: !!(/** @type {any} */ (globalThis).GLX || {}).isMobile };
    });
    await page.evaluate(() => window.__apex.race("monza", "day", "dry"));
    await waitApex(page, () => window.__apex.info() && window.__apex.info().track === "monza", { polling: 100, timeout: BOOT });
    await page.evaluate(() => { window.__apex.go(); });
    await page.waitForSelector("#hud:not([hidden])", { timeout: BOOT });
    // Idle prefetch (ensureRaceSession at 9s, ensureCircuit) can fetch after a fixed
    // frame count. Wait until nothing is in flight and no idle prefetch is queued.
    await waitApex(page, () => window.__apex.lazyIdle(), { polling: 100, timeout: BOOT });
    const late = await page.evaluate(() => performance.getEntriesByType("resource").map((e) => e.name).filter((u) => /\/assets\/hd\//.test(u)));
    return { hd: [...hd, ...late], gate };
  } finally {
    await context.close();
  }
}

test.describe("HD delivery gate (#7919 C0)", () => {
  test.setTimeout(240000);
  for (const forceApex of [false, true]) {
    test(`iPhone 15 profile${forceApex ? " with APEX forced into storage" : ""} never fetches assets/hd/`, async ({ browser, baseURL }) => {
      const { hd, gate } = await runPhone(browser, baseURL, forceApex);
      expect(gate.mobile, "the emulated phone reads as a phone").toBe(true);
      expect(gate.delivery, "GfxQuality.hdDelivery() on a phone").toBe(false);
      expect(gate.url, "GfxQuality.hdUrl() on a phone").toBeNull();
      expect(hd, "requests under assets/hd/").toEqual([]);
    });
  }
});
