// GLB LOADER SELF-TEST, run by node --test. tools/gfx/gltf-selftest.mjs is the
// only check of js/render/shared/gltf.js's mirrored-node winding swap (a node
// with an odd number of negative scale axes must swap index 2/3 of every
// triangle, or its faces render inside out), and until 2026-11-10 nothing ran
// it. This runs it green on the shipped loader, then on a COPY with the swap
// disabled and requires a red — so the self-test is proven to see the bug it
// exists for. The copy lives under artifacts/ and js/ is never written.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { ROOT } from "../helpers/root.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const SELFTEST = path.join(ROOT, "tools/gfx/gltf-selftest.mjs");
const LOADER = path.join(ROOT, createRequire(import.meta.url)("../../tools/manifest.cjs").PATHS.GLTF);

// The self-test's verdict, parsed: the names of its FAIL rows and its last line.
const verdict = (stdout) => {
  const out = stdout.split("\n").map((l) => l.trim()).filter(Boolean);
  const fails = out.filter((l) => l.startsWith("FAIL ")).map((l) => l.slice(5).trim().split("  -> ")[0]);
  return { fails, last: out.at(-1) };
};
const run = (env = {}) => spawnSync(process.execPath, [SELFTEST],
  { cwd: ROOT, encoding: "utf8", timeout: 60000, env: { ...cleanEnv(), ...env } });

test("gltf-selftest passes on the shipped loader", () => {
  const r = run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const v = verdict(r.stdout);
  assert.deepEqual(v.fails, [], "no check failed");
  assert.equal(v.last, "ALL TESTS PASSED");
});

test("gltf-selftest goes red when the mirrored-node winding swap is removed", () => {
  const src = fs.readFileSync(LOADER, "utf8");
  const GUARD = "if (mirrored) {";
  assert.equal(src.split(GUARD).length - 1, 1, `expected exactly one \`${GUARD}\` in ${path.relative(ROOT, LOADER)}`);
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "gltf-selftest-"));
  try {
    const mutant = path.join(dir, "gltf.mutant.js");
    fs.writeFileSync(mutant, src.replace(GUARD, "if (false && mirrored) {"));
    const r = run({ APEX_GLTF_SELFTEST_SRC: mutant });
    assert.equal(r.status, 1, "the self-test must exit 1 on the mutant:\n" + r.stdout + r.stderr);
    const v = verdict(r.stdout);
    const want = ["winding swapped to [0,2,1] (computed normals)", "winding swapped to [0,2,1] (supplied normals)",
      "negative opts.scale swaps winding"];
    assert.deepEqual(want.filter((n) => !v.fails.includes(n)), [], "the winding checks went red: " + v.fails.join(" | "));
    assert.equal(v.last, `${v.fails.length} CHECK(S) FAILED`, "the summary counts every red row");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(fs.readFileSync(LOADER, "utf8"), src, "js/ is untouched");
});

// #11704 R2: a primitive with no NORMAL unrolls each indexed corner into its own
// vertex (flat shading), so its index buffer is the identity 0..n-1. That fill
// used to run a JS callback per index; pin the output, not the loop.
test("a no-NORMAL primitive unrolls its corners with an identity index buffer", () => {
  const vm = createRequire(import.meta.url)("node:vm");
  const ctx = vm.createContext({ TextDecoder, Buffer, atob: globalThis.atob, console });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/log.js"), "utf8").replace(/^const\b/gm, "var"), ctx,
    { filename: absSrc("js/core/log.js") });
  vm.runInContext(fs.readFileSync(LOADER, "utf8").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/render/shared/gltf.js") });
  const GLTF = ctx.GLTF;
  // A quad: 4 shared vertices, 2 triangles, POSITION + indices only.
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), idx = new Uint16Array([0, 1, 2, 2, 1, 3]);
  const bin = new Uint8Array(48 + 12);
  bin.set(new Uint8Array(pos.buffer), 0); bin.set(new Uint8Array(idx.buffer), 48);
  const json = {
    asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: 4 }] }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 48 }, { buffer: 0, byteOffset: 48, byteLength: 12 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5123, count: 6, type: "SCALAR" }],
  };
  const jb = new TextEncoder().encode(JSON.stringify(json));
  const jl = (jb.length + 3) & ~3, total = 12 + 8 + jl + 8 + bin.length;
  const ab = new (vm.runInContext("ArrayBuffer", ctx))(total), dv = new DataView(ab), u8 = new Uint8Array(ab);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jl, true); dv.setUint32(16, 0x4e4f534a, true); u8.fill(0x20, 20, 20 + jl); u8.set(jb, 20);
  dv.setUint32(20 + jl, bin.length, true); dv.setUint32(24 + jl, 0x004e4942, true); u8.set(bin, 28 + jl);
  const m = GLTF.toMesh(ab);
  assert.deepEqual(Array.from(m.idx), [0, 1, 2, 3, 4, 5], "identity index buffer over the unrolled corners");
  assert.equal(m.pos.length, 6 * 3, "one vertex per indexed corner");
  // Corner k carries source vertex idx[k]'s position.
  for (let k = 0; k < 6; k++) {
    assert.deepEqual(Array.from(m.pos.subarray(k * 3, k * 3 + 3)), Array.from(pos.subarray(idx[k] * 3, idx[k] * 3 + 3)));
  }
  // Flat normals derived from the winding: the quad faces +Z.
  for (let k = 0; k < 6; k++) assert.ok(Math.abs(m.nrm[k * 3 + 2] - 1) < 1e-6, `corner ${k} normal is +Z`);
});

