// @ts-check
// The GARAGE active-aero demo. This exists because the feature shipped looking
// broken: the button said X-MODE and the car did not visibly change, and nothing
// in the suite could have caught it. The garage animation used to live entirely
// inside the rAF render, and a headless page composites no frames — measured,
// requestAnimationFrame fires ZERO times per second here — so the ease was
// unobservable from a test. __apex.garageStep() drives it directly instead.
//
// ONE BOOT PER WORKER (sharedTest): six boots became none. openGarage() walks
// the shared page back to the title and in through #mb-garage, which resets
// the camera on every visit (js/game.js openGarage: turntable, default
// distance, panel shut) — that part a fresh boot never had to do for us. The
// FLAP is different: setupPreviewXOn/AeroX are module-level and nothing on
// the way in touches them, so a test that left X open would hand the next one
// an open flap. The opener shuts it the way the game does (garageAero(false)
// plus the ease, which clamps to exactly 0).
//
// openGarage always peels to the title and re-enters (that visit is what
// resets the turntable — skipping it left spin=false and broke "AIMS at the
// rear wing" on CI #3233). It retries the enter up to three times, and treats
// "#carsetup already showing" after a wait timeout as success: soft-present
// ReadPixels stalls can make waitForFunction miss a bay that is already up
// (Selected specs 2026-09-09).
import { pickGarageCategory } from "../helpers/garage-ui.js";
import { sharedTest as test, expect } from "../helpers/fixtures.js";
import { toMenu } from "../helpers/shared-page.js";

const LANDSCAPE = { width: 844, height: 390 };

async function clickId(page, id) {
  await page.evaluate((i) => {
    const el = document.getElementById(i);
    if (!el) throw new Error("garage-aero: missing #" + i);
    el.click();
  }, id);
}

async function garageOpen(page) {
  return page.evaluate(() => {
    const el = document.getElementById("carsetup");
    return !!(el && !el.hidden);
  });
}

async function waitGarage(page, ms) {
  // Wall-clock polling — default rAF polling never fires under SwiftShader
  // (docs/TESTING.md). Soft-present ReadPixels can still stall the main
  // thread for seconds; a single long wait cannot recover a swallowed click.
  await page.waitForFunction(() => {
    const el = document.getElementById("carsetup");
    return el && !el.hidden;
  }, null, { polling: 100, timeout: ms });
}

async function openGarage(page, keepFlap = false) {
  // Always title → #mb-garage. Re-entry resets the turntable (js/game.js
  // openGarage); short-circuiting when already open left spin=false and failed
  // "AIMS at the rear wing" on harden CI #3233.
  // evaluate click, not locator.click: a Playwright click on the title flyby
  // costs 80-113 s (docs/TESTING.md) and was the 120 s Selected-specs timeout
  // on 1e94cdf0 (garage-aero "MOVES the wing" 146 s / "WHOLE-CAR preset" 125 s).
  // Retry the enter (same shape as tools/shot/probe-page.mjs openGarage):
  // a click that never landed cannot be fixed by waiting longer. After a wait
  // timeout, if #carsetup is showing anyway, accept it — ReadPixels stalls can
  // block the poll while the bay is already up (Selected specs 2026-09-09).
  const tries = 3;
  const stepMs = 8_000;
  let lastErr = null;
  for (let i = 0; i < tries; i++) {
    await toMenu(page);
    await clickId(page, "mb-garage");
    try {
      await waitGarage(page, stepMs);
      lastErr = null;
      break;
    } catch (e) {
      lastErr = e;
      if (await garageOpen(page)) {
        lastErr = null;
        break;
      }
    }
  }
  if (lastErr) throw lastErr;
  if (keepFlap) return;   // the flap-capture test re-enters at a pose it set itself
  await page.evaluate(() => {
    window.__apex.garageAero(false);
    window.__apex.garageStep(1 / 60, 120);   // 2 s of closing: X_CLOSE_RATE reaches 0 well inside it
  });
}

