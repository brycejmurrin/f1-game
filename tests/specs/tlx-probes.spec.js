// @ts-check
// TLX backend probes — the three.js/TSL renderer behind apex26.gfxBackend="three".
// Mirrors webgl-probes.spec.js's role for GLX: boot integrity, backend identity
// (the descriptor-copy install onto the GLX object), and a console/GL-error
// scrape. CI pins three's WebGL2 fallback via apex26.tlxForceGL so local
// repros match even though Chromium also enables software WebGPU.
// Grows per milestone: M2 pixel-nonblank, M3+ __tlx shader-dump/?viz= hooks.
import { test, expect, BOOT_MS } from "../helpers/fixtures.js";
import { awaitPresentedFrame, screenshotPresentedCanvas } from "../helpers/presented-canvas.js";
import { frameContent, screenshotPixels } from "../helpers/visual-oracle.js";
import { armLinkDiag } from "../helpers/gl-link-diag.js";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      localStorage.setItem("apex26.gfxBackend", "three");
      localStorage.setItem("apex26.tlxForceGL", "1");
      // Every test here measures TLX, so a GLX fallback is a wrong world, not
      // a pass. Pages 38563752300 (#1956): "[gfx] backend three init gave no
      // answer in 8 s" on a busy llvmpipe runner, then backend undefined.
      // renderer-boot.js lets a spec that measures TLX raise BOOT_STEP_MS
      // (never lower it). Same value and reason as track-switch-memory.spec.js.
      localStorage.setItem("apex26.gfxBootStepMs", "45000");
    } catch (_) {}
  });
  await armLinkDiag(page);   // #7813 REPRO: link diagnostics only (tests/helpers/gl-link-diag.js)
});

/* Call headless(true) before canvas screenshots — park() freezes physics, not
   rendering. smoke.spec.js measured 88–96 s vs 29–32 s once the loop stops.
   Present a frame first (wait on readiness), then headless(true). */
/* On a failure the state that decided it: TLX's own backend decision, the
   reason it persisted for a present failure (apex26.gfxTlxFail), and the
   warn/error lines of the Log ring — the attachment prints only the last
   eight ring entries, which are car builds by the time a race is up. */
async function tlxDiag(page) {
  return page.evaluate(() => {
    const safe = (f) => { try { return f(); } catch (e) { return "ERR " + e.message; } };
    return JSON.stringify({
      backend: safe(() => GLX.__tlx.backendState()),
      tlxFail: safe(() => localStorage.getItem("apex26.gfxTlxFail")),
      post: safe(() => GLX.__tlx.postState()),
      env: safe(() => GLX.__tlx.envState()),
      // The governor: tier/autoTier/scale/floorMs/fps and its latches. Bloom is
      // zeroed at autoTier >= 4 and the env probe needs tier < 1 (js/game.js).
      gov: safe(() => window.__apex.renderScale()),
      logs: safe(() => window.__apex.logs().filter((l) => l.level === "warn" || l.level === "error")
        .map((l) => l.t + "ms " + l.ns + ": " + l.msg).slice(-12)),
    });
  });
}

async function stopRendering(page) {
  await awaitPresentedFrame(page);
  await page.evaluate(() => window.__apex.headless(true));
  await page.waitForTimeout(50);
}

