// @ts-check
// CAMERA TUNER contract: per-camera-mode framing offsets (js/camera/offsets.js),
// the __apex.camTune() hook, and the pause-menu panel (js/camera/tuner-panel.js).
// The invariant that matters: a knob moved on one camera changes ONLY that
// camera, and an untuned mode frames exactly as it did before the feature.
import { test, expect } from "@playwright/test";
import { BOOT_MS, collectPageErrors } from "../helpers/fixtures.js";
import { pinFactorySeat } from "../helpers/factory-seat.js";
import { CAM_MODE_IDS } from "../helpers/camera-modes.mjs";

/* Two cases here outrun the project's shared 120 s budget, and say so rather
   than reporting a bare "Test timeout exceeded".
   Each drives the LIVE camera - jump, freeze, snapCam, read camState - once per
   sample, against a rendering page where a single page.evaluate measures 15-28 s
   under SwiftShader. The panel case walks the tuner UI on top of that and
   measured 136 s here; it passes comfortably on an idle box and fails only when
   it shares the machine. actionTimeout stays 60 s, so a genuinely stuck locator
   still fails in a minute and names itself. */
test.describe.configure({ timeout: 300_000 });

async function loadMonza(page) {
  await page.setViewportSize({ width: 844, height: 390 });
  await pinFactorySeat(page);
  await page.goto("/");
  // BOOT_MS, not a hand-rolled 15 s: a SwiftShader boot here measures 11-33 s (2026-09-01).
  await page.waitForFunction(() => window.__apex, null, { polling: 100, timeout: BOOT_MS });
  // AWAIT THE RACE — same thenable contract as camera-hooks / monaco-foundation.
  // A 3 s sleep is not a track build; GarageDefaults' full-grid kits outrun it
  // and dolly/camTune then see G.track null.
  await page.evaluate(async () => {
    await __apex.race("monza");
    __apex.go();
    await new Promise((r) => setTimeout(r, 200));
    __apex.jump(0.2, 55);
    __apex.freeze(true);
    __apex.hud(false);
    // Every test starts from the shipped framing regardless of what a previous
    // test in the same worker persisted.
    for (const m of __apex.camera().modes) __apex.camTune(m, null);
  });
}

// previewCam() runs the same camVantage() solver the live camera does, so it is
// the cheapest honest read of "how would this mode frame the car".
const frame = (page, mode) => page.evaluate((m) => __apex.previewCam(m, 0.2, 55), mode);

test.describe("deferred tuner doors", () => {
test.use({ serviceWorkers: "block" }); // route() must own the deliberately held script.
for (const [door, panel, close] of [["pm-camtune", "camtune", "ct-close"], ["pm-flyby", "flyby", "fb-close"]]) {
  test(`a delayed ${door} door cannot reopen after resume and can be opened later`, async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.addInitScript(() => {
      localStorage.setItem("apex26.gfxBackend", "three");
      localStorage.setItem("apex26.tlxForceGL", "1");
    });
    const errors = collectPageErrors(page);
    let release, arrived = false;
    const gate = new Promise(resolve => { release = resolve; });
    await page.route("**/js/camera/tuner-panel.js*", async route => { arrived = true; await gate; await route.continue(); });
    await page.goto("/");
    await page.waitForFunction(() => !!window.__apex, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(async () => { __apex.headless(true); await __apex.race("monza"); __apex.go(); });
    async function settings() {
      await page.locator("#pausebtn").click();
      await page.locator("#pm-settings").click();
      await page.locator("#pm-open-visual").click();
      const disclosure = page.locator("#pm-visual-tuners");
      if (!(await disclosure.evaluate(el => el.open))) await disclosure.locator("summary").click();
    }
    try {
      await settings();
      await page.locator("#" + door).click();
      await expect.poll(() => arrived, { timeout: BOOT_MS }).toBe(true);
      await page.locator("#pm-settings-close").click();
      await page.locator("#pm-settings-close").click();
      await page.locator("#pm-resume").click();
      release();
      await page.waitForFunction(() => typeof CamTunerEditor !== "undefined" && typeof FlybyEditor !== "undefined", null, { polling: 100, timeout: BOOT_MS });
      const settled = await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve({
        camera: document.getElementById("camtune").hidden,
        flyby: document.getElementById("flyby").hidden,
        dock: document.body.classList.contains("lt-open"),
        pause: document.getElementById("pausemenu").hidden,
      }))));
      expect(settled).toEqual({ camera: true, flyby: true, dock: false, pause: true });
      await settings();
      await page.locator("#" + door).click();
      await expect(page.locator("#" + panel)).toHaveJSProperty("hidden", false);
      await page.locator("#" + close).click();
      await expect(page.locator("#pm-panel-visual")).toBeVisible();
      await expect(page.locator("#pm-panel-display")).toBeHidden();
      expect(errors).toEqual([]);
    } finally { release(); }
  });
}
});

