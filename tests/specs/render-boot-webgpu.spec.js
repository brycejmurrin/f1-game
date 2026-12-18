// @ts-check
// RENDER BOOT — WEBGPU. The pre-merge boot of the path Bryce actually plays (#13546, Retro H1).
//
// The shipped default is TLX on three.js's WebGPU backend (D-013: his iPhone runs THREE PATH: WEBGPU).
// render-boot.spec.js cannot reach it: the selected gate's llvmpipe launch exposes no `navigator.gpu`, so
// its TLX cases pin `tlxForceGL`, and before this file the only boot of TLX on WebGPU was the nightly
// gpu-census.yml on macos-latest, AFTER merge.
//
// THE LAUNCH. Chromium's software WebGPU adapter needs the Vulkan SwiftShader pins from
// tools/lib/webgpu-chrome-args.cjs; the suite's `--enable-unsafe-webgpu` alone gives no `navigator.gpu`
// (measured on the pinned Chromium 158, 2026-12-18, on both the llvmpipe and the SwiftShader GL bases).
// They are added on Linux only: renderer-macos also runs test:gfx, and a Mac uses Metal, whose adapter
// the SwiftShader pin would hide. `--headless=new` and `--no-sandbox` from that set are left out: the
// suite owns its headless mode and sandbox.
//
// THE BUDGET. Same contract as render-boot (tests/unit/select-specs.test.mjs pins it): no `test.slow()`,
// `test.setTimeout` or `describe.configure({ timeout })`, or maxDeclaredTimeout() drops this file from the
// selected gate. TLX's software WebGPU soft-blits every frame through a GPU readback, so the first present
// measured ~31 s locally (11.6 s per frame); the 90 s present wait sits inside the 120 s default test timeout.
//
// ANTI-VACUITY. Each identity is a POSITIVE read: three's backend reports `api: "webgpu"` (a WebGL2
// fallback answers "webgl2"), the adapter is non-null, and the presented frame has measured light in it.
// An all-black frame is exactly what a broken WebGPU present looks like, so `nonBlack` is asserted, and
// the second test proves that check can fail.
import { test, expect, bootApex } from "../helpers/fixtures.js";
import { awaitPresentedFrame, presentedCanvasClip } from "../helpers/presented-canvas.js";
import { createRequire } from "node:module";
import config from "../../playwright.config.js";

const { WEBGPU_CHROMIUM_ARGS } = createRequire(import.meta.url)("../../tools/lib/webgpu-chrome-args.cjs");
const SOFT_WEBGPU_ARGS = WEBGPU_CHROMIUM_ARGS.filter((a) => a !== "--headless=new" && a !== "--no-sandbox");

// The config's own launch (executablePath, GL base, throttling flags) plus the pins; prior art:
// multiplayer-scan.spec.js derives its camera launch from the same object.
const BASE_LAUNCH = config.projects[0].use.launchOptions || {};
if (process.platform === "linux") {
  const args = [...(BASE_LAUNCH.args || [])];
  for (const a of SOFT_WEBGPU_ARGS) if (!args.includes(a)) args.push(a);
  test.use({ launchOptions: { ...BASE_LAUNCH, args } });
}

/** Light in the presented canvas: the mean RGB of a strided sample of #game-soft (the headless present
 *  surface), else #game. `luma` is null when no 2D-readable canvas presented at all. */
async function presentedLuma(page) {
  return page.evaluate(() => {
    const soft = /** @type {HTMLCanvasElement|null} */ (document.querySelector("canvas#game-soft"));
    const cv = soft && getComputedStyle(soft).display !== "none" ? soft : null;
    if (!cv || !cv.width || !cv.height) return { luma: null, w: 0, h: 0 };
    const ctx = cv.getContext("2d");
    if (!ctx) return { luma: null, w: cv.width, h: cv.height };
    const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
    let sum = 0, n = 0;
    for (let i = 0; i < d.length; i += 4 * 97) { sum += d[i] + d[i + 1] + d[i + 2]; n++; }
    return { luma: n ? sum / n / 3 : null, w: cv.width, h: cv.height };
  });
}

