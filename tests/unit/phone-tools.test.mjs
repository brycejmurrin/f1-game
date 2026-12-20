// phone-tools — the shared "Bryce's phone" preset, the issue-screenshot fetcher and the screenshot size matcher
// (tools/lib/bryce-phone.mjs, tools/ui/issue-shots.mjs, tools/lib/shot-match.mjs, tools/ui/phone-shot-diff.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BRYCE_WINDOWS, LEGACY_EXPORT, OWNER_EXPORT, UI_SIZE_AXIS, brycePhone, newestLiveExport, classifyShot, importSeed, mismatches, ownerStore, specFlags, storeEntries } from "../../tools/lib/bryce-phone.mjs";
import { describe, presetOptions } from "../../tools/ui/bryce-phone.mjs";
import { collect, filterRows, imageSize, imageUrls, MAX_SHOTS, shotStem } from "../../tools/ui/issue-shots.mjs";
import { contrast, crop, halve, matchElement, median, resample, summarize } from "../../tools/lib/shot-match.mjs";
import { reportLines } from "../../tools/ui/phone-shot-diff.mjs";
import { ROOT } from "../helpers/root.mjs";
import vm from "node:vm";
import { seedSaveFile } from "../helpers/seed-save-migrate.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const run = (...a) => { try { return { code: 0, out: execFileSync(process.execPath, a, { cwd: ROOT, encoding: "utf8", stdio: "pipe" }) }; } catch (e) { return { code: e.status, out: `${e.stdout}${e.stderr}` }; } };

test("the preset is his standalone window: 852x393, DPR 3, env() insets 59/0/59/20, touch, his LIVE export seeded", () => {
  const p = brycePhone();
  assert.deepEqual(p.viewport, { width: 852, height: 393 });
  assert.equal(p.deviceScaleFactor, 3);
  assert.deepEqual(p.insets, { top: 0, left: 59, bottom: 20, right: 59 });
  assert.equal(p.contextOptions.isMobile && p.contextOptions.hasTouch, true);
  assert.match(p.contextOptions.userAgent, /iPhone/);
  assert.equal(p.profile.file, OWNER_EXPORT);
  assert.equal(OWNER_EXPORT, newestLiveExport(), "his CURRENT export is the newest dated one (#6602 D5(a))");
  assert.equal(OWNER_EXPORT, "tests/data/settings-live-export-2026-12-17.json", "today the 2026-12-17 export (00:42 Pacific, the settings section of his SAVE FILE backup)");
  assert.deepEqual(p.screenOrientation, { type: "landscapeSecondary", angle: 270 }, "he holds it Dynamic Island RIGHT (#8058)");
  assert.equal(p.island, "right");
  assert.deepEqual(brycePhone({ island: "left" }).screenOrientation, { type: "landscapePrimary", angle: 90 });
  assert.equal(brycePhone({ window: "portrait" }).island, null, "portrait has no island side");
  assert.equal("apex26.uiScale" in p.localStorage, false, "his UI SIZE is unset = shipped");
  assert.equal(p.uiScale, null);
  assert.equal(p.localStorage["apex26.hudBtnScale"], "130", "his BUTTON SIZE is 130 %");
  assert.equal(p.localStorage["apex26.uiContrast"], JSON.stringify("high"), "a store.set key is JSON");
  for (const k of ["hudScale", "hudBtnOpacity"]) assert.equal("apex26." + k in p.localStorage, false, `${k} is unset on his phone (the default)`);
  assert.equal(JSON.parse(p.localStorage["apex26.hudElements"]).speed, "off");
  assert.equal(brycePhone({ uiScale: 51 }).localStorage["apex26.uiScale"], "51", "--ui-scale overrides the export, in percent");
  assert.deepEqual(brycePhone({ profile: false }).localStorage, {});
  assert.deepEqual(UI_SIZE_AXIS, [50, 70, 109]);
  const legacy = brycePhone({ profile: "legacy" });
  assert.equal(legacy.profile.file, LEGACY_EXPORT);
  assert.equal(legacy.localStorage["apex26.hudBtnScale"], "245", "the October export: BUTTON SIZE 245 % is a raw-lane string");
  assert.equal("apex26.uiScale" in legacy.localStorage, false, "the October export leaves UI SIZE unset");
  assert.throws(() => brycePhone({ profile: "october" }), /unknown profile/);
  assert.equal(brycePhone({ window: "safari" }).viewport.height, 368);
  assert.match(BRYCE_WINDOWS.safari.verified, /MEASURED.*ASSUMED/, "the Safari cell says its size is measured and its insets are not");
  const w844 = brycePhone({ window: "w844" });
  assert.deepEqual([w844.viewport, w844.insets, w844.owner], [{ width: 844, height: 390 }, { top: 0, left: 47, bottom: 21, right: 47 }, false]);
  assert.throws(() => brycePhone({ window: "ipad" }), /unknown window/);
  assert.throws(() => brycePhone({ dpr: 9 }), /dpr/);
  assert.throws(() => brycePhone({ uiScale: 5 }), /uiScale/);
});