test("camTune() reports the knob registry; the six offsets default to zero", async ({ page }) => {
  await loadMonza(page);
  const all = await page.evaluate(() => __apex.camTune());
  expect(all.defs.map((d) => d.id)).toEqual(["height", "dist", "side", "pitch", "yaw", "fov", "cornerLead", "cornerHang"]);
  expect(all.tuned).toEqual({});
  const chase = await page.evaluate(() => __apex.camTune("chase"));
  // The six GEOMETRIC knobs are deltas on the solved rig, so their zero means
  // "shipped framing". CORNER LEAD is not a delta — it is an absolute blend
  // whose default IS the shipped lead, so an untuned chase reports that amount
  // rather than 0. Reporting 0 here is what made the flat end of the slider
  // unreachable (tests/unit/camera-defaults.test.mjs holds the two numbers
  // together); this asserts the registry's own default rather than a literal.
  // CORNER HANG (js/camera/offsets.js) is the same kind of knob: a scale on the
  // shipped hang whose def (1) IS the shipped amount.
  const leadDef = all.defs.find((d) => d.id === "cornerLead").def;
  const hangDef = all.defs.find((d) => d.id === "cornerHang").def;
  expect(leadDef).toBeGreaterThan(0);
  expect(hangDef).toBe(1);
  for (const [id, v] of Object.entries(chase)) expect(v).toBe(id === "cornerLead" ? leadDef : id === "cornerHang" ? hangDef : 0);
  expect(await page.evaluate(() => __apex.camTune("nope"))).toBe(false);
});

// CORNER LEAD lives in the free-world chase branch, which needs the car's world
// pose — previewCam() takes the road-frame branch, so this drives the LIVE camera
// (jump → snapCam → camState) on a real corner instead.
const liveCam = (page, mode, frac, cornerLead) => page.evaluate(({ mode, frac, cornerLead }) => {
  __apex.camTune("chase", null);
  if (cornerLead != null) __apex.camTune("chase", { cornerLead });
  // lateral 0 EXPLICITLY. jump() leaves player.x alone when the argument is
  // undefined, so every sample used to inherit the lateral offset the previous
  // one drifted to — which is how "reset reproduces shipped" once missed by
  // 128 m of world X while the camera code was behaving perfectly.
  __apex.camera(mode); __apex.jump(frac, 60, 0); __apex.freeze(true); __apex.snapCam();
  const c = __apex.camState();
  return { eye: c.eye.slice(), tgt: c.tgt.slice() };
}, { mode, frac, cornerLead });

// The TIGHTEST corner on the lap, read from the static profile. A hardcoded frac
// silently stops being a corner the next time the circuit is re-surveyed, and
// then this measures a lead with nothing to bend around.
const tightestCornerFrac = (page) => page.evaluate(() => {
  const prof = __apex.trackInfo({ what: "profile" }).profile;
  return prof.reduce((a, b) => (b.radiusM < a.radiusM ? b : a)).frac;
});

