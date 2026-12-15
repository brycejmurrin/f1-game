// @doc BOOST per-press pipeline census: counts three createRenderPipeline per spaced press vs equal no-BOOST windows.
// tools/perf/boost-press-census.mjs — the page driver behind tests/specs/perf-boost-press-pipelines*.spec.js.
//
// One leg per Chromium process: a second TLX boot in the SAME browser process stalls on this box (measured
// 2026-10-24, both orders: the second context's boot or frame loop made no progress for > 4 min), so each
// backend leg is its own spec file and the runner gives each spec file a fresh Chromium.
import { mkdirSync, writeFileSync } from "node:fs";
import { raceGate } from "../lib/census-entry.mjs";
import { hookPipelines } from "../lib/census-hooks.mjs";

export const PRESSES = 4;
export const DEPLOY_FRAMES = 30;   // BOOST on, GAS held: the ERS strip and exhaust FX draw every one of these
export const SPACING = 30;         // BOOST off between presses: a "spaced" press, as a player taps it

// llvmpipe CI budget (#6669, deploy:red 900 s): ~2–2.6 s/live tick on swRaceShed. The WebGPU leg keeps the defaults
// above (510 live ticks). These fit perf-boost-press-pipelines-gl.spec.js under ~425 s at 2.5 s/tick; windows stay
// matched so boostVerdict is unchanged — only shorter equal-length control and press slices.
export const LLVPIPE_PRESSES = PRESSES;
export const LLVPIPE_DEPLOY_FRAMES = 10;
export const LLVPIPE_SPACING = 10;
// warm LLVPIPE_SPACING + LLVPIPE_PRESSES × (2×deploy + 2×spacing) = 10 + 4×40 = 170 live ticks

// A window is n LIVE ticks (__apex.info().liveTicks: race frames past every tickBody hold), not n animation frames.
// While TLX warms or the mirror pass prepares, rAF keeps firing and physics does not run, so a window counted in
// raw frames can pass entirely inside a hold: Pages run 43963742824 spent 60 + 3 such frames in 1.1 s, read
// ersDeploy before one physics tick had seen the press, and failed "press 1 never deployed ERS" (#5592).
// __bpp.frames stays the raw-frame stamp on each logged pipeline. Same signal as results-flow.spec.js (#4253).
//
// BOUNDED WAITS (#12195; quarantine exit "bound llvmpipe waitForFunction waits"): a stalled leg used to sit in one
// 180-300 s waitForFunction after another until the spec's 900 s budget killed it as a bare "Test timeout", which
// names no step. Now every wait names its step, a window fails as soon as liveTicks stop advancing for STALL_MS
// (a healthy llvmpipe tick is 2-3 s), and no wait runs past the leg's deadline (the spec's budget less a margin).
export const STALL_MS = 60000;

/** The ms a wait may still take: its own cap, cut to the leg's deadline. Throws by name once nothing is left. */
export function boundMs(capMs, deadline, what, now = Date.now()) {
  const left = deadline ? deadline - now : Infinity;
  if (left <= 0) throw new Error(`boost-press: no budget left before ${what}`);
  return Math.max(1, Math.min(capMs, left));
}

/** page.waitForFunction with a bounded timeout whose failure names the step instead of a bare TimeoutError. */
async function waitStep(page, what, fn, arg, capMs, deadline, polling = 200) {
  const timeout = boundMs(capMs, deadline, what);
  try { await page.waitForFunction(fn, arg, { polling, timeout }); }
  catch (e) { throw new Error(`boost-press: ${what} not reached in ${Math.round(timeout / 1000)} s (${String(e && e.message || e).split("\n")[0]})`); }
}

export async function frames(page, n, deadline = 0, stallMs = STALL_MS) {
  const target = (await page.evaluate(() => window.__apex.info().liveTicks)) + n;
  for (;;) {
    const cur = await page.evaluate(() => window.__apex.info().liveTicks);
    if (cur >= target) return;
    // Wait for ONE more live tick (or the target): progress, not the whole window, is what the stall cap bounds.
    await waitStep(page, `live tick ${cur + 1} of ${target} (liveTicks stalled at ${cur})`,
      ([t, c]) => { const v = window.__apex.info().liveTicks; return v >= t || v > c; }, [target, cur], stallMs, deadline, 100);
  }
}

