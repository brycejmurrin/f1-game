/* mesh-census.test.mjs — parser/aggregation for tools/perf/mesh-census-lib.mjs.
 * No browser. Run: node --test tests/unit/mesh-census.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fnSource } from "../helpers/fn-source.mjs";
import {
  distanceBand, classifySource, classifyPass, aggregateRows, tableRows,
  formatBandTable, recommend, parseSummaryLine, perFrame,
  passKeyTotals, passTotalsFromKeys, groupTotals, formatGroups,
} from "../../tools/perf/mesh-census-lib.mjs";

test("GLX recording reads each WebGL draw signature and preserves zero instances", () => {
  const source = fs.readFileSync(new URL("../../tools/perf/mesh-census.mjs", import.meta.url), "utf8");
  const wrapper = fnSource(source, "function installGlxWrap(bandM) {");
  const forwarded = [];
  const gl = { TRIANGLES: 4 };
  for (const method of ["drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced"]) {
    gl[method] = (...args) => forwarded.push([method, ...args]);
  }
  const document = { getElementById: () => ({ getContext: () => gl }) };
  const install = new Function("document", wrapper + "; return installGlxWrap;")(document);
  assert.equal(install(150), true);
  const examples = [
    ["drawElements", [4, 6, 5123, 128], 2],
    ["drawArrays", [4, 12, 9], 3],
    ["drawElementsInstanced", [4, 6, 5125, 128, 10], 20],
    ["drawArraysInstanced", [4, 12, 9, 4], 12],
    ["drawElementsInstanced", [4, 6, 5123, 0, 0], 0],
    ["drawArraysInstanced", [4, 0, 6, 0], 0],
  ];
  for (const [method, args, triangles] of examples) {
    gl.__meshCensus.on = true;
    gl[method](...args);
    assert.equal(gl.__meshCensus.rows.at(-1).tris, triangles, method);
    assert.deepEqual(forwarded.at(-1), [method, ...args], "recording must preserve the real call");
  }
  gl.__meshCensus.on = false;
  gl.drawElements(4, 6, 5123, 0);
  assert.equal(gl.__meshCensus.rows.length, examples.length, "disabled capture records nothing");
});

test("TLX upload census counts accepted bytes and projects only eligible uniform gaps", () => {
  const source = fs.readFileSync(new URL("../../tools/perf/mesh-census.mjs", import.meta.url), "utf8");
  const start = source.indexOf("function installTlxUploadCensus() {");
  const end = source.indexOf("\nasync function runOne", start);
  assert.ok(start >= 0 && end > start, "production upload wrapper was found");
  const writes = [], queue = { writeBuffer(...args) { writes.push(args); } };
  const uniform = {}, index = { usage: 16 }, vertex = { usage: 32 };
  const backend = {
    isWebGPUBackend: true, device: { queue },
    get: object => ({ buffer: object.gpuBuffer }), getBufferAttribute: object => object.data || object,
    updateBinding(binding) {
      for (const { start, count } of binding.updateRanges) {
        queue.writeBuffer(binding.gpuBuffer, start * 4, binding.buffer, start, count);
      }
      queue.writeBuffer(vertex, 0, binding.buffer, 0, 1); // outside the observed buffer
    },
    updateAttribute(attribute) {
      const { gpuBuffer, array } = this.getBufferAttribute(attribute);
      queue.writeBuffer(gpuBuffer, 0, array, 1);
    },
  };
  let target = { texture: { name: "composite" } };
  const renderer = { backend, getRenderTarget: () => target };
  // eslint-disable-next-line no-new-func
  const install = new Function("window", "GPUBufferUsage", source.slice(start, end) + "; return installTlxUploadCensus;")(
    { renderer }, { INDEX: 16 });
  const original = queue.writeBuffer, originalAttribute = backend.updateAttribute, originalBinding = backend.updateBinding;
  assert.throws(() => {
    backend.isWebGPUBackend = false;
    install();
  }, /requires the live Three.js WebGPU uploader/);
  backend.isWebGPUBackend = true;
  install();
  const census = renderer.__meshUploadCensus;
  const binding = { isNodeUniformsGroup: true, name: "object", gpuBuffer: uniform, buffer: new Float32Array(32),
    updateRanges: [{ start: 2, count: 2 }, { start: 8, count: 4 }, { start: 17, count: 2 }] };
  backend.updateBinding(binding); // unarmed
  assert.deepEqual(Object.keys(census.groups), []);
  census.on = true;
  backend.updateBinding(binding);
  const row = census.groups.composite.object;
  assert.deepEqual({ ...row, gaps: { ...row.gaps } },
    { updates: 1, calls: 3, bytes: 32, projectedCalls: 2, projectedBytes: 48, unsupported: 0, gaps: { 16: 1, ">16": 1 } });
  backend.updateBinding({ ...binding, updateRanges: [{ start: 3, count: 2 }, { start: 1, count: 1 }] });
  assert.equal(row.unsupported, 1);
  assert.equal(row.projectedCalls, 4);
  assert.equal(row.projectedBytes, 60);

  target = { depthTexture: { name: "TLXSunShadow" }, textures: [] };
  census.recordDepthPass(target);
  const attribute = { data: { gpuBuffer: index, array: new Uint16Array(5) } };
  backend.updateAttribute(attribute);
  backend.updateAttribute({ gpuBuffer: vertex, array: new Float32Array(4) });
  target = { depthTexture: { name: "TLXSunCascadeStatic1" }, textures: [] };
  census.recordDepthPass(target);
  backend.updateAttribute(attribute);
  target = { depthTexture: { name: "TLXLampStatic" }, textures: [{}] };
  census.recordDepthPass(target);
  backend.updateAttribute(attribute);
  census.recordDepthPass({ depthTexture: { name: "TLXSunCascade2" }, textures: [] });
  assert.deepEqual({ ...census.depthIndices }, {
    TLXSunShadow: { passes: 1, updates: 1, calls: 1, bytes: 8 },
    TLXSunCascadeStatic1: { passes: 1, updates: 1, calls: 1, bytes: 8 },
    TLXSunCascade2: { passes: 1, updates: 0, calls: 0, bytes: 0 },
  });
  census.dispose();
  assert.equal(renderer.__meshUploadCensus, undefined);
  assert.equal(queue.writeBuffer, original);
  assert.equal(backend.updateBinding, originalBinding);
  assert.equal(backend.updateAttribute, originalAttribute);
  assert.equal(writes.length, 15, "all original queue writes are forwarded");
});

test("distanceBand: 150 m cut", () => {
  assert.equal(distanceBand(0), "near");
  assert.equal(distanceBand(149.9), "near");
  assert.equal(distanceBand(150), "far");
  assert.equal(distanceBand(400), "far");
  assert.equal(distanceBand(NaN), "unknown");
});

test("classifySource: ribbon vs props vs other", () => {
  assert.equal(classifySource("tlxLgRoad"), "ribbon");
  assert.equal(classifySource("tlxBatch,inst"), "props");
  assert.equal(classifySource("chunked.js:road"), "ribbon");
  assert.equal(classifySource("props/scenery"), "props");
  assert.equal(classifySource("sky"), "other");
  assert.equal(classifySource(""), "other");
});

test("classifyPass: never treat shadow as main (#2631)", () => {
  assert.equal(classifyPass("canvas"), "main");
  assert.equal(classifyPass("output 576x324"), "main");
  assert.equal(classifyPass("mirror 207x59"), "mirror");
  assert.equal(classifyPass("rt 207x59"), "mirror", "unnamed TLX mirRT is still the mirror");
  assert.equal(classifyPass("rt 138x39"), "mirror", "phone lite mirror rung");
  assert.equal(classifyPass("rt 160x90"), "aux", "bloom mip must not count as mirror");
  assert.equal(classifyPass("rt 80x45"), "aux", "bloom mip chain");
  assert.equal(classifyPass("TLXSunShadow 512x512"), "shadow");
  assert.equal(classifyPass("rt 512x512"), "shadow", "square pot → shadow atlas");
  assert.equal(classifyPass("car shadow depth"), "shadow");
  assert.equal(classifyPass("bloom mip"), "aux");
});

test("aggregateRows: bands and sources; drops shadow/aux", () => {
  const agg = aggregateRows([
    { pass: "main", source: "ribbon", band: "near", tris: 1000, calls: 2, draws: 2 },
    { pass: "main", source: "ribbon", band: "far", tris: 500, calls: 1, draws: 1 },
    { pass: "mirror", source: "ribbon", band: "far", tris: 800, calls: 1, draws: 1 },
    { pass: "shadow", source: "ribbon", band: "far", tris: 99999, calls: 9, draws: 9 },
    { passKey: "TLXSunShadow 512x512", group: "tlxLgRoad", dist: 200, tris: 50, calls: 1, draws: 1 },
  ]);
  assert.equal(agg.by.main.ribbon.near.tris, 1000);
  assert.equal(agg.by.main.ribbon.far.tris, 500);
  assert.equal(agg.by.mirror.ribbon.far.tris, 800);
  assert.equal(agg.by.shadow, undefined);
  assert.equal(agg.passTotals.main.tris, 1500);
});

test("tableRows + formatBandTable are stable", () => {
  const agg = aggregateRows([
    { pass: "main", source: "ribbon", band: "far", tris: 4000, calls: 4, draws: 4 },
    { pass: "mirror", source: "ribbon", band: "near", tris: 2000, calls: 2, draws: 2 },
  ]);
  const rows = tableRows(agg, 2);
  assert.equal(rows.length, 2);
  assert.equal(perFrame(agg.by.main.ribbon.far, 2).tris, 2000);
  const md = formatBandTable(rows, { title: "TLX — monaco" });
  assert.match(md, /### TLX — monaco/);
  assert.match(md, /\| main \| ribbon \| far/);
  assert.match(md, /\| mirror \| ribbon \| near/);
});

test("recommend: mirror-first when mirror ribbon is huge", () => {
  const r = recommend({
    mainRibbonNear: 40_000, mainRibbonFar: 20_000,
    mirrorRibbon: 130_000, mainPropsFar: 5_000,
    mainTris: 180_000, mirrorTris: 140_000,
    culledChunks: 20, totalChunks: 80, mainCalls: 75, mirrorCalls: 12,
  });
  assert.equal(r.lodPays, true);
  assert.equal(r.passFirst, "mirror");
  assert.match(r.summary, /PAYS/);
  assert.ok(r.experiments.some((e) => /road-chunking|chunk-merge/i.test(e)));
});

test("recommend: no clear pay when far share and mirror are small", () => {
  const r = recommend({
    mainRibbonNear: 90_000, mainRibbonFar: 5_000,
    mirrorRibbon: 8_000, mainPropsFar: 1_000,
    mainTris: 100_000, mirrorTris: 10_000,
    culledChunks: 70, totalChunks: 80, mainCalls: 30, mirrorCalls: 4,
  });
  assert.equal(r.lodPays, false);
  assert.equal(r.passFirst, "none");
  assert.match(r.summary, /does NOT clearly pay/);
});

test("recommend: unbanded GLX ribbon leaves the far share unmeasured", () => {
  const r = recommend({
    mainRibbonUnknown: 120_000, mirrorRibbon: 35_000,
    mainTris: 195_000, mirrorTris: 59_000, mainCalls: 117, mirrorCalls: 36,
  });
  assert.equal(r.lodPays, false);
  assert.equal(r.farShare, null);
  assert.match(r.summary, /far ribbon share unmeasured on this backend/);
});

test("parseSummaryLine reads = mesh-census JSON", () => {
  const log = "noise\n= mesh-census {\"tracks\":[\"monaco\"],\"errors\":0}\n";
  assert.deepEqual(parseSummaryLine(log), { tracks: ["monaco"], errors: 0 });
  assert.equal(parseSummaryLine("nope"), null);
});

test("aggregateRows shadow:true keeps the shadow bucket apart; aux never", () => {
  const rows = [
    { pass: "main", source: "ribbon", band: "near", tris: 10, calls: 1, draws: 1 },
    { pass: "shadow", source: "ribbon", band: "near", tris: 7, calls: 1, draws: 1 },
    { pass: "aux", source: "other", band: "near", tris: 2, calls: 1, draws: 1 },
  ];
  const off = aggregateRows(rows);
  assert.equal(off.by.shadow, undefined, "default still drops shadow (#2631)");
  const on = aggregateRows(rows, { shadow: true });
  assert.equal(on.by.shadow.ribbon.near.tris, 7);
  assert.equal(on.by.aux, undefined);
  assert.deepEqual(tableRows(on, 1, ["shadow"]).map((r) => r.pass), ["shadow"]);
});

test("passKeyTotals: one row per render target, per-frame means, heaviest first", () => {
  const s = [
    { pass: "main", passKey: "output 844x390", calls: 70, tris: 100000 },
    { pass: "main", passKey: "output 844x390", calls: 72, tris: 104000 },
    { pass: "mirror", passKey: "output 168x48", calls: 14, tris: 30000 },
    { pass: "shadow", passKey: "TLXSunShadow.color 1024x1024", calls: 26, tris: 80000 },
  ];
  const t = passKeyTotals(s, 2);
  assert.deepEqual(t.map((r) => r.passKey), ["output 844x390", "TLXSunShadow.color 1024x1024", "output 168x48"]);
  assert.equal(t[0].renders, 1);
  assert.equal(t[0].tris, 102000);
  assert.equal(t[1].renders, 0.5, "an amortised shadow rebuild reads as a fraction of a render per frame");
  const p = passTotalsFromKeys(t);
  assert.equal(p.main.tris, 102000);
  assert.equal(p.shadow.tris, 40000);
  assert.equal(p.mirror.calls, 7);
});

test("groupTotals: distance histogram per mesh group, top-N per pass", () => {
  const rows = [
    { pass: "main", group: "unflagged v9000", tris: 100, calls: 1, dist: 50 },
    { pass: "main", group: "unflagged v9000", tris: 200, calls: 1, dist: 200 },
    { pass: "main", group: "unflagged v9000", tris: 300, calls: 1, dist: 450 },
    { pass: "main", group: "unflagged v9000", tris: 400, calls: 1, dist: 900 },
    { pass: "main", group: "inst", tris: 5, calls: 1, dist: NaN },
    { pass: "mirror", group: "unflagged v9000", tris: 60, calls: 1, dist: 700 },
  ];
  const g = groupTotals(rows, 1, { top: 1 });
  assert.equal(g.length, 2, "top 1 per pass");
  assert.deepEqual(g[0], { pass: "main", group: "unflagged v9000", calls: 4, tris: 1000, bins: [100, 200, 300, 400, 0] });
  assert.deepEqual(g[1].bins, [0, 0, 0, 60, 0]);
  assert.deepEqual(groupTotals(rows, 1).find((r) => r.group === "inst").bins, [0, 0, 0, 0, 5], "no distance → unknown bin");
  assert.match(formatGroups(g), /\| main \| unflagged v9000 \| 4 \| 1000 \| 100 \| 200 \| 300 \| 400 \|/);
});