test("iPhone 15 keeps the full logical screen and native resolution when the viewport or capture DPR changes", () => {
  for (const [window, width, height, viewportHeight] of [["portrait", 393, 852, 852], ["standalone", 852, 393, 393], ["safari", 852, 393, 368]]) {
    for (const dpr of [1, 3]) {
      const p = brycePhone({ window, dpr, profile: false });
      assert.equal(p.model, "iPhone 15");
      assert.deepEqual(p.contextOptions.screen, { width, height });
      assert.deepEqual(p.contextOptions.viewport, { width, height: viewportHeight });
      assert.deepEqual(p.nativeScreen, { width: width * 3, height: height * 3 });
      assert.equal(p.contextOptions.deviceScaleFactor, dpr);
    }
  }
});

test("ownerStore splits the export into the json and raw lanes and drops unset keys", () => {
  const exp = { format: "apex26-settings-v1", exportedAt: "t", device: { userAgent: "UA" }, settings: { a: { one: 1, two: "x", three: null }, b: { four: { k: 1 } } } };
  const o = ownerStore({ exportJson: exp, specSource: '{ k: "two", lane: "raw" }' });
  assert.deepEqual(o.store, { json: { one: 1, four: { k: 1 } }, raw: { two: "x" } });
  assert.deepEqual(storeEntries(o.store), { "apex26.one": "1", "apex26.four": '{"k":1}', "apex26.two": "x" });
  assert.equal(o.userAgent, "UA");
});

test("mismatches: [] when the page reports the preset, one line per difference otherwise", () => {
  const p = brycePhone({ profile: "legacy" });
  const got = { screen: p.contextOptions.screen, viewport: { width: 852, height: 393 }, deviceScaleFactor: 3, insets: { top: 0, left: 59, bottom: 20, right: 59 }, coarse: true, stored: { hudBtnScale: "245", uiScale: null } };
  assert.deepEqual(mismatches(brycePhone(), got), ["stored hudBtnScale = 245, seeded 130"],
    "the live profile seeds BUTTON SIZE 130 and leaves UI SIZE unset");
  assert.deepEqual(mismatches(p, got), []);
  const safari = brycePhone({ window: "safari", profile: "legacy" });
  assert.deepEqual(mismatches(safari, { ...got, insets: safari.insets, viewport: safari.viewport, screen: safari.viewport }),
    ["screen 852x368, wanted 852x393"], "a Safari toolbar reduces only the viewport");
  const bad = mismatches(p, { ...got, viewport: { width: 844, height: 390 }, insets: { top: 0, left: 0, bottom: 0, right: 0 }, stored: { hudBtnScale: "100" } });
  assert.equal(bad.length, 5, bad.join(" | "));
  assert.match(bad.join(" | "), /viewport 844x390, wanted 852x393/);
  assert.match(bad.join(" | "), /env\(safe-area-inset-left\) 0, wanted 59/);
  assert.match(bad.join(" | "), /stored hudBtnScale = 100, seeded 245/);
});

