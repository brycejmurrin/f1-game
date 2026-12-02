#!/usr/bin/env node
// kerb-inventory — every red-and-white kerb-looking thing on every circuit, and how it drives (#7703).
// @doc Every red/white kerb-looking element per circuit: drawn where, onKerb or grass, walled or not (#7703).
// @skill scenery-dress
//
// "Looks like a kerb ⇒ drives like a kerb" (Bryce, 2026-11-30). Two sources are scanned:
//   1. RIBBON: the road's painted kerb band (TrackMesh.buildKerbs; flat / sausage / rumble by def.kerbStyle),
//      one element per contiguous kerbL/kerbR run, drawn over hw+0.05..1.1; onKerb reads it for a car centre
//      over hw-0.6..1.1 (the car's half-width puts its wheels on the paint).
//   2. SCENERY: the triangles the circuit's scenery(api) emits into the props buffer whose colour is kerb red
//      or kerb white, low (top ≤ LOW_TOP m over the road surface) and close (hw−0.6 .. hw+MAX_OUT m out).
//      Triangles are attributed to the outermost api call that emitted them (bankedKerbStrip, place, addBox,
//      groundPatch …) and clustered per (call, side) into runs of nodes. An element counts as KERB-LOOKING when
//      it is striped (red AND white triangles) or is a bankedKerbStrip, and its run carries no blue paint
//      (red / white / blue bands, or any draped groundPatch paint, are run-off or a sponsor logo: scenery:runoff).
// For each element, every node it covers is sampled at the element's lateral centre:
//   onKerb   share of samples where Tracks.onKerb says kerb (kerb grip, ride, audio)
//   blocked  share of samples behind the driving limit (barL/barR, the lateral wall the car stops at)
// verdict: ok (drives as kerb) | GRASS (drawn, drives as grass: the #7643 defect) | WALLED (behind a limit,
// the car never reaches it) | partial.
//
// Usage: node tools/track/kerb-inventory.cjs [id …] [--json] [--md] [--all]
//   default prints only kerb-looking scenery elements and any non-ok ribbon run; --all prints every row.
"use strict";
const path = require("path");
const ROOT = path.resolve(__dirname, "../..");
const { buildContext } = require(path.join(ROOT, "tools/track/verify-track.cjs"));

const LOW_TOP = 0.7;     // m over the road surface: a kerb-height box (a 1.1 m safer wall with a red cap is not)
const MAX_OUT = 6.0;     // m past the road edge
const isRed = (r, g, b) => r > 0.6 && g < 0.32 && b < 0.32 && r - g > 0.45;
const isWhite = (r, g, b) => r > 0.82 && g > 0.82 && b > 0.8 && Math.max(r, g, b) - Math.min(r, g, b) < 0.1;
// A third paint colour (COTA's red / white / blue T1 and T12 run-off bands, #7774) marks painted run-off, not a kerb.
const isBlue = (r, g, b) => b > 0.4 && b - r > 0.25 && b - g > 0.15;

let T = null;
const engine = () => { T = T || buildContext(null, { quiet: true }); return T; };

/** Build `id` with every scenery api function wrapped so each emitted vertex knows its outermost api call. */
function buildAttributed(id) {
  const Tracks = engine(), ctx = Tracks._vmContext;
  const def = Tracks.LIST.find((d) => d.id === id);
  if (!def) throw new Error(`unknown circuit ${id}`);
  const ranges = [];   // { name, tris: [[x,y,z]*3 + rgb] } — each outermost api call's own triangles, read as it emits them
  const orig = ctx.TrackScenery[id];
  if (typeof orig === "function") {
    ctx.TrackScenery[id] = function (api, ...rest) {
      const out = api.out, len = () => (out && out.idx ? out.idx.length : 0);
      let depth = 0;
      const grab = (name, i0, i1) => {
        const arr = (b) => (b && b._data) || b;   // the props buffer grows in place: { length, _data, push … }
        const pos = arr(out.pos), col = arr(out.col), idx = arr(out.idx), tris = [];
        for (let t = i0; t + 2 < i1; t += 3) {
          const v = [idx[t], idx[t + 1], idx[t + 2]];
          tris.push({ p: v.map((q) => [pos[q * 3], pos[q * 3 + 1], pos[q * 3 + 2]]),
            c: [0, 1, 2].map((j) => (col[v[0] * 3 + j] + col[v[1] * 3 + j] + col[v[2] * 3 + j]) / 3) });
        }
        ranges.push({ name, tris });
      };
      const w = Object.assign({}, api);
      for (const [name, f] of Object.entries(api)) {
        if (typeof f !== "function") continue;
        w[name] = function (...a) {
          if (depth) return f.apply(this, a);
          depth++;
          const v0 = len();
          try { return f.apply(this, a); }
          finally { depth--; const v1 = len(); if (v1 > v0) grab(name, v0, v1); }
        };
      }
      return orig.call(this, w, ...rest);
    };
  }
  let track;
  try { track = Tracks.build(def); } finally { ctx.TrackScenery[id] = orig; }
  return { def, track, ranges, ctx };
}

