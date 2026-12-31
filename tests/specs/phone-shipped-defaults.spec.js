// @ts-check
// Integration coverage for js/ui/scale.js, js/ui/screen-looks.js and js/ui/title-layout.js.
// Compare a clean phone with the appearance and size settings from the November 20
// export at the same viewport and safe-area insets. Compare painted boxes within
// one CSS pixel for rounding. Both contexts use the exported phone button size.
import { rotateIPhone15 } from "../helpers/iphone15.mjs";
import { test, expect } from "@playwright/test";
import { openBrycePhone, ownerStore, storeEntries } from "../../tools/lib/bryce-phone.mjs";
import { settleInPage } from "../helpers/title-fit.mjs";

const EXPORT_FILE = "tests/data/phone-appearance-2026-11-20.json";
const BOOT = 60000;
/** car-studio/garage.mjs adds its rows by dynamic import after these screens show: wait for its ready flag, never
 *  for frames, or one context measures before the rows land and the other after (#13047, tip-red signature C). */
const picker = (p) => p.waitForFunction(() => document.documentElement.dataset.modelPicker === "ready", null, { polling: 100, timeout: BOOT });
/** Per screen: how a player opens it from the title, and the boxes compared. */
const MENUS = [
  { id: "title", open: async () => {}, ids: ["menu-buttons", "menu-retention", "mb-career", "mb-race", "mb-garage", "mb-data", "mb-photo", "mb-settings", "mb-saves"] },
  { id: "select", open: async (p) => { await p.click("#mb-race"); await p.waitForSelector("#select:not([hidden])"); await picker(p); },
    ids: ["sel-inner", "select-title", "sel-track-search", "sel-map-btn", "sel-back", "sel-car", "sel-go"] },
  { id: "race settings", open: async (p) => { await p.click("#mb-race"); await p.waitForSelector("#select:not([hidden])"); await p.click("#sel-go"); await p.waitForSelector("#race-settings:not([hidden])"); await picker(p); },
    ids: ["dlg-racesettings", "rs-laps-prev", "rs-laps-sel", "rs-laps-next", "rs-weather-next", "rs-cancel", "rs-go"] },
  { id: "garage", open: async (p) => { await p.click("#mb-garage"); await p.waitForSelector("#carsetup:not([hidden]) #cs-category"); await p.waitForFunction(() => { const b = document.getElementById("cs-done"); return b && b.getBoundingClientRect().width > 0; }, null, { polling: 100 }); await picker(p); },
    ids: ["cs-category", "cs-options"] },
  { id: "designer", open: async (p) => { await p.click("#mb-designer"); await p.waitForSelector("#trackdesigner:not([hidden])"); await p.waitForFunction(() => typeof TrackDesigner !== "undefined" && TrackDesigner.isOpen() && !TrackDesigner.state().pending, null, { polling: 100 }); },
    // No #td-title: a sideways phone seats the foot inside at every UI SIZE (#16042), and that layout has no title bar (css/editor.css).
    ids: ["td-close", "td-tab-design", "td-tab-library", "td-tab-howto", "td-pane-design"] },
];
const HUD_IDS = ["btn-throttle", "btn-brake", "btn-aero", "pausebtn"];
const PAUSE_IDS = ["pm-resume", "pm-restart", "pm-settings", "pm-strategy", "pm-recover", "pm-quit"];

/** In-page: painted box of each id as [left, top, width, height, font px], or null when it is not painted. */
function rectsInPage(ids) {
  const out = {};
  for (const id of ids) {
    const el = document.getElementById(id);
    const r = el && (!el.checkVisibility || el.checkVisibility()) ? el.getBoundingClientRect() : null;
    out[id] = r && r.width > 0 ? [r.left, r.top, r.width, r.height, parseFloat(getComputedStyle(el).fontSize) * (el.currentCSSZoom || 1)] : null;
  }
  return { rects: out, page: [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight] };
}

