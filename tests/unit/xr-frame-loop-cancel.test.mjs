/* xr-frame-loop-cancel — #10161 batch (X2, X5, X1).
 *
 * X2: a throwing XrRig.recenterOffsetFromPose ran before scheduleFrame() in the
 *     XR frame callback; the loop died with _running still true.
 * X5: ENTER VR tapped again while requestSession was pending got the same start
 *     promise back; the late session stayed up. The second tap now cancels.
 * X1: pollInput built a fresh options literal for XrInput.mapFrame every frame.
 * The real xr-session.js (+ xr-ui.js) in a VM with a fake XRSession.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const read = (rel) => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");

function fakeSession() {
  const ls = {};
  const s = {
    visibilityState: "visible", enabledFeatures: [], inputSources: [], ended: false,
    rafs: [],
    addEventListener(t, f) { (ls[t] || (ls[t] = [])).push(f); },
    removeEventListener(t, f) { ls[t] = (ls[t] || []).filter((g) => g !== f); },
    fire(t) { for (const f of (ls[t] || []).slice()) f({ target: s }); },
    async requestReferenceSpace() { return { addEventListener() {}, removeEventListener() {}, getOffsetReferenceSpace: () => ({}) }; },
    requestAnimationFrame(cb) { s.rafs.push(cb); return s.rafs.length; },
    cancelAnimationFrame() {},
    async end() { s.ended = true; s.fire("end"); },
  };
  return s;
}

function boot({ requestSession, rig, xrInput, withUi = false }) {
  const ctx = vm.createContext({
    Math, JSON, Promise, Array, Object, Float32Array, Error, setTimeout, clearTimeout,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { xr: { isSessionSupported: async () => true, requestSession } },
    XRRigidTransform: function (p, o) { this.position = p; this.orientation = o; },
    XrRig: rig || { recenterOffsetFromPose: () => ({ position: {}, orientation: {} }) },
    document: { createElement: () => ({ setAttribute() {}, addEventListener() {} }) },
    Dom: { paintPressed() {} },
    ...(xrInput ? { XrInput: xrInput, Input: { remoteLost() {} } } : {}),
  });
  seedLog(ctx);
  const files = ["js/xr/xr-session.js", ...(withUi ? ["js/xr/xr-ui.js"] : [])];
  for (const f of files) vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  ctx.XrSession.seed(true);
  ctx.XrSession.bind({ attachSession: async () => ({}) });
  return ctx;
}

const pose = { transform: { matrix: new Float32Array(16) } };
const frame = { getViewerPose: () => pose };

test("X2: a throwing recenterOffsetFromPose still schedules the next XR frame", async () => {
  const session = fakeSession();
  const ctx = boot({
    requestSession: async () => session,
    rig: { recenterOffsetFromPose() { throw new Error("bad pose"); } },
  });
  assert.ok(await ctx.XrSession.start(), "session starts");
  assert.equal(session.rafs.length, 1, "first frame requested");
  assert.doesNotThrow(() => session.rafs[0](0, frame), "the frame callback contains the throw");
  assert.equal(session.rafs.length, 2, "the next frame is scheduled after the throw");
  session.rafs[1](16, frame);
  assert.equal(session.rafs.length, 3, "the loop keeps running and retries the recenter");
  assert.equal(ctx.XrSession.frameCount(), 2);
});

test("#11664 X1: eyeFrames returns null while recenter is pending, frames once centered", async () => {
  const session = fakeSession();
  const rig = {
    recenterOffsetFromPose: () => ({ position: {}, orientation: {} }),
    invertRigidTo() {}, composeEye() {},
  };
  const ctx = boot({ requestSession: async () => session, rig });
  ctx.M4 = { ident: () => new Float32Array(16) };
  assert.ok(await ctx.XrSession.start());
  // A non-null viewer pose with views but no transform: recenter() stays pending
  // (and returns true), so eyeFrames must not render against the raw HMD origin.
  const views = [{ projectionMatrix: new Float32Array(16) }];
  const pending = { getViewerPose: () => ({ views }) };
  session.rafs[0](0, pending);
  assert.equal(ctx.XrSession.eyeFrames(null, pending), null, "uncentered: no eye frames");
  assert.equal(ctx.XrSession.eyeFrames(null, pending), null, "still pending: still null");
  const tracked = { getViewerPose: () => ({ transform: { matrix: new Float32Array(16) }, views }) };
  const out = ctx.XrSession.eyeFrames(null, tracked);
  assert.ok(out && out.length === 1, "centered on the tracked pose: one eye frame");
});

test("X5: a second tap before requestSession resolves ends with no session", async () => {
  const session = fakeSession();
  let resolve;
  const ctx = boot({ requestSession: () => new Promise((r) => { resolve = r; }), withUi: true });
  const first = ctx.XrUi._test.onClick();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(ctx.XrSession.isStarting(), true, "requestSession is pending");
  await ctx.XrUi._test.onClick();  // the cancel tap
  assert.equal(ctx.XrSession.isStarting(), false, "the pending start is dropped");
  resolve(session);
  await first;
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(ctx.XrSession.getSession(), null, "no session after the cancel");
  assert.equal(ctx.XrSession.isPresenting(), false);
  assert.equal(session.ended, true, "the late session is ended");
});

test("X5: tap, cancel, re-tap while the first request hangs: no error flash, the third tap's session wins", async () => {
  const late = fakeSession(), live = fakeSession();
  const resolvers = [];
  const ctx = boot({ requestSession: () => new Promise((r) => resolvers.push(r)), withUi: true });
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const first = ctx.XrUi._test.onClick();
  await tick();
  await ctx.XrUi._test.onClick();          // cancel
  const third = ctx.XrUi._test.onClick();  // enter again
  await tick();
  assert.equal(resolvers.length, 2, "two requestSession calls");
  resolvers[0](late);
  await first;
  resolvers[1](live);
  await third;
  await tick();
  assert.equal(late.ended, true, "the cancelled request's session is ended");
  assert.equal(ctx.XrSession.getSession(), live, "the third tap's session is the live one");
  assert.ok(!ctx.XrUi._test.ensureButton().disabled, "no error flash disabled the button");
  assert.equal(ctx.XrUi._test.ensureButton().textContent, "ENTER VR");
});

test("#13505 m1: a stale attachSession detaches after end() then a newer session started", async () => {
  const sessionA = fakeSession();
  const sessionB = fakeSession();
  let resolveAttachA;
  let reqN = 0;
  const calls = [];
  const ctx = vm.createContext({
    Math, JSON, Promise, Array, Object, Float32Array, Error, setTimeout, clearTimeout,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: {
      xr: {
        isSessionSupported: async () => true,
        requestSession: async () => (++reqN === 1 ? sessionA : sessionB),
      },
    },
    XRRigidTransform: function (p, o) { this.position = p; this.orientation = o; },
    XrRig: { recenterOffsetFromPose: () => ({ position: {}, orientation: {} }) },
    document: { createElement: () => ({ setAttribute() {}, addEventListener() {} }) },
    ApexXR: { noteFallback() {} },
  });
  seedLog(ctx);
  vm.runInContext(read("js/xr/xr-session.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-session.js") });
  ctx.XrSession.seed(true);
  ctx.XrSession.bind({
    attachSession: async (s) => {
      calls.push(["attach", s]);
      if (s === sessionA) await new Promise((r) => { resolveAttachA = r; });
    },
    detachSession: (s) => { calls.push(["detach", s]); },
  });
  const startA = ctx.XrSession.start();
  await new Promise((r) => setTimeout(r, 0));
  await ctx.XrSession.end();
  const startB = ctx.XrSession.start();
  await new Promise((r) => setTimeout(r, 0));
  resolveAttachA();
  await startA;
  await startB;
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(ctx.XrSession.getSession(), sessionB);
  const attachSessions = calls.filter((c) => c[0] === "attach").map((c) => c[1]);
  assert.deepEqual(attachSessions, [sessionA, sessionB]);
  const lastAttachAIdx = calls.findLastIndex((c) => c[0] === "attach" && c[1] === sessionA);
  const staleDetachIdx = calls.findIndex((c, i) => i > lastAttachAIdx && c[0] === "detach" && c[1] === sessionA);
  assert.ok(lastAttachAIdx >= 0 && staleDetachIdx > lastAttachAIdx, "detach follows the stale session A attach");
});

test("X1: pollInput passes the same options object to XrInput.mapFrame every frame", async () => {
  const session = fakeSession();
  const seen = [];
  const xrInput = {
    mapFrame(_s, latch, o) { seen.push(o); return { latch, recenter: false, driving: true }; },
    inject() {},
  };
  const ctx = boot({ requestSession: async () => session, xrInput });
  assert.ok(await ctx.XrSession.start());
  session.rafs[0](0, frame);
  session.rafs[1](16, frame);
  assert.equal(seen.length, 2);
  assert.equal(seen[0], seen[1], "one reused scratch, no per-frame literal");
  assert.deepEqual({ ...seen[1] }, { driving: true, menuOpen: false, overlay: false });
});
