#!/usr/bin/env node
// mesh-census.mjs — triangles submitted per pass (main vs mirror), by distance
// band (<150 m / ≥150 m) and source (ribbon vs props), for GLX and TLX.
// @doc Mesh census (#2657/#2631): main/mirror tris by distance band and source.
// @skill playwright-probe / renderer-debug
//
// Measure-first, no js/render edits. Wraps renderer / GL prototypes from the
// outside the way tools/gfx/pass-census.mjs (2026-10-17) did. Shadow / env /
// post passes are recorded separately and never presented as the main scene
// (#2631 measurement contract).
//
//   node tools/perf/mesh-census.mjs [track=monaco] [--backend tlx|glx|both]
//        [--frames 40] [--warm 30] [--tracks monaco,monza,spa] [--all]
//        [--real-link] [--mobile] [--viewport WxH] [--preset low|medium|high|ultra|extreme]
//        [--upload-census [--hardware]] [--lab NAME[,NAME]]
//        [--field] [--night] [--wet] [--json PATH] [--md PATH]
//
// --field (#15630, TLX only) freezes the player behind the last car on the grid, forces instanced batches and splits
// the main pass by car family. A frozen sim holds the mirror pass, so that cell measures the main pass only.
//
// Phone shape (#2631 / #2657, 2026-10-23): --mobile --viewport 844x390
// --preset medium. Every render target is also tabled on its own (sun shadow,
// car shadow, mirror RT, post), and the shadow pass gets its own source/band
// table, so no pass is folded into the main scene.
//
// Output: per-circuit tables on stdout, `= mesh-census {…}` summary JSON, and
// optional --json / --md artifacts. Aggregation helpers: mesh-census-lib.mjs.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { startStaticServer, launchChromium, shutdown, WEBGPU_CHROMIUM_ARGS } from "../lib/harness.mjs";
import { exitIfHelp, argReader } from "../lib/cli-args.mjs";
import { chromiumLaunchOptionsForBackend, classifyWebGpuAdapter } from "../shot/probe-page.mjs";
import {
  aggregateRows, tableRows, formatBandTable, recommend, passKeyTotals, passTotalsFromKeys,
  groupTotals, formatGroups,
  mainPassRows, stageField, installCarFamilies, fieldCell, fieldFails, formatField, FIELD_LS,
} from "./mesh-census-lib.mjs";
import { isMain } from "../lib/is-main.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
const argv = process.argv.slice(2);
exitIfHelp(argv, `usage: node tools/perf/mesh-census.mjs [track] [--backend tlx|glx|both] [--frames N] [--warm N]
                    [--tracks a,b,c] [--all] [--real-link] [--mobile] [--viewport WxH]
                    [--preset low|medium|high|ultra|extreme] [--upload-census [--hardware]] [--lab NAME[,NAME]]
                    [--field] [--night] [--wet] [--json PATH] [--md PATH]
  Triangles submitted per pass (main/mirror), by distance band (<150 m / ≥150 m) and
  source (ribbon vs props), at the chase camera. TLX also records draw calls,
  renderer.info and culled/total chunk split. No renderer source edits.
  --field (--backend tlx) freezes the player behind the last car on the grid with instanced batches forced, and prints
  the main pass by car family; exits 1 under 15 cars or with batches skipped. --night and --wet set the race's time of
  day and road before it starts, with or without --field.
  --upload-census requires --backend tlx and uses TLX WebGPU with real links.
  Counts uniform writes and depth-pass index writes. --hardware requires a
  verified physical adapter. The default WebGPU arm uses SwiftShader.`);

const flag = argReader(argv, { stop: "", emptyEq: "empty", missing: "next" });
const VALUED = new Set(["--backend", "--frames", "--warm", "--tracks", "--json", "--md", "--viewport", "--preset", "--lab"]);
const positional = argv.filter((a, i) => !a.startsWith("--") && !VALUED.has(argv[i - 1]));
const FRAMES = Math.max(8, +flag("--frames", 40) || 40);
const WARM = Math.max(0, +flag("--warm", 30) || 30);
const REAL_LINK = argv.includes("--real-link");
const MOBILE = argv.includes("--mobile");
const BACKEND = (flag("--backend", "both") || "both").toLowerCase();
const UPLOAD_CENSUS = argv.includes("--upload-census");
const HARDWARE = argv.includes("--hardware");
const LAB = flag("--lab", "");
if ((argv.includes("--lab") && !LAB) || (LAB && !/^[A-Za-z0-9]+(?:,[A-Za-z0-9]+)*$/.test(LAB))) {
  console.error("--lab requires comma-separated alphanumeric lab names");
  process.exit(2);
}
const JSON_OUT = flag("--json", null);
const MD_OUT = flag("--md", null);
const VIEWPORT = (() => {
  const m = String(flag("--viewport", "640x360")).match(/^(\d+)x(\d+)$/);
  if (!m) { console.error("--viewport must be WxH"); process.exit(2); }
  return { width: +m[1], height: +m[2] };
})();
const PRESET = flag("--preset", null);
if (PRESET && !["low", "medium", "high", "ultra", "extreme"].includes(PRESET)) {
  console.error("--preset must be low, medium, high, ultra or extreme");
  process.exit(2);
}
if ((UPLOAD_CENSUS && BACKEND !== "tlx") || (HARDWARE && !UPLOAD_CENSUS)) {
  console.error("--upload-census requires --backend tlx, and --hardware requires --upload-census");
  process.exit(2);
}
const FIELD = argv.includes("--field");
const TOD = argv.includes("--night") ? "night" : "day", WX = argv.includes("--wet") ? "wet" : "dry";
const SCENE = FIELD || TOD === "night" || WX === "wet" ? [TOD, WX] : [];   // [] = the circuit's own defaults
if (FIELD && BACKEND !== "tlx") {
  console.error("--field requires --backend tlx");
  process.exit(2);
}
const WAIT_MS = Math.max(90000, +process.env.APEX_PROFILE_WAIT_MS || 90000);
const BAND_M = 150;