/** Boot TLX (forceGL selects three's WebGL2 backend), race monza with GAS held, and press BOOST `presses`
 *  times, each after a control window of the same length with BOOST off. Writes artifacts/perf/.
 *  `gas(true|false)` presses / releases the throttle with a REAL input device (the spec passes
 *  page.keyboard): BOOST deploys only while GAS is held, the iPhone sequence.
 *  Cost on CI's llvmpipe (#6669, #6673): a frame takes 2-3 s, and every window is counted in live frames.
 *  - `swRaceShed`: the game's own software-GL race path (apex26.swRaceShed=1; PostCommon.softwareRaceShed, off
 *    under webdriver by default): 0.5 scale chosen before the first setSize and userTier 4 pinned at the first
 *    race present, so every window draws the same cheap scene. The post chain is OFF on that path.
 *  - `renderScale` (0.5..1): pin the scale and hold the governor's tier before go(), so the post chain of that
 *    tier stays ON and fixed. Attempt 1 of #6673 measured this alone at MEDIUM: slower than the governor's drift.
 *  Both are safe for the count: three's render-pipeline key (backend getRenderCacheKey) holds material state,
 *  sample count, colour/depth FORMATS, topology and vertex layout, never a target's SIZE.
 *  `render.before` (read after the warm-up window, before press 1) and `render.after` (after the last press)
 *  record scale, tier and post shed, so a spec can prove the scene stayed fixed across every window. */
export async function measureBoostPresses(page, { forceGL, bootMs, gas, renderScale = 0, swRaceShed = false,
  presses: nPresses = PRESSES, deployFrames = DEPLOY_FRAMES, spacing = SPACING, tag = forceGL ? "gl" : "gpu", budgetMs = 0 }) {
  const deadline = budgetMs ? Date.now() + budgetMs : 0;
  await page.addInitScript(([gl, shed]) => {
    try {
      localStorage.setItem("apex26.gfxBackend", "three");
      localStorage.setItem("apex26.tlxForceGL", gl);
      localStorage.setItem("apex26.gfxPreset", '"medium"');
      localStorage.setItem("apex26.gfxBootStepMs", "45000");   // TLX init can exceed 8 s on a busy software-GL runner
      if (shed) localStorage.setItem("apex26.swRaceShed", "1");
    } catch (_) { /* private mode */ }
  }, [forceGL ? "1" : "0", !!swRaceShed]);
  await page.goto("/");
  await waitStep(page, "TLX boot (GLX.__tlx)", () => window.__apex != null && typeof GLX !== "undefined" && !!GLX.__tlx, null, bootMs, deadline, 100);
  const hook = await page.evaluate(hookPipelines);
  if (!/^ok /.test(hook)) return { hook, presses: [] };

  await page.evaluate(() => { window.__apex.race("monza"); });
  await waitStep(page, "monza race state (race|count)",
    () => { try { const i = window.__apex.info(); return i.track === "monza" && (i.state === "race" || i.state === "count"); } catch (_) { return false; } },
    null, 300000, deadline);
  const renderState = () => page.evaluate(() => { const A = window.__apex, r = A.renderScale({ lite: true }), h = A.govHold();
    return { scale: r.scale, tier: h.tier, tierHold: h.tierHold, lookPostShed: !!r.lookPostShed }; });
  if (renderScale) await page.evaluate((s) => { window.__apex.renderScale(s); window.__apex.govHold(true); }, renderScale);
  const t0 = Date.now();
  await page.evaluate(() => window.__apex.go());
  await waitStep(page, "race gate after go()", raceGate, null, 300000, deadline, 500);
  await page.evaluate(() => window.__apex.setEnergy && window.__apex.setEnergy(1));
  await gas(true);                       // GAS held, the iPhone sequence
  await frames(page, spacing, deadline);           // driving on the throttle: everything but BOOST is warm
  const render = { asked: { renderScale, swRaceShed: !!swRaceShed }, before: await renderState() };

  // Each press is preceded by a CONTROL window of the same length with BOOST off: a pipeline built there is
  // ordinary driving (a prop or car coming into view), not BOOST, and is reported, not asserted.
  const count = () => page.evaluate(() => window.__bpp.count);
  const slice = (a, b) => page.evaluate(([x, y]) => window.__bpp.log.slice(x, y), [a, b]);
  const presses = [], warmMs = Date.now() - t0;
  for (let i = 1; i <= nPresses; i++) {
    const tp = Date.now(), c0 = await count();
    await frames(page, deployFrames + spacing, deadline);
    const c1 = await count();
    await page.evaluate(() => { const A = window.__apex; if (A.setEnergy) A.setEnergy(1); A.setBoost(true); });
    await frames(page, 3, deadline);
    const deployed = await page.evaluate(() => { const e = window.__apex.carEffects(); return !!(e && e.ersDeploy); });
    await frames(page, deployFrames - 3, deadline);
    await page.evaluate(() => window.__apex.setBoost(false));
    await frames(page, spacing, deadline);
    const c2 = await count();
    presses.push({ press: i, deployed, control: c1 - c0, controlBuilt: await slice(c0, c1), pipelines: c2 - c1, built: await slice(c1, c2),
      ms: Date.now() - tp });
  }
  await gas(false);
  render.after = await renderState();
  const out = { hook, forceGL, render, warmMs, presses };
  mkdirSync("artifacts/perf", { recursive: true });
  writeFileSync(`artifacts/perf/boost-press-pipelines-${tag}.json`, JSON.stringify(out, null, 1));
  return out;
}