test("CORNER LEAD only applies to chase/far, and leads the chase into corners", async ({ page }) => {
  await loadMonza(page);
  // registry marks it chase/far-only
  const def = (await page.evaluate(() => __apex.camTune())).defs.find((d) => d.id === "cornerLead");
  expect(def).toBeTruthy();
  expect(def.min).toBe(0); expect(def.max).toBe(1);

  const FC = await tightestCornerFrac(page);
  // FLAT (an explicit 0) is the honest baseline — the rig locked behind the car
  // with no lead at all — and every distance below is measured from it. The
  // earlier version measured from `shipped` instead, which cannot work: 0.5 sits
  // 0.04 from the shipped 0.54, so the half sample barely moved from its own
  // reference and `mHalf > 0.1` was unsatisfiable by construction.
  // Storing that 0 at all is what js/camera/offsets.js had to be fixed to allow.
  const flat = await liveCam(page, "chase", FC, 0);
  const shipped = await liveCam(page, "chase", FC, null);
  const half = await liveCam(page, "chase", FC, 0.5);
  const full = await liveCam(page, "chase", FC, 1);
  const move = (a, b) => Math.hypot(a.tgt[0] - b.tgt[0], a.tgt[1] - b.tgt[1], a.tgt[2] - b.tgt[2]);

  // the shipped default lead genuinely reaches the rig (0 is not what ships)
  expect(move(shipped, flat)).toBeGreaterThan(0.05);
  const mFull = move(full, flat), mHalf = move(half, flat);
  expect(mFull).toBeGreaterThan(0.5);          // the aim genuinely leads into the corner
  expect(mHalf).toBeGreaterThan(0.1);
  expect(mHalf).toBeLessThan(mFull);           // scales with the knob
  const reset = await liveCam(page, "chase", FC, null);
  expect(reset.tgt[0]).toBeCloseTo(shipped.tgt[0], 3);

  // cockpit ignores it entirely (free-world onboard branch never reads it)
  const cpBase = await liveCam(page, "cockpit", FC, null);
  await page.evaluate(() => __apex.camTune("chase", { cornerLead: 1 }));
  const cpWithLead = await page.evaluate((frac) => {
    __apex.camera("cockpit"); __apex.jump(frac, 60, 0); __apex.freeze(true); __apex.snapCam();
    const c = __apex.camState(); return { tgt: c.tgt.slice() };
  }, FC);
  expect(cpWithLead.tgt[0]).toBeCloseTo(cpBase.tgt[0], 3);
});

test("HEIGHT / DISTANCE / FOV move the solved vantage by the tuned amount", async ({ page }) => {
  await loadMonza(page);
  const base = await frame(page, "chase");
  await page.evaluate(() => __apex.camTune("chase", { height: 2, dist: 3, fov: -5 }));
  const tuned = await frame(page, "chase");

  // eye rises by exactly the HEIGHT knob…
  expect(tuned.eye[1] - base.eye[1]).toBeCloseTo(2, 1);
  // …and pulls back by DISTANCE along the view axis (target untouched).
  const dist = (v) => Math.hypot(v.eye[0] - v.target[0], v.eye[2] - v.target[2]);
  expect(dist(tuned) - dist(base)).toBeCloseTo(3, 1);
  expect(tuned.target[0]).toBeCloseTo(base.target[0], 1);
  expect(tuned.target[2]).toBeCloseTo(base.target[2], 1);
  expect(tuned.fov).toBeCloseTo(base.fov - 5, 1);
});

test("PITCH and YAW rotate the aim without moving the eye", async ({ page }) => {
  await loadMonza(page);
  const base = await frame(page, "chase");
  await page.evaluate(() => __apex.camTune("chase", { pitch: 10, yaw: 15 }));
  const tuned = await frame(page, "chase");
  for (let i = 0; i < 3; i++) expect(tuned.eye[i]).toBeCloseTo(base.eye[i], 3);

  const dir = (v) => {
    const d = [v.target[0] - v.eye[0], v.target[1] - v.eye[1], v.target[2] - v.eye[2]];
    const L = Math.hypot(...d);
    return { el: Math.asin(d[1] / L) * 180 / Math.PI, az: Math.atan2(d[0], d[2]) * 180 / Math.PI };
  };
  const a = dir(base), b = dir(tuned);
  expect(b.el - a.el).toBeCloseTo(10, 0);
  // +YAW pans right: the azimuth swings by 15° (wrapped to ±180).
  let dAz = b.az - a.az;
  while (dAz > 180) dAz -= 360;
  while (dAz < -180) dAz += 360;
  expect(Math.abs(dAz)).toBeCloseTo(15, 0);
});