function allCircuitIds() {
  try {
    const m = require("../manifest.cjs");
    return (m.CIRCUITS || []).slice();
  } catch {
    return ["monaco", "monza", "spa"];
  }
}

let tracks;
if (argv.includes("--all")) tracks = allCircuitIds();
else if (flag("--tracks", null)) tracks = flag("--tracks").split(",").map((s) => s.trim()).filter(Boolean);
else tracks = [positional[0] || "monaco"];

const backends = BACKEND === "both" ? ["tlx", "glx"] : [BACKEND];
if (!backends.every((b) => b === "tlx" || b === "glx")) {
  console.error("backend must be tlx, glx, or both");
  process.exit(2);
}

/** Init script: pick backend, stub TLX program links (SwiftShader speed). */
function initScript({ backend, stub, mobile, preset, uploadCensus, ls }) {
  try {
    for (const k of Object.keys(ls || {})) localStorage.setItem(k, ls[k]);
    if (mobile) localStorage.setItem("apex26.forceMobileTier", "1");
    if (preset) localStorage.setItem("apex26.gfxPreset", JSON.stringify(preset));
    if (backend === "tlx") {
      localStorage.setItem("apex26.gfxBackend", "three");
      localStorage.setItem("apex26.tlxForceGL", uploadCensus ? "0" : "1");
      if (uploadCensus) sessionStorage.setItem("apex26.wgxCapture", "0");
    } else {
      localStorage.setItem("apex26.gfxBackend", "glx");
    }
    localStorage.setItem("apex26.gfxBootStepMs", "45000");
    sessionStorage.setItem("apex26.wgxCapture", "0");
  } catch (_) { /* blocked storage */ }
  window.__TEST_MODE = true;
  if (!(backend === "tlx" && stub)) return;
  for (const C of [window.WebGL2RenderingContext, window.WebGLRenderingContext]) {
    if (!C) continue;
    const P = C.prototype;
    P.linkProgram = function () {};
    P.compileShader = function () {};
    P.validateProgram = function () {};
    const gp = P.getProgramParameter, gs = P.getShaderParameter;
    P.getProgramParameter = function (p, k) {
      return k === this.LINK_STATUS || k === this.VALIDATE_STATUS || k === this.COMPLETION_STATUS_KHR
        ? true : gp.call(this, p, k);
    };
    P.getShaderParameter = function (s, k) {
      return k === this.COMPILE_STATUS ? true : gs.call(this, s, k);
    };
    P.getProgramInfoLog = function () { return ""; };
    P.getShaderInfoLog = function () { return ""; };
  }
}