/** In-page: resolve once the compared boxes and body density are unchanged for `frames` frames (cap 600). */
function quietInPage({ ids, frames }) {
  return new Promise((done) => {
    let last = "", stable = 0, n = 0;
    const tick = () => {
      n++;
      const key = document.body.dataset.density + "|" + ids.map((id) => {
        const el = document.getElementById(id), r = el && el.getBoundingClientRect();
        return r ? [r.left, r.top, r.width, r.height, getComputedStyle(el).fontSize, el.dataset.density].join(",") : "-";
      }).join(";");
      if (key === last) { if (++stable >= frames) return done(n); } else { stable = 0; last = key; }
      if (n > 600) return done(-n);
      requestAnimationFrame(tick);
    };
    tick();
  });
}

/** In-page (#5578): every title door whose label or icon does NOT follow the door's font-size in the same frame. The row
 *  tier measures labels the moment a size lands; a transition on an inherited font-size hands it the previous one. */
function labelLagInPage() {
  const late = [];
  for (const b of document.querySelectorAll("#menu-buttons .bigbtn")) {
    if (!(b.getBoundingClientRect().width > 0)) continue;
    b.style.fontSize = "30px";
    for (const e of b.querySelectorAll("span, .btn-ico")) if (getComputedStyle(e).fontSize !== "30px" && !e.closest(".mb-sub") && !e.style.fontSize) late.push(b.id + " " + (e.className.baseVal ?? e.className ?? e.tagName) + " " + getComputedStyle(e).fontSize);
    b.style.fontSize = "";
  }
  return { motion: document.documentElement.dataset.motion || null, late };
}

