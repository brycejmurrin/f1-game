/** W13a — probe-page shot timeout helpers + tiled CDP fallback (no browser). */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import {
  shotTimeoutMs, parseShotTimeout, resolveShotTimeoutMs, tileClips, waitForGarageSheet,
  screenshotPresentedCanvas, screenshotGameCanvas, readSoftCanvasBytes,
} from "../../tools/shot/probe-page.mjs";

test("shotTimeoutMs: 1280×720 gets 180 s, smaller frames stay at 60 s", () => {
  assert.equal(shotTimeoutMs(844, 390), 60000);
  assert.equal(shotTimeoutMs(1280, 719), 60000);
  assert.equal(shotTimeoutMs(1280, 720), 180000);
  assert.equal(shotTimeoutMs(1920, 1080), 180000);
});

test("parseShotTimeout reads --shot-timeout forms and rejects junk", () => {
  assert.equal(parseShotTimeout([]), null);
  assert.equal(parseShotTimeout(["--shot-timeout=90000"]), 90000);
  assert.equal(parseShotTimeout(["--shot-timeout", "120000"]), 120000);
  assert.throws(() => parseShotTimeout(["--shot-timeout=0"]), /positive/);
  assert.throws(() => parseShotTimeout(["--shot-timeout", "nope"]), /positive/);
});

test("resolveShotTimeoutMs prefers explicit opts then viewport area", () => {
  assert.equal(resolveShotTimeoutMs({ timeout: 45000 }), 45000);
  assert.equal(resolveShotTimeoutMs({ shotTimeout: 99000 }), 99000);
  assert.equal(resolveShotTimeoutMs({}, { width: 1920, height: 1080 }), 180000);
  assert.equal(resolveShotTimeoutMs({}), 60000);
});

test("tileClips covers the box in a 2×2 grid", () => {
  const tiles = tileClips({ x: 0, y: 0, width: 100, height: 40 }, 2, 2);
  assert.equal(tiles.length, 4);
  assert.equal(tiles[0].width + tiles[1].width, 100);
  assert.equal(tiles[0].height + tiles[2].height, 40);
  const area = tiles.reduce((s, t) => s + t.width * t.height, 0);
  assert.ok(Math.abs(area - 4000) < 1);
});

test("CDP full-frame timeout falls back to cdp-tiled when tileFallback is on", async () => {
  let sends = 0;
  const page = {
    viewportSize: () => ({ width: 1920, height: 1080 }),
    context: () => ({
      newCDPSession: async () => ({
        send: async (_method, params) => {
          sends++;
          // First session: full-frame clip → hang (timeout). Tile clips → tiny PNG.
          const isTile = params.clip && (params.clip.width < 1920 || params.clip.height < 1080);
          if (!isTile) return new Promise(() => {}); // never resolves → timeout
          // Minimal valid 1×1 PNG
          const png = Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
            "base64",
          );
          return { data: png.toString("base64") };
        },
        detach: async () => {},
      }),
    }),
  };
  const shot = await screenshotPresentedCanvas(page, {
    skipAwait: true, forceCdp: true,
    clip: { x: 0, y: 0, width: 1920, height: 1080 },
    timeout: 30,
    tileFallback: true,
  });
  assert.equal(shot.via, "cdp-tiled");
  assert.ok(shot.bytes > 0);
  assert.ok(sends >= 5, `expected 1 timed full + 4 tiles, got ${sends}`);
});

/** readSoftCanvasBytes run for real, its page.evaluate against a fake window: `canvases` is id -> { w, h, kind }. */
async function softRead(canvases, { vw = 1600, vh = 900, dpr = 1, preferView = false } = {}) {
  const asked = [];
  const make = (id, { w, h, kind = "none" }) => ({
    id, width: w, height: h,
    getContext(type) { asked.push(id); if (kind === "none") kind = type; return kind === type ? {} : null; },
    toDataURL: () => "data:image/png;base64," + Buffer.from(id).toString("base64"),
  });
  const els = Object.fromEntries(Object.entries(canvases).map(([id, c]) => [id, make(id, c)]));
  const keys = ["document", "innerWidth", "innerHeight", "devicePixelRatio"];
  const saved = keys.map((k) => Object.getOwnPropertyDescriptor(globalThis, k));
  Object.assign(globalThis, { document: { getElementById: (id) => els[id] || null }, innerWidth: vw, innerHeight: vh, devicePixelRatio: dpr });
  try {
    const r = await readSoftCanvasBytes({ evaluate: async (fn, arg) => fn(arg) }, { preferView });
    return { id: r && r.id, asked };
  } finally {
    keys.forEach((k, i) => (saved[i] ? Object.defineProperty(globalThis, k, saved[i]) : delete globalThis[k]));
  }
}

