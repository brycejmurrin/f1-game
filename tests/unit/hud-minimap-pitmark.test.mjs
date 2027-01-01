/* hud-minimap-pitmark — TLX-PERF-HUNT-5 F1: the minimap's "P" marker is rendered
 * once per (radius, fill, ratio) into an offscreen canvas and blitted; the font
 * is set once per glyph, never per frame.
 *
 * Run: node --test tests/unit/hud-minimap-pitmark.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadUiScale } from "../helpers/ui-scale-load.mjs";
import { cssRules, decl } from "../helpers/css-rules.mjs";

// The minimap left js/ui/hud.js for js/ui/hud-minimap.js (#1656); the block ends at create()'s return.
const hud = fs.readFileSync(path.join(ROOT, "js/ui/hud-minimap.js"), "utf8");
const a = hud.indexOf("const _mmPitGlyph");
const b = hud.indexOf("\nreturn {", a);
assert.ok(a > 0 && b > a, "mmPitMark block present");

function makeCtx(log) {
  return new Proxy({ log }, {
    get(t, k) {
      if (k in t) return t[k];
      return (...args) => { log.push([String(k), ...args]); };
    },
    set(t, k, v) { log.push(["set:" + String(k), v]); return true; },
  });
}

function boot(ratio = 2) {
  const canvases = [];
  const sb = {
    Math, Map,
    _mmRatio: ratio,
    document: {
      createElement() {
        const log = [], cv = { width: 0, height: 0, log };
        cv.getContext = () => makeCtx(log);
        canvases.push(cv);
        return cv;
      },
    },
  };
  vm.createContext(sb);
  loadUiScale(sb);   // HudEnv (#7924)
  vm.runInContext(hud.slice(a, b) + "\nthis.mmPitMark = mmPitMark;", sb);
  return { sb, canvases };
}

test("steady-state calls blit the cached glyph: font set once, no fillText on the target", () => {
  const { sb, canvases } = boot(2);
  const tlog = [], target = makeCtx(tlog);
  for (let i = 0; i < 100; i++) sb.mmPitMark(target, 30 + i * 0.1, 40, 7, "#aeea00");
  assert.equal(canvases.length, 1, "one offscreen canvas for one (r, fill, ratio)");
  const g = canvases[0].log;
  assert.equal(g.filter((e) => e[0] === "set:font").length, 1, "font set once");
  assert.equal(g.filter((e) => e[0] === "fillText").length, 1, "glyph text drawn once");
  assert.equal(tlog.filter((e) => e[0] === "drawImage").length, 100);
  assert.equal(tlog.filter((e) => e[0] === "fillText" || e[0] === "set:font").length, 0,
    "target context never sets font or draws text");
  assert.equal(canvases[0].width, Math.ceil((2 * 7 + 2) * 2));
});

test("a new radius, fill or ratio is a new glyph; the same key is reused", () => {
  const { sb, canvases } = boot(1);
  const t = makeCtx([]);
  sb.mmPitMark(t, 1, 1, 5, "rgba(255,255,255,0.95)");
  sb.mmPitMark(t, 1, 1, 7, "#aeea00");
  sb.mmPitMark(t, 2, 2, 7, "#aeea00");
  sb.mmPitMark(t, 2, 2, 7, "#ff0000");
  assert.equal(canvases.length, 3);
});

test("falls back to the direct draw when no 2d context is available", () => {
  const { sb } = boot(1);
  sb.document.createElement = () => ({ width: 0, height: 0, getContext: () => null });
  const log = [], t = makeCtx(log);
  sb.mmPitMark(t, 5, 5, 7, "#fff");
  assert.ok(log.some((e) => e[0] === "fillText"));
});

// Run the complete module against a recording canvas. Equal sector colours
// deliberately remove colour as a source of sector identity in these cases.
function minimap(cues = false, zones = [], sameInk = false, palette = null, customize = false, ghosts = true) {
  const canvases = [], targetLog = [], dataset = { cbCues: cues ? "on" : "off" };
  function context(log) {
    let dash = [];
    return new Proxy({}, {
      get(t, k) {
        if (k in t) return t[k];
        return (...args) => {
          if (k === "setLineDash") dash = Array.from(args[0]);
          log.push([String(k), ...args, ...(k === "stroke" ? [{ dash: [...dash], ink: t.strokeStyle }] : [])]);
        };
      },
      set(t, k, v) { if (sameInk && k === "strokeStyle") v = "#fff"; t[k] = v; log.push(["set:" + String(k), v]); return true; },
    });
  }
  const target = context(targetLog), style = { getPropertyValue: () => "" };
  const el = { width: 0, height: 0, clientWidth: 140, clientHeight: 140, currentCSSZoom: 1, style, getContext: () => target };
  const player = { s: 0, lap: 1, lapTime: 12 }, ghost = { s: 500 };
  const G = {
    els: { minimap: el }, player, cars: [player], timeTrial: true,
    track: { total: 1200, def: { sectors: [1 / 3, 2 / 3] }, map: Array.from({ length: 12 }, (_, i) =>
      [0.5 + 0.4 * Math.cos(i * Math.PI / 6), 0.5 + 0.4 * Math.sin(i * Math.PI / 6)]) },
  };
  const sb = {
    window: { devicePixelRatio: 1 },
    document: {
      documentElement: { dataset, style }, body: { className: "", dataset: {}, classList: { contains: () => false } },
      createElement() {
        const log = [], cv = { width: 0, height: 0, log }, ctx = context(log);
        cv.getContext = () => ctx; canvases.push(cv); return cv;
      },
    },
    ...(palette && { CvdPalette: palette }),
    ...(ghosts && { GhostShare: { hasGuest: () => false }, Ghost: { hasGhost: () => true } }),
  };
  vm.createContext(sb);
  loadUiScale(sb);   // HudEnv (#7924)
  const maps = "js/ui/track-maps.js";
  vm.runInContext(fs.readFileSync(path.join(ROOT, maps), "utf8").replace(/^const TrackMaps/m, "var TrackMaps"), sb, { filename: absSrc(maps) });
  sb.TrackMaps = { ...sb.TrackMaps, drsZones: () => zones,
    ...(sameInk && { sectorColors: () => ["#fff", "#fff", "#fff"] }) };
  let colors;
  if (customize) {
    const editor = "js/ui/hud-layout-editor.js";
    vm.runInContext(fs.readFileSync(path.join(ROOT, editor), "utf8") + "\nthis.HudLayoutEditor = HudLayoutEditor;",
      sb, { filename: absSrc(editor) });
    colors = sb.HudLayoutEditor.createColors([], null, sb.document);
    sb.HudLayout = { colors };
  }
  vm.runInContext(hud + "\nthis.HudMinimap = HudMinimap;", sb, { filename: absSrc("js/ui/hud-minimap.js") });
  const calls = { replayGhost: 0 };
  const map = sb.HudMinimap.create(G, {
    vpW: () => 844, vpH: () => 390, teamCss: () => "#fff", replayGhost: () => { calls.replayGhost++; return { at: () => ghost }; },
    motionReduced: () => true, fitKey: () => "stable",
  });
  return { sb, map, G, ghost, dataset, canvases, targetLog, colors, calls };
}

test("colourblind cues OFF keeps the solid sector strokes and filled ghost dot", () => {
  const h = minimap(); h.map.draw();
  assert.equal(h.canvases.length, 1, "only the background is cached with cues off");
  assert.deepEqual(h.canvases[0].log.filter((e) => e[0] === "stroke").map((e) => e.at(-1).dash), [[], [], []]);
  assert.equal(h.canvases[0].log.some((e) => e[0] === "fillText"), false);
  assert.deepEqual(h.targetLog.filter((e) => e[0] === "arc").map((e) => e[3]), [3.4, 4]);
  assert.equal(h.canvases[0].log.filter((e) => e[0] === "fillRect").length, 5,
    "the cached map has a checkered start tick");
});

test("colourblind sectors have distinct dash patterns and cached S1/S2/S3 labels with equal inks", () => {
  const h = minimap(true, [], true); h.map.draw();
  const background = h.canvases[0].log;
  const strokes = background.filter((e) => e[0] === "stroke").map((e) => e.at(-1));
  assert.deepEqual(strokes.map((e) => e.dash), [[6, 3], [2, 3], [6, 2, 2, 2]]);
  assert.equal(new Set(strokes.map((e) => e.ink)).size, 1, "identity survives identical sector colours");
  assert.deepEqual(background.filter((e) => e[0] === "fillText").map((e) => e[1]), ["S1", "S2", "S3"]);
  const initialCanvases = h.canvases.length;
  h.map.draw();
  assert.equal(h.canvases.length, initialCanvases, "steady draw reuses labels and ghost glyph");
  assert.equal(h.targetLog.some((e) => e[0] === "fillText" || e[0] === "set:font"), false);
});

test("the ghost cue is a cached hollow G ring and invalid ghost positions stay absent", () => {
  const h = minimap(true); h.map.draw();
  const glyph = h.canvases.find((c) => c.log.some((e) => e[0] === "fillText" && e[1] === "G"));
  assert.ok(glyph, "ghost G glyph exists");
  assert.equal(glyph.log.filter((e) => e[0] === "stroke").length, 1);
  assert.equal(glyph.log.some((e) => e[0] === "fill"), false, "ring interior stays hollow");
  assert.deepEqual(h.targetLog.filter((e) => e[0] === "arc").map((e) => e[3]), [4], "player disc remains unchanged");
  h.targetLog.length = 0; h.ghost.s = NaN; h.map.draw();
  assert.equal(h.targetLog.filter((e) => e[0] === "drawImage").length, 1, "only background blits for an invalid ghost");
  assert.deepEqual(h.targetLog.filter((e) => e[0] === "arc").map((e) => e[3]), [4]);
});

test("toggling colourblind cues rebuilds the background without a layout or track change", () => {
  const h = minimap(); h.map.draw();
  h.dataset.cbCues = "on"; h.map.draw();
  assert.deepEqual(h.canvases[1].log.filter((e) => e[0] === "fillText").map((e) => e[1]), ["S1", "S2", "S3"]);
  h.dataset.cbCues = "off"; h.map.draw();
  assert.equal(h.canvases.at(-1).log.some((e) => e[0] === "fillText"), false, "OFF removes cached sector labels");
  assert.deepEqual(h.canvases.at(-1).log.filter((e) => e[0] === "stroke").map((e) => e.at(-1).dash), [[], [], []]);
});

test("the pit approach arc ends at the peel-off and the highlighted marker stays", () => {
  const h = minimap();
  const { G, map, targetLog } = h;
  const sIn = 1030, entryRoadM = 70, sA = sIn - entryRoadM;
  G.timeTrial = false;
  G.track.pit = { sA, sIn, sB: 200, entryRoadM };
  G.pits = { worthStopping: () => true, toEntry: (car) => sIn - car.s, cueM: 550 };

  function drawAt(s) {
    G.player.s = s;
    targetLog.length = 0;
    map.draw();
    return {
      segments: targetLog.filter(([kind]) => kind === "lineTo").length,
      marker: targetLog.find(([kind, canvas]) => kind === "drawImage" && canvas !== h.canvases[0] &&
        canvas.log.some(([op, text]) => op === "fillText" && text === "P")),
    };
  }

  const before = drawAt(sA - 200);
  assert.equal(before.segments, 2, "the approach still highlights the two steps to the peel-off");
  assert.ok(before.marker, "the highlighted P is drawn over the map");

  const after = drawAt(sA + 50);
  assert.equal(after.segments, 0, "between the peel-off and timing line the arc must stop");
  assert.deepEqual(after.marker, before.marker, "the same highlighted P remains in place");
  assert.equal(drawAt(sA).segments, 0, "the approach ends at the peel-off");
});

test("minimap color previews redraw course lines and keep car marker edits off the background cache", () => {
  const h = minimap(false, [{ a: 0.25, b: 0.5 }], false, null, true);
  h.G.track.pit = { entryRoadM: 10, sA: 100, sB: 300, sIn: 150 };
  h.G.cars.push({ s: 250 });
  const backgrounds = () => h.canvases.filter(canvas => canvas.width === 140);
  const strokes = canvas => canvas.log.filter(event => event[0] === "stroke").map(event => event.at(-1).ink);
  h.map.draw();
  const shipped = strokes(backgrounds()[0]);
  const lines = { "map-sector-2": "#12abcd", "map-zone": "#654321", "map-pit-line": "#fedcba" };
  h.colors.preview({ ...lines, "map-player": "#987654", "map-rivals": "#ab0147" });
  h.targetLog.length = 0;
  h.map.draw();
  assert.equal(backgrounds().length, 2);
  for (const color of Object.values(lines)) assert.ok(strokes(backgrounds()[1]).includes(color), color);
  for (const color of ["#987654", "#ab0147"]) {
    assert.ok(h.targetLog.some(([kind, ink]) => kind === "set:fillStyle" && ink === color), color);
  }
  h.colors.preview({ ...lines, "map-player": "#ff8844" });
  h.map.draw();
  assert.equal(backgrounds().length, 2, "car marker changes reuse the recolored background");
  h.colors.finish(false);
  h.map.draw();
  assert.equal(backgrounds().length, 3);
  assert.deepEqual(strokes(backgrounds()[2]), shipped, "Cancel restores the shipped colors");
});


test("AERO zones retain the plain OFF highlight and gain cached non-colour identity ON", () => {
  const zones = [{ a: 0.25, b: 0.5 }];
  const off = minimap(false, zones, true); off.map.draw();
  const offBg = off.canvases[0].log;
  assert.equal(offBg.filter((e) => e[0] === "stroke").length, 4, "three sectors plus original plain zone");
  assert.equal(offBg.some((e) => e[0] === "fillText"), false);
  assert.ok(offBg.filter((e) => e[0] === "stroke").every((e) => e.at(-1).dash.length === 0));
  const on = minimap(true, zones, true); on.map.draw();
  const bg = on.canvases[0].log;
  assert.deepEqual(bg.filter((e) => e[0] === "fillText").map((e) => e[1]), ["S1", "S2", "S3", "AERO"]);
  const strokes = bg.filter((e) => e[0] === "stroke");
  assert.equal(new Set(strokes.map((e) => e.at(-1).ink)).size, 1, "all strokes deliberately use identical ink");
  const zoneEnd = bg.indexOf(strokes[3]), hatchEnd = bg.indexOf(strokes[4]);
  const hatches = bg.slice(zoneEnd + 1, hatchEnd);
  assert.equal(hatches.filter((e) => e[0] === "moveTo").length, 3, "crossbars span the zone, independently of its colour");
  assert.equal(hatches.filter((e) => e[0] === "lineTo").length, 3);
  const starts = hatches.filter((e) => e[0] === "moveTo"), ends = hatches.filter((e) => e[0] === "lineTo");
  for (let i = 0; i < starts.length; i++) {
    const p = on.G.track.map[3 + i], next = on.G.track.map[4 + i];
    const dx = ends[i][1] - starts[i][1], dy = ends[i][2] - starts[i][2];
    assert.ok(Math.abs(dx * (next[0] - p[0]) + dy * (next[1] - p[1])) < 1e-10, "crossbar crosses the local zone tangent");
    assert.ok(Math.abs(Math.hypot(dx, dy) - 8) < 1e-10, "hatch spans both sides of the three-pixel zone");
  }
  const canvases = on.canvases.length, calls = bg.length;
  on.map.draw(); on.map.draw();
  assert.equal(on.canvases.length, canvases);
  assert.equal(bg.length, calls, "steady draw neither re-hatches nor sets the zone font");
  assert.equal(on.targetLog.some((e) => e[0] === "fillText" || e[0] === "set:font"), false);
});

test("wrapped AERO zones label their start and live toggles remove the cached cue", () => {
  const h = minimap(false, [{ a: 10 / 12, b: 14 / 12 }]); h.map.draw();
  h.dataset.cbCues = "on"; h.map.draw();
  const bg = h.canvases[1].log;
  const label = bg.find((e) => e[0] === "fillText" && e[1] === "AERO");
  assert.ok(label, "zone crossing the finish line retains its label");
  const start = h.G.track.map[10];
  assert.equal(label[2], Math.max(20, Math.min(120, 8 + start[0] * 124)));
  assert.equal(label[3], Math.max(8, Math.min(132, 8 + start[1] * 124)));
  const strokes = bg.filter((e) => e[0] === "stroke");
  const hatch = bg.slice(bg.indexOf(strokes[3]) + 1, bg.indexOf(strokes[4]));
  assert.equal(hatch.filter((e) => e[0] === "moveTo").length, 4, "hatches continue past the finish line");
  h.dataset.cbCues = "off"; h.map.draw();
  const restored = h.canvases.at(-1).log;
  assert.equal(restored.some((e) => e[0] === "fillText"), false);
  assert.equal(restored.filter((e) => e[0] === "stroke").length, 4, "OFF restores only the original zone stroke");
});

test("changing the colour vision palette in a race repaints sectors, zones and ghost", () => {
  const palette = vm.runInNewContext(fs.readFileSync(path.join(ROOT, "js/ui/cvd-palette.js"), "utf8") + "\nCvdPalette", {}, { filename: absSrc("js/ui/cvd-palette.js") });
  const h = minimap(false, [{ a: 0.25, b: 0.5 }], false, palette);
  h.map.draw();
  palette.set("deutan");
  h.map.draw();
  assert.equal(h.canvases.length, 2);
  assert.deepEqual(h.canvases[1].log.filter(e => e[0] === "stroke").map(e => e.at(-1).ink),
    ["sec1", "sec2", "sec3", "zone"].map(k => palette.hex(k)));
  assert.ok(h.targetLog.some(e => e[0] === "set:fillStyle" && e[1] === palette.hex("ghost")));
  h.map.draw();
  assert.equal(h.canvases.length, 2, "unchanged palette reuses the outline");
});

test("a race without the lazy ghost globals draws and never resolves the replay ghost (#11888 B1)", () => {
  const h = minimap(false, [], false, null, false, false);
  h.G.timeTrial = false;
  assert.doesNotThrow(() => h.map.draw());
  assert.equal(h.calls.replayGhost, 0, "no time trial: replayGhost is not called");
  h.G.timeTrial = true; h.targetLog.length = 0;
  assert.doesNotThrow(() => h.map.draw(), "time trial with Ghost/GhostShare undefined");
  assert.equal(h.calls.replayGhost, 0, "no ghost loaded: replayGhost is not called");
  assert.deepEqual(h.targetLog.filter((e) => e[0] === "arc").map((e) => e[3]), [4], "the player disc still draws");
});

test("a race (not a time trial) with a ghost loaded never resolves the replay ghost (#11888 B1)", () => {
  const h = minimap();
  h.G.timeTrial = false;
  h.map.draw(); h.map.draw();
  assert.equal(h.calls.replayGhost, 0, "replayGhost runs only inside the time-trial branch");
  h.G.timeTrial = true; h.map.draw();
  assert.equal(h.calls.replayGhost, 1, "a time trial with a ghost still resolves it");
});

test("a 0- or 1-point map draws nothing instead of throwing every frame (#12398 U1)", () => {
  for (const map of [[], [[0.5, 0.5]]]) {
    const h = minimap(); h.G.track.map = map;
    assert.doesNotThrow(() => h.map.draw(), map.length + "-point map");
    assert.equal(h.canvases.length, 0, "no background cached for a " + map.length + "-point map");
  }
});

// #13173 m2 (test-audit T2 row 7): every case above counts segments and inks; none read WHERE a car lands.
// The rig's map is 12 nodes on a circle (one per 100 m of a 1200 m lap, angle i·30°) in a 140 px box, so
// a car at s sits between nodes floor(s / 100) and the next (#15281) at 8 + p·(140 − 16) local px. Breaks
// that must fail here: the scale written 8 + p·(cssW + 16), an off-by-one in at()'s node index, or a dot
// that snaps to a node.
test("car markers land between the car's two map nodes, scaled into the box, in lap order", () => {
  const h = minimap();
  const { G, sb, map } = h;
  G.timeTrial = false;   // no ghost: the markers are the rivals, then the player
  const marks = [];
  sb.TrackMaps = { ...sb.TrackMaps, drawCarMarker: (g, x, y, r, ink, featured) => marks.push({ x, y, r, featured }) };
  const rivals = [50, 250, 650, 1150, 1450, -50].map((s) => ({ s }));   // 1450 is a lap on; -50 is behind the line
  G.cars.push(...rivals);
  G.player.s = 430;
  map.draw();
  const node = (i) => G.track.map[((i % 12) + 12) % 12];
  const px = (s) => {
    const i = Math.floor(s / 100), k = s / 100 - i;
    return [0, 1].map((c) => 8 + ((1 - k) * node(i)[c] + k * node(i + 1)[c]) * 124);
  };
  const near = (m, [x, y], why) => assert.ok(Math.hypot(m.x - x, m.y - y) < 1e-9, `${why}: ${m.x}, ${m.y} not ${x}, ${y}`);
  assert.equal(marks.length, rivals.length + 1, "one marker per rival, then the player");
  rivals.forEach((c, i) => {
    near(marks[i], px(c.s), `rival at s=${c.s}`);
    assert.equal(marks[i].r, 2);
  });
  const me = marks.at(-1);
  near(me, px(430), "the player's disc");
  assert.deepEqual([me.r, me.featured], [4, true]);
  for (const m of marks) assert.ok(m.x >= 8 && m.x <= 132 && m.y >= 8 && m.y <= 132, `inside the box: ${m.x}, ${m.y}`);
  // Lap order: the angle around the circle's centre grows with s.
  const ang = (m) => (Math.atan2(m.y - 70, m.x - 70) + 2 * Math.PI) % (2 * Math.PI);
  const lap = marks.slice(0, 4).map(ang);
  for (let i = 1; i < lap.length; i++) assert.ok(lap[i] > lap[i - 1], `marker ${i} is further round the lap`);
  near(marks[4], [marks[1].x, marks[1].y], "a lap on draws at the same place");
  near(marks[5], [marks[3].x, marks[3].y], "a negative s wraps to the end of the lap");
});

test("a car halfway between two map points draws halfway between them, across the line too (#15281)", () => {
  const h = minimap(), { G, sb, map } = h;
  G.timeTrial = false;
  const marks = [];
  sb.TrackMaps = { ...sb.TrackMaps, drawCarMarker: (g, x, y) => marks.push([x, y]) };
  const mid = (i, j) => [0, 1].map((c) => 8 + (G.track.map[i][c] + G.track.map[j][c]) / 2 * 124);
  const near = (m, want, why) => assert.ok(Math.hypot(m[0] - want[0], m[1] - want[1]) < 1e-9, `${why}: ${m} not ${want}`);
  G.cars.push({ s: 350 }, { s: 1150 }, { s: -50 }, { s: NaN }, { s: Infinity });
  G.player.s = 650;
  map.draw();
  assert.equal(marks.length, 4, "a non-finite s draws no dot; every other car still draws");
  near(marks[0], mid(3, 4), "mid-lap");
  near(marks[1], mid(11, 0), "last point to first");
  near(marks[2], mid(11, 0), "just behind the line");
  near(marks[3], mid(6, 7), "the player, not a rival's leftover scratch");
  G.timeTrial = true; h.ghost.s = 250; h.targetLog.length = 0;
  map.draw();
  near(h.targetLog.find((e) => e[0] === "arc").slice(1, 3), mid(2, 3), "the ghost dot");
});

test("the pit approach arc starts at the player's dot, not the map point behind it (#15281)", () => {
  const h = minimap(), { G, sb, map, targetLog } = h;
  G.timeTrial = false;
  G.track.pit = { sA: 960, sIn: 1030, sB: 200, entryRoadM: 70 };
  G.pits = { worthStopping: () => true, toEntry: (car) => 1030 - car.s, cueM: 550 };
  let dot = null;
  sb.TrackMaps = { ...sb.TrackMaps, drawCarMarker: (g, x, y) => { dot = [x, y]; } };
  G.player.s = 750;
  map.draw();
  const px = (p) => [8 + p[0] * 124, 8 + p[1] * 124], [a, b] = [px(G.track.map[7]), px(G.track.map[8])];
  assert.ok(Math.hypot(dot[0] - (a[0] + b[0]) / 2, dot[1] - (a[1] + b[1]) / 2) < 1e-9, "the dot is between nodes 7 and 8");
  const run = targetLog.filter(([kind]) => kind === "moveTo" || kind === "lineTo").map((e) => e.slice(1));
  assert.deepEqual(run.slice(0, 2), [dot, b], "from the dot straight on to node 8, never back to node 7");
});

// #13926 member 2: no empty framed box before the first blit (archive#76 hud bryce/landscape).
test("#minimap is stamped data-drawn only by a real blit, and a track change clears the stamp", () => {
  const rules = cssRules(fs.readFileSync(path.join(ROOT, "css/hud.css"), "utf8"));
  assert.equal(decl(rules, "body:not([data-hud-arrange]) #minimap:not([data-drawn])", "visibility"), "hidden",
    "hud.css gates the pre-draw box, except while ARRANGE HUD previews it (the title editor has no circuit drawn)");
  assert.equal(decl(rules, "#minimap:not([data-drawn])", "visibility"), null,
    "no ungated rule: it would hide the map in the title HUD editor preview");
  const h = minimap(), attrs = new Set(), el = h.G.els.minimap;
  el.setAttribute = (k) => attrs.add(k); el.removeAttribute = (k) => attrs.delete(k);
  const track = h.G.track;
  h.G.track = null; h.map.draw();
  assert.equal(attrs.has("data-drawn"), false, "no track: nothing drawn, no stamp");
  h.G.track = { ...track, map: [[0.5, 0.5]] }; h.map.draw();
  assert.equal(attrs.has("data-drawn"), false, "a < 2 point stub returns early: no stamp");
  h.G.track = track; h.map.draw();
  assert.equal(h.targetLog.filter((e) => e[0] === "drawImage").length > 0, true, "the outline blitted");
  assert.equal(attrs.has("data-drawn"), true, "the first real blit stamps it");
  h.map.invalidate();
  assert.equal(attrs.has("data-drawn"), false, "loadTrack's invalidate hides it until the new circuit draws");
  h.map.draw();
  assert.equal(attrs.has("data-drawn"), true);
});

// #16168 D1: the flag is a second cached bitmap under the outline.
function flagRig(cues = false) {
  const h = minimap(cues), px = (p) => [8 + p[0] * 124, 8 + p[1] * 124];
  h.G.timeTrial = false;
  h.sb.RaceControl = { LEVEL: { GREEN: 0, YELLOW: 1, VSC: 2, SC: 3, RED: 4 } };
  h.sb.getComputedStyle = () => ({ getPropertyValue: (token) => token.startsWith("--flag-") ? " " + token : "" });   // a token resolves to its own name
  const flag = { level: 0, sector: -1 }, calls = { info: 0 };
  h.G.cautionLevel = () => flag.level;
  h.G.cautionInfo = () => { calls.info++; return { ...flag }; };
  /** One tick: what was blitted, in order, and the flag layer's path nodes (null when no flag is drawn). */
  const tick = (level, sector = -1) => {
    Object.assign(flag, { level, sector });
    h.targetLog.length = 0; h.map.draw();
    const blits = h.targetLog.filter((e) => e[0] === "drawImage").map((e) => e[1]);
    const log = blits.length > 1 ? blits[0].log : null;
    return { blits, log, width: log?.find((e) => e[0] === "set:lineWidth")[1], ink: log?.find((e) => e[0] === "stroke").at(-1).ink,
      nodes: log && log.filter((e) => e[0] === "moveTo" || e[0] === "lineTo")
        .map((e) => h.G.track.map.findIndex((p) => Math.hypot(px(p)[0] - e[1], px(p)[1] - e[2]) < 1e-6)) };
  };
  return { ...h, flag, calls, tick };
}
const LAP = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0];