/** TLX: wrap renderer.render + renderObject; attribute tris by pass/source/distance. */
function installTlxWrap(bandM) {
  const r = window.renderer;
  if (!r || r.__meshCensus) return !!r;
  const rows = [];
  const orig = r.render.bind(r);
  const state = { rows, on: false, curPass: "main", cam: null, frames: 0,
    chunkDrawn: 0, chunkTotal: 0, infoSamples: [], passKeys: Object.create(null) };
  r.__meshCensus = state;
  // three.getWorldPosition requires a Vector3 (plain {x,y,z} silently fails).
  const THREE = window.THREE;
  const _wp = THREE && THREE.Vector3 ? new THREE.Vector3() : null;

  const labelOf = (o) => {
    const ud = o.userData || {};
    const keys = Object.keys(ud).filter((k) => ud[k]).join(",");
    return keys || (o.geometry && o.geometry.name) || (o.isInstancedMesh ? "inst" : "unflagged");
  };
  const isChunk = (o) => {
    const ud = o.userData || {};
    return !!(ud.tlxLgRoad || ud.tlxChunked || o.__tlxChunk
      || (o.geometry && o.geometry.userData && o.geometry.userData.tlxChunked));
  };
  const sourceOf = (lab) => {
    const s = String(lab).toLowerCase();
    if (/\btlxlgroad\b|\broad\b|\bterrain\b|\bkerb\b|\bribbon\b/.test(s)) return "ribbon";
    if (/\btlxbatch\b|\binst\b|\bbatch\b|\bprops?\b|\bscenery\b|\bquad\b/.test(s)) return "props";
    return "other";
  };

  // Keep in lockstep with tools/perf/mesh-census-lib.mjs classifyPass.
  const passOf = (key) => {
    const k = String(key || "").toLowerCase();
    if (!k || k === "canvas") return "main";
    if (/mirror|rear|hud-mirror|pip/.test(k)) return "mirror";
    if (/shadow|depth|sunshadow|carshadow|lampshadow/.test(k)) return "shadow";
    if (/env|cube|probe|post|bloom|ssao|fxaa|sgsr|composite|godray/.test(k)) return "aux";
    const dim = k.match(/(\d+)\s*x\s*(\d+)/);
    if (dim) {
      const w = +dim[1], h = +dim[2];
      if (w === h && (w === 256 || w === 512 || w === 1024 || w === 2048)) return "shadow";
      if (h <= 160 && w / Math.max(1, h) >= 2.2) return "mirror";
      if (w * h >= 80_000) return "main";
    }
    if (/output|scene|hdr|color|main/.test(k)) return "main";
    return "aux";
  };

  if (typeof r.renderObject === "function") {
    const origRO = r.renderObject.bind(r);
    r.renderObject = function (object) {
      if (!state.on) return origRO.apply(this, arguments);
      const pass = state.curPass;
      if (pass === "aux") return origRO.apply(this, arguments);
      const i = r.info.render, c0 = i.drawCalls | 0, t0 = i.triangles | 0;
      const out = origRO.apply(this, arguments);
      const c1 = i.drawCalls | 0, t1 = i.triangles | 0;
      const calls = c1 >= c0 ? c1 - c0 : c1;
      const tris = t1 >= t0 ? t1 - t0 : t1;
      if (!tris && !calls) return out;
      const lab = labelOf(object) + (object.isInstancedMesh ? ",inst" : "");
      let dist = NaN;
      try {
        // Shadow rows band by distance to the PLAYER camera, not the light's.
        const cam = (pass === "shadow" ? state.mainCam : state.cam) || r.__meshCensusCam;
        const bs = object.geometry && object.geometry.boundingSphere;
        if (cam && bs && _wp && object.matrixWorld) {
          // Chunks are world-baked at an IDENTITY transform, so the mesh origin is
          // the world origin and getWorldPosition() measured the camera's distance
          // to (0,0,0) for every chunk (the 2026-10-19 bands). The chunk's own
          // bounding sphere (set from its bin AABB) is where its triangles are:
          // report the NEAREST point, the distance an LOD switch would key on.
          _wp.copy(bs.center).applyMatrix4(object.matrixWorld);
          dist = Math.max(0, cam.position.distanceTo(_wp) - bs.radius);
        } else if (cam && object.getWorldPosition && _wp) {
          object.getWorldPosition(_wp);
          dist = cam.position.distanceTo(_wp);
        } else if (cam && object.position && cam.position) {
          dist = cam.position.distanceTo(object.position);
        }
      } catch (_) { /* no world matrix yet */ }
      const band = Number.isFinite(dist) ? (dist < bandM ? "near" : "far") : "unknown";
      let source = sourceOf(lab);
      if (source === "other" && isChunk(object)) source = "ribbon";
      // Chunked road often lands as unflagged in renderObject; large indexed
      // BufferGeometry draws without instancing are the ribbon path.
      if (source === "other" && object.geometry && object.geometry.index
          && !object.isInstancedMesh && (tris | 0) >= 500) source = "ribbon";
      // Group by the SHARED vertex buffer: every chunk of one chunked mesh shares
      // its position attribute, so `v<count>` names the source mesh (road, terrain,
      // props) without a renderer edit; the material type separates the passes.
      const g = object.geometry, pa = g && g.attributes && g.attributes.position;
      const mt = object.material && (object.material.name || object.material.type);
      const group = lab + (pa ? " v" + pa.count : "") + (g && g.__tlxSplit ? " split" : "") + (mt ? " " + mt : "");
      const at = window.__carFamily ? state.stack[state.stack.length - 1] : null;   // --field: which render, which car family
      rows.push({ pass, source, band, draws: 1, tris, calls, dist, group, ...(at ? { key: at.key, render: at.n, ...window.__carFamily(object) } : {}) });
      if (pass === "main" && (isChunk(object) || source === "ribbon")) {
        state._drawnChunkIds = state._drawnChunkIds || new Set();
        state._drawnChunkIds.add(object.uuid || object.id);
      }
      return out;
    };
  }

  r.render = function (scene, camera) {
    const t = r.getRenderTarget && r.getRenderTarget();
    const key = t
      ? ((t.texture && t.texture.name) || t.name || "rt") + " " + t.width + "x" + t.height
      : "canvas";
    // A shadow map can render NESTED inside the main render (three's
    // ShadowNode): keep a stack so the outer pass is restored afterwards and
    // the inner target's calls/tris are not counted twice.
    const stack = state.stack || (state.stack = []);
    const parent = stack[stack.length - 1] || null;
    const pass = passOf(key);
    const frame = { pass, key, n: state.seq = (state.seq | 0) + 1, cam: camera, childCalls: 0, childTris: 0 };
    stack.push(frame);
    state.curPass = pass;
    state.passKeys[key] = (state.passKeys[key] || 0) + 1;
    state.cam = camera || state.cam;
    if (pass === "main" && camera) state.mainCam = camera;
    r.__meshCensusCam = state.cam;
    const i = r.info.render, c0 = i.drawCalls | 0, t0 = i.triangles | 0;
    if (state.on && pass === "main") {
      state._drawnChunkIds = state._drawnChunkIds || new Set();
    }
    let out;
    try { out = orig(scene, camera); } finally {
      stack.pop();
      if (parent) { state.curPass = parent.pass; state.cam = parent.cam || state.cam; r.__meshCensusCam = state.cam; }
    }
    if (state.on) {
      r.__meshUploadCensus?.recordDepthPass(t);
      const c1 = i.drawCalls | 0, t1 = i.triangles | 0;
      const dCalls = c1 >= c0 ? c1 - c0 : c1;
      const dTris = t1 >= t0 ? t1 - t0 : t1;
      if (parent) { parent.childCalls += dCalls; parent.childTris += dTris; }
      const calls = Math.max(0, dCalls - frame.childCalls);
      const tris = Math.max(0, dTris - frame.childTris);
      state.infoSamples.push({
        pass, passKey: key,
        calls, tris,
        memory: r.info.memory ? { geometries: r.info.memory.geometries, textures: r.info.memory.textures } : null,
      });
      if (pass === "main" && !parent && scene && typeof scene.traverse === "function") {
        let total = 0;
        scene.traverse((o) => {
          if (!o.isMesh && !o.isInstancedMesh) return;
          if (isChunk(o) || (o.userData && o.userData.tlxLgRoad) || (o.visible && o.geometry && o.geometry.index && !o.isInstancedMesh)) {
            total++;
          }
        });
        const drawn = (state._drawnChunkIds && state._drawnChunkIds.size) || 0;
        state.chunkTotal += total;
        state.chunkDrawn += drawn;
        state._drawnChunkIds = new Set();
        state.frames++;
      }
    }
    return out;
  };
  return true;
}

