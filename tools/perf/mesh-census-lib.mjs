// @doc Pure aggregation for mesh-census: pass/source/distance bands + #2657 recommend.
// mesh-census-lib.mjs — parser/aggregation only (no browser). Unit tests:
// tests/unit/mesh-census.test.mjs.

/** Distance band for #2657's 150 m cut. */
export function distanceBand(metres, threshold = 150) {
  if (!Number.isFinite(metres)) return "unknown";
  return metres < threshold ? "near" : "far";
}

/**
 * Source family for #2657: ground/terrain ribbons vs quad-soup props.
 * TLX labels come from mesh userData flags; GLX labels from stack-site tags.
 */
export function classifySource(label) {
  const s = String(label || "").toLowerCase();
  if (!s || s === "unflagged" || s === "other") return "other";
  if (/\btlxlgroad\b|\broad\b|\bterrain\b|\bkerb\b|\bbarrier\b|\bribbon\b|\btrk\b|\bskirt\b/.test(s)) {
    return "ribbon";
  }
  if (/\btlxbatch\b|\bprops?\b|\binst\b|\bscenery\b|\bbatch\b|\bquad\b/.test(s)) {
    return "props";
  }
  return "other";
}

/**
 * Map a render-target key to a logical pass.
 * Shadow / env / post are never presented as the main scene (#2631 contract).
 * Unnamed TLX mirror targets are often just `rt 207x59` (no "mirror" in the name).
 */
export function classifyPass(key) {
  const k = String(key || "").toLowerCase();
  if (!k || k === "canvas") return "main";
  if (/mirror|rear|hud-mirror|pip/.test(k)) return "mirror";
  if (/shadow|depth|sunshadow|carshadow|lampshadow/.test(k)) return "shadow";
  if (/env|cube|probe|post|bloom|ssao|fxaa|sgsr|composite|godray/.test(k)) return "aux";
  const dim = k.match(/(\d+)\s*x\s*(\d+)/);
  if (dim) {
    const w = +dim[1], h = +dim[2];
    // Square power-of-two → shadow / depth atlas (not the HUD mirror).
    if (w === h && (w === 256 || w === 512 || w === 1024 || w === 2048)) return "shadow";
    // HUD mirror / PiP: wide short targets (pass-census: ~207×59, lite ~138×39).
    // Aspect ≥ 2.2 keeps bloom mips (≈16:9) out of the mirror bucket.
    if (h <= 160 && w / Math.max(1, h) >= 2.2) return "mirror";
  }
  // Named HDR / scene colour targets are the main lit pass.
  if (/output|scene|hdr|color|main/.test(k)) return "main";
  // Soft-present / main colour RTs are large and non-square.
  if (dim && (+dim[1] * +dim[2]) >= 80_000) return "main";
  return "aux";
}

/** Empty accumulator cell. */
export function emptyCell() {
  return { draws: 0, tris: 0, calls: 0, samples: 0 };
}

/**
 * rows: [{ pass, source, band, draws, tris, calls }]
 * → nested map pass → source → band → totals (sums), plus pass totals.
 */
export function aggregateRows(rows, { threshold = 150, shadow = false } = {}) {
  const by = Object.create(null);
  const passTotals = Object.create(null);
  for (const r of rows || []) {
    const pass = r.pass || classifyPass(r.passKey || r.key);
    // #2631: shadow / aux are never the main scene; shadow is kept only on request, in its own bucket.
    if (pass === "aux" || (pass === "shadow" && !shadow)) continue;
    const source = r.source || classifySource(r.group || r.label);
    const band = r.band || distanceBand(r.dist, threshold);
    by[pass] ||= Object.create(null);
    by[pass][source] ||= Object.create(null);
    by[pass][source][band] ||= emptyCell();
    const cell = by[pass][source][band];
    cell.draws += r.draws || 0;
    cell.tris += r.tris || 0;
    cell.calls += r.calls || 0;
    cell.samples += 1;
    passTotals[pass] ||= emptyCell();
    passTotals[pass].draws += r.draws || 0;
    passTotals[pass].tris += r.tris || 0;
    passTotals[pass].calls += r.calls || 0;
    passTotals[pass].samples += 1;
  }
  return { by, passTotals, threshold };
}

