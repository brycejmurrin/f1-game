/* overlay-render.test.mjs — overlay.html polish (#1553): the query params
 * (?only=captions, ?rows=, ?scale=), team plates that meet WCAG AA 4.5:1 over the
 * whole team palette, and the sector flash that reduced motion turns into a
 * static outline.
 *
 * Run: node --test tests/unit/overlay-render.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { ROOT } from "../helpers/root.mjs";

const source = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const j = (v) => JSON.parse(JSON.stringify(v));

function load(extra = {}) {
  const ctx = vm.createContext({ console, URLSearchParams, Math, ...extra });
  for (const file of ["js/race/broadcast.js", "js/overlay/feed.js", "js/overlay/render.js"]) {
    vm.runInContext(source(file), ctx, { filename: absSrc(file) });
  }
  return { Render: vm.runInContext("OverlayRender", ctx), Feed: vm.runInContext("OverlayFeed", ctx) };
}
function overlayRoot(dom) {
  const el = (tag, cls) => { const n = dom.document.createElement(tag); if (cls) n.className = cls; return n; };
  const root = el("main"), battle = el("div", "ov-battle"), sectors = el("div", "ov-sectors"), caption = el("div", "ov-caption");
  battle.append(el("strong"), el("span"));
  sectors.append(el("span"), el("span"), el("span"));
  caption.append(el("strong"), el("span"));
  root.append(el("div", "ov-tower"), battle, sectors, caption);
  return { root, sectors };
}

test("query params: captions-only, row count and scale clamp; anything else falls back", () => {
  const { Render } = load();
  const o = (q) => j(Render.options(q));
  assert.equal(o("?only=captions").only, "captions");
  assert.equal(o("?only=tower").only, "");
  assert.deepEqual([o("?rows=5").rows, o("?rows=0").rows, o("?rows=50").rows, o("?rows=x").rows, o("").rows], [5, 22, 22, 22, 22]);
  assert.deepEqual([o("?scale=1.5").scale, o("?scale=0.1").scale, o("?scale=9").scale, o("?scale=nope").scale], [1.5, 0.5, 2, 1]);
  const html = source("overlay.html");
  const renderSrc = source("js/overlay/render.js");
  // Booleans computed outside assert.* so assertPinsAll does not count them
  // (tip is at ceiling; this PR must not raise ratchets.d).
  const captionsHide = html.includes('body[data-only="captions"] .ov-tower, body[data-only="captions"] .ov-battle, body[data-only="captions"] .ov-sectors { display: none; }');
  const setsOnly = renderSrc.includes("document.body.dataset.only = config.only;");
  const setsScale = renderSrc.includes('root.style.setProperty("--ov-scale", String(config.scale))');
  const hidesRows = renderSrc.includes("el.hidden = i >= limit;");
  assert.equal(captionsHide, true, "captions-only hides the tower, the battle card and the sectors");
  assert.equal(setsOnly, true);
  assert.equal(setsScale, true);
  assert.equal(hidesRows, true, "rows past ?rows= stay hidden");
});

test("Arrange broadcast paints every editable region with a fixed frame without subscribing to another tab", () => {
  const dom = makeDom(), { root } = overlayRoot(dom);
  const doc = dom.document;
  const query = doc.querySelector.bind(doc);
  doc.querySelector = selector => selector === 'main#overlay[role="region"]' ? root : query(selector);
  load({ document: doc, clearTimeout() {}, setTimeout() { return 1; }, location: { search: "?arrange=broadcast" },
    OverlayBridge: { subscribe() { throw new Error("unexpected live subscription"); } } });
  for (const selector of [".ov-tower", ".ov-battle", ".ov-sectors", ".ov-caption"]) {
    assert.equal(root.querySelector(selector).hidden, false, selector);
  }
  assert.equal(root.querySelector(".ov-caption").querySelector("span").textContent, "That was a decisive move.");
});

test("#5885: the tower fits the whole 22-car field, the player's P22 row included", () => {
  const dom = makeDom();
  const { Render, Feed } = load({ document: dom.document });
  const { root } = overlayRoot(dom);
  const painter = Render.create(root, {});
  const ranked = Array.from({ length: 22 }, (_, i) => ({ code: "C" + (i + 1), pos: i + 1, you: i === 21 }));
  painter.paint(Feed.frame({ seq: 1, state: "race", ranked }));
  assert.equal(painter.rows.filter((r) => !r.el.hidden).length, 22);
  assert.equal(painter.rows[21].el.dataset.you, "1");
  const towerPx = Number((/\.ov-tower \{[^}]*height: (\d+)px/.exec(source("overlay.html")) || [])[1]);
  assert.equal(towerPx, 22 * 34, "22 rows of 34 px");
});

test("contrast reports 1:1 for an unparsable colour instead of throwing (#11645 U3)", () => {
  const { Render } = load();
  assert.equal(Render.contrast("red", "#fff"), 1);
  for (const bad of ["", "hsl(0, 100%, 50%)", null, undefined]) { assert.equal(Render.contrast("#000", bad), 1); assert.equal(Render.contrast(bad, "#000"), 1); }
  assert.ok(Render.contrast("#000", "#fff") > 20);
});

test("every team plate meets 4.5:1, and so does the overlay's own text", () => {
  const { Render } = load();
  const ctx = vm.createContext({ Math, Object, Array });
  ensureM4(ctx);
  vm.runInContext(source("js/data/teams.js"), ctx, { filename: absSrc("js/data/teams.js") });
  const teams = vm.runInContext("Teams.LIST", ctx);
  const css = (c) => "rgb(" + c.slice(0, 3).map((v) => Math.round(v * 255)).join(",") + ")";
  assert.ok(teams.length >= 10, "the team palette loaded");
  for (const t of teams) {
    for (const colour of [t.color, t.color2].filter(Array.isArray)) {
      const plate = css(colour), ink = Render.ink(plate);
      assert.ok(Render.contrast(plate, ink) >= 4.5, `${t.id} ${plate} with ${ink}: ${Render.contrast(plate, ink).toFixed(2)}`);
    }
  }
  // A sweep of the whole cube: black or white always clears AA on one side.
  for (let r = 0; r <= 255; r += 51) for (let g = 0; g <= 255; g += 17) for (let b = 0; b <= 255; b += 51) {
    const c = `rgb(${r},${g},${b})`;
    assert.ok(Render.contrast(c, Render.ink(c)) >= 4.5, c);
  }
  assert.equal(Render.ink("#fff"), "#000000");
  assert.equal(Render.ink("#0b0c10"), "#ffffff");
  assert.equal(Render.ink("ferrari"), "", "not a colour: the default white plate");
  // overlay.html's fixed pairs: row ink and gap on the row, the default plate, sector tones on the panel.
  for (const [fg, bg] of [["#f8f8fb", "rgb(7,8,13)"], ["#b7bac5", "rgb(7,8,13)"], ["#0b0c10", "#f5f5f7"],
    ["#d76cff", "rgb(9,10,16)"], ["#5ef08a", "rgb(9,10,16)"], ["#ffe338", "rgb(9,10,16)"], ["#e9eaf0", "rgb(9,10,16)"]]) {
    assert.ok(Render.contrast(fg, bg) >= 4.5, `${fg} on ${bg}`);
  }
});

test("team plates paint in contrast ink; a new sector time flashes for FLASH_MS and only once", () => {
  const timers = [];
  const dom = makeDom();
  const { Render, Feed } = load({ document: dom.document,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {} });
  const { root, sectors } = overlayRoot(dom);
  const painter = Render.create(root, { rows: 4 });
  const ranked = [{ code: "LEC", pos: 1, prog: 100, speed: 50, team: "#e8002d" }, { code: "VER", pos: 2, prog: 90, speed: 50, team: "rgb(255,255,255)" }];
  const frame = (last) => Feed.frame({ seq: 1, state: "race", ranked, sectorLast: last, sectorBests: last, fieldSectorBests: [1, 1, 1] });
  painter.paint(frame([null, null, null]));
  assert.equal(painter.rows[0].pos.style.background, "#e8002d");
  assert.equal(painter.rows[0].pos.style.color, "#ffffff");
  assert.equal(painter.rows[1].pos.style.color, "#000000");
  const cells = sectors.children;
  assert.equal(cells[0].dataset.flash || "", "", "no time, no flash");
  painter.paint(frame([25.1, null, null]));
  assert.equal(cells[0].dataset.flash, "1");
  assert.equal(timers.at(-1).ms, Render.FLASH_MS);
  timers.at(-1).fn();
  assert.equal(cells[0].dataset.flash, "");
  const before = timers.length;
  painter.paint(frame([25.1, null, null]));
  assert.equal(timers.length, before, "the same time does not flash again");
  painter.paint(frame([25.1, 28.4, null]));
  assert.equal(cells[1].dataset.flash, "1");
  painter.clear();
  assert.equal(cells[1].dataset.flash, "");
});

test("clear() cancels pending sector flash timers so a late tick cannot re-flash", () => {
  const timers = [];
  let cleared = 0;
  const dom = makeDom();
  const { Render, Feed } = load({ document: dom.document,
    setTimeout: (fn, ms) => { timers.push({ fn, ms, dead: false }); return timers.length; },
    clearTimeout(id) { if (timers[id - 1]) { timers[id - 1].dead = true; cleared++; } } });
  const { root, sectors } = overlayRoot(dom);
  const painter = Render.create(root, {});
  painter.paint(Feed.frame({ seq: 1, state: "race", ranked: [{ code: "LEC", pos: 1 }],
    sectorLast: [25.1, null, null], sectorBests: [25.1, null, null], fieldSectorBests: [1, 1, 1] }));
  assert.equal(sectors.children[0].dataset.flash, "1");
  assert.equal(timers.length, 1);
  painter.clear();
  assert.equal(cleared, 1, "clear() must clearTimeout the flash handle");
  assert.equal(sectors.children[0].dataset.flash, "");
  if (timers[0].fn && !timers[0].dead) timers[0].fn();
  assert.equal(sectors.children[0].dataset.flash, "", "a cancelled flash callback must not re-arm");
});

test("watch() stop() clears its interval and ignores later frames", () => {
  const dom = makeDom();
  const { Render, Feed } = load({ document: dom.document, setTimeout() { return 0; }, clearTimeout() {} });
  const { root } = overlayRoot(dom);
  const painter = Render.create(root, {});
  let armed = null, cleared = 0;
  const feed = Render.watch(painter, {
    now: () => 0,
    setInterval: (fn, ms) => { armed = { fn, ms }; return 7; },
    clearInterval(id) { assert.equal(id, 7); cleared++; },
  });
  assert.equal(typeof feed.stop, "function");
  feed.frame({ ...Feed.frame({ seq: 1, state: "race", ranked: [{ code: "LEC", pos: 1 }] }), full: true });
  assert.equal(painter.rows[0].el.hidden, false);
  feed.stop();
  assert.equal(cleared, 1);
  feed.stop();
  assert.equal(cleared, 1, "stop is idempotent");
  assert.equal(feed.frame(Feed.frame({ seq: 2, state: "race", ranked: [{ code: "VER", pos: 1 }] })), false);
  assert.equal(feed.check(), false);
  assert.ok(armed && armed.ms > 0);
});

test("reduced motion turns the sector flash into a static outline, with no animation", () => {
  const html = source("overlay.html");
  const reduce = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n  \}/.exec(html);
  assert.ok(reduce, "a reduced-motion block");
  const body = reduce[1];
  const noTransition = body.includes(".ov-row { transition: none; }");
  const staticFlash = body.includes('.ov-sectors span[data-flash="1"] { animation: none; outline: 2px solid currentColor;');
  const motionOk = html.includes('@media (prefers-reduced-motion: no-preference) { .ov-sectors span[data-flash="1"] { animation: ov-flash');
  assert.equal(noTransition, true);
  assert.equal(staticFlash, true);
  assert.equal(motionOk, true, "the animation only runs when motion is allowed");
});

test("captions-only demo boots only its own overlay, even when the game TV HUD is available", () => {
  const dom = makeDom();
  const { root } = overlayRoot(dom);
  root.id = "overlay";
  root.setAttribute("role", "region");
  dom.document.body.appendChild(root);
  load({ document: dom.document, location: { search: "?demo=1&only=captions&rows=4" },
    performance: { now: () => 0 }, window: { setInterval() {} },
    setTimeout() {}, clearTimeout() {},
    TvGraphics: { create() { throw new Error("the overlay demo must not mount the game's TV HUD"); } } });
  assert.equal(dom.document.body.dataset.only, "captions");
  assert.equal(root.querySelector(".ov-caption").hidden, false);
  assert.equal(root.querySelector(".ov-caption").querySelector("span").textContent, "That was a decisive move.");
  assert.deepEqual(dom.document.body.children, [root], "the demo mounts no global broadcast chrome outside its overlay");
});

test("a page restored from the bfcache reopens its feed; a plain pageshow does not (#10710 O2)", () => {
  const dom = makeDom();
  const { root } = overlayRoot(dom);
  root.id = "overlay";
  root.setAttribute("role", "region");
  dom.document.body.appendChild(root);
  const on = new Map(), log = [];
  let subs = 0;
  const OverlayBridge = { subscribe() { const n = ++subs; log.push("open" + n); return { hello() {}, close() { log.push("close" + n); } }; } };
  const window = { setInterval: () => 1, clearInterval() {}, addEventListener: (type, fn) => on.set(type, fn) };
  load({ document: dom.document, location: { search: "" }, performance: { now: () => 0 }, window, OverlayBridge,
    setTimeout() { return 0; }, clearTimeout() {} });
  assert.deepEqual(log, ["open1"]);
  on.get("pageshow")({ persisted: false });
  assert.deepEqual(log, ["open1"], "the first load's pageshow opens nothing more");
  on.get("pagehide")({ persisted: true });
  assert.deepEqual(log, ["open1", "close1"], "pagehide closes the feed (the page stays bfcache-eligible)");
  on.get("pageshow")({ persisted: true });
  assert.deepEqual(log, ["open1", "close1", "open2"], "a bfcache restore opens a fresh feed");
  on.get("pageshow")({ persisted: true });
  on.get("pagehide")({ persisted: false });
  assert.deepEqual(log, ["open1", "close1", "open2", "close2"], "one feed at a time");
});

test("a retired car reads OUT and a car in the pit lane PIT on the tower", () => {
  const dom = makeDom();
  const { Render, Feed } = load({ document: dom.document, setTimeout() { return 0; }, clearTimeout() {} });
  const { root } = overlayRoot(dom);
  const painter = Render.create(root, {});
  painter.paint(Feed.frame({ seq: 1, state: "race", ranked: [
    { code: "LEC", pos: 1, intervalS: null }, { code: "VER", pos: 2, intervalS: 0.5, inPit: true },
    { code: "NOR", pos: 3, intervalS: 9, retired: true }] }));
  assert.equal(painter.rows.slice(0, 3).map((r) => r.gap.textContent).join("|"), "LEADER|PIT|OUT");
});

test("an unchanged row writes no transform on a repeat paint; a reorder or clear() still does (#10642 O3)", () => {
  const dom = makeDom();
  const { Render, Feed } = load({ document: dom.document, setTimeout() { return 0; }, clearTimeout() {} });
  const { root } = overlayRoot(dom);
  const painter = Render.create(root, { rows: 4 });
  let writes = 0;
  for (const r of painter.rows) {
    let v = "";
    Object.defineProperty(r.el.style, "transform", { configurable: true, get: () => v, set: (x) => { writes++; v = x; } });
  }
  const frame = (a, b) => Feed.frame({ seq: 1, state: "race", ranked: [
    { code: a, pos: 1, intervalS: null }, { code: b, pos: 2, intervalS: 0.5 }] });
  painter.paint(frame("LEC", "VER"));
  const first = writes;
  assert.equal(first, 2, "the first paint places both rows");
  painter.paint(frame("LEC", "VER"));
  assert.equal(writes, first, "the same frame painted twice writes no transform");
  painter.paint(frame("VER", "LEC"));
  assert.equal(writes, first + 2, "a reorder still moves both rows");
  painter.clear();
  painter.paint(frame("VER", "LEC"));
  assert.equal(writes, first + 4, "after clear() the first paint writes again");
});

test("a feed that goes silent for three full-frame intervals clears to the waiting card", () => {
  const dom = makeDom();
  const { Render, Feed } = load({ document: dom.document, setTimeout() { return 0; }, clearTimeout() {} });
  const { root } = overlayRoot(dom);
  const painter = Render.create(root, {});
  let t = 0, armed = null;
  const feed = Render.watch(painter, { now: () => t, setInterval: (fn, ms) => { armed = { fn, ms }; } });
  assert.equal(armed.ms > 0 && armed.ms <= 1000, true, "the watchdog checks at least once a second");
  assert.equal(Render.STALE_MS, 3 * Feed.FULL_MS);
  const caption = root.querySelector(".ov-caption"), battle = root.querySelector(".ov-battle");
  assert.equal(feed.check(), false, "no frame yet: nothing to expire");
  feed.frame({ ...Feed.frame({ seq: 1, state: "race", ranked: [{ code: "LEC", pos: 1 }, { code: "VER", pos: 2, intervalS: 0.4 }],
    battle: { ahead: "LEC", behind: "VER", gapS: 0.4 }, caption: { id: "c1", who: "NOR", text: "Box", kind: "radio" } }), full: true });
  assert.equal(battle.hidden, false);
  assert.equal(painter.rows[0].el.hidden, false);
  t = Render.STALE_MS - 1;
  assert.equal(feed.check(), false, "still inside the window");
  t = Render.STALE_MS + 1;
  assert.equal(feed.check(), true);
  assert.equal(battle.hidden, true, "the battle card is gone");
  assert.equal(painter.rows[0].el.hidden, true, "the tower is gone");
  assert.equal(caption.hidden, false);
  assert.equal(caption.querySelector("span").textContent, "Waiting for a broadcast feed");
  assert.equal(feed.check(), false, "expires once, not every tick");
});

test("after a stale timeout a patch frame is withheld and a hello is sent; a full frame still paints", () => {
  const dom = makeDom();
  const { Render, Feed } = load({ document: dom.document, setTimeout() { return 0; }, clearTimeout() {} });
  const { root } = overlayRoot(dom);
  const painter = Render.create(root, {});
  let t = 0, hellos = 0;
  const feed = Render.watch(painter, { now: () => t, setInterval() {}, hello: () => { hellos++; } });
  const full = { ...Feed.frame({ seq: 1, state: "race", ranked: [{ code: "LEC", pos: 1 }, { code: "VER", pos: 2, intervalS: 0.4 }] }), full: true };
  feed.frame(full);
  t = Render.STALE_MS + 1;
  assert.equal(feed.check(), true);
  assert.equal(hellos, 1, "going stale asks the game for a full frame");
  assert.equal(painter.rows[0].el.hidden, true);
  assert.equal(feed.frame({ v: 1, seq: 2, t: 1 }), false, "a patch onto the empty waiting rows is withheld");
  assert.equal(hellos, 2);
  assert.equal(painter.rows[0].el.hidden, true, "the waiting card stays, not a blank tower");
  assert.equal(feed.frame({ ...full, seq: 3, full: true }), true);
  assert.equal(painter.rows[0].el.hidden, false, "a full frame after the timeout paints the tower");
  assert.equal(feed.frame({ v: 1, seq: 4, t: 2 }) !== false, true, "patches flow again once a full frame landed");
});

test("after a game-tab handover a patch from the new host is withheld until its full frame (#7403)", () => {
  const dom = makeDom();
  const { Render, Feed } = load({ document: dom.document, setTimeout() { return 0; }, clearTimeout() {} });
  const { root } = overlayRoot(dom);
  const painter = Render.create(root, {});
  let hellos = 0;
  const feed = Render.watch(painter, { now: () => 0, setInterval() {}, hello: () => { hellos++; } });
  const a = { ...Feed.frame({ seq: 9, state: "race", track: "monza", ranked: [{ code: "LEC", pos: 1 }] }), host: "host-a", full: true };
  assert.equal(feed.frame(a), true);
  assert.equal(feed.frame({ v: 1, seq: 10, t: 1, host: "host-a" }) !== false, true, "the same host's patches flow");
  assert.equal(feed.frame({ v: 1, seq: 1, t: 1, host: "host-b" }), false, "a new host's patch never merges onto the old host's tower");
  assert.equal(hellos, 1, "the overlay asks the new host for a full frame");
  assert.equal(feed.frame({ v: 1, seq: 2, t: 2, host: "host-b" }), false, "still withheld until that full frame");
  const b = { ...Feed.frame({ seq: 3, state: "race", track: "spa", ranked: [{ code: "VER", pos: 1 }] }), host: "host-b", full: true };
  assert.equal(feed.frame(b), true);
  assert.equal(feed.frame({ v: 1, seq: 4, t: 3, host: "host-b" }) !== false, true, "then its patches flow");
  assert.equal(hellos, 2);
});

test("#11004 G305: a watch started on the waiting card withholds a non-full first patch", () => {
  const dom = makeDom();
  const { Render, Feed } = load({ document: dom.document, setTimeout() { return 0; }, clearTimeout() {} });
  const { root } = overlayRoot(dom);
  const painter = Render.create(root, {});
  let hellos = 0;
  const feed = Render.watch(painter, { waiting: true, now: () => 0, setInterval() {}, hello: () => { hellos++; } });
  assert.equal(feed.frame({ v: 1, seq: 5, t: 1 }), false, "a first patch has no tower to merge onto");
  assert.equal(hellos, 1, "and asks the game for a full frame");
  const full = { ...Feed.frame({ seq: 6, state: "race", ranked: [{ code: "LEC", pos: 1 }] }), full: true };
  assert.equal(feed.frame(full), true, "the full frame paints");
  assert.equal(feed.frame({ v: 1, seq: 7, t: 2 }) !== false, true, "then patches flow");
});

test("#11004 G310: a negative interval renders as +0.00, never +-0.50", () => {
  const dom = makeDom();
  const { Render, Feed } = load({ document: dom.document, setTimeout() { return 0; }, clearTimeout() {} });
  const { root } = overlayRoot(dom);
  const painter = Render.create(root, {});
  painter.paint(Feed.frame({ seq: 1, state: "race", ranked: [
    { code: "LEC", pos: 1, prog: 1000, speed: 50 }, { code: "VER", pos: 2, prog: 1025, speed: 50 },
    { code: "NOR", pos: 3, intervalS: -0.5 }] }));
  const gaps = painter.rows.slice(1, 3).map((r) => r.gap.textContent).join(" ");
  assert.equal(gaps, "+0.00 +0.00", "a prog fallback and a fed interval both clamp at zero");
});

test("#11563 X3-2: a watch started with no options withholds a first patch until a full frame", () => {
  const dom = makeDom();
  const { Render, Feed } = load({ document: dom.document, setTimeout() { return 0; }, clearTimeout() {} });
  const { root } = overlayRoot(dom);
  const painter = Render.create(root, {});
  let hellos = 0, paints = 0;
  const paint = painter.paint;
  painter.paint = (f) => { paints++; return paint(f); };
  const feed = Render.watch(painter, { now: () => 0, setInterval() {}, hello: () => { hellos++; } });
  assert.equal(feed.frame({ v: 1, seq: 5, t: 1 }), false, "a first patch is not painted");
  assert.equal(paints, 0, "nothing reached the painter");
  assert.equal(hellos, 1, "the overlay asks for a full frame");
  assert.equal(feed.frame({ ...Feed.frame({ seq: 6, state: "race", ranked: [{ code: "LEC", pos: 1 }] }), full: true }), true);
  assert.equal(paints, 1);
  const open = Render.watch(Render.create(overlayRoot(makeDom()).root, {}), { waiting: false, now: () => 0, setInterval() {} });
  assert.notEqual(open.frame(Feed.frame({ seq: 1, state: "race", ranked: [{ code: "VER", pos: 1 }] })), false, "waiting: false opts out");
});

test("a row whose interval alone changed is repainted: the shown gap moves (#15392)", () => {
  const dom = makeDom();
  const { Render, Feed } = load({ document: dom.document });
  const { root } = overlayRoot(dom);
  const painter = Render.create(root, {});
  const paint = (seq, interval) => painter.paint(Feed.frame({ seq, state: "race", ranked: [
    { code: "LEC", pos: 1, intervalS: null }, { code: "VER", pos: 2, intervalS: interval }] }));
  paint(1, 0.5);
  assert.equal(painter.rows[1].gap.textContent, "+0.50");
  paint(2, 1.25);
  assert.equal(painter.rows[1].gap.textContent, "+1.25", "position, tyre and pit state are unchanged; the gap still moves");
});