// #12104: a node matrix diag(1e-5, 2e-5, 1e-5) has det ~2e-15. An absolute 1e-12
// singular test skips the inverse-transpose and skews the normal. A zero axis
// still falls back. VEC4 COLOR_0 alpha is not part of the RGB mesh colour.
function gltfRealm() {
  const vm = createRequire(import.meta.url)("node:vm");
  const ctx = vm.createContext({ TextDecoder, Buffer, atob: globalThis.atob, console });
  const run = (rel) => vm.runInContext(fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/^const\b/gm, "var"), ctx,
    { filename: absSrc(rel) });
  run("js/core/log.js");
  run("js/render/shared/gltf.js");
  return { GLTF: ctx.GLTF, AB: vm.runInContext("ArrayBuffer", ctx) };
}

function triangleGlb(realm, { matrix, normal, color }) {
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const nrm = new Float32Array(9);
  for (let v = 0; v < 3; v++) nrm.set(normal, v * 3);
  const parts = [pos, nrm];
  if (color) {
    const col = new Float32Array(3 * color.length);
    for (let v = 0; v < 3; v++) col.set(color, v * color.length);
    parts.push(col);
  }
  parts.push(new Uint16Array([0, 1, 2]));
  const views = [];
  let off = 0;
  for (let i = 0; i < parts.length; i++) {
    views.push({ start: off, byteLength: parts[i].byteLength });
    off = (off + parts[i].byteLength + 3) & ~3;
  }
  const bin = new Uint8Array(off);
  for (let i = 0; i < parts.length; i++) {
    bin.set(new Uint8Array(parts[i].buffer, parts[i].byteOffset, parts[i].byteLength), views[i].start);
  }
  const accessors = [
    { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
    { bufferView: 1, componentType: 5126, count: 3, type: "VEC3" },
  ];
  const attributes = { POSITION: 0, NORMAL: 1 };
  let next = 2;
  if (color) {
    accessors.push({ bufferView: next, componentType: 5126, count: 3, type: color.length === 4 ? "VEC4" : "VEC3" });
    attributes.COLOR_0 = next;
    next++;
  }
  accessors.push({ bufferView: next, componentType: 5123, count: 3, type: "SCALAR" });
  const json = {
    asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, matrix }],
    meshes: [{ primitives: [{ attributes, indices: next, mode: 4 }] }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: views.map((v) => ({ buffer: 0, byteOffset: v.start, byteLength: v.byteLength })),
    accessors,
  };
  const jb = new TextEncoder().encode(JSON.stringify(json));
  const jl = (jb.length + 3) & ~3;
  const total = 12 + 8 + jl + 8 + bin.length;
  const ab = new realm.AB(total), dv = new DataView(ab), u8 = new Uint8Array(ab);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jl, true); dv.setUint32(16, 0x4e4f534a, true);
  u8.fill(0x20, 20, 20 + jl); u8.set(jb, 20);
  dv.setUint32(20 + jl, bin.length, true); dv.setUint32(24 + jl, 0x004e4942, true);
  u8.set(bin, 28 + jl);
  return ab;
}

const diag = (x, y, z) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];

function near(actual, expected, msg) {
  assert.ok(Number.isFinite(actual), `${msg} is finite`);
  assert.ok(Math.abs(actual - expected) < 1e-5, `${msg}: ${actual} vs ${expected}`);
}

test("#12104 tiny scale inverse-transposes normals, a zero axis falls back, VEC4 alpha stays out of colour", () => {
  const realm = gltfRealm();
  const sx = 1e-5, sy = 2e-5, sz = 1e-5;
  const normal = [1, 1, 1];
  const mesh = realm.GLTF.toMesh(triangleGlb(realm, { matrix: diag(sx, sy, sz), normal }));
  assert.equal(mesh.nrm.length, 9);
  const inv = [normal[0] / sx, normal[1] / sy, normal[2] / sz];
  const len = Math.hypot(inv[0], inv[1], inv[2]);
  for (let v = 0; v < 3; v++) {
    near(mesh.nrm[v * 3], inv[0] / len, "tiny-scale n.x");
    near(mesh.nrm[v * 3 + 1], inv[1] / len, "tiny-scale n.y");
    near(mesh.nrm[v * 3 + 2], inv[2] / len, "tiny-scale n.z");
  }
  // The old absolute test returned normalize(scale * n), whose y is ~0.816, not ~0.333.
  const fallbackY = sy / Math.hypot(sx, sy, sz);
  assert.ok(Math.abs(mesh.nrm[1] - fallbackY) > 0.2, "tiny scale took the singular fallback");

  const dead = realm.GLTF.toMesh(triangleGlb(realm, { matrix: diag(1, 0, 1), normal: [1, 1, 0] }));
  assert.equal(dead.nrm.length, 9);
  for (let v = 0; v < 3; v++) {
    near(dead.nrm[v * 3], 1, "zero-axis fallback n.x");
    near(dead.nrm[v * 3 + 1], 0, "zero-axis fallback n.y");
    near(dead.nrm[v * 3 + 2], 0, "zero-axis fallback n.z");
  }

  const rgb = [0.25, 0.5, 0.75];
  const painted = (a) => realm.GLTF.toMesh(triangleGlb(realm, {
    matrix: diag(1, 1, 1), normal: [0, 0, 1], color: [rgb[0], rgb[1], rgb[2], a],
  }));
  const dropped = painted(0);
  const kept = painted(1);
  assert.equal(dropped.col.length, 9);
  for (let i = 0; i < dropped.col.length; i++) {
    near(dropped.col[i], rgb[i % 3], "alpha 0 colour");
    near(kept.col[i], dropped.col[i], "alpha 1 matches alpha 0");
  }
  let nanMsg = "";
  try { painted(Number.NaN); } catch (e) { nanMsg = e.message; }
  assert.equal(nanMsg, "GLTF: invalid COLOR_0 accessor");
});