test("#5343: the soft path refuses an unsized 300x150 fallback canvas (CDP composites the 1600x900 frame instead)", async () => {
  // zolder: #game-soft not live, #game still the 300x150 default — the old chooser claimed it as "2d" and read it.
  const z = await softRead({ "game-soft": { w: 0, h: 0, kind: "2d" }, game: { w: 300, h: 150 } });
  assert.equal(z.id, null, "unsized -> null -> CDP");
  assert.deepEqual(z.asked, [], "and it is never asked for a context (that would claim it for good)");
  assert.equal((await softRead({ game: { w: 1600, h: 900 } })).id, "game", "a window-sized flat #game still reads");
  assert.equal((await softRead({ game: { w: 3201, h: 1800 } }, { dpr: 2 })).id, "game", "innerWidth x DPR, ±1 px");
  assert.equal((await softRead({ "game-soft": { w: 1200, h: 675, kind: "2d" }, game: { w: 300, h: 150 } })).id, "game-soft", "a blitted overlay reads at any render scale");
  // estoril in the #5342 batch: TLX created #game-soft, the first SwiftShader readback had not landed, the overlay
  // was still the 300x150 default over a real 1600x900 #game (WebGL: refused) — so null, and the caller waits or CDPs.
  assert.equal((await softRead({ "game-soft": { w: 300, h: 150, kind: "2d" }, game: { w: 1600, h: 900, kind: "webgl2" } })).id, null, "an unpresented overlay is not the frame");
  assert.equal((await softRead({ view: { w: 300, h: 150 } })).id, null, "a fallback #view must be sized too");
  assert.equal((await softRead({ view: { w: 800, h: 600, kind: "2d" } }, { preferView: true })).id, "view", "carview's own canvas is asked for by name");
  assert.equal((await softRead({ game: { w: 1600, h: 900, kind: "webgl2" } })).id, null, "a WebGL #game is still refused");
});

test("exact garage viewport only uses raw pixels when the backing size matches", async () => {
  const viewport = { width: 1280, height: 720 };
  const canvas = { id: "game-soft", width: 960, height: 540,
    getContext: () => ({}), toDataURL: () => "data:image/png;base64,cmF3" };
  const context = { window: {}, document: { getElementById: (id) => id === canvas.id ? canvas : null },
    innerWidth: viewport.width, innerHeight: viewport.height, devicePixelRatio: 1 };
  const keys = Object.keys(context);
  const previous = keys.map((key) => Object.getOwnPropertyDescriptor(globalThis, key));
  const calls = [];
  const page = {
    viewportSize: () => viewport,
    evaluate: async (fn, arg) => fn(arg),
    context: () => ({ newCDPSession: async () => ({
      send: async (name, params) => { calls.push([name, params]); return { data: "Y2Rw" }; },
      detach: async () => {},
    }) }),
  };
  const dst = join(mkTmpDir("garage-viewport-"), "capture.png");
  const options = { exactViewport: true, skipVisible: true, skipAwait: true };
  Object.assign(globalThis, context);
  try {
    const scaled = await screenshotGameCanvas(page, dst, options);
    assert.equal(scaled.via, "cdp");
    assert.equal(readFileSync(dst, "utf8"), "cdp");
    assert.equal(calls[0][0], "Page.captureScreenshot");
    assert.deepEqual(calls[0][1].clip, { x: 0, y: 0, ...viewport, scale: 1 });
    Object.assign(canvas, viewport);
    const raw = await screenshotGameCanvas(page, dst, options);
    assert.equal(raw.via, "game-soft");
    assert.equal(readFileSync(dst, "utf8"), "raw");
    assert.equal(calls.length, 1);
  } finally {
    keys.forEach((key, i) => previous[i] ? Object.defineProperty(globalThis, key, previous[i]) : delete globalThis[key]);
  }
});

test("garage picker waits for the current sheet generation and populated TEAM controls", async () => {
  const { runInNewContext } = await import("node:vm");
  const sheet = { hidden: false, getAttribute: name => name === "aria-busy" ? busy : null };
  const label = { textContent: "MCLAREN" };
  let busy = "true", tab = {};
  const document = {
    getElementById: id => ({ carsetup: sheet, "cs-team": label })[id],
    querySelector: selector => selector === '#cs-tabs [data-cs-cat="team"]' ? tab : null,
  };
  let checked = false;
  await waitForGarageSheet({
    waitForFunction(fn) {
      const ready = () => runInNewContext(`(${fn})()`, { document });
      assert.equal(ready(), false, "stale controls during reload");
      busy = null;
      sheet.hidden = true;
      assert.equal(ready(), false);
      sheet.hidden = false;
      label.textContent = "  ";
      assert.equal(ready(), false);
      label.textContent = "SCUDERIA FERRARI";
      tab = null;
      assert.equal(ready(), false);
      tab = {};
      assert.equal(ready(), true);
      checked = true;
    },
  });
  assert.equal(checked, true);
  const timeout = new Error("garage sheet timeout");
  await assert.rejects(waitForGarageSheet({ waitForFunction: async () => { throw timeout; } }), timeout);
});