function nodeLocator(track) {
  const { n, px, pz } = track, CELL = 20, grid = new Map();
  const key = (i, j) => i * 100003 + j;
  for (let k = 0; k < n; k++) {
    const kk = key(Math.floor(px[k] / CELL), Math.floor(pz[k] / CELL));
    if (!grid.has(kk)) grid.set(kk, []);
    grid.get(kk).push(k);
  }
  return (x, z) => {
    const i0 = Math.floor(x / CELL), j0 = Math.floor(z / CELL);
    let best = -1, bd = Infinity;
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      for (const k of grid.get(key(i0 + di, j0 + dj)) || []) {
        const dx = x - px[k], dz = z - pz[k], d = dx * dx + dz * dz;
        if (d < bd) { bd = d; best = k; }
      }
    }
    return best;
  };
}

const frac = (k, n) => +(k / n).toFixed(4);

/** Contiguous runs of node indices (cyclic, gaps ≤ `gap` nodes bridged). */
function runs(ks, n, gap) {
  const s = [...new Set(ks)].sort((a, b) => a - b);
  if (!s.length) return [];
  const out = [];
  let cur = [s[0]];
  for (let i = 1; i < s.length; i++) {
    if (s[i] - s[i - 1] <= gap + 1) cur.push(s[i]); else { out.push(cur); cur = [s[i]]; }
  }
  out.push(cur);
  if (out.length > 1 && s[0] + n - s[s.length - 1] <= gap + 1) out[0] = out.pop().concat(out[0]);
  return out;
}

// One sample of an element whose PHYSICS band is hw+lo .. hw+hi on `side`, at arc s. Physics reads the surface
// at the car's CENTRE (game.js: Tracks.onKerb(track, c.s, c.x)) and barL/barR limit that centre (Tracks.wallAt):
// a centre that cannot reach hw+lo never reads the element (blocked: a barrier stands on or before it). Otherwise
// the sample is where the centre gets closest to the band's middle, or the wall limit when that is nearer.
function sample(track, ctx, s, side, lo, hi) {
  const n = track.n, L = track.total;
  const k = Math.floor((((s % L) + L) % L) / L * n) % n, hw = track.hw[k];
  const bar = side > 0 ? (track.barR ? track.barR[k] : Infinity) : (track.barL ? track.barL[k] : Infinity);
  if (bar < hw + lo) return { kerb: 0, blocked: 1 };
  return { kerb: ctx.Tracks.onKerb(track, s, side * Math.min(hw + (lo + hi) / 2, bar)) ? 1 : 0, blocked: 0 };
}

// kerb = share of the REACHABLE samples that read as kerb; blocked = share a car centre cannot reach. A box's
// end faces overhang its span by up to half a box (bankedKerbStrip's boxes are 0.9 × its step long), so a
// fully covered element still reads 0.93-0.95 at Albert Park and Qatar: 0.9 is "ok".
function verdict(kerb, blocked) {
  if (blocked >= 0.9) return "WALLED";
  if (kerb >= 0.9) return "ok";
  if (kerb <= 0.05) return "GRASS";
  return "partial";
}

function tally(qs) {
  const reach = qs.filter((q) => !q.blocked);
  const kerb = reach.length ? reach.filter((q) => q.kerb).length / reach.length : 0, blocked = 1 - reach.length / qs.length;
  return { onKerb: +kerb.toFixed(2), blocked: +blocked.toFixed(2), verdict: verdict(kerb, blocked) };
}