test("a tuned camera never touches any other mode", async ({ page }) => {
  await loadMonza(page);
  // Every registered mode but the tuned one: a leak into any of them is a bug,
  // not just the four that happened to be listed first.
  const others = (await page.evaluate(() => __apex.camera().modes)).filter((m) => m !== "chase");
  expect(others.length).toBeGreaterThan(15);
  const before = {};
  for (const m of others) before[m] = await frame(page, m);
  await page.evaluate(() => __apex.camTune("chase", { height: 3, dist: 5, yaw: 20 }));
  for (const m of others) {
    const now = await frame(page, m);
    for (let i = 0; i < 3; i++) {
      expect(now.eye[i]).toBeCloseTo(before[m].eye[i], 3);
      expect(now.target[i]).toBeCloseTo(before[m].target[i], 3);
    }
    expect(now.fov).toBeCloseTo(before[m].fov, 3);
  }
  // …and the two onboard cams tune independently of each other too.
  await page.evaluate(() => __apex.camTune("hood", { height: 0.5 }));
  expect((await frame(page, "hood")).eye[1]).toBeCloseTo(before.hood.eye[1] + 0.5, 2);
  expect((await frame(page, "cockpit")).eye[1]).toBeCloseTo(before.cockpit.eye[1], 3);
});

test("values clamp to the slider range, persist, and reset", async ({ page }) => {
  await loadMonza(page);
  const v = await page.evaluate(() => __apex.camTune("cockpit", { height: 99, fov: -999 }));
  expect(v.height).toBe(10);     // def.max (widened -6..10 in the 2026-08 range pass)
  expect(v.fov).toBe(-35);       // def.min (widened ±35 in the same pass)
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("apex26.camTune")));
  expect(stored.cockpit.height).toBe(10);
  const base = await frame(page, "cockpit");
  await page.evaluate(() => __apex.camTune("cockpit", null));
  // cornerLead reads its registry default even on a mode that never applies it
  // (values() fills every knob); chase/far are the only readers.
  const defs = (await page.evaluate(() => __apex.camTune())).defs;
  const leadDef = defs.find((d) => d.id === "cornerLead").def, hangDef = defs.find((d) => d.id === "cornerHang").def;
  expect(await page.evaluate(() => __apex.camTune("cockpit"))).toEqual({ height: 0, dist: 0, side: 0, pitch: 0, yaw: 0, fov: 0, cornerLead: leadDef, cornerHang: hangDef });
  expect((await frame(page, "cockpit")).eye[1]).toBeLessThan(base.eye[1] - 4);
});