async function bootPhone(browser, baseURL, entries) {
  const { context, page, cdp, preset } = await openBrycePhone(browser, { window: "standalone", dpr: 1, profile: false });
  await context.addInitScript((e) => {
    window.__TEST_MODE = true;
    try {
      if (!localStorage.getItem("__5358-seeded")) { for (const [k, v] of Object.entries(e)) localStorage.setItem(k, v); localStorage.setItem("__5358-seeded", "1"); }
      localStorage.setItem("apex26.gfxBackend", "webgl2");
    } catch (_) { /* storage refused: the read-back below fails loudly */ }
  }, entries);
  page.setDefaultTimeout(20000);
  const load = async () => {
    await page.goto(String(baseURL), { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.waitForFunction(() => window.__apex && window.__apex.race && document.documentElement.hasAttribute("data-booted"), null, { polling: 100, timeout: BOOT });
    await page.evaluate(() => window.__apex.headless(true));   // geometry, not frames
  };
  return { context, page, cdp, preset, load };
}

/** Every screen's boxes for one profile. */
async function measure(browser, baseURL, entries) {
  const { context, page, load } = await bootPhone(browser, baseURL, entries);
  const out = {};
  try {
    for (const s of MENUS) {
      await load();
      await s.open(page);
      // Paint gate: the first compared id has a real box (replaces a fixed 500 ms sleep).
      await page.waitForFunction((id) => {
        const el = document.getElementById(id);
        const r = el && el.getBoundingClientRect();
        return !!(r && r.width > 0 && r.height > 0);
      }, s.ids[0], { polling: 50, timeout: BOOT });
      // The title's row tier reads label widths, so it is only final once the web fonts are in and the fit is quiet.
      // The 5-row, 264 px title against 7 rows, 362 px (CI runs 43764591144, 43963990479) was not this wait: under
      // MOTION REDUCED a label lagged its door's font-size by a frame (#5578, css/responsive.css); `lag` holds that.
      if (s.id === "title") { await page.waitForFunction(() => document.fonts.status === "loaded", null, { polling: 100, timeout: BOOT }); await page.evaluate(settleInPage, 12); }
      // Every other sheet is only final once its fit is quiet too (Pages 44573978727: sheet-shape settles density after the
      // screen shows, and the paint gate alone sampled #dlg-racesettings mid-fit, in either direction).
      else await page.evaluate(quietInPage, { ids: s.ids, frames: 6 });
      out[s.id] = await page.evaluate(rectsInPage, s.ids);
      if (s.id === "title") out.lag = await page.evaluate(labelLagInPage);
      if (s.id === "garage") out.done = await page.evaluate(() => document.getElementById("cs-done").getBoundingClientRect().height);
    }
    await load();
    out.vars = await page.evaluate(() => { const cs = getComputedStyle(document.documentElement); return { ui: cs.getPropertyValue("--ui-scale").trim(), btn: cs.getPropertyValue("--hud-btn-scale").trim(), hud: cs.getPropertyValue("--hud-scale").trim() }; });
    out.stored = await page.evaluate(() => Object.keys(localStorage).filter((k) => /^apex26\.(uiScale|hudBtnScale|hudScale|titleLayout|look[A-Z]\w+)$/.test(k)).sort());
    await page.evaluate(async () => { await window.__apex.race("monza", null, null, { grid: "tier" }); });
    await page.waitForFunction(() => window.__apex.info().track === "monza", null, { polling: 100, timeout: 90000 });
    await page.evaluate(() => { window.__apex.go(); window.__apex.jump(0.2, 45); window.__apex.snapCam(); window.__apex.freeze(true); });
    await page.waitForSelector("#hud:not([hidden])");
    // Pedals painted (replaces a fixed 800 ms sleep after #hud).
    await page.waitForFunction((id) => {
      const el = document.getElementById(id);
      const r = el && el.getBoundingClientRect();
      return !!(r && r.width > 0);
    }, HUD_IDS[0], { polling: 50, timeout: BOOT });
    out.hud = await page.evaluate(rectsInPage, HUD_IDS);
    await page.evaluate(() => document.getElementById("pausebtn").click());
    await page.waitForSelector("#pausemenu:not([hidden])");
    // RESUME painted (replaces a fixed 500 ms sleep after #pausemenu).
    await page.waitForFunction((id) => {
      const el = document.getElementById(id);
      const r = el && el.getBoundingClientRect();
      return !!(r && r.width > 0);
    }, PAUSE_IDS[0], { polling: 50, timeout: BOOT });
    out.pause = await page.evaluate(rectsInPage, PAUSE_IDS);
  } finally { await context.close().catch(() => {}); }
  return out;
}

test.describe("a clean phone profile paints what the owner's 2026-11-20 appearance export paints (852x393)", () => {
  test("title, select, race settings, garage, designer, HUD dock and pause: the same boxes", async ({ browser, baseURL }) => {
    test.setTimeout(600_000);
    const clean = await measure(browser, baseURL, {});
    const his = await measure(browser, baseURL, storeEntries(ownerStore({ file: EXPORT_FILE }).store));

    expect(his.vars, "his export reached the page").toEqual({ ui: "0.7", btn: "1.4325", hud: "1" });
    expect(clean.vars, "a clean phone ships the exported UI and button scales").toEqual({ ui: "0.7", btn: "1.4325", hud: "1" });
    expect(clean.stored, "and a clean profile stored none of them: they are defaults, not writes").toEqual([]);

    // #5578: the suite runs MOTION REDUCED (playwright.config.js reducedMotion), where the title's doors must still hand
    // the fit their CURRENT label size. Before the fix every door's label read its previous font-size for one frame.
    for (const [who, m] of [["clean", clean], ["his export", his]]) {
      const hero = m.title.rects["mb-career"], retention = m.title.rects["menu-retention"];
      // Career leads the column; a shown CONTINUE takes the other half of its row (#14215).
      expect(Math.abs(hero[0] - retention[0]), who + ": Career starts the menu column (skewed corners included)").toBeLessThanOrEqual(6);
      expect(hero[2], who + ": Career spans at least half the menu column").toBeGreaterThanOrEqual(retention[2] / 2 - 8);
      expect(retention[1], who + ": the challenges follow Career").toBeGreaterThanOrEqual(hero[1] + hero[3] - 1);
      expect(m.lag.motion, `${who}: this spec boots with MOTION REDUCED (the state #5578 needs)`).toBe("reduce");
      expect(m.lag.late, `${who}: a title door's label and icon follow the door's font-size in the same frame`).toEqual([]);
    }

    const screens = [...MENUS.map((s) => [s.id, s.ids]), ["hud", HUD_IDS], ["pause", PAUSE_IDS]];
    for (const [id, ids] of screens) {
      for (const k of ids) {
        const a = clean[id].rects[k], b = his[id].rects[k];
        expect(b, `${id} #${k} is painted with his export`).not.toBeNull();
        expect(a, `${id} #${k} is painted on a clean profile`).not.toBeNull();
        const worst = Math.max(...a.map((n, i) => Math.abs(n - b[i])));
        expect(worst, `${id} #${k}: clean [${a.map((n) => n.toFixed(1))}] vs his [${b.map((n) => n.toFixed(1))}] (left, top, width, height, font px)`).toBeLessThanOrEqual(1);
      }
      expect(clean[id].page, `${id}: the page does not scroll on a clean profile`).toEqual([0, 0]);
    }
    expect(clean.done, "garage DONE keeps the 44 px tap floor on a clean profile").toBeGreaterThanOrEqual(44);
  });
});

test("the title Button Style setting survives rotation and reload", async ({ browser, baseURL }) => {
  const { context, page, cdp, load } = await bootPhone(browser, baseURL, {});
  const rotate = async (orientation) => {
    await rotateIPhone15(page, cdp, orientation);
    await expect(page.locator("body")).toHaveAttribute("data-shape", orientation === "standalone" ? "wide" : "tall");
  };
  const paint = () => page.locator("#mb-career, #mb-race, #mb-settings").evaluateAll(buttons =>
    buttons.map(button => {
      const css = getComputedStyle(button);
      return { id: button.id, fill: css.backgroundColor, image: css.backgroundImage, ink: css.color, font: css.fontStyle, transform: css.transform };
    }));
  // A reference read while a door's colour transition is still running (0.01 ms under reduce, but it ends on
  // the next animation tick) holds the old shape's colours, and no later poll matches it (#5976, CI 44857761296).
  const still = () => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"
    || !["mb-career", "mb-race", "mb-settings"].includes(/** @type {any} */ (a.effect)?.target?.id)), null, { polling: "raf" });
  const choose = async (current, next) => {
    await page.locator("#mb-settings").tap();
    await page.locator("#pm-open-appearance").tap();
    const selector = page.locator("#ap-menu-customization").getByRole("combobox", { name: "TITLE BUTTON STYLE", exact: true });
    await expect(selector).toBeVisible();
    if (current === "auto") {
      for (const [id, name] of [["menu", "MENU ACCENT"], ["hud", "HUD ACCENT"]]) {
        await expect(page.locator("#pm-" + id + "accent-sel")).toHaveAccessibleName(name);
        await expect(page.locator("#pm-" + id + "accent-hex")).toHaveAttribute("aria-labelledby", "pm-" + id + "accent-hex-label");
        await expect(page.locator("#pm-" + id + "accent-hex-label")).toHaveText("CUSTOM " + id.toUpperCase());
      }
    }
    await expect(selector).toHaveValue(current);
    await selector.selectOption(next);
    await page.locator("#pm-settings-close").tap();
    await page.locator("#pm-settings-close").tap();
    await expect(page.locator("#mb-race")).toBeVisible();
  };

  try {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await load();
    await rotate("standalone");
    await expect(page.locator("#mb-race")).toHaveCSS("font-style", "italic");
    await still();
    const racing = await paint();
    await rotate("portrait");
    await expect(page.locator("#mb-race")).toHaveCSS("font-style", "normal");
    await still();
    const flat = await paint();

    await choose("auto", "racing");
    await expect.poll(paint).toEqual(racing);
    await rotate("standalone");
    await expect.poll(paint).toEqual(racing);

    await choose("racing", "flat");
    await expect.poll(paint).toEqual(flat);
    await load();
    await expect.poll(paint).toEqual(flat);
    await rotate("portrait");
    await expect.poll(paint).toEqual(flat);

    await choose("flat", "auto");
    await expect.poll(paint).toEqual(flat);
    await rotate("standalone");
    await expect.poll(paint).toEqual(racing);
  } finally { await context.close(); }
});