/** GLX: wrap draw*; pass from the DRAW stack (not bindFramebuffer — that mis-tags main as mirror). */
function installGlxWrap(bandM) {
  const canvas = document.getElementById("game");
  const gl = canvas && canvas.getContext("webgl2");
  if (!gl || gl.__meshCensus) return !!gl;
  const state = {
    rows: [], on: false, curPass: "main", fboName: "canvas",
    eye: null, frames: 0, infoSamples: [], passKeys: Object.create(null),
  };
  gl.__meshCensus = state;

  const passOfStack = (stack) => {
    const s = String(stack || "").toLowerCase();
    if (/mirror-pass|mirrorbegin|mirrorend|\/mirror[\./]|drawmirror/i.test(s)) return "mirror";
    if (/shadowbegin|castshadow|shadowend|shadow\.js|sunshadow|carshadow/i.test(s)) return "shadow";
    if (/envface|envprobe|post\.js|bloom|ssao|fxaa|sgsr|composite|godray/i.test(s)) return "aux";
    return "main";
  };
  const sourceOfStack = (stack) => {
    const s = String(stack || "").toLowerCase();
    if (/chunked\.js|\/road|terrain|kerb|ribbon|trk/.test(s)) return "ribbon";
    if (/props|scenery|instance|batch|nature|structures/.test(s)) return "props";
    return "other";
  };

  const wrapDraw = (name, countIdx, instanceIdx = -1) => {
    const orig = gl[name].bind(gl);
    gl[name] = function (...args) {
      if (!state.on) return orig.apply(this, args);
      const st = (new Error()).stack || "";
      const pass = passOfStack(st);
      if (pass === "shadow" || pass === "aux") return orig.apply(this, args);
      const count = args[countIdx] | 0;
      const inst = instanceIdx < 0 ? 1 : args[instanceIdx] | 0;
      const mode = args[0];
      const tris = (mode === gl.TRIANGLES || mode === 4) ? Math.floor((count * inst) / 3) : 0;
      const source = sourceOfStack(st);
      const band = "unknown";
      const passKey = pass + ":" + name;
      state.passKeys[passKey] = (state.passKeys[passKey] || 0) + 1;
      state.rows.push({ pass, source, band, draws: 1, tris, calls: 1, group: name + ":" + source });
      state.infoSamples.push({ pass, passKey, calls: 1, tris });
      return orig.apply(this, args);
    };
  };
  wrapDraw("drawElements", 1);
  wrapDraw("drawArrays", 2);
  if (gl.drawElementsInstanced) wrapDraw("drawElementsInstanced", 1, 4);
  if (gl.drawArraysInstanced) wrapDraw("drawArraysInstanced", 2, 3);
  if (typeof gl.multiDrawElementsWEBGL === "function") {
    const orig = gl.multiDrawElementsWEBGL.bind(gl);
    gl.multiDrawElementsWEBGL = function (mode, counts, countsOffset, type, offsets, offsetsOffset, drawCount) {
      if (!state.on) return orig.apply(this, arguments);
      const st = (new Error()).stack || "";
      const pass = passOfStack(st);
      if (pass !== "shadow" && pass !== "aux") {
        let tris = 0;
        const n = drawCount | 0;
        if (counts && counts.length) {
          for (let i = 0; i < n; i++) tris += Math.floor(((counts[countsOffset + i] | 0)) / 3);
        }
        const source = sourceOfStack(st);
        state.rows.push({
          pass, source, band: "unknown",
          draws: n, tris, calls: 1, group: "multiDraw:" + source,
        });
        state.infoSamples.push({ pass, passKey: "multiDraw", calls: 1, tris });
      }
      return orig.apply(this, arguments);
    };
  }
  void bandM;
  return true;
}

/** Count actual uploads within Three's synchronous backend calls. */
export function installTlxUploadCensus() {
  const renderer = window.renderer, backend = renderer?.backend, queue = backend?.device?.queue;
  if (!backend?.isWebGPUBackend || !queue || typeof queue.writeBuffer !== "function"
    || typeof backend.updateBinding !== "function" || typeof backend.updateAttribute !== "function") {
    throw new Error("TLX upload census requires the live Three.js WebGPU uploader");
  }
  if (renderer.__meshUploadCensus) return;
  const groups = Object.create(null), depthIndices = Object.create(null);
  const state = { on: false, groups, depthIndices, recordDepthPass, dispose };
  const originalBinding = backend.updateBinding, originalAttribute = backend.updateAttribute;
  const originalWrite = queue.writeBuffer;
  const indexUsage = GPUBufferUsage.INDEX;
  let active = null;

  function depthName(target) {
    const depth = target?.depthTexture?.name;
    return depth && target.textures?.length === 0
      && /^TLX(?:Sun(?:Shadow|Cascade)|Lamp(?:Shadow|Static)|CarShadow)/.test(depth) ? depth : null;
  }

  function depthRow(depth) {
    return depthIndices[depth] ||= { passes: 0, updates: 0, calls: 0, bytes: 0 };
  }

  function recordDepthPass(target) {
    const depth = depthName(target);
    if (state.on && depth) depthRow(depth).passes++;
  }

  function dispose() {
    state.on = false;
    backend.updateBinding = originalBinding;
    backend.updateAttribute = originalAttribute;
    queue.writeBuffer = originalWrite;
    delete renderer.__meshUploadCensus;
  }

  function writeScope(buffer, row, write, receiver, args) {
    const previous = active;
    active = { buffer, row };
    try { return write.apply(receiver, args); }
    finally { active = previous; }
  }

  function projectRanges(binding, row) {
    const ranges = binding.updateRanges, data = binding.buffer;
    const unit = data?.BYTES_PER_ELEMENT;
    if (!Array.isArray(ranges) || unit !== 4) return false;
    if (!ranges.length) {
      row.projectedCalls++;
      row.projectedBytes += data.byteLength;
      return true;
    }
    let end = 0, calls = 0, bytes = 0;
    const gaps = [];
    for (const { start, count } of ranges) {
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(count)
          || start < end || count <= 0 || start + count > data.length) {
        return false;
      }
      const gap = (start - end) * unit;
      if (end && gap) gaps.push(gap);
      if (!end || gap > 16) calls++;
      else bytes += gap;
      bytes += count * unit;
      end = start + count;
    }
    for (const gap of gaps) {
      const bucket = gap > 16 ? ">16" : String(gap);
      row.gaps[bucket] = (row.gaps[bucket] || 0) + 1;
    }
    row.projectedCalls += calls;
    row.projectedBytes += bytes;
    return true;
  }

  queue.writeBuffer = function (buffer, offset, data, dataOffset, size) {
    const result = originalWrite.apply(this, arguments);
    if (active?.buffer === buffer) {
      const row = active.row;
      const unit = data.BYTES_PER_ELEMENT || 1;
      row.calls++;
      row.bytes += size === undefined ? data.byteLength - (dataOffset || 0) * unit : size * unit;
    }
    return result;
  };

  backend.updateBinding = function (binding) {
    if (!state.on || !binding?.isNodeUniformsGroup) return originalBinding.apply(this, arguments);
    const buffer = this.get(binding)?.buffer;
    if (!buffer) return originalBinding.apply(this, arguments);
    const target = renderer.getRenderTarget();
    const pass = target ? target.depthTexture?.name || target.texture?.name || "unnamed target" : "canvas";
    const group = binding.groupNode?.name || binding.name || "unnamed group";
    const byName = groups[pass] ||= Object.create(null);
    const row = byName[group] ||= { updates: 0, calls: 0, bytes: 0, projectedCalls: 0,
      projectedBytes: 0, unsupported: 0, gaps: Object.create(null) };
    const beforeCalls = row.calls, beforeBytes = row.bytes;
    const result = writeScope(buffer, row, originalBinding, this, arguments);
    row.updates++;
    // Three clears the ranges after updateBinding returns. Keep unsupported
    // updates at their actual cost in the counterfactual.
    if (!projectRanges(binding, row)) {
      row.unsupported++;
      row.projectedCalls += row.calls - beforeCalls;
      row.projectedBytes += row.bytes - beforeBytes;
    }
    return result;
  };

  backend.updateAttribute = function (attribute) {
    if (!state.on) return originalAttribute.apply(this, arguments);
    const depth = depthName(renderer.getRenderTarget());
    if (!depth) return originalAttribute.apply(this, arguments);
    const buffer = this.get(this.getBufferAttribute(attribute))?.buffer;
    if (!(buffer?.usage & indexUsage)) return originalAttribute.apply(this, arguments);
    const row = depthRow(depth);
    const result = writeScope(buffer, row, originalAttribute, this, arguments);
    row.updates++;
    return result;
  };

  renderer.__meshUploadCensus = state;
}