test("the pause-menu panel edits the camera you are looking through", async ({ page }) => {
  await loadMonza(page);
  await page.evaluate(() => {
    __apex.camera("hood");
    document.getElementById("pausebtn").click();
    document.getElementById("pm-settings").click();
    document.getElementById("pm-open-visual").click();
    document.getElementById("pm-visual-tuners").open = true;
    document.getElementById("pm-camtune").click();
  });
  // The #camtune wrapper is a zero-width fixed shell (the docked .sheet inside
  // it is what has a box), so assert on the inner panel.
  await expect(page.locator("#camtune-inner")).toBeVisible();
  const modeTabs = await page.locator("#ct-modes .lt-tab").evaluateAll(tabs => tabs.map(tab => tab.getAttribute("data-mode")));
  expect(modeTabs).toEqual(CAM_MODE_IDS);
  // 8 framing sliders exist (#ct-in-*); CORNER LEAD (chase/far/drone) and CORNER
  // HANG (chase/drift/reverse/overhead/broadcast) do not apply to HOOD, so their
  // rows are hidden and the six geometric knobs show. Comfort rows (#ct-cin-*)
  // are separate and always visible.
  expect(await page.locator("#ct-rows input[id^=ct-in-]").count()).toBe(8);
  expect(await page.locator("#ct-rows input[id^=ct-cin-]").count()).toBe(4);
  await expect(page.locator("#ct-row-cornerLead")).toBeHidden();
  await expect(page.locator("#ct-row-cornerHang")).toBeHidden();
  await expect(page.locator("#ct-row-height")).toBeVisible();
  await expect(page.locator("#ct-comfort-row-fovBias")).toBeVisible();
  await expect(page.locator("#ct-profile")).toContainText("HOOD");

  // Dragging HEIGHT writes to the LIVE mode (hood), not to chase.
  await page.evaluate(() => {
    const inp = document.getElementById("ct-in-height");
    inp.value = "1.25";
    inp.dispatchEvent(new Event("input"));
    inp.dispatchEvent(new Event("change"));
  });
  expect((await page.evaluate(() => __apex.camTune("hood"))).height).toBeCloseTo(1.25, 2);
  expect((await page.evaluate(() => __apex.camTune("chase"))).height).toBe(0);
  await expect(page.locator("#ct-profile")).toContainText("1 tuned");

  // Comfort FOV bias is global and independent of the live mode.
  await page.evaluate(() => {
    const inp = document.getElementById("ct-cin-fovBias");
    inp.value = "-5";
    inp.dispatchEvent(new Event("input"));
  });
  // A drag applies live; storage is written once, on release (#5042).
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("apex26.camComfort") || "{}").fovBias)).toBeUndefined();
  await page.evaluate(() => document.getElementById("ct-cin-fovBias").dispatchEvent(new Event("change")));
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("apex26.camComfort") || "{}").fovBias)).toBe(-5);

  // ALL CAMS scope writes the global baseline, not the live mode.
  const scope = page.locator("#ct-scope");
  if (!(await scope.isVisible())) await page.locator("#camtune").getByText("Scope, presets and preview tools", { exact: true }).click();
  await scope.locator('button[data-scope="global"]').click();
  await expect(page.locator("#ct-profile")).toContainText("ALL CAMERAS");
  await page.evaluate(() => {
    const inp = document.getElementById("ct-in-fov");
    inp.value = "3";
    inp.dispatchEvent(new Event("input"));
    inp.dispatchEvent(new Event("change"));
  });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("apex26.camTuneGlobal") || "{}").fov)).toBe(3);
  await scope.locator('button[data-scope="mode"]').click();
  await expect(page.locator("#ct-profile")).toContainText("HOOD");

  // Picking another chip switches the live camera AND what the sliders edit.
  await page.locator('#ct-modes .lt-tab[data-mode="drift"]').click();
  expect(await page.evaluate(() => __apex.camera().mode)).toBe("drift");
  await expect(page.locator("#ct-profile")).toContainText("DRIFT");
  expect(await page.evaluate(() => document.getElementById("ct-in-height").value)).toBe("0");
  // The tuned mode keeps its marker while another mode is selected.
  await expect(page.locator('#ct-modes .lt-tab[data-mode="hood"]')).toHaveClass(/tuned/);

  // RESET ALL arms in-page (no dialog, #11855), the second click clears every mode,
  // global baseline and comfort; DONE closes the panel.
  const dialogs = [];
  const onDialog = (dialog) => { dialogs.push(dialog.type()); dialog.dismiss(); };
  page.on("dialog", onDialog);
  await page.locator("#ct-reset-all").click();
  await expect(page.locator("#ct-reset-all")).toContainText("RESET ALL?");
  expect(await page.evaluate(() => Object.keys(__apex.camTune().tuned).length)).toBeGreaterThan(0);
  await page.locator("#ct-reset-all").click();
  page.off("dialog", onDialog);
  expect(dialogs).toEqual([]);
  expect(await page.evaluate(() => __apex.camTune().tuned)).toEqual({});
  expect(await page.evaluate(() => {
    const g = JSON.parse(localStorage.getItem("apex26.camTuneGlobal") || "{}");
    const c = JSON.parse(localStorage.getItem("apex26.camComfort") || "{}");
    return Object.keys(g).length + Object.keys(c).length;
  })).toBe(0);
  await page.locator("#ct-close").click();
  await expect(page.locator("#camtune-inner")).toBeHidden();
});
