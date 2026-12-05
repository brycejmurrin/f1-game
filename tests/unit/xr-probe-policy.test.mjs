/* One immersive-vr probe (XrBoot.probeCaps): a seeded apex26.xrCaps makes zero
 * live isSessionSupported calls, an empty cache makes one, and a hang returns
 * null without storing. XrBoot, ApexXR.detect and XrSession.probe share it. */
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { read } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

function load(ctx, rel) {
  vm.runInContext(read(rel).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(rel) });
}

function harness({ ls = {}, isSessionSupported, setTimeout: setT, clearTimeout: clearT }) {
  const store = new Map(Object.entries(ls));
  let calls = 0;
  const ctx = vm.createContext({
    console,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    navigator: { xr: { isSessionSupported: (mode) => { calls++; return isSessionSupported(mode); } } },
    setTimeout: setT || setTimeout,
    clearTimeout: clearT || clearTimeout,
  });
  load(ctx, "js/xr/xr-boot.js");
  load(ctx, "js/xr/apex-xr.js");
  load(ctx, "js/xr/xr-session.js");
  return { ctx, store, calls: () => calls };
}

test("a seeded apex26.xrCaps makes zero live calls from the three sites", async () => {
  for (const seeded of ["1", "0"]) {
    const h = harness({
      ls: { "apex26.xrCaps": seeded },
      isSessionSupported: () => { throw new Error("live probe"); },
    });
    const [boot, caps, session] = await Promise.all([
      h.ctx.XrBoot.probeCaps(),
      h.ctx.ApexXR.detect(),
      h.ctx.XrSession.probe(),
    ]);
    const want = seeded === "1";
    assert.equal(h.calls(), 0, seeded);
    assert.equal(boot, want);
    assert.equal(caps.vr, want);
    assert.equal(session, want);
    assert.equal(h.ctx.XrSession.isSupported(), want);
    assert.equal(h.store.get("apex26.xrCaps"), seeded, "a cache hit does not rewrite the latch");
  }
});

test("an empty cache makes one live call across the three sites", async () => {
  const h = harness({
    isSessionSupported: async (mode) => {
      assert.equal(mode, "immersive-vr");
      return true;
    },
  });
  const [boot, caps, session] = await Promise.all([
    h.ctx.XrBoot.probeCaps(),
    h.ctx.ApexXR.detect(),
    h.ctx.XrSession.probe(),
  ]);
  assert.equal(h.calls(), 1);
  assert.equal(boot, true);
  assert.equal(caps.vr, true);
  assert.equal(session, true);
  assert.equal(h.store.get("apex26.xrCaps"), "1");
  await Promise.all([h.ctx.XrBoot.probeCaps(), h.ctx.ApexXR.detect(), h.ctx.XrSession.probe()]);
  assert.equal(h.calls(), 1, "the stored answer serves the next ask");
});

test("a hang returns null and stores nothing", async () => {
  const h = harness({
    isSessionSupported: () => new Promise(() => {}),
    setTimeout: (fn) => { fn(); return 1; },
    clearTimeout() {},
  });
  const [boot, caps, session] = await Promise.all([
    h.ctx.XrBoot.probeCaps(),
    h.ctx.ApexXR.detect(),
    h.ctx.XrSession.probe(),
  ]);
  assert.equal(boot, null);
  assert.equal(caps.vr, false);
  assert.equal(session, false);
  assert.equal(h.store.has("apex26.xrCaps"), false);
  assert.equal(h.calls(), 1, "the three sites share the in-flight hang");
  assert.equal(await h.ctx.XrBoot.probeCaps(), null);
  assert.equal(h.store.has("apex26.xrCaps"), false, "a later hang still stores nothing");
});