function inventory(id) {
  const { def, track, ranges, ctx } = buildAttributed(id);
  const { n, hw } = track, rows = [];
  const style = def.kerbStyle || "flat";
  // 1. ribbon runs
  for (const side of [-1, 1]) {
    const m = side > 0 ? track.kerbR : track.kerbL;
    if (!m) continue;
    // One row per contiguous run of one style: a def.kerbs corner (#7915) is its own run (Tracks.kerbStyleAt).
    const byStyle = new Map();
    for (let k = 0; k < n; k++) if (m[k]) {
      const st = ctx.Tracks.kerbStyleAt ? ctx.Tracks.kerbStyleAt(track, (k + 0.5) * track.total / n, side) : style;
      if (!byStyle.has(st)) byStyle.set(st, []);
      byStyle.get(st).push(k);
    }
    for (const [st, ks] of byStyle) for (const r of runs(ks, n, 0)) {
      const t = tally(r.map((k) => sample(track, ctx, (k + 0.5) * track.total / n, side, -0.6, 1.1)));
      rows.push({ id, kind: `ribbon:${st}`, source: "TrackMesh.buildKerbs", side, s0: frac(r[0], n), s1: frac(r[r.length - 1] + 1, n),
        nodes: r.length, lat: "hw+0.05..1.1", kerbLooking: true, ...t });
    }
  }
  // 2. scenery triangles, per outermost api call
  {
    const locate = nodeLocator(track), surf = track.surface;
    const groups = new Map();   // name|side → { name, side, tris }
    for (const call of ranges) for (const tri of call.tris) {
      const [cr, cg, cb] = tri.c;
      const red = isRed(cr, cg, cb), white = !red && isWhite(cr, cg, cb), blue = !red && !white && isBlue(cr, cg, cb);
      if (!red && !white && !blue) continue;
      const x = (tri.p[0][0] + tri.p[1][0] + tri.p[2][0]) / 3, z = (tri.p[0][2] + tri.p[1][2] + tri.p[2][2]) / 3;
      const k = locate(x, z);
      if (k < 0) continue;
      const lat = (x - track.px[k]) * track.rx[k] + (z - track.pz[k]) * track.rz[k];
      const al = Math.abs(lat);
      if (al < hw[k] - 0.6 || al > hw[k] + MAX_OUT) continue;
      const top = Math.max(tri.p[0][1], tri.p[1][1], tri.p[2][1]);
      const ground = surf && surf.heightAt ? surf.heightAt(k, Math.min(al, hw[k]), lat < 0 ? -1 : 1) : track.py[k];
      const side = lat > 0 ? 1 : -1, key = `${call.name}|${side}`;
      if (!groups.has(key)) groups.set(key, { name: call.name, side, tris: [] });
      // The centroid's own arc position: the node's s plus its run along the node's tangent.
      const tl = Math.hypot(track.tx[k], track.tz[k]) || 1;
      const s = k * track.total / n + ((x - track.px[k]) * track.tx[k] + (z - track.pz[k]) * track.tz[k]) / tl;
      groups.get(key).tris.push({ k, s, lat: al - hw[k], red, blue, top: top - ground });
    }
    for (const gr of groups.values()) {
      // Runs come from the red / white triangles; blue ones only mark a run as painted run-off.
      const kerbTris = gr.tris.filter((q) => !q.blue), blueKs = new Set(gr.tris.filter((q) => q.blue).map((q) => q.k));
      for (const r of runs(kerbTris.map((q) => q.k), n, 4)) {
        const set = new Set(r), tris = kerbTris.filter((q) => set.has(q.k));
        const nBlue = r.filter((k) => blueKs.has(k)).length;
        // A box is 12 triangles; its median triangle top is the box's top. A 1.15 m hoarding's floor
        // triangles are low too, so the filter is per element, not per triangle: kerb height means 90 %
        // of its triangles top out under LOW_TOP (a broadcast van's white roof does not).
        const tops = tris.map((q) => q.top).sort((p, q) => p - q);
        const medTop = tops[Math.floor(tops.length / 2)], p90 = tops[Math.floor(tops.length * 0.9)];
        if (p90 > LOW_TOP) continue;
        // Under the ground (place() sinks a box 0.8 m: a 0.18 m pad never shows): not drawn.
        if (p90 < 0.01) continue;
        const nRed = tris.filter((q) => q.red).length, nWhite = tris.length - nRed;
        const lats = tris.map((q) => q.lat).sort((p, q) => p - q);
        const lo = lats[Math.floor(lats.length * 0.05)], hi = lats[Math.floor(lats.length * 0.95)];
        // Draped paint on the run-off (Monza T1, COTA T1/T12, the Red Bull Ring's 8 m candy bands, #7915), not a kerb.
        const runoff = nBlue > 0 || gr.name === "groundPatch" || gr.name === "drape" || gr.name === "drapeRun";
        const looking = gr.name === "bankedKerbStrip" || (nRed > 0 && nWhite > 0 && !runoff);
        // Every kerb-coloured triangle is one sample at its own arc position: the gaps between pads are
        // not sampled, and a box end weighs what its triangles weigh.
        const t = tally(tris.map((q) => sample(track, ctx, q.s, gr.side, lo, hi)));
        rows.push({ id, kind: looking ? "scenery:kerb" : runoff ? "scenery:runoff" : (nRed ? "scenery:red" : "scenery:white"), source: gr.name, side: gr.side,
          s0: frac(r[0], n), s1: frac(r[r.length - 1] + 1, n), nodes: r.length,
          lat: `hw+${lo.toFixed(2)}..${hi.toFixed(2)}`, top: +medTop.toFixed(2),
          red: nRed, white: nWhite, kerbLooking: looking, maxTop: +tops[tops.length - 1].toFixed(2),
          ...t });
      }
    }
  }
  return rows;
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log("usage: node tools/track/kerb-inventory.cjs [id …] [--json] [--md] [--all]   # kerb-looking things and how they drive");
    return;
  }
  const json = argv.includes("--json"), md = argv.includes("--md"), all = argv.includes("--all");
  const ids = argv.filter((a) => !a.startsWith("--"));
  const list = ids.length ? ids : engine().LIST.map((d) => d.id);
  const rows = [];
  for (const id of list) {
    try { rows.push(...inventory(id)); } catch (e) { rows.push({ id, error: String(e && e.message || e) }); }
  }
  const shown = all ? rows : rows.filter((r) => r.error || (r.kerbLooking && (r.kind.startsWith("scenery") || r.verdict !== "ok")));
  // A mismatch drives other than it looks: GRASS or partial. WALLED stands behind a barrier face: no car reaches it.
  const bad = rows.filter((r) => r.kerbLooking && (r.verdict === "GRASS" || r.verdict === "partial"));
  if (json) { process.stdout.write(JSON.stringify({ rows: shown, mismatches: bad.length }, null, 1) + "\n"); return; }
  if (md) {
    console.log("| circuit | kind | source | side | s0–s1 | nodes | lateral | top m | onKerb | blocked | verdict |");
    console.log("|---|---|---|---|---|---|---|---|---|---|---|");
    for (const r of shown) {
      if (r.error) { console.log(`| ${r.id} | error | ${r.error} | | | | | | | | |`); continue; }
      console.log(`| ${r.id} | ${r.kind} | ${r.source} | ${r.side} | ${r.s0}–${r.s1} | ${r.nodes} | ${r.lat} | ${r.top ?? ""} | ${r.onKerb} | ${r.blocked} | ${r.verdict} |`);
    }
    console.log("\n| circuit | kerb style | ribbon runs | ribbon nodes | not ok |");
    console.log("|---|---|---|---|---|");
    for (const id of list) {
      const rr = rows.filter((r) => r.id === id && r.kind && r.kind.startsWith("ribbon"));
      if (!rr.length) continue;
      console.log(`| ${id} | ${[...new Set(rr.map((r) => r.kind.slice(7)))].join(" + ")} | ${rr.length} | ${rr.reduce((m, r) => m + r.nodes, 0)} | ${rr.filter((r) => r.verdict !== "ok").length} |`);
    }
  } else {
    for (const r of shown) console.log(r.error ? `${r.id}  ERROR ${r.error}` :
      `${r.id.padEnd(14)} ${r.kind.padEnd(14)} ${r.source.padEnd(16)} ${String(r.side).padStart(2)} ${r.s0}-${r.s1} n=${r.nodes} ${r.lat} onKerb=${r.onKerb} blocked=${r.blocked} ${r.verdict}`);
  }
  const ribbons = rows.filter((r) => r.kind && r.kind.startsWith("ribbon"));
  console.log(`\n${list.length} circuits, ${ribbons.length} ribbon runs (${ribbons.filter((r) => r.verdict !== "ok").length} not ok), ` +
    `${rows.filter((r) => r.kind === "scenery:kerb").length} kerb-looking scenery elements, ${bad.length} mismatches` +
    (bad.length ? `: ${[...new Set(bad.map((r) => r.id))].join(", ")}` : ""));
}

module.exports = { inventory };
if (require.main === module) main();