test.describe("TLX — boot", () => {
  /* Budget raised: TLX boot + SwiftShader render is slow. M6/M9 failures were
     test defects (rAF polling starvation; skid marks need render(), not act()).
     See docs/TESTING.md and docs/archive/manual-probes/skid-probe.spec.js. */
  test.slow();

  test("boots with the TLX backend installed on the GLX object", async ({ page }) => {
    const errors = [];
    page.on("console", (msg) => {
      if (msg.type() === "error" && !/favicon/i.test(msg.text())) errors.push(msg.text());
    });
    await page.goto("/");
    // BOOT_MS, not a hand-rolled 30 s: a SwiftShader boot here measures 11-33 s (2026-09-01).
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });

    // The descriptor-copy install is the compatibility contract: the SAME GLX
    // object every test monkey-patches must now carry the TLX surface.
    // NOTE: GLX is a top-level `const` in a classic script — page-scope
    // lexical, NOT window.GLX (same access pattern as webgl-probes.spec.js).
    const state = await page.evaluate(() => ({
      backend: GLX.backend,
      hdr: typeof GLX.hdrMode === "function" ? GLX.hdrMode() : null,
      scale: GLX.getRenderScale ? GLX.getRenderScale() : null,
      aspect: GLX.aspect,
    }));
    expect(state.backend).toBe("three");
    expect(typeof state.hdr).toBe("boolean");
    expect(state.scale).toBeGreaterThan(0);
    expect(state.aspect).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

  test("the shipped unset backend boots TLX when a GPU adapter exists", async ({ page }) => {
    await page.addInitScript(() => {
      try { localStorage.removeItem("apex26.gfxBackend"); } catch (_) {}
    });
    await page.goto("/");
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
    const info = await page.evaluate(async () => {
      let hasAdapter = false;
      try {
        if (navigator.gpu && navigator.gpu.requestAdapter) hasAdapter = !!(await navigator.gpu.requestAdapter());
      } catch (_) { hasAdapter = false; }
      return { backend: GLX.backend, hasAdapter };
    });
    // This file's launch pins WebGPU flags so an adapter usually resolves; when
    // it does not, unset auto-selects GLX and skips three.webgpu (renderer-boot).
    if (info.hasAdapter) expect(info.backend).toBe("three");
    else expect(info.backend).toBeUndefined();
  });

  test("the canvas is OPAQUE — the tag in alpha can never become opacity", async ({ page }) => {
    // The source guard (tests/unit/gfx-backend-canary.test.mjs) proves TLX ASKS
    // for an opaque canvas. It cannot prove it GOT one: getContext returns any
    // context the canvas already has and silently discards the attributes, so
    // one earlier probe touching canvas#game would undo the fix with nothing to
    // see. Only the live context can answer, and the answer is why the painted
    // bodywork of a car is not 35% see-through (js/render/three/tlx.js).
    await page.goto("/");
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
    const attrs = await page.evaluate(() => {
      const cv = document.querySelector("canvas#game");
      const gl = cv && cv.getContext("webgl2");
      // CI pins tlxForceGL, so this is the WebGL backend. A WebGPU-backed canvas
      // hands back null here — which is itself the proof it is not WebGL2.
      return gl ? { got: true, alpha: gl.getContextAttributes().alpha } : { got: false };
    });
    expect(attrs.got).toBe(true);
    expect(attrs.alpha).toBe(false);
  });

  test("track renders a non-blank frame on TLX (M2 world geometry)", async ({ page }) => {
    const errors = [];
    page.on("console", (m) => { if (m.type() === "error" && !/favicon/i.test(m.text())) errors.push(m.text()); });
    await page.goto("/");
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => window.__apex.race("monza"));
    await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: 60_000 });
    await page.evaluate(() => window.__apex.park(0));
    await page.waitForTimeout(400);
    await stopRendering(page);
    // Same heuristic as smoke.spec.js: a rendered scene PNG is tens of KB,
    // a blank/solid canvas < ~2 KB.
    const shot = await screenshotPresentedCanvas(page, { skipAwait: true });
    // Decoded pixels, not PNG size: a byte count tracks compression, not content.
    expect(frameContent(await screenshotPixels(page, shot.buf)).nonblank, "presented canvas is non-blank").toBe(true);
    expect(errors).toEqual([]);
  });

  test("M4 shadow subsystem arms on a day race (car map per-frame, lamp idle)", async ({ page }) => {
    const errors = [];
    page.on("console", (m) => { if (m.type() === "error" && !/favicon/i.test(m.text())) errors.push(m.text()); });
    await page.goto("/");
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => window.__apex.race("monza"));
    await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: 60_000 });
    await page.evaluate(() => window.__apex.park(0.1));
    // Same wait as the sibling "shadow-state hooks" test: a fixed 600 ms
    // evaluate races a SwiftShader frame that can still be inside present(),
    // so the test timeout fires before carShadowState() is even readable.
    await page.waitForFunction(() => typeof GLX !== "undefined" && GLX.carShadowState && GLX.carShadowState().arms > 0, null, { polling: 100, timeout: 90_000 });
    const st = await page.evaluate(() => ({
      car: GLX.carShadowState(),
      lamp: GLX.lampShadowState(),
      pcss: GLX.pcss(),
      hdr: GLX.hdrMode(),
      software: !!(GLX.backendState && (GLX.backendState().softAdapter || GLX.backendState().softwareGL)),
    }));
    // Desktop headless = full tier: all three maps exist; the per-frame car
    // pass has armed at least once by now. Monza day never opens the lamp
    // pass (night-gated in game.js), so its arms stay 0 / idx -1.
    expect(st.car.enabled).toBe(true);
    expect(st.car.arms).toBeGreaterThan(0);
    expect(st.lamp.enabled).toBe(true);
    expect(st.lamp.arms).toBe(0);
    expect(st.lamp.idx).toBe(-1);
    // PCSS is the blocker map (tlx-shadow.js): its setup succeeds on a real
    // GPU on EITHER backend (macos-latest Metal read true on WebGL2 in run
    // 2221 and on WebGPU in 2217/2218) and fails on SwiftShader, where this
    // box and the ubuntu runners land. Pin the software answer; on hardware
    // only require the surface to report.
    if (st.software) expect(st.pcss).toBe(false);
    else expect(typeof st.pcss).toBe("boolean");
    expect(st.hdr).toBe(true);     // M8: post chain renders into a float scene target
    expect(errors).toEqual([]);
    // Freeze the loop before Playwright tears the page down. Leaving TLX
    // presenting on SwiftShader starves the next spec's first frame
    // (M5 after this test was 250–313 s; the GPU process was still filling
    // the previous page). Test-only; no product change.
    await stopRendering(page);
  });

  test("M8 post chain resolves a day race (HDR target, bloom live)", async ({ page }) => {
    const t0 = Date.now();   // the post-chain wait below spends what is LEFT of this test's budget
    const errors = [];
    page.on("console", (m) => { if (m.type() === "error" && !/favicon/i.test(m.text())) errors.push(m.text()); });
    await page.goto("/");
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => window.__apex.race("monza"));
    await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: 60_000 });
    await page.evaluate(() => window.__apex.park(0.1));
    // WAIT FOR A POST PASS, do not sleep 600 ms and hope. tlx-post.js writes
    // its `_last` block flags at the END of a completed pass and initialises
    // them all false, so reading too early reports "every block off" — which is
    // indistinguishable from a chain that is genuinely dead, and is exactly
    // what run 3464 reported on Metal (on:true, hdr:true, targets 1280x720,
    // every block false, governor at tier 0 with no shedding). A condition wait
    // separates the two: if the chain really never arms, this throws with the
    // same diag attached instead of asserting on an unwritten default.
    // AGENTS.md: a waitForFunction on a rendering page needs { polling: 100 }.
    // On what is LEFT of the budget, not 30 s: the first TLX frame on the Metal
    // runner is a program compile of up to 93 s (three's WebGL2-on-ANGLE path,
    // docs/notes/TESTING-FIELD-NOTES.md), and runs 3477 and 3484 both burned
    // a retry here at 42 s with the chain simply not yet presented once.
    const left = Math.min(300_000, Math.max(60_000, test.info().timeout - (Date.now() - t0) - 20_000));
    // Atomic wait (same pattern as M6 / M8 godray): waiting on fxaa alone then
    // re-reading postState() raced a later clearLast between presents (Pages
    // 36966538881: st.bloom false while diag-later bloom true). jsonValue keeps
    // the co-presented bloom+fxaa snapshot. AGENTS.md: polling 100.
    const handle = await page.waitForFunction(() => {
      const p = typeof GLX !== "undefined" && GLX.__tlx && GLX.__tlx.postState();
      if (!(p && p.on && p.hdr && p.targets[0] > 0 && p.targets[1] > 0
          && p.blocks && p.blocks.fxaa === true && p.blocks.bloom === true)) return null;
      return p;
    }, null, { polling: 100, timeout: left }).catch(async (e) => {
      throw new Error("TLX post chain never co-presented bloom+fxaa in " + Math.round(left / 1000) + " s: " + await tlxDiag(page) + " — " + e.message);
    });
    const st = await handle.jsonValue();
    const diag = await tlxDiag(page);
    expect(st.on, diag).toBe(true);
    expect(st.hdr, diag).toBe(true);
    expect(st.blocks.bloom, diag).toBe(true);     // day defaults keep bloomAmt > 0 (game.js zeroes it at autoTier >= 4)
    expect(st.blocks.fxaa, diag).toBe(true);      // the unconditional LDR resolve
    expect(st.targets[0], diag).toBeGreaterThan(0);
    expect(st.targets[1], diag).toBeGreaterThan(0);
    // The chain must still produce a real image on the canvas.
    await stopRendering(page);
    const shot = await screenshotPresentedCanvas(page, { skipAwait: true });
    // Decoded pixels, not PNG size: a byte count tracks compression, not content.
    expect(frameContent(await screenshotPixels(page, shot.buf)).nonblank, "presented canvas is non-blank").toBe(true);
    expect(errors).toEqual([]);
  });

  test("M8 godray path arms on a night race (lamp snapshot consumed)", async ({ page }) => {
    const errors = [];
    page.on("console", (m) => { if (m.type() === "error" && !/favicon/i.test(m.text())) errors.push(m.text()); });
    await page.goto("/");
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => window.__apex.race("singapore"));
    await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: 60_000 });
    await page.evaluate(() => window.__apex.park(0.1));
    // Singapore night: lampVol > 0 opens the volumetric pass, and the lamp
    // spot map arms per frame — present() snapshots the armed flag for the
    // godray lamp-index mapping before clearArmed() retires it.
    // Atomic wait (same pattern as M6): waiting on shafts alone then
    // re-reading postState()/lampShadowState() raced a later Metal present
    // where shafts was false (run 36957337434: wait passed in ~6 s, expect
    // shafts true got false → flaky-on-retry red under APEX_FAIL_ON_FLAKY).
    // jsonValue keeps the co-presented snapshot. AGENTS.md: polling 100.
    const handle = await page.waitForFunction(() => {
      if (typeof GLX === "undefined" || !GLX.__tlx || !GLX.lampShadowState) return null;
      const post = GLX.__tlx.postState(), lamp = GLX.lampShadowState();
      if (!(post && post.on && post.blocks && post.blocks.shafts === true && lamp && lamp.arms > 0)) return null;
      return { post, lamp };
    }, null, { polling: 100, timeout: 60_000 }).catch(async (e) => {
      const d = await page.evaluate(() => {
        const a = window.__apex;
        return {
          post: (typeof GLX !== "undefined" && GLX.__tlx) ? GLX.__tlx.postState() : null,
          lamp: (typeof GLX !== "undefined" && GLX.lampShadowState) ? GLX.lampShadowState() : null,
          state: a.info && a.info().state,
          gov: a.renderScale && a.renderScale(),
        };
      });
      throw new Error("M8 godray never co-presented shafts+lamp.arms in 60 s: " + JSON.stringify(d) + " — " + e.message);
    });
    const st = await handle.jsonValue();
    expect(st.post.on).toBe(true);
    expect(st.post.blocks.shafts).toBe(true);   // lamp volumetrics marched
    expect(st.lamp.arms).toBeGreaterThan(0);    // spot map armed -> snapshot taken
    expect(errors).toEqual([]);
  });

  test("M5 sky arms on a race frame and honours the night gate", async ({ page }) => {
    const errors = [];
    page.on("console", (m) => { if (m.type() === "error" && !/favicon/i.test(m.text())) errors.push(m.text()); });
    await page.goto("/");
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => window.__apex.race("monza"));
    await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: 60_000 });
    await page.evaluate(() => window.__apex.park(0.1));
    // Same pattern as M4: a fixed sleep + evaluate races a SwiftShader
    // present() and turns a 10 s test into a 250 s one (measured).
    await page.waitForFunction(() => typeof GLX !== "undefined" && GLX.__tlx && GLX.__tlx.skyState().on === true, null, { polling: 100, timeout: 90_000 });
    const day = await page.evaluate(() => GLX.__tlx.skyState());
    // Day race: the background node is armed each frame, stars flag off.
    expect(day.on).toBe(true);
    expect(day.stars).toBe(0);
    expect(day.sunDir[1]).toBeGreaterThan(0);   // sun above the horizon
    expect(errors).toEqual([]);
    // Night uStars=1 lives on the Singapore M6/M8 path. A second race() or
    // setTimeOfDay("night") here calls loadTrack() while TLX is still
    // presenting, and that evaluate does not return on SwiftShader
    // (530 s+ hang, GPU 387%, measured four times this session).
    await stopRendering(page);
  });

  test("M6 FX paths record on a night race (glow halos, blob shadows, decals)", async ({ page }) => {
    const errors = [];
    page.on("console", (m) => { if (m.type() === "error" && !/favicon/i.test(m.text())) errors.push(m.text()); });
    await page.goto("/");
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => window.__apex.race("singapore"));
    await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: 60_000 });
    // Chase (not the shipped cockpit default): park() shoves the AI field 600 m
    // back, so only the player is inside the 550 m car-loop cull — and the
    // cockpit path continues past queueCarDecals for the body. Chase still
    // pushCasters the player blob and queues the nose/side decals the probe
    // counts. Camera is broadcast-only; this does not touch physics.
    await page.evaluate(() => {
      window.__apex.camera("chase");
      window.__apex.park(0.1);
    });
    // Singapore is a night race: floodlights populate frame.lights and the
    // glare-halo pass runs. Wait for ONE presented frame that carried ALL
    // three FX counters — waiting on glow alone then re-reading fxState()
    // raced a later present on Metal (run 36951948980 / 36954047730: glow>0
    // wait passed in ~4 s, then shadows was 0 on the follow-up evaluate).
    // jsonValue() keeps that same-frame snapshot (a second evaluate would
    // race again). AGENTS.md: polling 100.
    const handle = await page.waitForFunction(() => {
      if (typeof GLX === "undefined" || !GLX.__tlx) return null;
      const fx = GLX.__tlx.fxState(), sky = GLX.__tlx.skyState();
      if (!(fx && fx.on && fx.glow > 0 && fx.shadows > 0 && fx.decals > 0)) return null;
      return { fx, sky };
    }, null, { polling: 100, timeout: 60_000 }).catch(async (e) => {
      const d = await page.evaluate(() => {
        const a = window.__apex, fx = (typeof GLX !== "undefined" && GLX.__tlx) ? GLX.__tlx.fxState() : null;
        const cam = a.camera && a.camera();
        const info = a.info && a.info();
        return {
          fx, cam: cam && cam.mode, state: info && info.state,
          cars: (a.field && a.field().length) || null,
          gov: a.renderScale && a.renderScale(),
        };
      });
      throw new Error("M6 FX never co-presented glow+shadows+decals in 60 s: " + JSON.stringify(d) + " — " + e.message);
    });
    const st = await handle.jsonValue();
    expect(st.fx.on).toBe(true);
    expect(st.fx.glow).toBeGreaterThan(0);        // near-field lamp halos in view
    expect(st.fx.shadows).toBeGreaterThan(0);     // blob shadows under the field
    expect(st.fx.decals).toBeGreaterThan(0);      // car number/sponsor decals
    // M5's night half used to live here as a same-page Monza rebuild; the
    // uStars gate is the same SKY_FS nightSky step, asserted on this already-
    // presented Singapore frame instead.
    expect(st.sky.on).toBe(true);
    expect(st.sky.stars).toBe(1);
    expect(errors).toEqual([]);
  });

  test("M6 skid batch records after a hard driven stint", async ({ page }) => {
    const errors = [];
    page.on("console", (m) => { if (m.type() === "error" && !/favicon/i.test(m.text())) errors.push(m.text()); });
    await page.goto("/");
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => window.__apex.race("monza"));
    await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: 60_000 });
    // A SLIDING CAR, HELD SLIDING — not a crashed one.
    // skids.stamp() runs in render(), not act(). Stop inside the slide window,
    // then freeze() — freeze pauses physics but not rendering, so presented
    // frames stamp. See docs/archive/manual-probes/skid-probe.spec.js and docs/TESTING.md.
    //
    // park() FIRST, and the reason is the whole point of this comment. jump()
    // teleports the player and nothing else, so it lands in the middle of
    // whatever the AI field is doing at that wall-clock instant — and how far
    // the field has travelled by then is a function of how many frames the box
    // rendered while the waitForFunction above was polling. On a slow frame the
    // player arrives clean and slides; on a fast one it arrives inside the pack,
    // is hit, and ends the burst at 0.75 m/s (measured: s=588.2958561730244,
    // x=8.06, byte-identical across runs). skids.stamp()'s gate is
    // `(skid > 0.25 || offroad) && speed > 10` — a stopped car can never lay a
    // mark, so that outcome is not a slow assertion, it is an unsatisfiable one,
    // and the spec burns the full 360 s timeout. Measured flipping with
    // RENDERER-ONLY commits either way (00bca5b red, 08b96a3 green, both with
    // identical physics), which is what identifies the setup, not the backend,
    // as the variable. park() is the shipped hook that shoves the field 600 m
    // back (js/agent/apex.js) and pins state to "race" — the stint is then solo
    // and the outcome no longer depends on frame pacing.
    //
    // THE STINT LENGTH IS LOAD-BEARING TOO. 30 frames only ever laid marks
    // because the seam-wall bug (fixed in 32b6c55: scanBarrier's sign-lossy
    // node wrap read undefined spans just before the start line) left this
    // wall MISSING, so the burst flew straight into the grass. With the wall
    // restored, frame 30 has the car pinned against it at x=7.9 with monza
    // hw=8.0 — on-road by 10 cm, slip killed by the barrier scrub — and the
    // gate above is deterministically unsatisfiable (measured byte-identical:
    // vLat=0, x=7.900000095367432 across runs). Held longer, the burst walks
    // OVER the low barrier onto the grass: step-walked on current physics,
    // the stamp gate holds for steps 47..80 (x 8.2→9.2 offroad, speed 38→10).
    // 55 frames stops mid-window — x=9.21, speed 29 — margin on both sides.
    //
    // R2 MUST BE OFF FOR THIS STINT. The first wall strike (measured: xOver
    // 0.46 m at 69 m/s, sev=37.8) clears IncidentSim's R2_WALL_SEV=34. On a
    // machine where Rapier is already live (macos Metal gfx job:
    // DebrisWorld.buildWorld + "IncidentSim start r2" during race()),
    // notifyWall takes the player; postStep clamps x to wallAt and retains
    // ~0.7× speed, so 55 frames end at s=591, x=7.58, speed=22 — still
    // on-road, stamp gate unsatisfiable, byte-identical across retries.
    // game-vm never loads Rapier, so the same evaluate walked the run-off.
    // Same sanctioned bypass as collisions-deep.spec.js (driver↔wall). Do
    // NOT lower |x|>8 to match the takeover pose.
    //
    // freeze() IN THE SAME evaluate as the stint. An off-road end state is
    // TRANSIENT: each spec round trip lets live rAF frames run, and one
    // SwiftShader frame is seconds of sim time — grass drag and the wrong-way/
    // beached recovery mangle the slide before a separate freeze() call lands
    // (measured: premise green, then the wait died on a recovered car). Atomic
    // stint+freeze pins the measured window state exactly; the premise reads
    // AFTER freeze, from state that can no longer move.
    await page.evaluate(() => {
      window.__apex.incident({ flags: { r2Airborne: false, r3Contact: false, c1Pileup: false } });
      window.__apex.park(0.1);
      window.__apex.jump(0.1, 70);
      window.__apex.act({ steer: 1, throttle: true }, 1 / 60, 55);
      window.__apex.freeze(true);
    });
    // Assert the PREMISE before waiting 60 s on its consequence: a car that is
    // no longer driving (or that never left the road) reports that in a second,
    // instead of as a timeout whose message names the renderer.
    const drive = await page.evaluate(() => window.__apex.physState());
    expect(drive.speed).toBeGreaterThan(10);
    expect(Math.abs(drive.x)).toBeGreaterThan(8);
    // Two presented frames, and a TLX frame on a built Monza under SwiftShader
    // is seconds, not milliseconds — so this bound is generous on purpose.
    // ON TIMEOUT, SAY WHICH LINK BROKE. Metal run 3469: the premise above held
    // with numbers byte-identical to SwiftShader (x 9.2077, speed 29.277) and
    // skidVerts stayed 0 for 60 s on both attempts, and the timeout's apex-state
    // dump is cut before any field that could tell (a) the stamp gate in
    // js/game.js — `state === "race"`, `(skid > 0.25 || c.offroad) && speed > 10`,
    // where offroad is |x| > hw && !onKerb && !inPitLane (`updateCar` in js/game.js) — from (b) a
    // stamped ring buffer the TLX batch never drew (drawSkidBatch returns
    // early on a null fx). `cam` is there because the cockpit rig `continue`s
    // past the stamp (js/game.js, cockpitRigOnly) — a persisted camera choice
    // is the one term of (a) that lives outside the physics. This diag reads
    // every term of (a) and the fx counters of (b) so the next hardware run
    // names the link, not the backend. Read here on a loaded box (load 9,
    // 6 frames rendered in the whole 60 s window): every term true, batch
    // empty — that is the machine, not the defect; rule 8 in AGENTS.md.
    await page.waitForFunction(() => typeof GLX !== "undefined" && GLX.__tlx && GLX.__tlx.fxState().skidVerts > 0, null, { polling: 100, timeout: 60_000 }).catch(async (e) => {
      const d = await page.evaluate(() => {
        const a = window.__apex, p = a.physState() || {};
        const c = a.carState().find((k) => k.isPlayer) || {};
        return { state: a.info().state, frozen: a.freeze(), cam: (a.camera() || {}).mode, speed: p.speed, x: p.x, offroad: c.offroad, onKerb: c.onKerb, skidIntensity: c.skidIntensity, fx: GLX.__tlx.fxState(), gov: a.renderScale() };
      }).catch((err) => ({ diagFailed: String(err) }));
      throw new Error("no skid mark reached the TLX batch in 60 s: " + JSON.stringify(d) + " — " + e.message);
    });
    const st = await page.evaluate(() => GLX.__tlx.fxState());
    expect(st.skidVerts).toBeGreaterThan(0);
    expect(st.skidVerts % 6).toBe(0);          // 6 verts per mark
    expect(errors).toEqual([]);
  });

  test("M7 chunked path culls and frees the source arrays on a street circuit", async ({ page }) => {
    const errors = [];
    page.on("console", (m) => { if (m.type() === "error" && !/favicon/i.test(m.text())) errors.push(m.text()); });
    await page.goto("/");
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => window.__apex.race("singapore"));
    await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: 60_000 });
    await page.evaluate(() => window.__apex.park(0.1));
    // Wait for a presented frame that carried chunked records (props + glass).
    await page.waitForFunction(() => typeof GLX !== "undefined" && GLX.__tlx && GLX.__tlx.chunkState().total > 0, null, { polling: 100, timeout: 60_000 });
    const st = await page.evaluate(() => {
      const geo = window.__apex.trackGeometry();
      return {
        chunk: GLX.__tlx.chunkState(),
        // Staged memory release: the game keeps track.propsGeo, but its raw
        // multi-million-element source arrays must be freed by the build
        // (data._keepPositions unset on the normal path).
        propsFreed: !!geo && !!geo.props
          && geo.props.pos === null && geo.props.idx === null && geo.props.nrm === null,
      };
    });
    expect(st.chunk.on).toBe(true);
    expect(st.chunk.total).toBeGreaterThan(20);              // the city actually binned
    expect(st.chunk.visible).toBeGreaterThan(0);             // something survived the cull
    expect(st.chunk.visible).toBeLessThan(st.chunk.total);   // culling engages at a parked cam
    expect(st.propsFreed).toBe(true);
    expect(errors).toEqual([]);
  });

  test("M9 env probe captures a full cube on a parked race (car reflections live)", async ({ page }) => {
    const t0 = Date.now();   // the presents wait below spends what is LEFT of this test's budget
    const errors = [];
    page.on("console", (m) => { if (m.type() === "error" && !/favicon/i.test(m.text())) errors.push(m.text()); });
    // TLX reads apex26.tlxEnvProbe ONCE at create (js/render/three/tlx.js
    // _envOptOut), so the opt-in has to be in storage before the page boots.
    await page.addInitScript(() => { try { localStorage.setItem("apex26.tlxEnvProbe", "1"); } catch (_) {} });
    await page.goto("/");
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => window.__apex.race("monza"));
    await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: 60_000 });
    // The probe only runs when CAR ENV REFLECTION (carEnvCube) > 0 — many
    // shipped profiles default it to 0, so opt the knob on for this test.
    // Since f9c25e5 TLX also opts OUT of the probe unless the CAR REFLECTIONS
    // setting (apex26.tlxEnvProbe = "1", js/perf/renderer-picker.js) is on:
    // it cost a resolution tier and drew a black world on WebGPU. This spec
    // is about the probe WORKING when a player turns it on, so turn it on.
    await page.evaluate(() => window.__apex.lightTune({ carEnvCube: 0.6 }));
    await page.evaluate(() => window.__apex.park(0.1));
    // FREEZE, so the probe captures a face EVERY frame. Live, js/game.js gates
    // the producer on `(frozen || (_frameNo & 3) === 0)` — one face per four
    // frames, 24 frames for the cube. Metal run 3477 (d6d05c7): tier 0, no
    // shed, and the page rendered THREE frames in the 60 s wait (one frame of
    // 93 s: three's WebGL2-on-ANGLE program compile, docs/notes/
    // TESTING-FIELD-NOTES.md), so the cube stood at face 2 when the wait died;
    // the Linux smoke shard died at face 4 the same way (56 s frame, 7 frames).
    // Frozen, six frames finish the cube. The probe reads a parked car, so
    // nothing the freeze holds still is part of what it measures.
    await page.evaluate(() => window.__apex.freeze(true));
    // WAIT IN PRESENTS, NOT SECONDS. Frozen, the cube needs six presents; this
    // container rendered SEVEN frames in a 100 s wait (one 73 s frame) and
    // stood at face 5 when a 60 s clock ran out, the Metal runner three frames
    // (93 s frame, face 2). A clock measures the box. Ten presents past the
    // park either finish the cube or prove the probe is not capturing — and
    // the assertion below says which, with the env counters in the message.
    // The clock on the wait is whatever the test has LEFT (test.slow() gives
    // this file 360 s), so a slow boot and a slow wait share one budget and
    // the failure names the frame count, not "Test timeout of 360000ms" —
    // capped at 300 s: the gpu config's 600 s x test.slow() would otherwise
    // let a probe that never captures burn 30 min per attempt on Metal.
    const p0 = await page.evaluate(() => GLX.__tlx.backendState().presents);
    const left = Math.min(300_000, Math.max(60_000, test.info().timeout - (Date.now() - t0) - 20_000));
    try {
      await page.waitForFunction((p0) => {
        const e = GLX.__tlx.envState();
        if (e && e.on && e.ready) return true;
        return GLX.__tlx.backendState().presents - p0 >= 10;
      }, p0, { polling: 100, timeout: left });
    } catch (e) {
      throw new Error("fewer than ten presents in " + Math.round(left / 1000) + " s — the box, not the probe: " + await tlxDiag(page) + "\n" + (e && e.message));
    }
    {
      const e = await page.evaluate(() => GLX.__tlx.envState());
      if (!(e && e.on && e.ready)) throw new Error("env probe not ready after ten presents (faces " + (e && e.begins) + "/6): " + await tlxDiag(page));
    }
    const st = await page.evaluate(() => ({
      env: GLX.__tlx.envState(),
      readyHook: GLX.envProbeReady(),
    }));
    expect(st.env.on).toBe(true);
    expect(st.env.size).toBe(64);
    expect(st.env.ready).toBe(true);
    expect(st.readyHook).toBe(true);
    // Still a real image on the canvas (the probe pass must not strand the frame).
    // Safe to stop the loop here: the probe's own `ready` flag was awaited
    // above, so the six cube faces are already captured.
    await stopRendering(page);
    const shot = await screenshotPresentedCanvas(page, { skipAwait: true });
    // Decoded pixels, not PNG size: a byte count tracks compression, not content.
    expect(frameContent(await screenshotPixels(page, shot.buf)).nonblank, "presented canvas is non-blank").toBe(true);
    expect(errors).toEqual([]);
  });

  test("M9 gpuTimer is contract-legal on WebGL2 (off on software GL, live on real GL)", async ({ page }) => {
    await page.goto("/");
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => window.__apex.race("monza"));
    await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: 60_000 });
    const st = await page.evaluate(() => {
      const before = GLX.gpuTimer();
      const on = GLX.gpuTimer(true);
      const ms = GLX.gpuMs();
      GLX.gpuTimer(false);
      const bs = GLX.backendState ? GLX.backendState() : {};
      return { before, on, ms, software: !!bs.softwareGL };   // the gate's own flag (tlx.js _gpuSupported)
    });
    // tlxForceGL pins three on WebGL2. SwiftShader (Linux CI) DOES expose
    // EXT_disjoint_timer_query_webgl2 (three's WebGL timestamp-query), but TLX
    // refuses the timer on software GL: a software GPU time is no evidence.
    // Real GL (the macos-latest Metal leg) takes the timer: supported, and it
    // turns on. gpuMs is -1 either way here — results land frames later.
    expect(typeof st.before.supported).toBe("boolean");
    expect(st.before.supported).toBe(!st.software);
    expect(st.on.supported).toBe(!st.software);
    expect(st.on.on).toBe(!st.software);   // can't enable an unsupported timer
    expect(st.ms).toBe(-1);
  });

  test("M4 shadow-state hooks report through the TLX surface (car + lamp)", async ({ page }) => {
    const t0 = Date.now();   // the arm wait below spends what is LEFT of this test's budget
    await page.goto("/");
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
    await page.evaluate(() => window.__apex.race("monza"));
    await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: 60_000 });
    await page.evaluate(() => window.__apex.park(0.1));
    // On what is LEFT of the budget, not 30 s — the first TLX frame on the
    // Metal runner is a program compile of up to 93 s (see M8/M9), and run
    // 3493 burned a retry here at 46 s with no frame yet presented.
    await page.waitForFunction(() => typeof GLX !== "undefined" && GLX.carShadowState().arms > 0, null,
      { polling: 100, timeout: Math.min(300_000, Math.max(60_000, test.info().timeout - (Date.now() - t0) - 20_000)) });
    const st = await page.evaluate(() => ({ car: GLX.carShadowState(), lamp: GLX.lampShadowState() }));
    expect(st.car.enabled).toBe(true);
    expect(st.car.arms).toBeGreaterThan(0);
    expect(typeof st.lamp.enabled).toBe("boolean");
    expect(st.lamp.idx).toBe(-1);      // Monza day never opens the lamp pass
    await stopRendering(page);
  });

  test("M10 track builds its meshes through the injected TLX backend (façade wiring)", async ({ page }) => {
    const errors = [];
    page.on("console", (m) => { if (m.type() === "error" && !/favicon/i.test(m.text())) errors.push(m.text()); });
    await page.goto("/");
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
    // Singapore is a street circuit: the build emits both plain meshes
    // (floor/road/terrain/water/gate/startline) AND chunked meshes (props +
    // glass), so it exercises createMesh AND createChunkedMesh on the backend.
    await page.evaluate(() => window.__apex.race("singapore"));
    await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: 60_000 });
    await page.evaluate(() => window.__apex.park(0.1));
    await page.waitForTimeout(400);
    const st = await page.evaluate(() => ({
      backend: GLX.backend,
      mesh: GLX.__tlx.meshState(),
      geo: window.__apex.trackGeometry(),
    }));
    // TLX is the active backend...
    expect(st.backend).toBe("three");
    // ...and tracks.js routed its mesh builds through it. game.js hands the
    // active backend to Tracks.build via opts.gfx; tracks.js resolves that
    // handle (not a hardcoded GLX — GLX's WebGL2 context is never init'd on the
    // TLX opt-in path) and creates every mesh on it. Non-zero counts prove the
    // whole façade wiring carried the build.
    expect(st.mesh.mesh).toBeGreaterThan(0);        // floor/road/terrain/... via createMesh
    expect(st.mesh.chunked).toBeGreaterThan(0);     // props + glass via createChunkedMesh
    // The build produced real geometry to hand back (proves it actually ran).
    expect(st.geo).not.toBeNull();
    expect(st.geo.road).toBeTruthy();
    expect(st.geo.terrain).toBeTruthy();
    expect(errors).toEqual([]);
  });

  test("the lit frame block is ONE shared uniform buffer per program, not one per draw", async ({ page }) => {
    // tsl-lit.js puts every frame-level uniform in three's renderGroup. Before
    // that, three cloned the block per RENDER OBJECT (NodeBuilderState
    // .createBindings), so info.memory.uniformBuffers scaled with the draw
    // count. Two structural facts are asserted, neither of which needs a real
    // GPU: the shared arm holds several times FEWER uniform buffers than the
    // per-object arm (apex26.tlxSharedUniforms=0, the same boot otherwise —
    // 5-8x on every probe in PERF-FINDINGS 2y), and the render group's
    // version advances across present() calls (a frozen version would mean
    // the shared block uploaded once and never again — a stuck sun).
    const errors = [];
    page.on("console", (m) => { if (m.type() === "error" && !/favicon/i.test(m.text())) errors.push(m.text()); });
    const sample = async () => {
      await page.goto("/");
      await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
      await page.evaluate(() => window.__apex.race("monza"));
      await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: 60_000 });
      await page.evaluate(() => window.__apex.park(0.1));
      // World frames are live once three's per-frame draw-call count is (the
      // retained drawList is emptied by present(), so it reads 0 between frames).
      await page.waitForFunction(() => { const m = GLX.__tlx.memState(); return m.calls > 50 && m.rUbo != null; }, null, { polling: 100, timeout: 60_000 });
      // Sample both arms the same number of presented frames later, so the
      // lazily compiled program set behind the count is comparable.
      const p0 = await page.evaluate(() => GLX.__tlx.memState().presents);
      await page.waitForFunction((p) => GLX.__tlx.memState().presents >= p + 5, p0, { polling: 100, timeout: 60_000 });
      return page.evaluate(() => GLX.__tlx.memState());
    };
    const on = await sample();
    expect(on.sharedUniforms).toBe(true);
    await page.waitForFunction((v) => GLX.__tlx.memState().groupVer > v, on.groupVer, { polling: 100, timeout: 60_000 });
    // The control arm: the per-object layout, everything else identical.
    await page.addInitScript(() => { try { localStorage.setItem("apex26.tlxSharedUniforms", "0"); } catch (_) {} });
    const off = await sample();
    expect(off.sharedUniforms).toBe(false);
    // PER LIVE RENDER OBJECT, not raw: since 2026-10-02 a pooled wrapper idle
    // for 20 s drops its render object (tlx.js dropWrapper — the track-switch
    // leak fix), so the raw count follows how many chunks the park camera has
    // seen in the last 20 s, which differs between the two page loads (CI
    // llvmpipe: off 1054 vs on 744 raw, a 1.4x that read as a failure; per
    // render object the arms are ~5.3 vs ~1.3 buffers, the same 4x the
    // SwiftShader leg measures). The claim is "not one per draw", so the
    // ratio is per object.
    expect(on.rObj).toBeGreaterThan(0);
    expect(off.rObj).toBeGreaterThan(0);
    expect(off.rUbo / off.rObj).toBeGreaterThan((on.rUbo / on.rObj) * 3);
    expect(errors).toEqual([]);
  });

  test("menu is reachable and canvas is sized (no-track begin/present path)", async ({ page }) => {
    await page.goto("/");
    await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
    await expect(page.locator("#mb-race")).toBeVisible();
    const dims = await page.evaluate(() => {
      const c = document.getElementById("game");
      return { w: c.width, h: c.height };
    });
    expect(dims.w).toBeGreaterThan(0);
    expect(dims.h).toBeGreaterThan(0);
  });
});