/** Average a cell over `frames` (per-frame means). */
export function perFrame(cell, frames) {
  const n = Math.max(1, frames | 0);
  return {
    draws: +(cell.draws / n).toFixed(2),
    tris: Math.round(cell.tris / n),
    calls: +(cell.calls / n).toFixed(2),
  };
}

/**
 * Flatten one circuit/backend aggregate into table rows for markdown / JSON.
 * frames: measured game frames used as the denominator.
 */
export function tableRows(agg, frames, passes = ["main", "mirror"]) {
  const out = [];
  for (const pass of passes) {
    const sources = agg.by[pass] || {};
    for (const source of ["ribbon", "props", "other"]) {
      const bands = sources[source] || {};
      for (const band of ["near", "far", "unknown"]) {
        const cell = bands[band];
        if (!cell || !(cell.tris || cell.calls || cell.draws)) continue;
        const pf = perFrame(cell, frames);
        out.push({ pass, source, band, ...pf, threshold: agg.threshold });
      }
    }
  }
  return out;
}

/** Markdown table from tableRows(). */
export function formatBandTable(rows, { title } = {}) {
  const lines = [];
  if (title) lines.push(`### ${title}`, "");
  lines.push(`| pass | source | band (<${rows[0]?.threshold ?? 150} m = near) | calls/frame | tris/frame |`);
  lines.push("|---|---|---|---:|---:|");
  for (const r of rows) {
    lines.push(`| ${r.pass} | ${r.source} | ${r.band} | ${r.calls} | ${r.tris} |`);
  }
  if (rows.length === 0) lines.push("| — | — | — | 0 | 0 |");
  return lines.join("\n");
}

/**
 * Recommendation for #2657 step 2 and which #2631 experiments are worth running.
 * Inputs are per-frame triangle means (already averaged).
 */
export function recommend(stats) {
  // stats: { mainRibbonNear, mainRibbonFar, mirrorRibbon, mainPropsFar, mainTris, mirrorTris,
  //          culledChunks, totalChunks, mainCalls, mirrorCalls }
  const mainFar = stats.mainRibbonFar || 0;
  const mainNear = stats.mainRibbonNear || 0;
  const mainRibbon = mainFar + mainNear;
  const mirrorRibbon = stats.mirrorRibbon || 0;
  const mainTris = stats.mainTris || 0;
  const mirrorTris = stats.mirrorTris || 0;
  const farShare = mainRibbon > 0 ? mainFar / mainRibbon : 0;
  // GLX draws carry no distance at the GL wrap: an unbanded ribbon leaves the far share unmeasured, not 0.
  const unbanded = stats.mainRibbonUnknown;
  const farUnmeasured = mainRibbon === 0 && Number.isFinite(unbanded) && unbanded > 0;
  const mirrorShare = mainTris > 0 ? mirrorTris / mainTris : 0;
  const mirrorRibbonShare = mirrorTris > 0 ? mirrorRibbon / mirrorTris : 0;
  const culled = stats.culledChunks || 0;
  const total = stats.totalChunks || 0;
  const culledShare = total > 0 ? culled / total : 0;

  const lodMirrorPays = mirrorRibbon >= 80_000 || (mirrorShare >= 0.7 && mirrorRibbonShare >= 0.8);
  const lodFarPays = farShare >= 0.35 && mainFar >= 40_000;
  const lodPays = lodMirrorPays || lodFarPays;
  const passFirst = lodMirrorPays && (!lodFarPays || mirrorRibbon >= mainFar)
    ? "mirror"
    : (lodFarPays ? "main-far" : "none");

  const chunkingWorth = culledShare < 0.55 && total >= 20; // still drawing most chunks → road chunking / merge experiments
  const mergeWorth = (stats.mainCalls || 0) >= 60;
  const experiments = [];
  if (chunkingWorth) experiments.push("road-chunking (#2631 §2) — visible-chunk share is high; shared-vertex index subsets can cut submitted road indices");
  if (mergeWorth) experiments.push("chunk-merge factor A/B (#2631 §3) — main-pass call count is high enough that mergeK changes are measurable");
  if ((stats.mainPropsFar || 0) > (mainFar || 0) * 0.5) {
    experiments.push("skip meshopt/lossy prop LOD — far props are large but #2657 notes quad-soup simplifies poorly; prefer instance/batch diet");
  }
  if (!experiments.length) {
    experiments.push("attribution/pass-identity hardening (#2631 §1) before further mesh experiments — counts are small or already culled");
  }

  return {
    lodPays,
    passFirst,
    farShare: farUnmeasured ? null : +farShare.toFixed(3),
    mirrorShare: +mirrorShare.toFixed(3),
    mirrorRibbonShare: +mirrorRibbonShare.toFixed(3),
    culledShare: +culledShare.toFixed(3),
    experiments,
    summary: lodPays
      ? `#2657 step 2 (index-only LOD) PAYS on counts: start with the ${passFirst} pass` +
        (passFirst === "mirror"
          ? ` (mirror ribbon ≈ ${mirrorRibbon} tris/frame into a tiny target).`
          : ` (main far ribbon share ${(farShare * 100).toFixed(0)}% / ${mainFar} tris).`)
      : `#2657 step 2 does NOT clearly pay on these counts (far ribbon share ${farUnmeasured ? "unmeasured on this backend" : (farShare * 100).toFixed(0) + "%"}, mirror/main ${(mirrorShare * 100).toFixed(0)}%); keep as a phone-timeline experiment only.`,
  };
}