test("classifyShot: 2000x923 is the standalone window at 2.347 px per CSS px; other aspects say so", () => {
  assert.deepEqual(classifyShot(2000, 923), { window: "standalone", orientation: "landscape", pxPerCss: 2.3474, nearest: "standalone", aspectError: 0.0005 });
  assert.equal(classifyShot(2556, 1179).pxPerCss, 3);
  assert.equal(classifyShot(2556, 1104).window, "safari");
  assert.equal(classifyShot(2532, 1170).nearest, "standalone", "the 844x390 cell is not one of his windows");
  assert.deepEqual(classifyShot(1179, 2556), { window: "portrait", orientation: "portrait", pxPerCss: 3, nearest: "portrait", aspectError: 0 });
  const crop43 = classifyShot(1600, 1200);
  assert.equal(crop43.window, null);
  assert.equal(crop43.pxPerCss, null);
  assert.throws(() => classifyShot(0, 10), /positive/);
});

test("bryce-phone CLI: prints the preset, refuses an unknown flag with exit 2", () => {
  assert.match(describe(brycePhone()), /^bryce-standalone: 852x393 CSS px, DPR 3, env\(\) insets L59 T0 R59 B20, island right\n/);
  const flags = (o) => ({ flag: (k, d) => (k in o ? o[k] : d), has: (k) => k in o });
  assert.deepEqual(presetOptions(flags({ "--window": "safari", "--dpr": "1", "--ui-scale": "51", "--no-profile": true })), { window: "safari", profile: false, dpr: 1, uiScale: 51 });
  assert.throws(() => presetOptions(flags({ "--dpr": "abc" })), /--dpr needs a number/);
  const ok = run("tools/ui/bryce-phone.mjs", "--window", "safari");
  assert.equal(ok.code, 0);
  assert.match(ok.out, /bryce-safari: 852x368/);
  assert.equal(run("tools/ui/bryce-phone.mjs", "--bogus").code, 2);
  assert.equal(run("tools/ui/bryce-phone.mjs", "--window", "ipad").code, 2);
});

test("issue-shots: finds GitHub attachments and direct image links, once each, and nothing else", () => {
  const body = 'see ![shot](https://github.com/user-attachments/assets/1b2c-3d) and\n<img width="300" src="https://github.com/user-attachments/assets/zz">\nhttps://example.com/a.PNG. also https://example.com/page and ![shot](https://github.com/user-attachments/assets/1b2c-3d)';
  assert.deepEqual(imageUrls(body), ["https://github.com/user-attachments/assets/1b2c-3d", "https://github.com/user-attachments/assets/zz", "https://example.com/a.PNG"]);
  assert.deepEqual(imageUrls(null), []);
  const get = (p) => p === "issues/7" ? { json: { title: "t", body: "![a](https://github.com/user-attachments/assets/a1)", user: { login: "bryce" }, created_at: "d0" } }
    : { json: [{ id: 9, body: "https://github.com/user-attachments/assets/b2 and ![a](https://github.com/user-attachments/assets/a1)", user: { login: "bryce" }, created_at: "d1" }] };
  assert.deepEqual(collect(7, get).rows.map((r) => `${r.where}:${r.url.slice(-2)}`), ["body:a1", "comment 9:b2"]);
  assert.match(collect(7, () => ({ error: "HTTP 404" })).error, /issue #7: HTTP 404/);
  assert.equal(run("tools/ui/issue-shots.mjs").code, 2);
});

test("issue-shots runner filters: owner only, GitHub attachment hosts only, capped; names are a URL hash", () => {
  const rows = [
    { url: "https://github.com/user-attachments/assets/a1", author: "bryce" },
    { url: "https://evil.example/x.png", author: "bryce" },
    { url: "https://github.com/user-attachments/assets/b2", author: "someone" },
    { url: "https://private-user-images.githubusercontent.com/1/c3.png?jwt=x", author: "bryce" },
  ];
  const kept = filterRows(rows, { author: "bryce", attachmentsOnly: true });
  assert.deepEqual(kept.rows.map((r) => r.url), [rows[0].url, rows[3].url]);
  assert.equal(kept.skipped, 2);
  assert.equal(filterRows(rows).rows.length, 4, "no filter on a laptop run");
  const many = Array.from({ length: MAX_SHOTS + 5 }, (_, i) => ({ url: `https://github.com/user-attachments/assets/${i}`, author: "bryce" }));
  const capped = filterRows(many, { max: MAX_SHOTS });
  assert.equal(capped.rows.length, MAX_SHOTS);
  assert.equal(capped.skipped, 5);
  assert.match(shotStem(rows[0].url), /^shot-[0-9a-f]{12}$/);
  assert.equal(shotStem(rows[0].url), shotStem(rows[0].url));
  assert.notEqual(shotStem(rows[0].url), shotStem(rows[2].url));
});

test("imageSize reads PNG, JPEG and GIF headers", () => {
  const png = Buffer.alloc(24); png.writeUInt32BE(0x89504e47, 0); png.writeUInt32BE(2000, 16); png.writeUInt32BE(923, 20);
  assert.deepEqual(imageSize(png), { width: 2000, height: 923, type: "png" });
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x9b, 0x07, 0xd0, 0x03, 0, 0]);
  assert.deepEqual(imageSize(jpg), { width: 2000, height: 923, type: "jpeg" });
  const gif = Buffer.alloc(10); gif.write("GIF89a"); gif.writeUInt16LE(10, 6); gif.writeUInt16LE(20, 8);
  assert.deepEqual(imageSize(gif), { width: 10, height: 20, type: "gif" });
  assert.equal(imageSize(Buffer.from("not an image at all, just text....")), null);
});