test("a local yellow marks only its own sector, wider than the sector line (#16168)", () => {
  const h = flagRig();
  for (const [sector, nodes] of [[0, [0, 1, 2, 3, 4]], [1, [4, 5, 6, 7, 8]], [2, [8, 9, 10, 11, 0]]]) {
    const t = h.tick(1, sector);
    assert.deepEqual(t.nodes, nodes, `S${sector + 1}`);
    assert.ok(t.width >= 6, `width carries the flag, not hue alone: ${t.width}`);
    const strokes = t.log.filter((e) => e[0] === "stroke").map((e) => e.at(-1)), core = t.log.filter((e) => e[0] === "set:lineWidth").at(-1)[1];
    assert.ok(strokes.length === 2 && strokes[0].ink !== strokes[1].ink && core >= 3 && core <= t.width - 4, `a dark core under the outline and the pit marks, a rim of flag each side: ${core}`);
    assert.equal(t.blits.length, 2, "the flag, then the outline over it");
    assert.ok(t.blits[1].log.some((e) => e[0] === "fillRect"), "the outline is the top layer: its start tick stays readable");
  }
  assert.deepEqual(h.tick(1, -1).nodes, LAP, "a yellow with no known sector is still shown");
});

test("VSC, safety car and red mark the whole outline, each in its own flag ink (#16168)", () => {
  const h = flagRig(), inks = [];
  for (const level of [2, 3, 4]) {
    const t = h.tick(level, 1);   // a hazard's sector never narrows a full-course flag
    assert.deepEqual(t.nodes, LAP, `level ${level}`);
    inks.push(t.ink);
  }
  assert.deepEqual([h.tick(1, 0).ink, ...inks], ["--flag-yellow", "--flag-amber", "--flag-sc", "--flag-red"], "the flag chip's own tokens");
  h.tick(0); h.calls.info = 0;
  h.sb.document.body.dataset.redRestart = "1";
  assert.equal(h.tick(0).ink, inks[2], "the red-flag standing restart is red on the map as on the chip");
  assert.equal(h.calls.info, 0);
});