// THE VERDICT, shared by both legs (#3677 / #3703, agreed with OrchA 32 and A·H17):
//   (a) STRICT: presses 2..N build ZERO pipelines on a lit mesh layout (the BOOST/deploy draws — the cockpit ERS
//       bar, ERS strip, OT lamp, lift flame and rear-light flash all draw through createMesh geometry, whose
//       layout carries `trk`). Any such build is a per-press re-mint: Bryce's "every press, a hitch".
//   (b) BACKGROUND: the fx particle streams (attrs `fxAlpha…`) re-mint on their own (#3713, background pipeline
//       release), in the no-BOOST control windows as well. Over presses 2..N the press windows must not build
//       more of them than the matched control windows did: BOOST adds nothing to the background rate.
// The background re-mint itself is pinned strictly in #3713 (zero in N idle windows), red until that lands.
export const isFxStream = (b) => /(^|,)fxAlpha(,|$)/.test(b.attrs || "");
//   (c) FIRST PRESS (#4514): press 1 builds ZERO pipelines on the lit mesh layout (`trk`): every BOOST-only lit
//       variant is in the entry warm, in the winding it is drawn with. Post-chain quads (`position,uv`) can land in
//       the window by timing and are not BOOST's, so only the lit layout is strict here.
export const isLitMesh = (b) => /(^|,)trk(,|$)/.test(b.attrs || "");
export function boostVerdict(presses) {
  const later = presses.slice(1), fail = [];
  const first = presses[0] ? presses[0].built.filter(isLitMesh) : [];
  if (first.length) fail.push(`press 1 built ${first.length} lit pipelines: a BOOST-only variant the warm missed (#4514): ${JSON.stringify(first.slice(0, 6))}`);
  for (const p of later) {
    const lit = p.built.filter((b) => !isFxStream(b));
    if (lit.length) fail.push(`press ${p.press} built ${lit.length} BOOST/lit pipelines (#3677): ${JSON.stringify(lit.slice(0, 6))}`);
  }
  const fxPress = later.reduce((n, p) => n + p.built.filter(isFxStream).length, 0);
  const fxCtrl = later.reduce((n, p) => n + (p.controlBuilt || []).filter(isFxStream).length, 0);
  if (fxPress > fxCtrl) fail.push(`presses 2..${presses.length} built ${fxPress} fx-stream pipelines vs ${fxCtrl} in the matched no-BOOST windows`);
  return { fail, fxPress, fxCtrl };
}