test.describe("garage active aero", () => {
  test.use({ viewport: LANDSCAPE });

  // P2-32: a call made with the garage shut used to answer a bare null.
  test("with the garage closed, garageAero and garageStep say so", async ({ page }) => {
    await toMenu(page);
    const r = await page.evaluate(() => ({
      on: window.__apex.garageCam().on,
      aero: window.__apex.garageAero(true),
      step: window.__apex.garageStep(1 / 60, 2),
    }));
    expect(r.on, "the title has no garage preview up").toBe(false);
    expect(r.aero).toEqual({ ok: false, error: "garage_closed" });
    expect(r.step).toEqual({ ok: false, error: "garage_closed" });
  });

  test("the demo starts shut", async ({ page }) => {
    await openGarage(page);
    const a = await page.evaluate(() => window.__apex.garageAero());
    expect(a).toEqual({ xOn: false, aeroX: 0, mode: "Z" });
  });

  test("the flap EASES open and reaches full travel, then slams shut faster", async ({ page }) => {
    await openGarage(page);
    const r = await page.evaluate(() => {
      const out = { opening: [] };
      window.__apex.garageAero(true);
      for (let i = 0; i < 4; i++) out.opening.push(window.__apex.garageStep(1 / 60, 3).aeroX);
      out.full = window.__apex.garageStep(1 / 60, 60).aeroX;
      // shut: the same number of ticks must remove MORE than opening added
      window.__apex.garageAero(false);
      out.afterShut6 = window.__apex.garageStep(1 / 60, 6).aeroX;
      return out;
    });
    // it travels rather than snapping
    expect(r.opening[0]).toBeGreaterThan(0);
    expect(r.opening[0]).toBeLessThan(1);
    for (let i = 1; i < r.opening.length; i++)
      expect(r.opening[i]).toBeGreaterThan(r.opening[i - 1]);
    expect(r.full).toBe(1);
    // closing is the faster direction, as on track
    expect(1 - r.afterShut6).toBeGreaterThan(r.opening[1]);
  });

  test("full travel actually MOVES the wing geometry, by a visible amount", async ({ page }) => {
    // Read the DRAWN flap transform (#13158 m4) from the game's own garage
    // render: drawAeroFlaps (game.js) and its gfx live inside game.js's async
    // IIFE, so no script can bind them (the old addScriptTag bind left them
    // undefined on train #13267). What a spec CAN reach is the draw's seams:
    // gfx IS the GLX global (renderer-boot copies the backend onto it for
    // specs that patch GLX.* by identity, as parts-mesh-cache does), and a
    // blend strictly inside (0,1) takes the per-element path, which calls
    // Car3D.aeroFlaps once and then hands gfx.draw ONE shared world matrix per
    // element.
    // Which frame draws is not ours to pick: the dt = 0 entry frame can be
    // refused (warming, bay cap) and a loop frame steps the ease first, so a
    // pose a hair off either end lands on the baked rest set and never makes a
    // batch (train #13287: 30 s waiting for one). So pose MID-travel, opening,
    // where every eased frame still takes the per-element path, and record the
    // blend each batch was drawn at: inside the hooked aeroFlaps call the
    // frame's step has already run, so garageAero().aeroX IS the draw's blend.
    // The full-travel angle is then the drawn angle between two batches over
    // their blend gap — zero if the draw stopped applying the flap angle.
    await openGarage(page);
    await page.evaluate(() => {
      const batches = [];
      const flapsOf = Car3D.aeroFlaps, draw = GLX.draw;
      window.__flapCap = { batches, flapsOf, draw };
      // Only drawAeroFlaps' own call opens a batch: CarMesh.getAeroFlapSet
      // (the baked rest set) calls aeroFlaps too, then draws with the model matrix.
      Car3D.aeroFlaps = function () {
        const f = flapsOf.apply(this, arguments);
        const caller = String(new Error().stack || "").split("\n")[2] || "";
        const st = window.__apex.garageAero();
        if (/\bdrawAeroFlaps\b/.test(caller) && st && Number.isFinite(st.aeroX)) batches.push({ flaps: f, b: st.aeroX, draws: [] });
        else batches.push(null);   // closes any open batch
        return f;
      };
      GLX.draw = function (mesh, m) {
        const b = batches[batches.length - 1];
        if (b && m && b.draws.length < 64) b.draws.push({ ref: m, m: Array.from(m) });
        return draw.apply(this, arguments);
      };
    });
    const full = (b) => b && b.b > 0 && b.b < 1 && b.flaps.length > 0 && b.draws.length >= b.flaps.length
      && b.draws.slice(0, b.flaps.length).every((d) => d.ref === b.draws[0].ref);
    const batches = [];
    try {
      // Two poses, both opening (X_OPEN_RATE 2.6/s): ~0.09 and ~0.65. A frame
      // steps at most 0.1 s, so the first batch of each lands ≤ 0.35 and ≥ 0.65.
      for (const n of [2, 15]) {
        const pose = await page.evaluate((n) => {
          const a = window.__apex;
          a.garageAero(false); a.garageStep(1 / 60, 120);
          a.garageAero(true); a.garageStep(1 / 60, n);
          window.__flapCap.batches.length = 0;
          return a.garageAero().aeroX;
        }, n);
        expect(pose, "pose mid-travel").toBeGreaterThan(0);
        expect(pose, "pose mid-travel").toBeLessThan(1);
        // Re-enter: the garage door draws a frame at the current pose (the
        // entry frame on software GL; the turntable loop elsewhere).
        await openGarage(page, true);
        await page.waitForFunction((src) => window.__flapCap.batches.some(new Function("return " + src)()),
          full.toString(), { polling: 100, timeout: 30_000 });
        batches.push(...await page.evaluate((src) => {
          const ok = new Function("return " + src)();
          return window.__flapCap.batches.filter(ok).map((x) => ({ b: x.b,
            flaps: x.flaps.map((e, i) => ({ id: e.id, wing: e.wing, le: e.le.slice(), y: e.y, z: e.z,
              zA: e.zAngle, xA: e.xAngle, W: x.draws[i].m })) }));
        }, full.toString()));
      }
    } finally {
      await page.evaluate(() => {
        const c = window.__flapCap;
        if (c) { Car3D.aeroFlaps = c.flapsOf; GLX.draw = c.draw; }
        window.__flapCap = null;
        window.__apex.garageAero(false); window.__apex.garageStep(1 / 60, 120);
      });
    }
    batches.sort((p, q) => p.b - q.b);
    const lo = batches[0], hi = batches[batches.length - 1];
    expect(hi.b - lo.b, "two drawn blends far enough apart").toBeGreaterThan(0.2);
    expect(hi.flaps.map((e) => e.id), "the same flap set drew at both blends").toEqual(lo.flaps.map((e) => e.id));
    const col = (W, c) => [W[c], W[c + 1], W[c + 2]];
    const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
    const len = (p) => Math.sqrt(dot(p, p));
    const moved = lo.flaps.map((e, i) => {
      const W0 = e.W, W1 = hi.flaps[i].W;
      // The car's own X axis (column r) is untouched by the flap angle: if it
      // moved, the car did, and the angle below would not be the flap's.
      const r0 = col(W0, 0), r1 = col(W1, 0);
      expect(dot(r0, r1) / (len(r0) * len(r1)), `${e.id}: the car held still between batches`).toBeGreaterThan(0.99999);
      // The drawn rotation between the two batches: the angle between their u columns.
      const u0 = col(W0, 4), u1 = col(W1, 4);
      const cx = [u0[1] * u1[2] - u0[2] * u1[1], u0[2] * u1[0] - u0[0] * u1[2], u0[0] * u1[1] - u0[1] * u1[0]];
      const turn = Math.atan2(len(cx), dot(u0, u1)) / (hi.b - lo.b);   // full travel, Z → X
      // The design-pose leading edge about the element's pivot, in the drawn
      // frame (point = u·dy + f·dz): its radius, swept through the full turn.
      const dy = e.le[1] - e.y, dz = e.le[0] - e.z;
      const arm = len([0, 1, 2].map((k) => W0[4 + k] * dy + W0[8 + k] * dz));
      // The model's own travel for the same point: the design-pose LE rotated
      // about the pivot from zAngle to xAngle (the pre-#13158 formula).
      const want = Math.round(2 * Math.hypot(dy, dz) * Math.abs(Math.sin((e.xA - e.zA) / 2)) * 1000);
      return { id: e.id, wing: e.wing, mm: Math.round(2 * arm * Math.sin(turn / 2) * 1000), want };
    });
    expect(moved.length).toBeGreaterThan(0);
    // Every moveable element must actually move, and the rear wing — the one a
    // player is looking at when they press the button — by a lot.
    for (const m of moved) expect(m.mm, `${m.id} leading edge travel`).toBeGreaterThan(5);
    // The draw applies the WHOLE angle: each element's drawn travel is the
    // model's own zAngle→xAngle travel for that element, to the millimetre.
    for (const m of moved) expect(Math.abs(m.mm - m.want), `${m.id} drawn ${m.mm} mm vs model ${m.want} mm`).toBeLessThanOrEqual(2);
    // The 80 mm floor was set on Car3D.aeroFlaps(2, null): rearMid 135, rear 95.
    // That style has no DRS plane. Every factory team's style does (st.drs), and
    // rearDrs (chord ~0.17 m, its LE near the shared stack pivot) sweeps 65 mm
    // (70 at aero 0-1) through the same -30.1° — train #13336 run 50146242516.
    // So the floor stays on the main flap elements it was set on; rearDrs is held
    // to its model travel above and to > 5 mm.
    const rear = moved.filter((m) => m.wing === "rear" && m.id !== "rearDrs");
    expect(rear.length).toBeGreaterThan(0);
    for (const m of rear) expect(m.mm, `${m.id} leading edge travel`).toBeGreaterThan(80);
  });

  // P2-32: the button's own branch (setup-camera.js setSetupAero: lit class,
  // aria-pressed, the CORNER/STRAIGHT label) is reachable only by clicking it —
  // garageAero() sets the same state without proving the control shows it.
  test("the AERO button drives the flap and shows its state", async ({ page }) => {
    await openGarage(page);
    const read = () => page.evaluate(() => {
      const b = document.getElementById("cs-aero");
      const v = b.querySelector(".cs-aero-val");
      return { pressed: b.getAttribute("aria-pressed"), lit: b.classList.contains("active"),
               label: v ? v.textContent : null, xOn: window.__apex.garageAero().xOn };
    });
    expect(await read()).toEqual({ pressed: "false", lit: false, label: "CORNER MODE", xOn: false });
    await clickId(page, "cs-aero");
    expect(await read()).toEqual({ pressed: "true", lit: true, label: "STRAIGHT MODE", xOn: true });
    // The click starts the real ease, not a snap.
    const opened = await page.evaluate(() => window.__apex.garageStep(1 / 60, 60));
    expect(opened.aeroX).toBe(1);
    await clickId(page, "cs-aero");
    expect(await read()).toEqual({ pressed: "false", lit: false, label: "CORNER MODE", xOn: false });
    const shut = await page.evaluate(() => window.__apex.garageStep(1 / 60, 120));
    expect(shut).toEqual({ xOn: false, aeroX: 0, mode: "Z" });
  });

  // Bryce 2026-10-20: the AERO button used to snap the view to the rear wing.
  // It now changes the flaps only; the camera stays wherever the player left it.
  test("the AERO button never moves the camera (turntable and whole-car preset)", async ({ page }) => {
    await openGarage(page);
    const pose = () => page.evaluate(() => { const c = window.__apex.garageCam(); return { az: c.az, el: c.el, dist: c.dist, spin: c.spin }; });
    const before = await pose();
    expect(before.spin, "the garage opens on the turntable").toBe(true);
    await clickId(page, "cs-aero");
    const turntable = await pose();
    expect(turntable.spin, "the turntable keeps running").toBe(true);
    expect(turntable.dist).toBeCloseTo(before.dist, 5);
    await clickId(page, "cs-aero");
    await clickId(page, "cs-cam");
    await page.evaluate(() => document.querySelector('[data-cs-view="rear"]').click());
    const chosen = await pose();
    expect(chosen.dist).toBeGreaterThan(5);
    await clickId(page, "cs-aero");
    expect(await pose()).toEqual(chosen);
  });

  // Screen sun-shafts from the bay sky fill washed liveries white/sky-blue after
  // team switch + orbit (live garage sheet 2026-10-06). presentOpts must keep
  // shafts at 0 even when the Home track's LT.sunShaftMul is hot — a pixel
  // washout gate would need soft-present + luminance, which this suite cannot
  // afford; the live knob is the same contract and is assertable in one evaluate.
  test("presentOpts keeps screen sun-shafts off after team switches", async ({ page }) => {
    await openGarage(page);
    const teams = ["mercedes", "ferrari", "redbull", "astonmartin"];
    for (const id of teams) {
      const shaft = await page.evaluate((tid) => {
        const r = window.__apex.garageTeam(tid);
        if (!r || !r.ok) throw new Error("garageTeam " + tid + ": " + JSON.stringify(r));
        window.__apex.garageFrame("hero", { az: 1.1, el: 0.35 });
        window.__apex.garageStep(1 / 30, 24);
        return SetupCamera.presentOpts().tune.sunShaftMul;
      }, id);
      expect(shaft, `${id} sunShaftMul`).toBe(0);
    }
  });
});

