// Weather×time grid maths (tools/shot/lib/wx-grid.mjs): layout, Rec.709 luminance,
// saturation, lighting ratios, turnFrac. Pure, no browser.
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { createRequire } from "node:module";
import { cli, fixture } from "../helpers/validation-cli.mjs";
import {
  TODS, WEATHERS, CELL_COUNT, DEFAULT_EYE_H, DEFAULT_FOV, DEFAULT_SEED,
  gridGallery, gridViews, roadVisibility, weatherMatches, weatherMatchesByView, snapGridRoad, verifyRoadWetness, yawTarget, cellLayout, sheetSize, luma709, saturation01, luminanceStats,
  lightingRatios, turnFrac, sortCombosMinRebuild, cellMeanL,
} from "../../tools/shot/lib/wx-grid.mjs";

test("layout is 4 TOD × 6 weathers = 24, storm after rain", () => {
  assert.equal(TODS.length, 4);
  assert.equal(WEATHERS.length, 6);
  assert.equal(CELL_COUNT, 24);
  assert.deepEqual([...WEATHERS], ["dry", "wet", "rain", "storm", "overcast", "fog"]);
  const cells = cellLayout();
  assert.equal(cells.length, 24);
  assert.equal(cells[0].key, "dawn-dry");
  assert.equal(cells[3].key, "dawn-storm");
  assert.equal(cells[23].key, "night-fog");
  assert.equal(cells.filter((c) => c.weather === "storm").length, 4);
  assert.equal(DEFAULT_EYE_H, 4.25);
  assert.equal(DEFAULT_FOV, 60);
  assert.equal(DEFAULT_SEED, 42);
});

test("sheetSize matches 6×4 labelled tiles", () => {
  const s = sheetSize(6, 4, 360, 202, 18);
  assert.equal(s.width, 6 * 360);
  assert.equal(s.height, 4 * (202 + 18));
  assert.equal(s.cellH, 220);
  assert.throws(() => sheetSize(0, 4, 10, 10), /positive/);
});

test("luma709 and saturation01 are bounded", () => {
  assert.equal(luma709(0, 0, 0), 0);
  assert.ok(Math.abs(luma709(255, 255, 255) - 255) < 1e-9);
  // green-weighted: pure green > pure red
  assert.ok(luma709(0, 255, 0) > luma709(255, 0, 0));
  assert.equal(saturation01(0, 0, 0), 0);
  assert.equal(saturation01(128, 128, 128), 0);
  assert.equal(saturation01(255, 0, 0), 1);
  assert.ok(saturation01(200, 100, 50) > 0.5);
});

test("luminanceStats mean L / RGB / saturation over a flat buffer", () => {
  const w = 4, h = 2, ch = 3;
  const data = Buffer.alloc(w * h * ch);
  for (let i = 0; i < w * h; i++) {
    data[i * 3] = 100;
    data[i * 3 + 1] = 150;
    data[i * 3 + 2] = 50;
  }
  const s = luminanceStats(data, w, h, ch);
  assert.equal(s.pixels, 8);
  assert.deepEqual(s.meanRGB, [100, 150, 50]);
  const expectL = luma709(100, 150, 50);
  assert.ok(Math.abs(s.meanL - expectL) < 1e-9);
  assert.ok(Math.abs(s.saturation - saturation01(100, 150, 50)) < 1e-9);
  assert.throws(() => luminanceStats(data, w, h, 2), /3 or 4/);
});

test("lightingRatios: storm≈rain day and milky fog night", () => {
  const cells = {
    "day-storm": { meanL: 98 },
    "day-rain": { meanL: 100 },
    "night-fog": { meanL: 64 },
    "night-dry": { meanL: 20 },
    "night-overcast": { meanL: 40 },
  };
  const r = lightingRatios(cells);
  assert.ok(Math.abs(r.stormVsRainDay - 0.98) < 1e-9);
  assert.equal(r.fogNightVsDryNight, 3.2);
  assert.equal(r.overcastNightVsDryNight, 2);
  assert.throws(() => cellMeanL(cells, "day", "fog"), /missing meanL/);
});

test("turnFrac is 1-based into def.turns", () => {
  const turns = [0.0666, 0.1516, 0.2135];
  assert.equal(turnFrac(turns, 1), 0.0666);
  assert.equal(turnFrac(turns, 3), 0.2135);
  assert.throws(() => turnFrac(turns, 0), /1\.\.3/);
  assert.throws(() => turnFrac(turns, 4), /1\.\.3/);
  assert.throws(() => turnFrac([], 1), /no def\.turns/);
});