// Exercise the real installed backend and scene registry, not a mock map.
// No pixels are claimed here: this checks ownership immediately after free.
test('freeing batched decal meshes removes their hidden scene objects', async ({ page }) => {
  await page.goto('/?three-devtools=1');
  await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS });
  expect(await page.evaluate(() => GLX.backend)).toBe('three');
  await page.evaluate(() => window.__apex.headless(true));
  await page.waitForFunction(() => !GLX.warming(), null, { polling: 100, timeout: 60000 });
  const result = await page.evaluate(() => {
    window.__apex.agentHelp();
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 4;
    const tex = GLX.createTexture(canvas), model = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    let created = 0, retained = 0, disposals = 0;
    try {
      for (let i = 0; i < 40; i++) {
        const mesh = GLX.createTexMesh({ pos: [0, 0, 0, 1, 0, 0, 0, 0, 1], nrm: [0, 1, 0, 0, 1, 0, 0, 1, 0], uv: [0, 0, 1, 0, 0, 1], idx: [0, 1, 2] });
        const geo = mesh.geo;
        GLX.drawDecal(mesh, model, tex, { batch: true });
        // #3104 F3: a hidden run hangs off instRoot, outside the scene walk; the registry lists every live one.
        const live = () => window.scene.children.concat(window.scene.userData.instRegistry || []);
        const run = live().find(o => o.isInstancedMesh && o.geometry === geo);
        if (run) { created++; run.addEventListener('dispose', () => disposals++); }
        GLX.freeMesh(mesh); GLX.freeMesh(mesh);
        if (live().some(o => o.geometry === geo) || (run && run.parent)) retained++;
      }
    } finally { GLX.freeTexture(tex); }
    return { created, retained, disposals };
  });
  expect(result).toEqual({ created: 40, retained: 0, disposals: 40 });
});