test("imageSize steps over JPEG fill bytes and standalone markers before SOF0 (#11506 m4)", () => {
  const sof0 = [0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x9b, 0x07, 0xd0, 0x03, 0, 0];
  const app0 = [0xff, 0xe0, 0x00, 0x04, 0x00, 0x00];
  const filled = Buffer.from([0xff, 0xd8, ...app0, 0xff, 0xff, 0xff, ...sof0]);
  assert.deepEqual(imageSize(filled), { width: 2000, height: 923, type: "jpeg" });
  const standalone = Buffer.from([0xff, 0xd8, 0xff, 0x01, 0xff, 0xd0, ...app0, ...sof0]);
  assert.deepEqual(imageSize(standalone), { width: 2000, height: 923, type: "jpeg" });
});

// A plane with three textured boxes (no period: a seeded hash), and a "phone" plane that draws the same layout at `s`.
function scene(s) {
  const W = 320, H = 150, data = new Float32Array(W * H).fill(30);
  const boxes = [{ x: 30, y: 20, w: 70, h: 24 }, { x: 180, y: 60, w: 60, h: 30 }, { x: 110, y: 110, w: 90, h: 18 }];
  const tex = (i, j, k) => { let v = (i * 73856093) ^ (j * 19349663) ^ (k * 83492791); v = (v ^ (v >>> 13)) * 1274126177; return ((v >>> 8) & 255); };
  const base = { w: W, h: H, data };
  boxes.forEach((b, k) => { for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) data[(b.y + j) * W + b.x + i] = tex(i >> 2, j >> 2, k); });
  if (s === 1) return { plane: base, boxes };
  const small = resample(base, W * s, H * s), out = new Float32Array(W * H).fill(30);
  for (let j = 0; j < Math.min(H, small.h); j++) for (let i = 0; i < Math.min(W, small.w); i++) out[j * W + i] = small.data[j * small.w + i];
  return { plane: { w: W, h: H, data: out }, boxes };
}