test("sortCombosMinRebuild groups day vs dark", () => {
  const cells = cellLayout();
  const darkFirst = sortCombosMinRebuild(cells, true);
  assert.equal(darkFirst[0].tod !== "day", true);
  assert.equal(darkFirst[darkFirst.length - 1].tod, "day");
  const dayFirst = sortCombosMinRebuild(cells, false);
  assert.equal(dayFirst[0].tod, "day");
  // storm column present in both groups
  assert.ok(darkFirst.some((c) => c.weather === "storm" && c.tod === "night"));
  assert.ok(dayFirst.some((c) => c.key === "day-storm"));
});

const tool = "tools/shot/wx-grid.mjs";
const plan = (...args) => cli(tool, [...args, "--plan"]);

test("a circuit alone plans all 24 frames at Turn 1 without a browser", () => {
  const result = plan("Monza");
  assert.equal(result.status, 0, result.stderr);
  const grid = JSON.parse(result.stdout);
  assert.equal(grid.track, "monza");
  assert.equal(grid.turn, "1");
  assert.equal(grid.cells, 24);
  assert.deepEqual(grid.weathers, WEATHERS);
  assert.deepEqual(grid.tods, TODS);
  assert.deepEqual(JSON.parse(plan("--track", "monza", "--turn", "1").stdout), grid);
  const partial = JSON.parse(plan("Paul Ricard", "--frac", "0.35").stdout);
  assert.equal(partial.track, "paul_ricard");
  assert.equal(partial.turn, null);
  assert.equal(partial.frac, "0.35");
});

test("reject ambiguous or invalid grid inputs before launching Chromium", () => {
  for (const args of [["monza", "spa"], ["monza", "--turn", "2", "--frac", "0.2"],
    ["monza", "--turn", "0"], ["monza", "--frac", "1.2"], ["monza", "--weather", "fog"], ["bogus"]]) {
    const result = plan(...args);
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr.split(":")[0], "wx-grid");
  }
});