/**
 * Per-render-target totals from the renderer.render wrap's samples:
 * [{ pass, passKey, calls, tris }] → rows sorted by tris, per-frame means.
 * Keeps each target (sun shadow vs car shadow vs mirror RT) apart so no pass is
 * folded into another (#2631 contract).
 */
export function passKeyTotals(samples, frames) {
  const n = Math.max(1, frames | 0);
  const m = new Map();
  for (const s of samples || []) {
    const key = s.passKey || "?";
    let e = m.get(key);
    if (!e) m.set(key, e = { passKey: key, pass: s.pass || classifyPass(key), renders: 0, calls: 0, tris: 0 });
    e.renders += 1;
    e.calls += s.calls || 0;
    e.tris += s.tris || 0;
  }
  return [...m.values()]
    .map((e) => ({ ...e, renders: +(e.renders / n).toFixed(2), calls: +(e.calls / n).toFixed(1), tris: Math.round(e.tris / n) }))
    .sort((a, b) => b.tris - a.tris || b.calls - a.calls);
}

/**
 * Which meshes carry the triangles: rows grouped by pass + mesh label, with a
 * distance histogram (metres from the player camera), per-frame means, the
 * `top` heaviest per pass. Feeds the #2657 "is the far ribbon terrain or
 * road?" question that the band table alone cannot answer.
 */
export const DIST_EDGES = Object.freeze([150, 300, 600]);
export function groupTotals(rows, frames, { top = 8 } = {}) {
  const n = Math.max(1, frames | 0);
  const m = new Map();
  for (const r of rows || []) {
    const key = (r.pass || "?") + "\u0000" + (r.group || "?");
    let e = m.get(key);
    if (!e) m.set(key, e = { pass: r.pass || "?", group: r.group || "?", calls: 0, tris: 0, distTris: 0, bins: [0, 0, 0, 0, 0] });
    e.calls += r.calls || 0;
    e.tris += r.tris || 0;
    const d = r.dist;
    let b = 4;   // unknown
    if (Number.isFinite(d)) { b = 0; while (b < DIST_EDGES.length && d >= DIST_EDGES[b]) b++; }
    e.bins[b] += r.tris || 0;
  }
  const byPass = {};
  for (const e of m.values()) (byPass[e.pass] ||= []).push(e);
  const out = [];
  for (const pass of Object.keys(byPass)) {
    byPass[pass].sort((a, b) => b.tris - a.tris);
    for (const e of byPass[pass].slice(0, top)) {
      out.push({ pass, group: e.group, calls: +(e.calls / n).toFixed(1), tris: Math.round(e.tris / n),
        bins: e.bins.map((t) => Math.round(t / n)) });
    }
  }
  return out;
}

/** Markdown for groupTotals(): bins are <150 / 150-300 / 300-600 / ≥600 m / unknown. */
export function formatGroups(rows) {
  const lines = ["| pass | mesh group | calls/frame | tris/frame | <150 m | 150–300 | 300–600 | ≥600 m |",
    "|---|---|---:|---:|---:|---:|---:|---:|"];
  for (const r of rows) {
    lines.push(`| ${r.pass} | ${r.group} | ${r.calls} | ${r.tris} | ${r.bins[0]} | ${r.bins[1]} | ${r.bins[2]} | ${r.bins[3]} |`);
  }
  return lines.join("\n");
}