test("every PADDOCK action and CLOSE can be reached by scrolling and tapped, and the sheet is centred (852x393, #15660)", async ({ browser, baseURL }) => {
  const { context, page, cdp, load } = await bootPhone(browser, baseURL, {});
  /** One upward finger drag in the body's left padding. Raw touch events: synthesizeScrollGesture is a no-op headless. */
  const swipeUp = async () => {
    const body = await page.locator("#paddock-body").boundingBox();
    if (!body) return;
    const x = body.x + 6, from = body.y + body.height - 20;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: from }] });
    for (let i = 1; i <= 8; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: from - i * 12 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  /** Scroll the sheet as a player does until `sel` owns its own centre and is still, then tap there. locator.tap() is no
   *  proof: it scrolls an overflow:hidden box, which no finger can. */
  const reachAndTap = async (/** @type {string} */ sel) => {
    let was = "", at = { x: 0, y: 0 };
    await expect.poll(async () => {
      const r = await page.evaluate((s) => {
        const el = [...document.querySelectorAll("#paddock-sheet button")].find((b) => "#" + b.id === s || b.textContent === s);
        if (!el) return null;
        const b = el.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
        const top = document.elementFromPoint(x, y);
        return { x, y, hit: !!top && el.contains(top), whole: b.top >= 0 && b.bottom <= innerHeight };
      }, sel);
      if (!r) return "missing";
      if (!r.hit || !r.whole) {
        await swipeUp();
        was = "";
        return "out of reach";
      }
      const now = r.x + "," + r.y, still = now === was;
      was = now; at = { x: r.x, y: r.y };
      return still ? "ready" : "moving";
    }, { message: sel + " can be reached", timeout: 15000, intervals: [100] }).toBe("ready");
    await page.touchscreen.tap(at.x, at.y);
  };
  const open = async () => {
    await page.locator("#mb-paddock").tap();
    await expect(page.locator("#paddock-sheet")).toBeVisible();
  };
  try {
    await load();
    expect(await page.evaluate(() => [innerWidth, innerHeight])).toEqual([852, 393]);
    await open();
    const box = await page.locator("#paddock-sheet > .sheet").boundingBox();
    if (!box) throw new Error("the sheet has no box");
    expect(Math.abs(box.x - (852 - box.x - box.width)), "the sheet is centred between equal insets").toBeLessThanOrEqual(1);
    expect(box.y, "the sheet starts on screen").toBeGreaterThanOrEqual(0);
    expect(box.y + box.height, "the sheet ends on screen").toBeLessThanOrEqual(393);

    const status = page.locator("#paddock-status");
    await reachAndTap("CREATE PADDOCK");
    await expect(status).toHaveText("Enter a league name and display name.");
    await reachAndTap("JOIN FROM LINK");
    await expect(status).toHaveText("That invite is incomplete or invalid.");
    await reachAndTap("#paddock-close");
    await expect(page.locator("#paddock-sheet")).toBeHidden();

    // The league view, longer than the first. The scroll above does not carry over to a reopened sheet.
    await open();
    expect(await page.locator("#paddock-body").evaluate((el) => el.scrollTop), "a reopened sheet starts at its top").toBe(0);
    await page.locator("#paddock-create-name").fill("Zed Club");
    await page.locator("#paddock-display-name").fill("Zoe");
    await reachAndTap("CREATE PADDOCK");
    await expect(page.locator("#paddock-copy")).toBeAttached();
    await reachAndTap("#paddock-copy");
    await reachAndTap("#paddock-import");
    await expect(page.locator("#paddock-import-status")).toHaveText("That code is incomplete or invalid.");
    await reachAndTap("#paddock-close");
    await expect(page.locator("#paddock-sheet")).toBeHidden();
  } finally { await context.close(); }
});