async function runOne(page, track, backend) {
  await page.evaluate((t) => { window.__apex.race(t.track, ...t.scene); }, { track, scene: SCENE });
  await page.waitForFunction((t) => {
    try { return window.__apex.info().track === t; } catch { return false; }
  }, track, { timeout: WAIT_MS, polling: 100 });
  if (FIELD) await page.evaluate(stageField, {});
  else await page.evaluate(() => {
    const A = window.__apex;
    A.go();
    A.jump(0.1, 55, 0);
    if (A.camera) A.camera("chase");
    A.govHold && A.govHold(true);
    A.renderScale && A.renderScale(1);
    A.snapCam && A.snapCam();
    // Do NOT freeze: freeze stalls MirrorPass and yields mirror=0 (pass-census drives).
  });
  // Ensure mirror is on so the mirror pass runs; settle one frame for shown/rect.
  await page.evaluate(async () => {
    try { if (window.__apex.mirror) window.__apex.mirror("on"); } catch (_) { /* no mirror hook */ }
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));
  });
  await page.evaluate(async (warm) => {
    const A = window.__apex, raf = () => new Promise((r) => requestAnimationFrame(r));
    for (let i = 0; i < warm; i++) { A.setInput({ throttle: true, steer: 0.2 * Math.sin(i / 20) }); await raf(); }
    A.clearInput && A.clearInput();
  }, WARM);

  if (backend === "tlx") {
    const ok = await page.waitForFunction(() => !!window.renderer, null, { timeout: WAIT_MS, polling: 100 })
      .then(() => true, () => false);
    if (!ok) throw new Error("TLX: window.renderer missing (need ?three-devtools=1)");
    if (FIELD && !(await page.evaluate(installCarFamilies))) throw new Error("--field: no live backend to tag the car draws on");
    if (UPLOAD_CENSUS) await page.evaluate(installTlxUploadCensus);
    await page.evaluate(installTlxWrap, BAND_M);
  } else {
    await page.evaluate(installGlxWrap, BAND_M);
  }

  const captured = await page.evaluate(async ({ n, backend, bandM }) => {
    const A = window.__apex, raf = () => new Promise((r) => requestAnimationFrame(r));
    const state = backend === "tlx" ? window.renderer.__meshCensus : document.getElementById("game").getContext("webgl2").__meshCensus;
    const uploads = backend === "tlx" ? window.renderer.__meshUploadCensus : null;
    const presents0 = uploads ? A.diag({ download: false }).env.backendState.presents : 0;
    state.rows.length = 0;
    state.infoSamples.length = 0;
    state.on = true;
    state.frames = 0;
    state.chunkDrawn = 0;
    state.chunkTotal = 0;
    if (uploads) uploads.on = true;
    try {
      // TLX: n PRESENTED frames, not n rAF ticks, which outrun the presents on a software adapter and can leave the
      // window empty (as pass-census --park counts them). GLX and the upload census keep the tick count.
      const P = () => window.GLX.__tlx.backendState().presents | 0;
      const byPresent = backend === "tlx" && !uploads, p0 = byPresent ? P() : 0, end = performance.now() + 180000;
      for (let i = 0; byPresent ? P() - p0 < n && performance.now() < end : i < n; i++) {
        A.setInput({ throttle: true, steer: 0.15 * Math.sin((i + 50) / 20) });
        await raf();
      }
    } finally {
      state.on = false;
      uploads?.dispose();
      A.clearInput && A.clearInput();
    }
    let uploadCensus = null;
    if (uploads) {
      const live = A.diag({ download: false }).env.backendState;
      const native = window.renderer.backend;
      const info = native.device?.adapterInfo || native.adapter?.info || {};
      uploadCensus = {
        groups: uploads.groups, depthIndices: uploads.depthIndices,
        api: live.api, softAdapter: live.softAdapter, softBlit: live.softBlit, gpuErrors: live.gpuErrors,
        presents: live.presents - presents0,
        adapter: {
          info: { vendor: info.vendor, architecture: info.architecture, device: info.device, description: info.description },
          isFallbackAdapter: info.isFallbackAdapter,
        },
      };
    }
    let rendererInfo = null;
    if (backend === "tlx" && window.renderer && window.renderer.info) {
      const inf = window.renderer.info;
      rendererInfo = {
        render: { ...(inf.render || {}) },
        memory: inf.memory ? { ...(inf.memory) } : null,
      };
    }
    let multiDraw = null, occlusion = null;
    try { multiDraw = A.multiDraw ? A.multiDraw() : null; } catch (_) { /* */ }
    try { occlusion = A.occlusionCull ? A.occlusionCull() : null; } catch (_) { /* */ }
    // GLX distance oracle (build-side) — complements unknown bands on the GL wrap.
    let oracle = null;
    if (backend === "glx") {
      try {
        // inline of glxDistanceOracle (page has no import)
        const info = A.info ? A.info() : {};
        void info;
        const f = A.fieldState && A.fieldState();
        const me = Array.isArray(f) && f.find((c) => c.isPlayer);
        const track = window.G && window.G.track;
        const props = track && track.meshes && track.meshes.props;
        const geo = props && (props.__cap || props);
        if (me && geo && geo.pos && geo.idx) {
          const ex = me.x, ey = (me.y || 0) + 1.2, ez = me.z;
          const CELL = 72;
          const bins = new Map();
          const pos = geo.pos, idx = geo.idx;
          for (let t = 0; t < idx.length; t += 3) {
            const a = idx[t], b = idx[t + 1], c = idx[t + 2];
            const cx = (pos[a * 3] + pos[b * 3] + pos[c * 3]) / 3;
            const cz = (pos[a * 3 + 2] + pos[b * 3 + 2] + pos[c * 3 + 2]) / 3;
            const key = (Math.floor(cx / CELL) + 1024) * 4096 + (Math.floor(cz / CELL) + 1024);
            let bk = bins.get(key);
            if (!bk) bins.set(key, bk = { cx: 0, cy: 0, cz: 0, n: 0, tris: 0 });
            bk.cx += cx; bk.cz += cz;
            bk.cy += (pos[a * 3 + 1] + pos[b * 3 + 1] + pos[c * 3 + 1]) / 3;
            bk.n++; bk.tris++;
          }
          let near = 0, far = 0;
          for (const bk of bins.values()) {
            const x = bk.cx / bk.n, y = bk.cy / bk.n, z = bk.cz / bk.n;
            const d = Math.hypot(x - ex, y - ey, z - ez);
            if (d < bandM) near += bk.tris; else far += bk.tris;
          }
          oracle = { propsNearTris: near, propsFarTris: far, chunks: bins.size, note: "build-oracle" };
        }
      } catch (e) { oracle = { err: String(e && e.message || e) }; }
    }
    const frames = Math.max(1, state.frames || n);
    let mirrorState = null;
    try { mirrorState = A.mirror ? A.mirror() : null; } catch (_) { /* */ }
    let perf = null;
    try { perf = A.perf ? A.perf() : null; } catch (_) { /* */ }
    return {
      rows: state.rows.slice(),
      infoSamples: state.infoSamples.slice(),
      passKeys: state.passKeys || {},
      frames,
      chunkDrawn: state.chunkDrawn,
      chunkTotal: state.chunkTotal,
      rendererInfo,
      multiDraw,
      occlusion,
      oracle,
      mirrorState,
      perf,
      backendLive: (A.info && A.info().gfx) || null,
      uploadCensus,
      scene: { skipBatches: backend === "tlx" ? window.GLX.__tlx.backendState().skipBatches : null, wetness: A.lightState().wetness, night: A.lightState().trackNight },
    };
  }, { n: FRAMES, backend, bandM: BAND_M });
  if (UPLOAD_CENSUS) {
    const uploads = captured.uploadCensus;
    if (uploads?.api !== "webgpu" || uploads.gpuErrors || !(uploads.presents > 0)) {
      throw new Error("TLX upload census requires successful WebGPU presents");
    }
    const verdict = classifyWebGpuAdapter(uploads.adapter);
    if (HARDWARE && (uploads.softAdapter || verdict !== "hardware")) {
      throw new Error(`hardware WebGPU required; actual renderer adapter verdict=${verdict}`);
    }
    uploads.adapter.verdict = verdict;
  }

  const agg = aggregateRows(captured.rows, { threshold: BAND_M });
  const bandTable = tableRows(agg, FRAMES);
  const shadowTable = tableRows(aggregateRows(captured.rows, { threshold: BAND_M, shadow: true }), FRAMES, ["shadow"]);
  const targets = passKeyTotals(captured.infoSamples, FRAMES);
  const passes = passTotalsFromKeys(targets);
  const groups = groupTotals(captured.rows, FRAMES);
  // Pass-level means from infoSamples (TLX renderer.info deltas / GLX draw wrap).
  const passInfo = { main: { calls: 0, tris: 0, n: 0 }, mirror: { calls: 0, tris: 0, n: 0 } };
  for (const s of captured.infoSamples) {
    if (s.pass !== "main" && s.pass !== "mirror") continue;
    passInfo[s.pass].calls += s.calls || 0;
    passInfo[s.pass].tris += s.tris || 0;
    passInfo[s.pass].n++;
  }
  const mainCalls = passInfo.main.n ? passInfo.main.calls / Math.max(1, FRAMES) : 0;
  const mirrorCalls = passInfo.mirror.n ? passInfo.mirror.calls / Math.max(1, FRAMES) : 0;
  const mainTris = passInfo.main.n ? Math.round(passInfo.main.tris / Math.max(1, FRAMES)) : (agg.passTotals.main ? Math.round(agg.passTotals.main.tris / FRAMES) : 0);
  const mirrorTris = passInfo.mirror.n ? Math.round(passInfo.mirror.tris / Math.max(1, FRAMES)) : (agg.passTotals.mirror ? Math.round(agg.passTotals.mirror.tris / FRAMES) : 0);

  const cell = (pass, source, band) => {
    const c = agg.by[pass] && agg.by[pass][source] && agg.by[pass][source][band];
    return c ? Math.round(c.tris / FRAMES) : 0;
  };
  const chunkFrames = Math.max(1, captured.frames || FRAMES);
  const visibleChunks = captured.chunkTotal ? +(captured.chunkDrawn / chunkFrames).toFixed(1) : null;
  const totalChunks = captured.chunkTotal ? +(captured.chunkTotal / chunkFrames).toFixed(1) : null;
  const culledChunks = (visibleChunks != null && totalChunks != null)
    ? +(Math.max(0, totalChunks - visibleChunks)).toFixed(1) : null;

  const rec = recommend({
    mainRibbonNear: cell("main", "ribbon", "near"),
    mainRibbonFar: cell("main", "ribbon", "far"),
    mainRibbonUnknown: cell("main", "ribbon", "unknown"),
    mirrorRibbon: cell("mirror", "ribbon", "near") + cell("mirror", "ribbon", "far") + cell("mirror", "ribbon", "unknown"),
    mainPropsFar: cell("main", "props", "far"),
    mainTris, mirrorTris,
    culledChunks: culledChunks || 0,
    totalChunks: totalChunks || 0,
    mainCalls, mirrorCalls,
  });

  let field = null;
  if (FIELD) {
    const cell = fieldCell(mainPassRows(captured.rows));
    field = { ...cell, fails: fieldFails(cell, captured.scene) };
  }

  return {
    ...(SCENE.length ? { scene: { timeOfDay: TOD, weather: WX, ...captured.scene } } : {}),
    ...(field ? { field } : {}),
    track, backend, frames: FRAMES, warm: WARM, bandM: BAND_M,
    stubbedLinks: backend === "tlx" && !REAL_LINK && !UPLOAD_CENSUS,
    ...(backend === "tlx" && LAB ? { lab: LAB } : {}),
    ...(captured.uploadCensus ? { uploadCensus: captured.uploadCensus } : {}),
    mobileTier: MOBILE,
    viewport: VIEWPORT,
    preset: PRESET,
    perf: captured.perf,
    bandTable,
    shadowTable,
    targets,
    passes,
    groups,
    passInfo: {
      main: { callsPerFrame: +mainCalls.toFixed(1), trisPerFrame: mainTris },
      mirror: { callsPerFrame: +mirrorCalls.toFixed(1), trisPerFrame: mirrorTris },
    },
    passKeys: captured.passKeys || {},
    mirrorState: captured.mirrorState || null,
    chunks: backend === "tlx" ? {
      visiblePerFrame: visibleChunks,
      totalPerFrame: totalChunks,
      culledPerFrame: culledChunks,
    } : null,
    rendererInfo: captured.rendererInfo,
    glxOracle: captured.oracle,
    multiDraw: captured.multiDraw,
    recommendation: rec,
  };
}