/** Per-pass totals (main / mirror / shadow / aux) from passKeyTotals rows. */
export function passTotalsFromKeys(keyRows) {
  const out = {};
  for (const r of keyRows || []) {
    const t = out[r.pass] ||= { calls: 0, tris: 0, renders: 0 };
    t.calls = +(t.calls + r.calls).toFixed(1);
    t.tris += r.tris;
    t.renders = +(t.renders + r.renders).toFixed(2);
  }
  return out;
}

/** Parse the tool's `= mesh-census {...}` summary line from a log. */
export function parseSummaryLine(text) {
  const m = String(text).match(/^= mesh-census (.+)$/m);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}

// ── The field cell (#15630): every car draw of the main pass, split by family ──

/** Car families of the field cell, in print order. `world` is every main-pass draw no car made. */
export const CAR_FAMILIES = Object.freeze(["bodies", "decals", "wheels", "flaps", "lights", "rings", "blobs", "fx", "world"]);
/** Fewer cars than this in the main pass and the cell did not measure a field. */
export const FIELD_MIN_CARS = 15;

/** The storage pin the field cell needs. A software WebGPU adapter otherwise sheds every
 *  instanced draw (tlx.js skipBatches), which is not the phone's path. */
export const FIELD_LS = Object.freeze({ "apex26.tlxForceBatches": "1" });

/**
 * Page-side, self-contained: put the player `gapM` behind the last car on the grid and freeze, in one task, so nothing
 * has stepped and the whole field is ahead of the camera. Returns the lap fraction it used.
 */
export function stageField({ gapM = 9, camera = "chase" } = {}) {
  const A = window.__apex;
  A.go();
  A.govHold(true); A.renderScale(1);
  const last = A.fieldState().filter((c) => !c.isPlayer).reduce((a, b) => (b.gap > a.gap ? b : a));
  const frac = (last.frac - gapM / A.info().total + 1) % 1;
  A.jump(frac, 0, 0);
  if (camera && A.camera) A.camera(camera);
  A.snapCam();
  A.freeze(true);
  return frac;
}

/**
 * Page-side, self-contained: wrap the live backend's draw calls and remember which car family each geometry belongs to.
 * TLX merges draws into instanced runs after the call, over a VIEW of the same vertex buffers, so the family is keyed on
 * the position attribute the view shares. window.__carFamily(object) then answers { family, inst } for a three object.
 * The family is the calling function's name (js/ is served unbuilt); the callers are listed in `of` below.
 */
export function installCarFamilies() {
  if (window.__carFamily) return true;
  const g = window.GLX;
  if (!g || typeof g.draw !== "function") return false;
  const fam = new WeakMap(), rings = new WeakSet();
  const of = [
    [/\bdrawPlayerWheels\b/, "wheels"], [/\bdrawAero(Flaps|Edge)\b/, "flaps"],
    [/\b(drawRearLights|flushRearLights|drawMirrorLights|flushTailGlows|drawTailGlow)\b/, "lights"],
    [/\bdrawExhaustFx\b/, "fx"], [/\b(drawCockpitRig\w*|drawPitCrew)\b/, "fx"],
    [/\bdrawCarDecals\b/, "decals"], [/\bdrawMirrorCar\b/, "bodies"], [/\bdrawWorldMeshes\b/, "world"],
  ];
  const pos = (mesh) => mesh && mesh.geo && mesh.geo.attributes && mesh.geo.attributes.position;
  try {
    // The brake rings, the wheel-blur discs and the compound stripes come out of drawPlayerWheels too.
    const cols = Object.values(TyreModel.AI_CLASS).map((r) => r && r.colour).filter(Boolean);
    for (const m of [CarMesh.getBrakeRing(), CarMesh.getSpinDisc(), ...cols.map((c) => CarMesh.getCompoundRing(c))]) if (pos(m)) rings.add(pos(m));
  } catch (_) { /* a renamed getter leaves its rings under wheels */ }
  const tag = (mesh) => {
    const p = pos(mesh);
    if (!p || fam.has(p)) return;
    if (rings.has(p)) { fam.set(p, "rings"); return; }
    const lines = String(new Error().stack).split("\n").slice(3, 9);
    for (const [re, name] of of) if (lines.some((l) => re.test(l))) { fam.set(p, name); return; }
    // game.js render() draws the bodies itself: the direct caller, not merely a frame further up.
    if (/\bat render\b/.test(lines[0] || "")) fam.set(p, "bodies");
  };
  for (const k of ["draw", "drawDecal"]) {
    const orig = g[k];
    g[k] = function (mesh) { tag(mesh); return orig.apply(this, arguments); };
  }
  window.__carFamily = (o) => {
    const geo = o.geometry, p = geo && geo.attributes && geo.attributes.position;
    const inst = o.isInstancedMesh || o.instanceMatrix || (geo && geo.attributes && geo.attributes.iM0) ? o.count | 0 : 1;
    let family = (p && fam.get(p)) || "world";
    // A car's contact shadow is a quad of the backend's own: nothing to tag, so its material names it (tsl-fx.js).
    const m = o.material;
    if (family === "world" && m && typeof m.customProgramCacheKey === "function" && String(m.customProgramCacheKey()).includes("tlx-fx-blob")) family = "blobs";
    return { family, inst };
  };
  return true;
}