test("green draws exactly what a build with no flags draws, and never asks for the flag object (#16168)", () => {
  for (const cues of [false, true]) {
    const h = flagRig(cues), plain = minimap(cues);
    plain.G.timeTrial = false; plain.map.draw();
    const strip = (log) => log.filter((e) => e[0] !== "drawImage");
    h.tick(3); h.tick(0);
    assert.equal(h.targetLog.filter((e) => e[0] === "drawImage").length, 1, "only the outline is blitted once the flag drops");
    assert.deepEqual(strip(h.targetLog), strip(plain.targetLog).filter((e) => !["set:width", "set:height"].includes(e[0])));
    // As text: the dash arrays come from two vm realms, which strict deepEqual tells apart.
    assert.equal(JSON.stringify(h.canvases[0].log), JSON.stringify(plain.canvases[0].log), "the outline bitmap is unchanged");
    // The sector runs themselves, as shipped before the flag layer: S1 0-4, S2 4-8, S3 8-11 and back to node 0.
    const runs = h.canvases[0].log.filter((e) => e[0] === "moveTo" || e[0] === "lineTo").slice(0, 15).map((e) =>
      h.G.track.map.findIndex((p) => Math.hypot(8 + p[0] * 124 - e[1], 8 + p[1] * 124 - e[2]) < 1e-6));
    assert.deepEqual(runs, [0, 1, 2, 3, 4, 4, 5, 6, 7, 8, 8, 9, 10, 11, 0]);
    assert.equal(h.calls.info, 0, "cautionInfo allocates: green and full-course flags do not call it");
  }
});