async function main() {
  const srv = await startStaticServer(ROOT);
  const uploadOptions = HARDWARE ? chromiumLaunchOptionsForBackend("three", { gpu: "hardware" })
    : { browserFlavor: "full", args: WEBGPU_CHROMIUM_ARGS };
  const browser = await launchChromium({
    ...(UPLOAD_CENSUS ? uploadOptions : {}),
    args: [...(UPLOAD_CENSUS ? uploadOptions.args : ["--use-angle=swiftshader"]), "--disable-background-timer-throttling"],
  });
  const results = [];
  const errors = [];
  try {
    for (const backend of backends) {
      for (const track of tracks) {
        process.stderr.write(`mesh-census ${backend} ${track}…\n`);
        const ctx = await browser.newContext({ viewport: VIEWPORT });
        await ctx.addInitScript(initScript, { backend, stub: !REAL_LINK && !UPLOAD_CENSUS,
          mobile: MOBILE, preset: PRESET, uploadCensus: UPLOAD_CENSUS, ls: FIELD ? FIELD_LS : {} });
        const page = await ctx.newPage();
        page.on("pageerror", (e) => errors.push(`${backend}/${track}: ${String(e).slice(0, 180)}`));
        const q = backend === "tlx" ? "three-devtools=1" : "gfx=glx";
        const labs = backend === "tlx" && LAB ? "&lab=" + encodeURIComponent(LAB) : "";
        await page.goto(srv.url + (srv.url.includes("?") ? "&" : "?") + q + labs);
        await page.waitForFunction(() => window.__apex != null && typeof Tracks !== "undefined", null, {
          timeout: WAIT_MS, polling: 100,
        });
        try {
          const one = await runOne(page, track, backend);
          results.push(one);
          console.log(`\n# ${backend.toUpperCase()} ${track} (chase, ${FRAMES} frames, band ${BAND_M} m)`);
          console.log(formatBandTable(one.bandTable));
          console.log(`pass totals: main ${one.passInfo.main.callsPerFrame} calls / ${one.passInfo.main.trisPerFrame} tris; ` +
            `mirror ${one.passInfo.mirror.callsPerFrame} calls / ${one.passInfo.mirror.trisPerFrame} tris`);
          if (one.shadowTable.length) console.log(formatBandTable(one.shadowTable));
          console.log(formatTargets(one.targets));
          console.log(formatGroups(one.groups));
          if (one.chunks) {
            console.log(`chunks (main): visible ${one.chunks.visiblePerFrame} / total ${one.chunks.totalPerFrame} (culled ${one.chunks.culledPerFrame})`);
          }
          if (one.glxOracle && !one.glxOracle.err) {
            console.log(`glx build-oracle props bins: near ${one.glxOracle.propsNearTris} far ${one.glxOracle.propsFarTris} chunks ${one.glxOracle.chunks}`);
          }
          if (one.field) {
            console.log(formatField(one.field, fieldTitle(one)));
            for (const f of one.field.fails) { errors.push(`${backend}/${track}: field: ${f}`); console.error("field: " + f); process.exitCode = 1; }
          }
          console.log(`recommend: ${one.recommendation.summary}`);
        } catch (e) {
          errors.push(`${backend}/${track}: ${e && e.message || e}`);
          console.error(`FAIL ${backend}/${track}:`, e && e.stack || e);
        }
        await ctx.close();
      }
    }
  } finally {
    await browser.close().catch(() => {});
    await srv.close?.();
    shutdown();
  }

  const summary = {
    tracks, backends, frames: FRAMES, bandM: BAND_M,
    viewport: VIEWPORT, preset: PRESET, mobile: MOBILE,
    results: results.map((r) => ({
      track: r.track, backend: r.backend,
      passInfo: r.passInfo, passes: r.passes, chunks: r.chunks,
      recommendation: r.recommendation.summary,
      passFirst: r.recommendation.passFirst,
      lodPays: r.recommendation.lodPays,
      ...(r.uploadCensus ? { uploadCensus: r.uploadCensus } : {}),
      ...(r.lab ? { lab: r.lab } : {}),
      ...(r.scene ? { scene: r.scene } : {}),
      ...(r.field ? { field: r.field } : {}),
    })),
    errors: errors.length, pageErrors: errors,
  };
  console.log("= mesh-census " + JSON.stringify(summary));

  if (JSON_OUT) {
    mkdirSync(dirname(JSON_OUT), { recursive: true });
    writeFileSync(JSON_OUT, JSON.stringify({ summary, results }, null, 2));
  }
  if (MD_OUT) {
    mkdirSync(dirname(MD_OUT), { recursive: true });
    writeFileSync(MD_OUT, buildMarkdown(results, summary));
  }
  if (!results.length) process.exitCode = 1;
}