/** The scene pass's rows: of the targets classifyPass() calls main (bloom mips are `output` too), the one with the most
 *  triangles. rows: [{ key, tris, ... }]. */
export function mainPassRows(rows) {
  const tris = new Map();
  for (const r of rows || []) if (classifyPass(r.key) === "main") tris.set(r.key, (tris.get(r.key) || 0) + r.tris);
  const key = [...tris].sort((a, b) => b[1] - a[1])[0]?.[0];
  return (rows || []).filter((r) => r.key === key);
}

/**
 * rows: [{ render, family, calls, tris, inst }], one per object drawn in the main pass (`render` numbers the pass's
 * renders) → { renders, cars, calls, tris, families: { name: { calls, tris, inst } } }, each a [min, max] per render.
 * `cars` is the number of bodies drawn; the frame is frozen, so min and max agree unless a pass flickers.
 */
export function fieldCell(rows) {
  const byRender = new Map();
  for (const r of rows || []) {
    let e = byRender.get(r.render);
    if (!e) byRender.set(r.render, e = Object.create(null));
    const c = e[r.family] || (e[r.family] = { calls: 0, tris: 0, inst: 0 });
    c.calls += r.calls; c.tris += r.tris; c.inst += r.inst;
  }
  const all = [...byRender.values()], span = (f) => (all.length ? [Math.min(...all.map(f)), Math.max(...all.map(f))] : [0, 0]);
  const sum = (e, k) => Object.values(e).reduce((s, c) => s + c[k], 0);
  const names = [...CAR_FAMILIES, ...new Set(all.flatMap((e) => Object.keys(e)).filter((n) => !CAR_FAMILIES.includes(n)))];
  const families = {};
  for (const n of names) if (all.some((e) => e[n])) families[n] = Object.fromEntries(["calls", "tris", "inst"].map((k) => [k, span((e) => (e[n] ? e[n][k] : 0))]));
  return { renders: all.length, cars: families.bodies ? families.bodies.inst : [0, 0], calls: span((e) => sum(e, "calls")), tris: span((e) => sum(e, "tris")), families };
}

/** Why a field cell is not a measurement of the phone's instanced path; [] when it is. */
export function fieldFails(cell, { skipBatches } = {}) {
  const fails = [];
  if (!cell || !cell.renders) return ["no main-pass render was recorded"];
  if (cell.cars[0] < FIELD_MIN_CARS) fails.push(`${cell.cars[0]} cars drawn, wanted at least ${FIELD_MIN_CARS}`);
  if (skipBatches !== false) fails.push(`skipBatches is ${skipBatches}, wanted false (apex26.tlxForceBatches=1)`);
  return fails;
}

/** The field cell as a table: one row per family, then the main-pass total. */
export function formatField(cell, title) {
  const s = ([a, b]) => (a === b ? String(a) : `${a}–${b}`);
  const lines = [`### ${title}`, "| family | draws | instances | tris |", "|---|---:|---:|---:|"];
  for (const [n, c] of Object.entries(cell.families)) lines.push(`| ${n} | ${s(c.calls)} | ${s(c.inst)} | ${s(c.tris)} |`);
  lines.push(`| **main pass** | ${s(cell.calls)} | | ${s(cell.tris)} |`, `cars drawn ${s(cell.cars)} over ${cell.renders} renders`);
  return lines.join("\n");
}