test("an unchanged flag rebuilds no bitmap between ticks; a new flag or a new outline does (#16168)", () => {
  const h = flagRig();
  h.tick(1, 1);
  const n = h.canvases.length;
  for (let i = 0; i < 20; i++) h.tick(1, 1);
  assert.equal(h.canvases.length, n, "steady yellow");
  h.tick(1, 2); assert.equal(h.canvases.length, n + 1, "the yellow moves sector");
  h.tick(3, 2); h.tick(3, 0); assert.equal(h.canvases.length, n + 2, "a full-course flag ignores the hazard's sector");
  h.map.invalidate(); h.tick(3, 0);
  assert.equal(h.canvases.length, n + 4, "a new circuit redraws the outline and the flag on it");
});

test("WATCH hides the map in three states: none of them draws, and leaving one draws afresh (#16369)", () => {
  const rules = cssRules(fs.readFileSync(path.join(ROOT, "css/hud.css"), "utf8"));
  const sel = "body:is(.bc-on, .watch-controls-on, [data-spectator]) #hud > :not(#bc-tower, #bc-pip),";
  assert.equal(rules.find((r) => r.selector.startsWith(sel))?.decls.get("display"), "none !important", "the sheet still hides #minimap in exactly these states");
  const h = minimap(), body = h.sb.document.body, on = new Set();
  body.classList.contains = (c) => on.has(c);
  h.map.draw();
  assert.ok(h.targetLog.length > 0, "a visible map draws");
  let reads = 0;
  Object.defineProperty(h.G.els.minimap, "clientWidth", { get: () => { reads++; return 140; } });
  for (const [name, enter, leave] of [
    ["bc-on", () => on.add("bc-on"), () => on.delete("bc-on")],
    ["watch-controls-on", () => on.add("watch-controls-on"), () => on.delete("watch-controls-on")],
    ["data-spectator", () => { body.dataset.spectator = "watch"; }, () => { delete body.dataset.spectator; }],
  ]) {
    h.targetLog.length = 0; reads = 0;
    enter(); h.map.draw(); h.map.draw();
    assert.equal(h.targetLog.length, 0, `${name}: no canvas calls`);
    leave(); h.map.draw();
    assert.ok(h.targetLog.some((e) => e[0] === "drawImage"), `${name}: the first tick after it draws`);
    assert.ok(reads > 0, `${name}: …from a fresh measurement`);
  }
});