// Real pointer activation protects the narrow UI contract; evaluate-clicks
// would bypass the footer that previously covered Camera on a short phone.
test("garage camera stays clickable and its drawer stays bounded on phones", async ({ page }) => {
  await page.evaluate(() => window.__apex.headless(true));
  for (const side of ["right", "left"]) {
  await page.evaluate((side) => document.documentElement.setAttribute("data-look-garage-side", side), side);
  for (const viewport of [{ width: 393, height: 659 }, { width: 852, height: 393 }, { width: 734, height: 343 }, { width: 568, height: 320 }]) {
    await page.setViewportSize(viewport);
    await page.evaluate(({ width, height }) => {
      const style = document.documentElement.style;
      style.setProperty("--sat", height > width ? "59px" : "0px");
      style.setProperty("--sab", height > width ? "34px" : "21px");
      style.setProperty("--sal", height > width ? "0px" : "59px");
      style.setProperty("--sar", height > width ? "0px" : "59px");
    }, viewport);
    await openGarage(page);
    // Opening/resize can repaint safe-area tokens; measure the settled sheet,
    // including the <400 local-pixel width that previously made basis=height.
    await page.evaluate(({ width, height }) => {
      const style = document.documentElement.style;
      style.setProperty("--sat", height > width ? "59px" : "0px");
      style.setProperty("--sab", height > width ? "34px" : "21px");
      style.setProperty("--sal", height > width ? "0px" : "59px");
      style.setProperty("--sar", height > width ? "0px" : "59px");
      window.SheetShape.reclassify();
    }, viewport);
    await expect.poll(() => page.locator("#cs-options").evaluate((e) => e.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    await expect.poll(() => page.locator("#cs-category").evaluate((e) => e.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    const layout = await page.evaluate(() => {
      const r = (id) => document.getElementById(id).getBoundingClientRect();
      const sheet = r("cs-inner"), bar = r("cs-stack");
      return { overlap: Math.max(0, Math.min(sheet.right, bar.right) - Math.max(sheet.left, bar.left)) * Math.max(0, Math.min(sheet.bottom, bar.bottom) - Math.max(sheet.top, bar.top)) };
    });
    expect(layout.overlap).toBeLessThanOrEqual(1);
    await pickGarageCategory(page, "engine");
    await expect(page.locator("#cs-tab-engine")).toHaveAttribute("aria-selected", "true");
    await page.locator("#cs-cam").click();
    await expect(page.locator("#cs-cam-panel")).toBeVisible();
    const metrics = await page.evaluate(() => {
      const panel = document.getElementById("cs-cam-panel");
      const r = panel.getBoundingClientRect();
      const options = document.getElementById("cs-options").getBoundingClientRect();
      // #15681: the panel against the SHEET, not only the window, and every chip reachable by its scroll.
      const sheet = document.getElementById("cs-inner").getBoundingClientRect();
      const sheetOverlap = Math.max(0, Math.min(sheet.right, r.right) - Math.max(sheet.left, r.left))
        * Math.max(0, Math.min(sheet.bottom, r.bottom) - Math.max(sheet.top, r.top));
      const hiddenChips = [...panel.querySelectorAll("button")].filter((chip) => {
        if (!chip.getClientRects().length) return false;
        chip.scrollIntoView({ block: "nearest", inline: "nearest" });
        const c = chip.getBoundingClientRect(), p = panel.getBoundingClientRect();
        return c.left < p.left - 1 || c.right > p.right + 1 || c.top < p.top - 1 || c.bottom > p.bottom + 1
          || c.left < 0 || c.right > innerWidth;
      }).map((chip) => chip.id || chip.textContent.trim());
      panel.scrollTop = 0;
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right,
        xOverflow: panel.scrollWidth - panel.clientWidth, optionsHeight: options.height,
        width: innerWidth, height: innerHeight, sheetOverlap, hiddenChips };
    });
    // The stack sits beside the sheet from 701px landscape; narrower, it has its own row under the sheet.
    if (viewport.width > 700 && viewport.width > viewport.height) expect(metrics.sheetOverlap, `${side} dock ${viewport.width}x${viewport.height}`).toBeLessThanOrEqual(1);
    expect(metrics.hiddenChips, `${side} dock ${viewport.width}x${viewport.height}`).toEqual([]);
    expect(metrics.top).toBeGreaterThanOrEqual(0);
    expect(metrics.bottom).toBeLessThanOrEqual(metrics.height);
    expect(metrics.left).toBeGreaterThanOrEqual(0);
    expect(metrics.right).toBeLessThanOrEqual(metrics.width);
    expect(metrics.xOverflow).toBeLessThanOrEqual(1);
    expect(metrics.optionsHeight).toBeGreaterThanOrEqual(44);
    await page.locator("#cs-view-reset").click();
    await page.locator("#cs-cam").click();
    await expect(page.locator("#cs-cam-panel")).toBeHidden();
    if (viewport.width === 568) {
      await pickGarageCategory(page, "livery");
      await page.locator(".cs-liv-create").click();
      await expect(page.locator(".cs-liv-editor")).toBeVisible();
      await expect(page.locator("#cs-category")).toBeHidden();
      const editor = await page.evaluate(() => {
        const host = document.getElementById("cs-body");
        const body = host.getBoundingClientRect(), style = getComputedStyle(host);
        const options = document.getElementById("cs-options").getBoundingClientRect();
        const scale = body.width / host.offsetWidth;
        const padding = (parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)) * scale;
        return { widthDelta: Math.abs(body.width - padding - options.width), height: options.height };
      });
      expect(editor.widthDelta).toBeLessThanOrEqual(1);
      expect(editor.height).toBeGreaterThanOrEqual(44);
      await page.locator(".cs-liv-ed-cancel").click();
    }
    await page.locator("#cs-done").click();
    await expect(page.locator("#carsetup")).toBeHidden();
  }
  }
  await page.evaluate(() => document.documentElement.removeAttribute("data-look-garage-side"));
});