test("offline gallery links all 24 PNGs in time and weather order", () => {
  const cells = Object.fromEntries(cellLayout().reverse().map(c => [c.key, { meanL: 12.34 }]));
  const html = gridGallery({ track: "spa", turn: 1, cells, viewport: { width: 720, height: 405 },
    backend: "three", fov: 60, eye: 4.25, seed: 42 });
  assert.deepEqual([...html.matchAll(/src="([^"]+)"/g)].map(m => m[1]), cellLayout().map(c => c.key + ".png"));
  assert.equal(html.match(/<h1>(.*?)<\/h1>/)?.[1], "Spa · Turn 1");
  const links = [...html.matchAll(/href="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(links, ["spa-wx-grid.png", "luminance.json", ...cellLayout().map(c => c.key + ".png")]);
  assert.deepEqual([...html.matchAll(/<small>L ([0-9.]+)<\/small>/g)].map(m => Number(m[1])), Array(24).fill(12.3));
  assert.doesNotMatch(html, /https?:\/\//);
});

test("refresh plans only changed conditions and includes inherited storm once", t => {
  const dir = fixture(t);
  const refresh = (...args) => plan("spa", "--out", dir, "--refresh", "dawn-dry,day-rain,day-storm", ...args);
  const rejected = result => assert.equal(result.status, 2, result.stderr);
  rejected(refresh());
  rejected(refresh("--repack"));
  rejected(plan("spa", "--refresh", "day-mist"));
  const grid = JSON.parse(plan("spa").stdout);
  const report = { ...grid, ...grid.views[0], tool: "wx-grid", backend: "webgl2" };
  fs.writeFileSync(path.join(dir, "luminance.json"), JSON.stringify(report));
  rejected(refresh("--seed", "7"));
  rejected(refresh("--angles", "15"));
  const incomplete = cli(tool, ["spa", "--out", dir, "--refresh", "day-rain"]);
  rejected(incomplete);
  assert.deepEqual(fs.readdirSync(dir), ["luminance.json"]);
  const result = refresh();
  assert.equal(result.status, 0, result.stderr);
  const update = JSON.parse(result.stdout);
  assert.deepEqual(update.refresh, ["dawn-dry", "day-rain", "day-storm"]);
  assert.equal(update.cells, 3);
  assert.equal(update.reused, 21);
  const rain = plan("spa", "--out", dir, "--refresh", "day-rain");
  assert.deepEqual(JSON.parse(rain.stdout).refresh, ["day-rain", "day-storm"]);
});

test("offline repack rejects missing, duplicate and blank frames before publishing a gallery", async t => {
  const dir = fixture(t);
  const run = () => cli(tool, ["spa", "--out", dir, "--repack"]);
  const report = { tool: "wx-grid", track: "spa", viewport: { width: 96, height: 64 }, cells: {} };
  const image = async (key, channel) => {
    const data = Buffer.alloc(96 * 64 * 3, channel);
    data.fill(0, data.length / 2);
    const file = key + ".png";
    await sharp(data, { raw: { width: 96, height: 64, channels: 3 } }).png().toFile(path.join(dir, file));
    const [tod, weather] = key.split("-");
    report.cells[key] = { tod, weather, file, meanL: channel / 2 };
  };
  for (const [i, cell] of cellLayout().entries()) await image(cell.key, 120 + i);
  fs.writeFileSync(path.join(dir, "luminance.json"), JSON.stringify(report));
  const first = path.join(dir, "dawn-dry.png"), next = path.join(dir, "dawn-wet.png");
  fs.unlinkSync(next);
  const rejected = message => {
    const result = run();
    assert.equal(result.status, 2);
    assert.equal(result.stderr.trim(), "wx-grid: " + message);
    assert.equal(fs.existsSync(path.join(dir, "index.html")), false);
    assert.equal(fs.existsSync(path.join(dir, "spa-wx-grid.zip")), false);
  };
  rejected("Missing screenshot dawn-wet.png");
  fs.copyFileSync(first, next);
  rejected("dawn-wet duplicates dawn-dry");
  await image("dawn-wet", 0);
  rejected("Missing scene in dawn-wet");
  await image("dawn-wet", 121);
  fs.copyFileSync(first, path.join(dir, "spa-wx-grid.png"));
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.ok(fs.existsSync(path.join(dir, "index.html")));
});

test("turn and angle lists form one 24-shot grid per distinct camera", () => {
  const pair = JSON.parse(plan("spa", "--turns", "1,5").stdout);
  assert.equal(pair.cells, 48);
  assert.deepEqual(pair.views.map(v => v.id), ["T1", "T5"]);
  assert.ok(pair.views[0].frac < pair.views[1].frac);
  const both = JSON.parse(plan("spa", "--turns", "1,5", "--angles", "-25,25").stdout);
  assert.equal(both.cells, 96);
  assert.deepEqual(both.views.map(v => [v.turn, v.angle]), [[1,-25], [1,25], [5,-25], [5,25]]);
  assert.equal(new Set(both.views.map(v => v.id)).size, 4);
  const fraction = JSON.parse(plan("spa", "--frac", "0.33", "--angles=0,20").stdout);
  assert.deepEqual(fraction.views.map(v => v.frac), [0.33, 0.33]);
  assert.equal(plan("spa", "--turns", "1,999").status, 2);
  assert.equal(plan("spa", "--turns", "1,2", "--frac", "0.4").status, 2);
  for (const args of [["1,1"], ["1,"], ["1", null, "0,0"], ["2", null, "-180,180"], ["2", null, "181"]])
    assert.throws(() => gridViews(...args));
});

test("yaw keeps the eye, pitch and target distance fixed on either side of the road", () => {
  const eye = [5, 4, 3], target = [5, 1, -7];
  assert.deepEqual(yawTarget(eye, target, 0), target);
  for (const angle of [-90, -15, 15, 90]) {
    const [x, y, z] = yawTarget(eye, target, angle);
    assert.equal(y, 1);
    assert.equal(Math.sign(x - 5), Math.sign(angle));
    assert.ok(Math.abs(Math.hypot(x - 5, z - 3) - 10) < 1e-10);
  }
  assert.deepEqual(eye, [5, 4, 3]);
  assert.deepEqual(target, [5, 1, -7]);
});

test("multi-view gallery pairs matching conditions and keeps every view's data separate", () => {
  const views = gridViews("1,5", null, "0,20");
  const entries = views.map(view => ({ id: view.id, report: {
    ...view, track: "spa", viewport: { width: 320, height: 180 }, backend: "webgl2",
    seed: 42, eye: 4.25, fov: 60, cells: Object.fromEntries(cellLayout().map(c => [c.key, { meanL: 20 }])),
  } }));
  const html = gridGallery(entries[0].report, entries);
  const images = [...html.matchAll(/src="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(images, cellLayout().flatMap(c => views.map(v => v.id + "/" + c.key + ".png")));
  const data = [...html.matchAll(/href="([^"]+\.json)"/g)].map(m => m[1]);
  assert.deepEqual(data, views.map(v => v.id + "/luminance.json"));
});

test("a frozen grid settles wet roads in either direction without advancing the race", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const game = await createGame({ track: "monaco", carMeshes: false });
  try {
    const a = game.apex;
    a.headless(false);
    await a.tt("monaco", "day");
    a.go();
    a.freeze(true);
    const start = game.G.raceT;
    for (const [weather, expected] of [["dry", 0], ["wet", 0.5], ["rain", 1], ["storm", 1],
      ["overcast", 0], ["rain", 1], ["fog", 0], ["wet", 0.5], ["dry", 0]]) {
      a.weather(weather);
      assert.equal(verifyRoadWetness(weather, snapGridRoad(a)), expected);
      assert.equal(a.headless(), false);
      assert.equal(game.G.raceT, start);
      assert.ok(game.G.frame.wetnessSegs.every(v => v === expected));
    }
  } finally { game.close(); }
});

test("grid rejects stale and missing road evidence and restores rendering on failure", () => {
  assert.throws(() => verifyRoadWetness("wet", 0), /Unsettled/);
  assert.throws(() => verifyRoadWetness("overcast", 0.18), /Unsettled/);
  assert.throws(() => verifyRoadWetness("dry", undefined), /Unsettled/);
  let mode = false;
  assert.throws(() => snapGridRoad({
    headless(value = mode) { return mode = value; },
    step() { throw Error("step failed"); },
  }), /step failed/);
  assert.equal(mode, false);
});

test("night road checks separate centre brightness, markings, edge contrast and clipping", () => {
  const frame = Buffer.alloc(320 * 180 * 3, 15);
  const read = () => roadVisibility(frame, 320, 180);
  assert.deepEqual(read().flags, ["dark road", "weak markings", "weak edges"]);
  frame.fill(55);
  for (let y = 0; y < 180; y++) {
    const row = y * 320;
    frame.fill(170, (row + 159) * 3, (row + 162) * 3);
    frame.fill(110, row * 3, (row + 60) * 3);
  }
  assert.deepEqual(read(), { brightness: 55, marking: 115, kerb: 55, clipped: 0, flags: [] });
  frame.fill(250);
  assert.ok(read().flags.includes("glare"));
  assert.throws(() => roadVisibility(frame, 160, 180), /packed RGB/);
});

test("weather flags use every matching view, keep times separate and exclude the threshold", () => {
  const sample = (tod, weather, a, b) => ({ tod, weather, key: tod + "-" + weather, views: [[a], [b]] });
  const wet = sample("day", "wet", 10, 30);
  const rain = sample("day", "rain", 15, 21);
  assert.deepEqual(weatherMatches([wet, rain, sample("night", "rain", 10, 30)]),
    [{ first: "day-wet", second: "day-rain", distance: 7 }]);
  assert.deepEqual(weatherMatches([wet, sample("day", "storm", 10, 46)]), []);
  assert.throws(() => weatherMatches([wet, { ...rain, views: [[5]] }]), /view count/);
});

test("parallel grids keep each track's output, turns and camera plan independent", () => {
  const result = plan("--tracks", "Spa,Monza,Suzuka", "--jobs", "3", "--turns", "1,5", "--out", "artifacts/grid");
  assert.equal(result.status, 0, result.stderr);
  const { jobs, grids } = JSON.parse(result.stdout);
  assert.equal(jobs, 3);
  assert.deepEqual(grids.map(g => g.track), ["spa", "monza", "suzuka"]);
  for (const g of grids) {
    assert.equal(g.out, path.join("artifacts", "grid", g.track));
    assert.equal(g.cells, 48);
    assert.equal(g.backend, "webgl2");
    assert.deepEqual(g.views.map(v => v.turn), [1, 5]);
  }
  assert.notEqual(grids[0].views[0].frac, grids[1].views[0].frac);
});

test("batch collisions and invalid worker counts fail before any browser starts", () => {
  for (const args of [["--tracks", "spa,SPA"], ["--tracks", "spa,monza", "--jobs", "4"],
    ["--tracks", "spa,monza", "--jobs", "0"], ["--tracks", "spa,monza", "--repack"],
    ["--tracks", "spa,monza", "--track", "spa"], ["--tracks", "spa,bogus"]]) {
    const result = plan(...args);
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout, "");
  }
});

test("a single similar turn remains visible when the two-turn average passes", () => {
  const samples = [
    { key: "day-wet", tod: "day", weather: "wet", views: [[20], [30]] },
    { key: "day-rain", tod: "day", weather: "rain", views: [[25], [48]] },
  ];
  assert.deepEqual(weatherMatches(samples), []);
  assert.deepEqual(weatherMatchesByView(samples, 2),
    [[{ first: "day-wet", second: "day-rain", distance: 5 }], []]);
  assert.throws(() => weatherMatchesByView(samples, 3), /view count/);
});

test("the Hockenheim T5 pavement shift only applies to the calibrated view", () => {
  const frame = Buffer.alloc(320 * 180 * 3, 185);
  for (let y = 138; y < 168; y++) frame.fill(20, (y * 320 + 66) * 3, (y * 320 + 110) * 3);
  const view = { track: "hockenheim", turn: 5, angle: 0, eye: 4.25, fov: 60 };
  const read = change => roadVisibility(frame, 320, 180, { ...view, ...change }).brightness;
  assert.equal(read({}), 20);
  for (const change of [{ turn: 1 }, { track: "spa" }, { angle: 30 }, { eye: 2 }, { fov: 72 }])
    assert.equal(read(change), 185);
});