const fieldTitle = (r) => `field ${r.track} ${r.scene.timeOfDay} ${r.scene.weather} (skipBatches ${r.scene.skipBatches}, wetness ${r.scene.wetness}, night ${r.scene.night})`;

/** Markdown table: one row per render target, per-frame means. */
function formatTargets(rows) {
  const lines = ["| target | pass | renders/frame | calls/frame | tris/frame |", "|---|---|---:|---:|---:|"];
  for (const r of rows) lines.push(`| ${r.passKey} | ${r.pass} | ${r.renders} | ${r.calls} | ${r.tris} |`);
  return lines.join("\n");
}

function buildMarkdown(results, summary) {
  const lines = [
    "# Mesh census (main vs mirror × distance × source)",
    "",
    `Generated by \`tools/perf/mesh-census.mjs\` on ${new Date().toISOString().slice(0, 10)}.`,
    `Chase camera, ${summary.frames} measured frames, distance band ${summary.bandM} m, viewport ${summary.viewport.width}x${summary.viewport.height}` +
      `${summary.preset ? `, preset ${summary.preset}` : ""}${summary.mobile ? ", forced mobile tier" : ""}.`,
    "Shadow pass tabled on its own; env/post excluded from the band tables (#2631: first-scene must not be a shadow scene).",
    UPLOAD_CENSUS
      ? "TLX WebGPU with real program links. The summary JSON contains actual writeBuffer calls and bytes, the ≤16-byte gap projection, and named depth-only index writes."
      : "TLX forced onto three's WebGL2 path with stubbed program links under SwiftShader (same method as `tools/gfx/pass-census.mjs`).",
    "",
  ];
  for (const r of results) {
    lines.push(formatBandTable(r.bandTable, { title: `${r.backend.toUpperCase()} — ${r.track}` }), "");
    if (r.shadowTable.length) lines.push(formatBandTable(r.shadowTable), "");
    lines.push(formatTargets(r.targets), "");
    lines.push(formatGroups(r.groups), "");
    if (r.field) lines.push(formatField(r.field, fieldTitle(r)), "");
    lines.push(`- Pass totals: main **${r.passInfo.main.callsPerFrame}** calls / **${r.passInfo.main.trisPerFrame}** tris; mirror **${r.passInfo.mirror.callsPerFrame}** / **${r.passInfo.mirror.trisPerFrame}**.`);
    if (r.chunks) {
      lines.push(`- Chunks (main, TLX): visible **${r.chunks.visiblePerFrame}** / total **${r.chunks.totalPerFrame}** (culled **${r.chunks.culledPerFrame}**).`);
    }
    if (r.glxOracle && !r.glxOracle.err) {
      lines.push(`- GLX build-oracle (props centroid bins, not submitted): near ${r.glxOracle.propsNearTris} / far ${r.glxOracle.propsFarTris} tris across ${r.glxOracle.chunks} bins.`);
    }
    lines.push(`- ${r.recommendation.summary}`);
    for (const e of r.recommendation.experiments) lines.push(`  - ${e}`);
    lines.push("");
  }
  // Fleet-level recommendation: majority vote on passFirst among TLX rows.
  const tlx = results.filter((r) => r.backend === "tlx");
  if (tlx.length) {
    const votes = { mirror: 0, "main-far": 0, none: 0 };
    for (const r of tlx) votes[r.recommendation.passFirst] = (votes[r.recommendation.passFirst] || 0) + 1;
    const best = Object.entries(votes).sort((a, b) => b[1] - a[1])[0][0];
    lines.push("## Recommendation", "");
    lines.push(`Across ${tlx.length} TLX circuit(s), preferred first cut: **${best}**.`);
    lines.push("");
    lines.push(tlx[0].recommendation.summary);
    lines.push("");
    lines.push("### Which #2631 experiments are worth running");
    const seen = new Set();
    for (const r of tlx) {
      for (const e of r.recommendation.experiments) {
        if (seen.has(e)) continue;
        seen.add(e);
        lines.push(`- ${e}`);
      }
    }
    lines.push("");
  }
  lines.push("## Method caveats", "");
  lines.push("- Counts are exact submitted triangles / draw calls, never frame times (SwiftShader).");
  lines.push("- GLX per-object distance bands are `unknown` at the GL wrap; the build-oracle line is a centroid reach estimate, labelled as such.");
  lines.push("- TLX distance is the nearest point of each draw's bounding sphere to the player camera (chunks are world-baked at identity, so their origin is not their position).");
  lines.push("- Mirror must be ON (`__apex.mirror(\"on\")`); lite-rung mobile tier optional via `--mobile`.");
  return lines.join("\n");
}

if (isMain(import.meta.url)) {
  main().catch((e) => { console.error(e && e.stack || e); shutdown(); process.exit(2); });
}