/** The first-frame check: a frame was presented and it is not black. Exported shape kept local so the
 *  negative test below drives the SAME predicate. */
const LUMA_FLOOR = 4;   // of 255; the measured title frame is ~36, a black present is 0
function expectNonBlack(p) {
  expect(p.luma, "no 2D-readable presented canvas: nothing was composited").not.toBeNull();
  expect(p.luma, `first presented frame is black (mean luma ${p.luma})`).toBeGreaterThan(LUMA_FLOOR);
}

async function bootUnset(page) {
  const errors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !/favicon/i.test(msg.text())) errors.push(msg.text());
  });
  await page.addInitScript(() => {
    try {
      // Unset backend and no tlxForceGL: exactly what a player's first boot reads.
      localStorage.removeItem("apex26.gfxBackend");
      localStorage.removeItem("apex26.tlxForceGL");
    } catch (_) {}
  });
  await bootApex(page);
  const presented = await awaitPresentedFrame(page, 90000);
  return { presented, errors };
}

test("an unset backend boots TLX on WebGPU and presents a non-black first frame", async ({ page }) => {
  const adapter = await (async () => {
    await page.goto("/version.json");
    return page.evaluate(async () => {
      if (!navigator.gpu) return null;
      const a = await navigator.gpu.requestAdapter();
      return a ? { vendor: a.info && a.info.vendor, architecture: a.info && a.info.architecture } : null;
    });
  })();
  expect(adapter, "no WebGPU adapter: the launch pins did not take, so this cannot boot WebGPU").not.toBeNull();

  const { presented, errors } = await bootUnset(page);
  const s = await page.evaluate(() => ({
    backend: typeof GLX !== "undefined" ? GLX.backend : null,
    api: (typeof GLX !== "undefined" && typeof GLX.backendState === "function")
      ? (GLX.backendState() || {}).api : null,
    hasErrorReader: typeof GLX !== "undefined" && typeof GLX.gpuErrors === "function",
    gpuErrors: (typeof GLX !== "undefined" && typeof GLX.gpuErrors === "function") ? GLX.gpuErrors() : null,
    fallbackWhy: (() => { try { return sessionStorage.getItem("apex26.gfxFallbackWhy"); } catch (_) { return "ERR"; } })(),
  }));
  expect(s.backend, "unset backend did not bind TLX").toBe("three");
  expect(s.api, `TLX bound three's ${s.api} backend, not WebGPU (fallback: ${s.fallbackWhy})`).toBe("webgpu");
  expect(s.hasErrorReader).toBe(true);
  expect(s.gpuErrors).toBe(0);
  expect(presented, "no soft present within 90 s").toBe(true);
  const clip = await presentedCanvasClip(page);
  expect(clip, "no presented canvas").not.toBeNull();
  expectNonBlack(await presentedLuma(page));
  expect(errors).toEqual([]);
});

test("the first-frame check fails on a deliberately black frame", async ({ page }) => {
  // Anti-vacuity for the check above: paint the presented surface black and the SAME predicate must throw.
  // No game boot: the predicate reads only the presented canvas, so a bare page with one is enough.
  await page.setContent('<canvas id="game-soft" width="64" height="36"></canvas>');
  await page.evaluate(() => {
    const cv = /** @type {HTMLCanvasElement} */ (document.querySelector("#game-soft"));
    const ctx = /** @type {CanvasRenderingContext2D} */ (cv.getContext("2d"));
    ctx.fillStyle = "#000"; ctx.fillRect(0, 0, cv.width, cv.height);
  });
  const black = await presentedLuma(page);
  expect(black.luma).toBe(0);
  expect(() => expectNonBlack(black)).toThrow(/first presented frame is black/);
  // …and a lit frame passes it, so the throw above is about the pixels, not the plumbing.
  await page.evaluate(() => {
    const cv = /** @type {HTMLCanvasElement} */ (document.querySelector("#game-soft"));
    const ctx = /** @type {CanvasRenderingContext2D} */ (cv.getContext("2d"));
    ctx.fillStyle = "#246"; ctx.fillRect(0, 0, cv.width, cv.height);
  });
  expectNonBlack(await presentedLuma(page));
});