test("shot-match: recovers the scale an element is drawn at, and refuses a flat or tiny one", () => {
  const live = scene(1);
  for (const s of [1, 0.6, 1.3]) {
    const phone = scene(s).plane, phoneHalf = halve(phone);
    const m = matchElement(live.plane, phone, live.boxes[0], { phoneHalf });
    assert.equal(m.ok, true, `scale ${s}`);
    assert.ok(Math.abs(m.scale - s) <= 0.04 * s, `scale ${s}: got ${m.scale}`);
    assert.ok(m.score > 0.6, `scale ${s}: score ${m.score}`);
    assert.ok(Math.abs(m.x - live.boxes[0].x * s) <= 3 && Math.abs(m.y - live.boxes[0].y * s) <= 3, `scale ${s}: at ${m.x},${m.y}`);
  }
  assert.deepEqual(matchElement(live.plane, live.plane, { x: 250, y: 5, w: 40, h: 12 }), { ok: false, why: "flat (no texture to match)" });
  assert.deepEqual(matchElement(live.plane, live.plane, { x: 30, y: 20, w: 6, h: 6 }), { ok: false, why: "too small to match" });
  assert.equal(contrast(crop(live.plane, 250, 5, 40, 12)), 0);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([]), null);
});

test("summarize + reportLines: the screen factor is the median; an element off it is listed as DIFFERENT", () => {
  const rect = { x: 0, y: 0, w: 100, h: 40 };
  const rows = [
    { label: "button#a", rect, match: { ok: true, scale: 0.47, score: 0.9 } },
    { label: "button#b", rect, match: { ok: true, scale: 0.48, score: 0.8 } },
    { label: "div.hud", rect, match: { ok: true, scale: 0.46, score: 0.7 } },
    { label: "button#big", rect, match: { ok: true, scale: 0.94, score: 0.85 } },
    { label: "span.weak", rect, match: { ok: true, scale: 2, score: 0.2 } },
    { label: "div.panel", rect, match: { ok: false, why: "flat (no texture to match)" } },
  ];
  const sum = summarize(rows);
  assert.equal(sum.globalScale, 0.475);
  assert.equal(sum.matched, 4);
  assert.deepEqual(sum.different.map((r) => r.label), ["button#big"]);
  assert.equal(sum.different[0].phone, "94x38");
  assert.deepEqual(sum.unmatched.map((r) => r.label), ["span.weak", "div.panel"]);
  const text = reportLines(sum, { shot: "s.png", window: "standalone", pxPerCss: 2.3474, liveUiScale: 1.09 }).join("\n");
  assert.match(text, /SCREEN: the screenshot draws this screen at 0\.475x the live render \(4 of 6 elements matched\); live UI SIZE var is 1\.09, so the phone's effective UI SIZE is about 52 %/);
  assert.match(text, /button#big: live 100x40 → phone 94x38 \(0\.94x, 1\.979x the screen factor, score 0\.85\)/);
  assert.match(text, /= phone-shot-diff: screen 0\.475x, 1 element\(s\) differ, 2 unmatched$/);
  assert.match(reportLines(summarize([rows[5]]), { shot: "s.png", window: "standalone", pxPerCss: 2 }).join("\n"), /no confident match/);
});

// #5218: three Safari-tab cells disagreed (title-fit 852x283 67/21/67, menu-screens 852x344 59/21/59, the UI
// contract 852x283 59/0/59). His phone read 852x368; tests/data/phone-windows.json is the one record and every
// emulator of his phone reads it.
test("phone windows: one record, the measured Safari tab, read by bryce-phone, title-fit and menu-screens", async () => {
  const rec = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/data/phone-windows.json"), "utf8"));
  assert.deepEqual([rec.windows.safari.width, rec.windows.safari.height, rec.dpr], [852, 368, 3], "the #5218 reading");
  for (const [name, w] of Object.entries(rec.windows)) {
    assert.ok(w.measured && w.assumed && w.source, `${name} says what was measured, what was assumed, and where from`);
    assert.deepEqual({ ...BRYCE_WINDOWS[name].insets }, w.insets, `bryce-phone ${name}`);
    assert.deepEqual([BRYCE_WINDOWS[name].width, BRYCE_WINDOWS[name].height], [w.width, w.height], `bryce-phone ${name}`);
  }
  const { GEOS } = await import("../helpers/title-fit.mjs");
  const geo = (n) => GEOS.find((g) => g.name === n);
  for (const [cell, win] of [["852x393-standalone", "standalone"], ["852x368-safari", "safari"], ["844x390", "w844"]]) {
    const g = geo(cell), w = rec.windows[win];
    assert.ok(g, `title-fit has the ${cell} cell`);
    assert.deepEqual([g.w, g.h, g.insets], [w.width, w.height, w.insets], `title-fit ${cell} = the record's ${win}`);
  }
  // menu-screens' cells are read from the table it exports, not from its source text.
  const { VIEWPORTS } = await import("../../tools/ui/menu-screens.mjs");
  for (const [cell, win] of [["ios-iphone-landscape", "standalone"], ["ios-iphone-landscape-safari", "safari"], ["ios-iphone-landscape-844", "w844"]]) {
    const v = VIEWPORTS.find((e) => e[0] === cell), w = rec.windows[win];
    assert.ok(v, `menu-screens has the ${cell} cell`);
    assert.deepEqual([v[1].viewport, v[3]], [{ width: w.width, height: w.height }, { t: w.insets.top, r: w.insets.right, b: w.insets.bottom, l: w.insets.left }], `menu-screens ${cell} = the record's ${win}`);
  }
  const shorter = brycePhone({ window: "safari-short" });
  assert.deepEqual(shorter.viewport, { width: 852, height: 283 });
  assert.deepEqual(shorter.insets, { left: 59, right: 59, top: 0, bottom: 20 });
  // Only 344 remains unsupported by either Safari reading.
  const heights = [...GEOS.filter((g) => g.w === 852).map((g) => g.h), ...VIEWPORTS.filter((e) => e[1].viewport.width === 852).map((e) => e[1].viewport.height)];
  assert.deepEqual(heights.filter((h) => h === 344), [], "no guessed Safari height");
});

test("ownerStore seeds every settings export in tests/data, the format-less appearance snapshot too (#7933 m6)", () => {
  const files = fs.readdirSync(path.join(ROOT, "tests/data")).filter((n) => /^(settings-.*export.*|phone-appearance-.*)\.json$/.test(n));
  for (const n of files) {
    const o = ownerStore({ file: "tests/data/" + n });
    assert.ok(Object.keys(storeEntries(o.store)).length > 0, n + " seeds its preferences");
  }
});

// #13907: the survey tools seed an export with importSeed before the first boot instead of boot → applySettings →
// boot. The seed must leave the keys LOAD SETTINGS leaves: run the real applySettings (with the normalizers' modules)
// in a VM per device class and compare key sets; the `info` rows are the boot's own (it migrates by them).
function applySettingsKeys(exp, mobile) {
  const disk = new Map(), full = (k) => k.startsWith("apex26.") ? k : "apex26." + k;
  const store = { get: (k, f) => disk.has(full(k)) ? JSON.parse(disk.get(full(k))) : f,
    set(k, v) { if (v === undefined) disk.delete(full(k)); else disk.set(full(k), JSON.stringify(v)); return true; },
    raw: (k) => disk.get(full(k)) ?? null, rawSet(k, v) { if (v === undefined || v === null) disk.delete(full(k)); else disk.set(full(k), String(v)); return true; },
    rawDel(k) { disk.delete(full(k)); return true; } };
  const ctx = vm.createContext({ console, JSON, Math, Object, Array, Number, Map, Set, Date, String, isFinite,
    GameStore: { store }, GameAudio: { tuneDefaults: () => ({}), layerDefaults: () => ({}) }, Log: { info() {}, warn() {}, enabled: () => false },
    Input: { keysAreDefault: () => true, padsAreDefault: () => true }, GfxQuality: { defaultId: () => "high" },
    navigator: { userAgent: mobile ? "iPhone" : "Mozilla/5.0 (X11; Linux x86_64)", maxTouchPoints: mobile ? 5 : 0 },
    localStorage: { get length() { return disk.size; }, key: (i) => Array.from(disk.keys())[i], getItem: (k) => disk.get(k) ?? null } });
  ctx.window = ctx;
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/garage/setup-tune.js", "js/garage/setup-presets.js", "js/input/controller-profiles.js",
    "js/input/pedal-travel.js", "js/ui/dock-layout.js", "js/ui/settings-export.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  seedSaveFile(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/settings-export-body.js"), "utf8"), ctx, { filename: absSrc("js/ui/settings-export-body.js") });
  const api = vm.runInContext("SettingsExport", ctx);
  const r = api.applySettings(JSON.parse(JSON.stringify(exp)), { gfx: { isMobile: mobile } });
  assert.equal(r.ok === false, false, JSON.stringify(r));
  return { keys: [...disk.keys()].sort(), spec: api.SPEC };
}

