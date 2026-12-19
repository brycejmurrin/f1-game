/* #13908 — TLX post warm queues what a later frame swaps in:
 *   m1  a governor shed flips a hi pass (godrayHi, ssaoHi, GTAO) to its lo twin; warm() queues the twin too.
 *   m2  Photo Studio / Free Camera DoF: warm() builds photoGi and queues its focus + DoF programs when
 *       photoFocusAvailable() and no CINEMA dof graph serves it; nothing is built when unavailable.
 * Runs the REAL warm source (tlx-post.js) and its warmTwins helper (tlx-post-discard.js) in a VM over a mocked
 * renderer and present(); no GPU, no compile evidence. */
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { read } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const SRC = read("js/render/three/tlx-post.js");
const DISCARD = read("js/render/three/tlx-post-discard.js");
function section(start, end) {
  const a = SRC.indexOf(start), b = SRC.indexOf(end, a);
  assert.ok(a >= 0 && b > a, `missing source section ${start}`);
  return SRC.slice(a, b);
}
const BODY = section("    function ensurePhotoGi()", "    const _prevVP") +
  section("    // #13908 m1 lo twins", "    // A-W1: present() itself");

const mat = (name) => ({ name });
const rt = (name) => ({ name });

// plan: which hi passes present() draws (gtao / ssaoHi / raysHi), plus photo knobs.
function harness({ plan = {}, fixedMats = true, photoAvail = false, cinemaDof = false, makeThrows = false } = {}) {
  const P = {
    ssao: { mat: mat("ssao") }, ssaoHi: { mat: mat("ssaoHi") },
    godray: { mat: mat("godray") }, godrayHi: { mat: mat("godrayHi") },
    blurAO: { mat: mat("blurAO") }, blurAOH: { mat: mat("blurAOH") }, blurAOV: { mat: mat("blurAOV") },
    blurGRH: { mat: mat("blurGRH") }, blurGRV: { mat: mat("blurGRV") },
    composite: { mat: mat("composite") },
    gi: { gtao: { mat: mat("gtao") }, gtaoH: { mat: mat("gtaoH") }, gtaoV: { mat: mat("gtaoV") }, dof: cinemaDof ? { mat: mat("cineDof") } : null },
    makePhotoFocus: null,
  };
  let built = 0;
  P.makePhotoFocus = () => {
    built++;
    if (makeThrows) throw new Error("tsl build");
    return { focus: { mat: mat("photoFocus") }, dof: { mat: mat("photoDof") } };
  };
  const compiled = [], targets = [], warns = [];
  const ctx = {
    P, performance: { now: () => 0 }, Log: { warn: (...a) => warns.push(a) },
    renderer: {
      getRenderTarget: () => null, getMRT: () => null, setMRT() {},
      target: null, setRenderTarget(t) { this.target = t; },
      compileAsync: async () => { compiled.push(ctx.quad.material.name); targets.push(ctx.renderer.target); },
    },
    quad: { material: null, camera: {} },
    plan, fixedMats, photoAvail,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(DISCARD, ctx, { filename: absSrc("js/render/three/tlx-post-discard.js") });
  const api = vm.runInContext(`(() => {
    "use strict";
    const _fixedMats = fixedMats;
    let compileJobs = null, disposed = false, _lateJobs = null, _lastPresentRT = null, _vizDest = null;
    const _last = {};
    let photoGi = null, photoFocusFailed = false;
    let ssaoRT = { name: "ssaoRT" }, ssaoBlurRT = { name: "ssaoBlurRT" }, godrayRT = { name: "godrayRT" }, godrayBlurRT = { name: "godrayBlurRT" };
    let cineA = null, cineB = null, focusRT = null;
    const photoFocusAvailable = () => photoAvail && !!P.makePhotoFocus && !photoFocusFailed;
    const hdrType = "half", ldrRT = { texture: { type: "u8" } }, made = [];
    const makeRT = (w, h, type) => { const r = { name: "rt" + made.length, w, h, type }; made.push(r); return r; };
    const setQuadMat = (m) => { quad.material = m; };
    function runPass(m, target) { if (compileJobs) { compileJobs.push({ mat: m, target }); return; } }
    // present(): the chain a hi plan draws (the real AO / god-ray branches, reduced to their runPass calls).
    function present() {
      if (plan.gtao) { runPass(P.gi.gtao.mat, ssaoRT); runPass(P.gi.gtaoH.mat, ssaoBlurRT); runPass(P.gi.gtaoV.mat, ssaoRT); }
      else if (plan.ssaoHi) { runPass(P.ssaoHi.mat, ssaoRT); runPass(P.blurAOH.mat, ssaoBlurRT); runPass(P.blurAOV.mat, ssaoRT); }
      else if (plan.ao) { runPass(P.ssao.mat, ssaoRT); runPass(P.blurAOH.mat, ssaoBlurRT); runPass(P.blurAOV.mat, ssaoRT); }
      if (plan.raysHi || plan.rays) {
        runPass(plan.raysHi ? P.godrayHi.mat : P.godray.mat, godrayRT);
        runPass(P.blurGRH.mat, godrayBlurRT); runPass(P.blurGRV.mat, godrayRT);
      }
      runPass(P.composite.mat, null);
    }
    ${BODY}
    return { warm, photoGi: () => photoGi, failed: () => photoFocusFailed, made, cine: () => [cineA, focusRT] };
  })()`, ctx, { filename: absSrc("js/render/three/tlx-post.js") });
  return { api, compiled, targets, warns, built: () => built };
}

const missing = (got, want) => want.filter((m) => !got.includes(m));

async function warmJobs(h) {
  const report = { total: 0, completed: 0, deadlineJob: null };
  await h.api.warm({}, {}, report);
  assert.equal(report.completed, report.total, "every job compiled before the (mocked) deadline");
  return h.compiled;
}

test("m1: a raysHi + ssaoHi plan also queues the lo godray and lo SSAO twins", async () => {
  const got = await warmJobs(harness({ plan: { ssaoHi: true, raysHi: true } }));
  assert.deepEqual(missing(got, ["ssaoHi", "godrayHi", "ssao", "godray"]), [], `compiled: ${got}`);
  assert.equal(got.filter((m) => m === "ssao").length, 1, "the twin is queued once");
  assert.deepEqual(got.slice(-2).sort(), ["godray", "ssao"], "twins queue after present's own jobs");
});

test("m1: a GTAO plan queues each shed step (ssaoHi, then lo SSAO) and the AO blur pair (fixed and swap materials)", async () => {
  // The governor sheds from SHED_ORDER's end: gtao goes first, so the first post-shed frame draws ssaoHi.
  const fixed = await warmJobs(harness({ plan: { gtao: true } }));
  assert.deepEqual(missing(fixed, ["gtao", "ssaoHi", "ssao", "blurAOH", "blurAOV"]), [], `fixed arm: ${fixed}`);
  const swap = await warmJobs(harness({ plan: { gtao: true }, fixedMats: false }));
  assert.deepEqual(missing(swap, ["ssaoHi", "ssao", "blurAO"]), [], `swap arm: ${swap}`);
});

test("m1: a lo plan queues nothing extra", async () => {
  const got = await warmJobs(harness({ plan: { ao: true, rays: true } }));
  assert.deepEqual(got, ["ssao", "blurAOH", "blurAOV", "godray", "blurGRH", "blurGRV", "composite"]);
});

test("m2: photo focus available and no G.dof — warm builds photoGi and queues both programs", async () => {
  const h = harness({ plan: { ao: true }, photoAvail: true });
  const got = await warmJobs(h);
  assert.equal(h.built(), 1);
  assert.ok(h.api.photoGi(), "photoGi built by the warm");
  assert.deepEqual(got.slice(-2), ["photoFocus", "photoDof"]);
  // The jobs target a chain-owned 1x1 pair of the focus (hdr) and cine (ldr) formats, never the cine / focus
  // targets the idle shed drops (releaseCine) under a deadline-deferred job.
  assert.deepEqual(h.targets.slice(-2).map((t) => [t.w, t.h, t.type]), [[1, 1, "half"], [1, 1, "u8"]]);
  assert.deepEqual([...h.api.cine()], [null, null], "no cine / focus target allocated at warm");
  await h.api.warm({}, {}, { total: 0, completed: 0, deadlineJob: null });
  assert.equal(h.built(), 1, "a second warm reuses photoGi");
  assert.equal(h.api.made.length, 2, "and its warm targets");
});

test("m2: not built when photo focus is unavailable or CINEMA's dof graph serves it", async () => {
  for (const opt of [{ photoAvail: false }, { photoAvail: true, cinemaDof: true }]) {
    const h = harness({ plan: { ao: true }, ...opt });
    const got = await warmJobs(h);
    assert.equal(h.built(), 0, JSON.stringify(opt));
    assert.equal(h.api.photoGi(), null);
    assert.deepEqual(missing(got, ["photoFocus", "photoDof"]), ["photoFocus", "photoDof"], "no photo jobs queued");
  }
});

test("m2: a build throw latches photoFocusFailed, warns once and leaves the warm intact", async () => {
  const h = harness({ plan: { ao: true }, photoAvail: true, makeThrows: true });
  const got = await warmJobs(h);
  assert.equal(h.api.failed(), true);
  assert.equal(h.warns.length, 1);
  assert.equal(got.at(-1), "composite", "the warm's own jobs still compile, no photo jobs after them");
});