test("importSeed leaves the key set LOAD SETTINGS leaves, per device class, on every owner profile (#13907)", () => {
  const spec = fs.readFileSync(path.join(ROOT, "js/ui/settings-export.js"), "utf8");
  for (const file of new Set([OWNER_EXPORT, LEGACY_EXPORT])) for (const mobile of [true, false]) {
    const exp = JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8"));
    const { keys, spec: SPEC } = applySettingsKeys(exp, mobile);
    const info = new Set(SPEC.filter((r) => r.info).map((r) => "apex26." + r.k));
    const seed = importSeed({ file, desktop: !mobile, specSource: spec });
    assert.deepEqual(Object.keys(seed.entries).filter((k) => !info.has(k)).sort(), keys.filter((k) => !info.has(k)), `${file} ${mobile ? "phone" : "desktop"}`);
    assert.equal(seed.crossDevice, !mobile, file);
  }
});

test("specFlags reads the same perDevice / deviceBound / noImport / info rows as the live SPEC", () => {
  const exp = JSON.parse(fs.readFileSync(path.join(ROOT, OWNER_EXPORT), "utf8"));
  const { spec: SPEC } = applySettingsKeys(exp, true);
  const flags = specFlags(fs.readFileSync(path.join(ROOT, "js/ui/settings-export.js"), "utf8"));
  assert.deepEqual(Object.keys(flags).sort(), Array.from(SPEC, (r) => r.k).sort());
  for (const r of SPEC) for (const f of ["perDevice", "deviceBound", "noImport", "info"]) assert.equal(flags[r.k][f], !!r[f], `${r.k}.${f}`);
});

test("importSeed: uiScale overrides the export, and a desktop file keeps a phone's perDevice rows its own", () => {
  const s = importSeed({ uiScale: 85 });
  assert.equal(s.entries["apex26.uiScale"], "85");
  const desk = { format: "apex26-settings-v1", mode: "all", device: { desktop: true }, settings: { display: { resMode: "high", uiScale: 90 } } };
  const onPhone = importSeed({ exportJson: desk, desktop: false });
  assert.equal(onPhone.crossDevice, true);
  assert.equal(onPhone.entries["apex26.resMode"], undefined);
  assert.equal(onPhone.entries["apex26.uiScale"], "90");
  assert.equal(importSeed({ exportJson: desk, desktop: true }).entries["apex26.resMode"], '"high"');
});

test("profile-survey boots each window once, the export seeded before the first script (#13907)", async () => {
  const { bootSurveyWindow } = await import("../../tools/ui/profile-survey.mjs");
  const exp = JSON.parse(fs.readFileSync(path.join(ROOT, OWNER_EXPORT), "utf8"));
  const calls = [];
  const ctx = { addInitScript: async (fn, arg) => calls.push(["init", arg]) };
  const seed = await bootSurveyWindow(ctx, {}, "http://x/", { exportJson: exp, uiScale: 80, boot: async () => calls.push(["boot"]) });
  assert.deepEqual(calls.map((c) => c[0]), ["init", "boot"], "one init script, one boot");
  assert.equal(calls[0][1], seed.entries);
  assert.equal(seed.entries["apex26.uiScale"], "80");
  assert.deepEqual(Object.keys(seed.entries).filter((k) => k !== "apex26.uiScale").sort(),
    Object.keys(importSeed({ exportJson: exp, desktop: false }).entries).filter((k) => k !== "apex26.uiScale").sort());
});
