/* ghost-share.test.mjs — portable APXG1 ghost envelopes and session-only rivals.
 *
 * Run: node --test tests/unit/ghost-share.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { gameSource } from "../helpers/game-source.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import { i18nStub } from "../helpers/i18n-stub.mjs";
import { cssRules, decl } from "../helpers/css-rules.mjs";
import { absSrc } from "../helpers/abs-src.mjs";   // title-flow.js is not a game.js carve-out
import { seedHash32 } from "../helpers/seed-hash32.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";

const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/fixtures/ghost-monza-short.json"), "utf8"));

function minSampleSpan() {
  const src = fs.readFileSync(path.join(ROOT, "js/car/ghost.js"), "utf8");
  const m = src.match(/const MIN_SAMPLE_SPAN = ([0-9.]+);/);
  if (!m) throw new Error("Ghost.MIN_SAMPLE_SPAN");
  return Number(m[1]);
}

// Ghost's REAL sampler (#12459 H2), compiled with the harness's MIN_SAMPLE_SPAN so
// the #7923 case can still prove GhostShare.timeAt reads Ghost's gate.
const ghostSource = fs.readFileSync(path.join(ROOT, "js/car/ghost.js"), "utf8");
function ghostSampler(minSpan) {
  const body = ["function findFloorIndex(", "function sampleAt(", "function sampleTimeAt("]
    .map((decl) => fnSource(ghostSource, decl)).join("\n");
  return vm.runInNewContext("const MIN_SAMPLE_SPAN = " + JSON.stringify(minSpan) + ";\n" + body +
    "\n({ sampleAt, sampleTimeAt })", {}, { filename: absSrc("js/car/ghost.js") });
}

const titleSource = fs.readFileSync(path.join(ROOT, "js/ui/title-flow.js"), "utf8");
const deepLinkSource = fs.readFileSync(path.join(ROOT, "js/ui/deep-link.js"), "utf8");
const sessionEntrySource = fs.readFileSync(path.join(ROOT, "js/race/session-entry.js"), "utf8");
// GameModes (#9562): the title doors' flow/session writer, eager beside SessionEntry.
const ensureGameModes = (ctx) => { if (vm.runInContext("typeof GameModes", ctx) === "undefined") vm.runInContext(sessionEntrySource, ctx, { filename: absSrc("js/race/session-entry.js") }); };
function titleConsume(ctx) {
  ctx.UiExperience = { leavePracticePick() {} };
  ctx.titleTransition = 0;   // standalone consumption has no queued title navigation
  // consumeGhostHash stages through the real DeepLink.stageChallenge (#6884 A3).
  if (vm.runInContext("typeof DeepLink", ctx) === "undefined") vm.runInContext(deepLinkSource, ctx, { filename: absSrc("js/ui/deep-link.js") });
  ensureGameModes(ctx);
  return vm.runInContext(fnSource(titleSource, "function titleIsLive(") + "\n(" +
    fnSource(titleSource, "async function consumeGhostHash()") + ")", ctx);
}

function harness(opts = {}) {
  const tracks = opts.tracks || ["monza", "spa"];
  const writes = [];
  const notices = [];
  const location = {
    origin: "https://example.test",
    pathname: "/f1-game/",
    href: opts.href || "https://example.test/f1-game/",
    hash: opts.hash || "",
  };
  const history = {
    state: { keep: true },
    replaceState(state, _title, href) {
      writes.push({ state, href });
      location.href = href;
      location.hash = new URL(href).hash;
    },
  };
  const sandbox = {
    module: { exports: {} },
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Blob,
    Response,
    CompressionStream: opts.plain ? undefined : CompressionStream,
    DecompressionStream: opts.plain ? undefined : DecompressionStream,
    btoa,
    atob,
    URL,
    location,
    history,
    Tracks: { LIST: tracks.map((id) => ({ id, lengthKm: opts.lengths && opts.lengths[id] })) },
    Ghost: opts.Ghost || { track: () => opts.currentTrack || "monza", ...ghostSampler(opts.minSpan ?? minSampleSpan()) },
  };
  Object.defineProperty(sandbox, "localStorage", {
    get() { throw new Error("guest sharing must not touch localStorage"); },
  });
  const ctx = vm.createContext(sandbox);
  seedHash32(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/share-code.js"), "utf8"), ctx, {
    filename: absSrc("js/ui/share-code.js"),
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/car/ghost-share.js"), "utf8"), ctx, {
    filename: absSrc("js/car/ghost-share.js"),
  });
  // contextNotice moved to the lazy card module (#13569); GhostShare delegates once it is resident.
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/ghost-challenge-card.js"), "utf8") + ";globalThis.GhostChallengeCard = GhostChallengeCard;", ctx, {
    filename: absSrc("js/ui/ghost-challenge-card.js"),
  });
  const GhostShare = sandbox.module.exports || vm.runInContext("GhostShare", ctx);
  return { GhostShare, location, history, writes, notices, notify: (message) => notices.push(message) };
}

test("APXG1 encode/decode round-trip preserves lap time and samples", async () => {
  const { GhostShare } = harness();
  const encoded = await GhostShare.encode(fixture, { track: "monza", context: "standard", day: "2026-09-18" });
  assert.equal(encoded.ok, true);
  assert.match(encoded.code, /^APXG1\.[zp]\.[A-Za-z0-9_-]+$/);
  assert.equal(encoded.url, "https://example.test/f1-game/#ghost=" + encoded.code);

  const decoded = await GhostShare.decode(encoded.code);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.track, "monza");
  assert.equal(decoded.context, "standard");
  assert.equal(decoded.day, "2026-09-18");
  assert.equal(decoded.ghost.time, fixture.time);
  assert.equal(decoded.ghost.t.length, fixture.t.length);
  assert.equal(decoded.ghost.s.length, fixture.s.length);
  assert.equal(decoded.ghost.x.length, fixture.x.length);
});

test("a link restages a snow lap's conditions, and drops an unknown weather (#15113)", async () => {
  const { GhostShare } = harness();
  const snow = await GhostShare.decode((await GhostShare.encode(fixture, { track: "monza", cond: { weather: "snow", tod: "night" } })).code);
  assert.equal(snow.ok, true);
  assert.equal(snow.cond.weather, "snow");
  assert.equal(snow.cond.tod, "night");
  const sleet = await GhostShare.decode((await GhostShare.encode(fixture, { track: "monza", cond: { weather: "sleet", tod: "night" } })).code);
  assert.equal(sleet.ok, true);
  assert.equal(sleet.cond, null);
});

test("plain APXG1 fallback round-trips when stream compression is unavailable", async () => {
  const { GhostShare } = harness({ plain: true });
  const encoded = await GhostShare.encode(fixture, { track: "monza" });
  assert.equal(encoded.ok, true);
  assert.match(encoded.code, /^APXG1\.p\./);
  assert.equal((await GhostShare.decode(encoded.code)).ok, true);
});

test("corrupt APXG1 payload is refused without throwing", async () => {
  const { GhostShare } = harness();
  assert.deepEqual(
    JSON.parse(JSON.stringify(await GhostShare.decode("APXG1.z.not-valid"))),
    { ok: false, reason: "corrupt" },
  );
});

test("a ghost for an unknown circuit is refused", async () => {
  const { GhostShare } = harness({ plain: true });
  const encoded = await GhostShare.encode(fixture, { track: "imaginary-ring" });
  assert.equal(encoded.ok, true, "encoding is portable and does not depend on the sender's current track roster");
  assert.deepEqual(
    JSON.parse(JSON.stringify(await GhostShare.decode(encoded.code))),
    { ok: false, reason: "unknown-track" },
  );
});

// The last sample lands ON the lap time, as a recorded ghost's does (within
// one sample, js/car/ghost.js): GhostShare binds the claimed time to it.
const trace = (n, time, distance = (n - 1) * 3.7) => ({
  time,
  t: Array.from({ length: n }, (_, i) => i * time / (n - 1)),
  s: Array.from({ length: n }, (_, i) => i * distance / (n - 1)),
  x: Array.from({ length: n }, (_, i) => (i % 101) / 100),
});

test("a long lap still shares: the LINK's copy is thinned to fit, the file keeps every sample", async () => {
  // Bug hunt 2026-09-22: a Spa-length lap overflowed the 14 KiB fragment, and
  // the download it offered instead could be imported nowhere.
  const { GhostShare } = harness({ plain: true });
  const long = trace(3500, 130);
  const encoded = await GhostShare.encode(long, { track: "monza" });
  assert.equal(encoded.ok, true, "a 130 s lap gets a link");
  assert.ok(encoded.thinned > 0, "…by thinning the link's copy");
  assert.ok(encoded.code.length - 8 <= 14 * 1024);
  assert.equal(JSON.parse(encoded.file.text).t.length, 3500, "the download is the full trace");
  const back = await GhostShare.decode(encoded.url);
  assert.equal(back.ok, true);
  assert.ok(back.ghost.t.length < 3500 && back.ghost.t.length >= 8);
  assert.equal(back.ghost.t[back.ghost.t.length - 1], long.t[3499], "the thinned trace keeps its last sample");
});

test("fragment sharing softly refuses what no thinning fits, while retaining a file export", async () => {
  const { GhostShare } = harness({ plain: true });
  // The most a recorded lap holds (600 s at 20 Hz) with full-precision samples:
  // even a 1/16 thinning is past the 14 KiB fragment. (80000 samples used here
  // is not a lap any more: validGhost caps the count.)
  const dense = trace(12000, 600);
  dense.x = dense.x.map((_, i) => Math.sin(i * 1.618) * 40 + 0.123456789012);
  dense.s = dense.s.map((_, i) => i * 3.7 + 0.123456789012 * (i % 7));
  const encoded = await GhostShare.encode(dense, { track: "monza" });
  assert.equal(encoded.ok, false);
  assert.equal(encoded.reason, "too-large");
  assert.match(encoded.file.name, /\.apexghost\.json$/);
  assert.equal(JSON.parse(encoded.file.text).track, "monza");
});

test("the downloaded file's own JSON text decodes as a ghost", async () => {
  const { GhostShare } = harness({ plain: true });
  const file = GhostShare.fileExport(trace(40, 90), { track: "monza" });
  const back = await GhostShare.decode(file.text);
  assert.equal(back.ok, true);
  assert.equal(back.track, "monza");
  assert.equal(back.ghost.t.length, 40);
  assert.equal((await GhostShare.decode("{not json")).ok, false);
});

test("guest install, replay interpolation, and clear stay in memory", () => {
  const { GhostShare } = harness();
  const decoded = { ok: true, ghost: fixture, track: "monza", context: null, day: null, meta: null };
  assert.equal(GhostShare.installGuest(decoded), true);
  assert.equal(GhostShare.guest().ghost.time, fixture.time);
  assert.equal(GhostShare.hasGuest(), true);
  assert.equal(GhostShare.bestTime(), fixture.time);
  assert.ok(GhostShare.at(0.75).s > fixture.s[1]);
  assert.ok(GhostShare.timeAt(110) > fixture.t[2]);
  GhostShare.clearGuest();
  assert.equal(GhostShare.guest(), null);
  assert.equal(GhostShare.hasGuest(), false);
});

// #7923 row 7. Same two-point segment as ghost.test.mjs (earlier samples sit on s = 0
// so validGhost's MIN_SAMPLES holds). Recorded on tip 5f486952: 0.05 and 0.1 hold; 0.2 blends.
// ShareCardData.timeAt blends all three (span > 1e-6). Do not unify that gate.
test("timeAt holds a sample span of 0.1 and blends a longer one (#7923)", () => {
  const { GhostShare } = harness();
  const held = 0.3, blended = 0.3 + (10 - 0.3) * 0.5;
  const got = [0.05, 0.1, 0.2].map((span) => {
    const ghost = {
      time: 10,
      t: [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 10],
      s: [0, 0, 0, 0, 0, 0, 0, span],
      x: [0, 0, 0, 0, 0, 0, 0, 0],
    };
    assert.equal(GhostShare.installGuest({ ok: true, ghost, track: "monza" }), true, String(span));
    return GhostShare.timeAt(span / 2);
  });
  assert.deepEqual(got, [held, held, blended]);
  // A wider gate holds the 0.2 segment, so timeAt is reading Ghost's MIN_SAMPLE_SPAN gate.
  const wide = harness({ minSpan: 1 });
  const ghost = {
    time: 10,
    t: [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 10],
    s: [0, 0, 0, 0, 0, 0, 0, 0.2],
    x: [0, 0, 0, 0, 0, 0, 0, 0],
  };
  assert.equal(wide.GhostShare.installGuest({ ok: true, ghost, track: "monza" }), true);
  assert.equal(wide.GhostShare.timeAt(0.1), held);
});

// #12459 H1: Ghost.at/timeAt refused a non-finite input; the GhostShare copies did
// not, so at(NaN) wrote NaN into the pooled pose the minimap marker reads.
test("GhostShare.at and timeAt return null for a non-finite input (#12459 H1)", () => {
  const { GhostShare } = harness();
  assert.equal(GhostShare.installGuest({ ok: true, ghost: fixture, track: "monza" }), true);
  for (const bad of [NaN, Infinity, -Infinity, undefined]) {
    assert.equal(GhostShare.at(bad), null, String(bad));
    assert.equal(GhostShare.timeAt(bad), null, String(bad));
  }
  assert.ok(Number.isFinite(GhostShare.at(0.75).s), "a finite time still samples");
});

// #12459 H2: one sampler. The REAL Ghost (store.js + ghost.js) and GhostShare read
// one trace identically, through the ends, between samples and for non-finite input.
test("Ghost and GhostShare sample one trace identically (#12459 H2)", () => {
  const disk = new Map([["apex26.ghost.v1", JSON.stringify({ monza: { ...fixture, _used: 1 } })]]);
  const ghostCtx = vm.createContext({
    module: { exports: {} }, TextEncoder, console, queueMicrotask: () => {},
    localStorage: { getItem: (k) => disk.get(k) ?? null, setItem: (k, v) => disk.set(k, String(v)), removeItem: (k) => disk.delete(k) },
  });
  seedLog(ghostCtx);
  seedSaveMigrate(ghostCtx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/store.js"), "utf8"), ghostCtx, { filename: absSrc("js/core/store.js") });
  vm.runInContext(ghostSource, ghostCtx, { filename: absSrc("js/car/ghost.js") });
  const Ghost = vm.runInContext("Ghost", ghostCtx);
  Ghost.setTrack("monza");
  const trace = Ghost.snapshot();
  assert.ok(trace && trace.t.length > 2, "the real Ghost holds the fixture trace");
  const { GhostShare } = harness({ Ghost });
  assert.equal(GhostShare.installGuest({ ok: true, ghost: trace, track: "monza" }), true);

  const n = trace.t.length, mids = (a) => a.slice(1).map((v, i) => (a[i] + v) / 2);
  const times = [trace.t[0] - 1, trace.t[0], ...mids(trace.t), trace.t[n - 1], trace.t[n - 1] + 1, NaN, Infinity, -Infinity];
  const dists = [trace.s[0] - 1, trace.s[0], ...mids(trace.s), trace.s[n - 1], trace.s[n - 1] + 1, NaN, Infinity, -Infinity];
  const pose = (p) => (p ? { s: p.s, x: p.x, done: p.done } : p);
  for (const t of times) assert.deepEqual(pose(GhostShare.at(t)), pose(Ghost.at(t)), "at(" + t + ")");
  for (const s of dists) assert.equal(GhostShare.timeAt(s), Ghost.timeAt(s), "timeAt(" + s + ")");
  assert.equal(Ghost.at(NaN), null);
  assert.equal(Ghost.timeAt(NaN), null);
  assert.equal(GhostShare.at(trace.t[n - 1] + 1).done, true, "past the end is done");
});

test("a guest is inactive away from its shared circuit", () => {
  const { GhostShare } = harness({ currentTrack: "spa" });
  GhostShare.installGuest({ ok: true, ghost: fixture, track: "monza" });
  assert.equal(GhostShare.guest().track, "monza", "the session slot remains available for returning to the circuit");
  assert.equal(GhostShare.hasGuest(), false);
  assert.equal(GhostShare.at(1), null);
});

test("opening a percent-escaped ghost link agrees with pasting the URL", async () => {
  const { code } = await harness({ plain: true }).GhostShare.encode(fixture, { track: "monza" });
  const escaped = code.replaceAll(".", "%2E");
  for (const [fragment, ok] of [[escaped, true], [escaped.replace("%2E", "%252E"), false], [code + "%", false]]) {
    const href = "https://example.test/#panel=title&ghost=" + fragment;
    const h = harness({ plain: true, href, hash: new URL(href).hash });
    assert.equal((await h.GhostShare.decode(href)).ok, ok);
    const result = await h.GhostShare.consumeHash();
    assert.equal(result.ok, ok);
    assert.equal(h.GhostShare.hasGuest(), ok);
    assert.equal(h.location.hash, "#panel=title");
  }
});

test("consumeHash installs the guest and removes only #ghost", async () => {
  const producer = harness({ plain: true });
  const encoded = await producer.GhostShare.encode(fixture, { track: "monza" });
  const href = "https://example.test/f1-game/?mode=tt#panel=results&ghost=" + encoded.code + "&camera=chase";
  const h = harness({ plain: true, href, hash: new URL(href).hash });
  const consumed = await h.GhostShare.consumeHash({ notify: h.notify });

  assert.equal(consumed.ok, true);
  assert.equal(h.GhostShare.guest().track, "monza");
  assert.equal(h.writes.length, 1);
  assert.equal(h.writes[0].href, "https://example.test/f1-game/?mode=tt#panel=results&camera=chase");
  assert.deepEqual(h.writes[0].state, { keep: true });
  assert.match(h.notices[0], /Rival ghost loaded/i);
});

test("consumeHash clears a corrupt ghost fragment and reports the refusal", async () => {
  const href = "https://example.test/f1-game/#ghost=APXG1.z.broken&panel=title";
  const h = harness({ href, hash: new URL(href).hash });
  const consumed = await h.GhostShare.consumeHash({ notify: h.notify });

  assert.deepEqual(JSON.parse(JSON.stringify(consumed)), { ok: false, reason: "corrupt" });
  assert.equal(h.GhostShare.guest(), null);
  assert.equal(h.writes[0].href, "https://example.test/f1-game/#panel=title");
  assert.match(h.notices[0], /corrupt/i);
});

test("consumeHash is a no-op when the fragment has no ghost", async () => {
  const href = "https://example.test/f1-game/#panel=title";
  const h = harness({ href, hash: new URL(href).hash });
  assert.equal(await h.GhostShare.consumeHash({ notify: h.notify }), null);
  assert.equal(h.writes.length, 0);
  assert.equal(h.notices.length, 0);
});

test("a replaced link survives the older decode without installing or announcing it", async () => {
  const h = harness({ plain: true });
  const first = await h.GhostShare.encode(fixture, { track: "monza" });
  const second = await h.GhostShare.encode(fixture, { track: "spa" });
  h.location.hash = "#ghost=" + first.code;
  h.location.href = h.location.origin + h.location.pathname + h.location.hash;
  const pending = h.GhostShare.consumeHash({ notify: h.notify });
  h.location.hash = "#ghost=" + second.code;
  h.location.href = h.location.origin + h.location.pathname + h.location.hash;
  assert.equal(await pending, null);
  assert.equal(h.GhostShare.guest(), null);
  assert.equal(h.writes.length, 0);
  assert.equal(h.notices.length, 0);
  assert.equal((await h.GhostShare.consumeHash({ notify: h.notify })).track, "spa");
  assert.equal(h.GhostShare.guest().track, "spa");
});

test("overlapping reads of the same link install and notify only once", async () => {
  const h = harness({ plain: true });
  const encoded = await h.GhostShare.encode(fixture, { track: "monza" });
  h.location.hash = "#ghost=" + encoded.code;
  h.location.href = h.location.origin + h.location.pathname + h.location.hash;
  const first = h.GhostShare.consumeHash({ notify: h.notify });
  const second = h.GhostShare.consumeHash({ notify: h.notify });
  assert.equal(await first, null);
  assert.equal((await second).ok, true);
  assert.equal(h.notices.length, 1);
  assert.equal(h.writes.length, 1);
});

test("starting a race during ghost decoding preserves the link until returning to the menu", async () => {
  const h = harness({ plain: true });
  const encoded = await h.GhostShare.encode(fixture, { track: "monza" });
  h.location.hash = "#ghost=" + encoded.code;
  h.location.href = h.location.origin + h.location.pathname + h.location.hash;
  let racing = false, opens = 0;
  const ctx = vm.createContext({
    GhostShare: h.GhostShare, UiLayers: { inRace: () => racing, top: () => null }, Log: { info() {} },
    els: { overlay: { hidden: false } },
    announce: h.notify, setFlow() {}, session: "race", DailyChallenge: { dayKey: () => "2026-09-29" },
    daily: { stop() {} }, restoreFreePlaySelection() {}, Tracks: { LIST: [{ id: "monza" }] },
    trackIdx: 0, buildSelect() { opens++; }, vt() {}, scheduleFlybyTrack() {},
  });
  ctx.G = { announce: h.notify, session: "race", daily: { stop() {} }, trackIdx: 0, buildSelect() { opens++; }, scheduleFlybyTrack() {} };
  const consume = titleConsume(ctx);
  const pending = consume();
  racing = true;
  assert.equal(await pending, null);
  assert.equal(opens, 0);
  assert.equal(h.GhostShare.guest(), null);
  assert.equal(h.writes.length, 0);
  assert.equal(h.notices.length, 0);
  assert.ok(h.location.hash.includes("ghost="));
  racing = false;
  assert.equal((await consume()).ok, true);
  assert.equal(opens, 1);
  assert.equal(h.GhostShare.guest().track, "monza");
  assert.equal(h.location.hash, "");
});

// Bug hunt 2 H13: the guard was race-only, so a #ghost= hashchange while the
// RESULTS sheet, the quali sheet, the RACE loading plate or the career hub was up
// set flow="gp"/session="tt" and opened the picker over (or under) it. The link now
// waits, fragment intact, unless the TITLE is the live layer; quitToMenu re-calls it.
test("a ghost link landing over a non-title layer waits, fragment intact, for the title", async () => {
  const h = harness({ plain: true });
  const encoded = await h.GhostShare.encode(fixture, { track: "monza" });
  h.location.hash = "#ghost=" + encoded.code;
  h.location.href = h.location.origin + h.location.pathname + h.location.hash;
  let topId = "results", overlayHidden = true, opens = 0;
  const G = { announce: h.notify, flow: "season", session: "race", daily: { stop() {} }, trackIdx: 0,
    buildSelect() { opens++; }, scheduleFlybyTrack() {} };
  const ctx = vm.createContext({
    G, GhostShare: h.GhostShare, Log: { info() {} },
    UiLayers: { inRace: () => false, top: () => (topId ? { id: topId } : null) },
    els: { get overlay() { return { hidden: overlayHidden }; } },
    DailyChallenge: { dayKey: () => "2026-09-29" }, restoreFreePlaySelection() {},
    Tracks: { LIST: [{ id: "monza" }] }, vt() {},
  });
  const consume = titleConsume(ctx);
  for (const [id, hidden] of [["results", true], ["quali", true], ["loading", false], ["career", true], [null, true]]) {
    topId = id; overlayHidden = hidden;
    assert.equal(await consume(), null, `deferred over ${id || "a hidden title"}`);
    assert.equal(opens, 0);
    assert.equal(G.flow, "season", "flow untouched");
    assert.equal(G.session, "race", "session untouched");
    assert.ok(h.location.hash.includes("ghost="), "fragment kept for quitToMenu's re-call");
  }
  topId = "overlay"; overlayHidden = false;   // back on the title: the same link now lands
  assert.equal((await consume()).ok, true);
  assert.equal(opens, 1);
  assert.equal(G.session, "tt");
  assert.equal(h.location.hash, "");
});

// Round-3 hunt 6-F4: a link held over #select / settings was only re-read by quitToMenu (after a race) or a
// reload — BACK to the title did nothing. The deferral now arms a one-shot observer on #overlay and the covering
// layer; when one of them toggles hidden/open, the held link is consumed again.
test("a link held over the picker or a title layer lands on BACK to the title", async () => {
  for (const [first, hidden] of [["select", true], ["settings", false]]) {
    const h = harness({ plain: true });
    const encoded = await h.GhostShare.encode(fixture, { track: "monza" });
    h.location.hash = "#ghost=" + encoded.code;
    h.location.href = h.location.origin + h.location.pathname + h.location.hash;
    let topId = first, opens = 0;
    const overlay = { id: "overlay", hidden }, layer = { id: first };
    const observers = [];
    class MutationObserver {
      constructor(cb) { this.cb = cb; this.targets = []; observers.push(this); }
      observe(el) { this.targets.push(el); }
      disconnect() { this.targets = []; }
    }
    const G = { announce: h.notify, flow: "gp", session: "race", daily: { stop() {} }, trackIdx: 0,
      buildSelect() { opens++; }, scheduleFlybyTrack() {} };
    const ctx = vm.createContext({
      G, GhostShare: h.GhostShare, Log: { info() {} }, MutationObserver, setTimeout, location: h.location,
      UiLayers: { inRace: () => false, top: () => (topId === first ? layer : overlay) },
      els: { overlay }, DailyChallenge: { dayKey: () => "2026-09-29" }, restoreFreePlaySelection() {},
      Tracks: { LIST: [{ id: "monza" }] }, vt() {},
    });
    const consume = titleConsume(ctx);
    assert.equal(await consume(), null, `deferred over ${first}`);
    assert.equal(await consume(), null, "a second defer does not stack a second watch");
    assert.equal(observers.length, 1, `one watch armed over ${first}`);
    assert.ok(observers[0].targets.includes(overlay), "watches #overlay");
    // BACK: the covering layer closes and the title is live again.
    topId = "overlay"; overlay.hidden = false;
    observers[0].cb([]);
    for (let i = 0; i < 50 && !opens; i++) await new Promise((r) => setTimeout(r, 5));
    assert.equal(opens, 1, `link consumed on BACK from ${first}`);
    assert.equal(G.session, "tt");
    assert.equal(h.GhostShare.guest().track, "monza");
    assert.equal(h.location.hash, "");
  }
});

// Exercise the real decoders across TitleFlow's await, with a deterministic
// observer/timer queue representing BACK. No direct re-call may be needed.
function titleLinkHarness() {
  const h = harness({ plain: true });
  const overlay = { id: "overlay", hidden: false };
  let top = overlay, opens = 0;
  const observers = [], timers = [], bag = new Map();
  class MutationObserver {
    constructor(cb) { this.cb = cb; this.targets = []; observers.push(this); }
    observe(el) { this.targets.push(el); }
    disconnect() { this.targets = []; }
  }
  const G = {
    announce: h.notify, flow: "season", session: "race", trackIdx: 0,
    daily: { stop() {} }, buildSelect() { opens++; }, scheduleFlybyTrack() {},
    store: { get: (key, fallback) => bag.has(key) ? bag.get(key) : fallback,
      set(key, value) { if (value === undefined) bag.delete(key); else bag.set(key, value); return true; } },
    openGarage() { opens++; top = { id: "carsetup" }; },
  };
  const els = { overlay, select: { hidden: true } };
  const ctx = vm.createContext({
    G, GhostShare: h.GhostShare, els,
    // Screens.go (js/ui/layers.js, #7924 m8a): the one hidden writer, over els here.
    Screens: { go(id, o) { if (typeof o === "boolean") { els[id].hidden = o; return; } for (const k of (o && o.hide) || []) els[k].hidden = true; els[id].hidden = false; } },
    TextEncoder, TextDecoder, Uint8Array, btoa, atob, URL,
    location: h.location, history: h.history, Log: { info() {}, warn() {} },
    MutationObserver, setTimeout: (cb) => timers.push(cb),
    UiLayers: { inRace: () => false, top: () => top },
    DailyChallenge: { dayKey: () => "2026-10-14" }, restoreFreePlaySelection() {},
    Tracks: { LIST: [{ id: "monza" }, { id: "spa" }] },
    Teams: { LIST: [{ id: "ferrari" }] },
    vt(fn) { fn(); top = { id: "select" }; },
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/share-code.js"), "utf8"), ctx, { filename: absSrc("js/ui/share-code.js") });
  const ShareCode = vm.runInContext("ShareCode", ctx);
  const consume = titleConsume(ctx);
  return {
    ...h, G, bag, overlay, observers, ShareCode, consume, ctx,
    opens: () => opens,
    cover(id) { top = { id }; return top; },
    setHash(hash) { h.location.hash = hash; h.location.href = h.location.origin + h.location.pathname + hash; },
    async back() {
      top = overlay; overlay.hidden = false;
      const watch = overlay._apexLinkWatch;
      assert.ok(watch, "the deferred completion armed BACK's retry");
      watch.cb([]);
      assert.equal(timers.length, 1, "one retry queued");
      await timers.shift()();
    },
  };
}

async function queuedTitleLinkHarness() {
  const h = titleLinkHarness(), buttons = new Map(), transitions = [];
  h.G.els = h.ctx.els;
  h.G.$ = (id) => {
    if (!buttons.has(id)) buttons.set(id, { id, addEventListener() {} });
    return buttons.get(id);
  };
  h.ctx.window = { addEventListener() {} };
  h.ctx.DeepLink = { create() {} };
  h.ctx.UiExperience = { leavePracticePick() {} };
  h.ctx.deps = { vt: (fn) => transitions.push(() => h.ctx.vt(fn)),
    restoreFreePlaySelection() {}, careerUi: {}, refreshTitle() {}, ensureNet() {} };
  ensureGameModes(h.ctx);
  h.ctx.I18n = { ...i18nStub(), onChange() {} };
  vm.runInContext(titleSource, h.ctx);
  const api = vm.runInContext("TitleFlow.create(G, deps)", h.ctx);
  await Promise.resolve();   // settle create's initial no-link read before setting a test link
  return { ...h, api, consume: api.consumeGhostHash, transitions };
}

test("queued Race navigation defers real ghost/setup links before the title DOM changes", async () => {
  for (const kind of ["ghost", "share"]) {
    const h = await queuedTitleLinkHarness();
    const encoded = kind === "ghost"
      ? await h.GhostShare.encode(fixture, { track: "monza" })
      : h.ShareCode.encode("setup", { team: "ferrari", tune: { arbF: 7, arbR: 6, rideF: 22, rideR: 62, brakeBias: 56 } });
    const hash = "#" + kind + "=" + encoded.code;
    h.setHash(hash);
    const pending = h.consume();
    h.G.$("mb-race").onclick();
    assert.equal(h.overlay.hidden, false, "the title remains visible until the queued VT callback");
    assert.equal(h.transitions.length, 1);
    await pending;
    assert.equal(h.G.session, "race");
    assert.equal(h.opens(), 1, "only the requested race picker is built");
    assert.equal(h.GhostShare.guest(), null);
    assert.equal(h.bag.size, 0);
    assert.equal(h.notices.length, 0);
    assert.equal(h.location.hash, hash);
    h.transitions.shift()();
    assert.equal(h.overlay.hidden, true);
    await h.back();
    assert.equal(h.location.hash, "", "BACK replays the deferred link after ownership clears");
    assert.equal(h.opens(), 2);
    assert.equal(h.notices.length, 1);
    if (kind === "ghost") {
      assert.equal(h.G.session, "tt");
      assert.equal(h.GhostShare.guest().track, "monza");
      assert.equal(h.transitions.length, 1, "the deferred ghost stages its own transition");
      h.transitions.shift()();
    } else assert.equal(h.bag.has("setup.ferrari"), true);
  }
});

test("Settings opened during ghost decoding defers both valid and corrupt links until BACK", async () => {
  for (const corrupt of [false, true]) {
    const h = titleLinkHarness();
    const encoded = await h.GhostShare.encode(fixture, { track: "monza" });
    const hash = "#ghost=" + (corrupt ? "APXG1.p.broken" : encoded.code);
    h.setHash(hash);
    const pending = h.consume();
    const settings = h.cover("pmsettings");
    assert.equal(await pending, null);
    assert.equal(h.G.session, "race");
    assert.equal(h.G.flow, "season");
    assert.equal(h.opens(), 0);
    assert.equal(h.GhostShare.guest(), null);
    assert.equal(h.location.hash, hash);
    assert.equal(h.writes.length, 0);
    assert.equal(h.notices.length, 0, "no stale success or refusal toast over Settings");
    assert.equal(h.observers.length, 1, "validation and staging share one retry watch");
    assert.ok(h.observers[0].targets.includes(settings));
    await h.back();
    assert.equal(h.location.hash, "");
    assert.equal(h.notices.length, 1);
    assert.equal(h.opens(), corrupt ? 0 : 1);
    assert.equal(h.G.session, corrupt ? "race" : "tt");
    assert.equal(h.GhostShare.guest()?.track || null, corrupt ? null : "monza");
  }
});

test("Settings opened while a share link is staged holds its setup and Garage until BACK", async () => {
  for (const corrupt of [false, true]) {
    const h = titleLinkHarness();
    const tune = { arbF: 7, arbR: 6, rideF: 22, rideR: 62, brakeBias: 56 };
    const encoded = h.ShareCode.encode("setup", { team: "ferrari", tune });
    assert.equal(encoded.ok, true);
    const hash = "#share=" + (corrupt ? "APXS1.p.broken" : encoded.code);
    h.setHash(hash);
    const pending = h.consume();
    h.cover("pmsettings");
    await pending;
    assert.equal(h.opens(), 0);
    assert.equal(h.bag.size, 0, "no setup or undo writes beneath Settings");
    assert.equal(h.location.hash, hash);
    assert.equal(h.notices.length, 0);
    await h.back();
    assert.equal(h.location.hash, "");
    assert.equal(h.notices.length, 1);
    assert.equal(h.opens(), corrupt ? 0 : 1);
    assert.equal(h.bag.has("setup.ferrari"), !corrupt);
    assert.equal(h.G.session, "race", "a setup link never starts a time trial");
  }
});

test("BACK consumes the latest link once after overlapping decodes defer under Settings", async () => {
  const h = titleLinkHarness();
  const first = await h.GhostShare.encode(fixture, { track: "monza" });
  const second = await h.GhostShare.encode(fixture, { track: "spa" });
  h.setHash("#ghost=" + first.code);
  const older = h.consume();
  h.setHash("#ghost=" + second.code);
  const newer = h.consume();
  h.cover("pmsettings");
  await Promise.all([older, newer]);
  assert.equal(h.opens(), 0);
  assert.equal(h.notices.length, 0);
  assert.equal(h.writes.length, 0);
  assert.equal(h.location.hash, "#ghost=" + second.code);
  assert.equal(h.observers.length, 1);
  await h.back();
  assert.equal(h.GhostShare.guest().track, "spa");
  assert.equal(h.G.trackIdx, 1);
  assert.equal(h.opens(), 1);
  assert.equal(h.notices.length, 1);
  assert.equal(h.writes.length, 1);
});

function resultsHarness({ ghost = null, guest = false, recordedContext = null, sessionContext = null, daily = null, extra = {}, records = {}, paddock = null } = {}) {
  const dom = makeDom();
  const encodes = [];   // the shareOpts each GhostShare.encode received
  const Ghost = {
    hasGhost: () => !!ghost,
    bestTime: () => ghost ? ghost.time : Infinity,
    medal: () => null,
    context: () => null,
    snapshot: () => ghost,
    clear() { ghost = null; return true; },
  };
  const GhostShare = {
    hasGuest: () => guest,
    clearGuest() { guest = false; },
    guest: () => ({ context: recordedContext, ghost: fixture }),
    contextNotice: harness().GhostShare.contextNotice,
    bestTime: () => guest ? 79 : Infinity,
    encode: async (_lap, opts) => { encodes.push(opts); return { ok: true, code: "APXG1.p.code", url: "https://example.test/#ghost=APXG1.p.code" }; },
    fileExport: () => ({ ok: true, name: "lap.apexghost.json", text: "{}" }),
  };
  const sandbox = {
    document: dom.document,
    navigator: {},
    URL: { createObjectURL: () => "blob:ghost", revokeObjectURL() {} },
    Blob,
    Math, JSON, Object, Array, String, Number, Set, Map, isFinite,
    Ghost, GhostShare, GhostChallengeCard: { strip: () => null },
    Teams: { POINTS: [], LIST: [] },
    SeasonCal: { lastLeg: () => "race" },
    Quali: { MEDALS: [], MEDAL_RANK: {} },
    Career: { objectiveLabel: () => "", OBJ_BONUS: 0 },
    GameAudio: { finish() {} },
    ...extra,
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  seedLog(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/stewards-report.js"), "utf8").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/race/stewards-report.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/results-coach.js"), "utf8").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/ui/results-coach.js") });
  if (extra.realCard) vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/ghost-challenge-card.js"), "utf8").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/ui/ghost-challenge-card.js") });
  const source = fs.readFileSync(path.join(ROOT, "js/ui/results-sheet.js"), "utf8").replace(/^const\b/gm, "var");
  vm.runInContext(source, ctx, { filename: absSrc("js/ui/results-sheet.js") });
  const G = {
    els: {
      resultsTable: dom.byId("results-table"),
      resultsTitle: dom.byId("results-title"),
      resNext: dom.byId("res-next"),
      results: dom.byId("results"),
    },
    track: { def: { id: "monza", name: "Monza" } },
    player: { best: 80 },
    ttNewRecord: false,
    ttSessionTs: 0,
    records: { board: () => [], key: () => sessionContext, clearGhost: () => sandbox.Ghost.clear(), ...records },
    referencePole: () => 0,
    teamById: () => null,
    cssCol: () => "#fff",
    fmtTime: (value) => value.toFixed(3),
    daily: daily || { isActive: () => false, current: () => null },
    paddock,
    // game.js armConfirm's contract: the first press arms, the second runs the action (#5672).
    armConfirm: (btn, text, action) => { if (!btn._armed) { btn._armed = true; btn.textContent = text; return false; } btn._armed = false; action(); return true; },
  };
  const api = vm.runInContext("GameResultsSheet", ctx).create(G);
  api.buildTTResults();
  return { dom, G, api, encodes };
}

test("results identify each challenge and only offer a Daily code for the plain Daily (#8664)", async () => {
  // The share encodes on the first COPY tap, not per build (#11843 R2).
  const run = async (plan) => {
    const h = resultsHarness({ ghost: fixture, daily: { isActive: () => true, current: () => plan, shareText: () => "" },
      extra: { ShareCode: { encode: () => ({ ok: true }) }, ApexClipboard: { write: async () => true, copySelection() {} } } });
    await h.dom.byId("res-ghost-copy-link").onclick();
    return h;
  };
  const weekly = await run({ day: "2026-W51", trackId: "monza", weekly: true, class: "standard" });
  assert.equal(weekly.G.els.resultsTitle.textContent, "Monza — WEEKLY CUP STANDARD");
  assert.equal(weekly.dom.byId("res-daily-share").textContent, "COPY WEEKLY RESULT");
  assert.equal(weekly.dom.has("res-daily-share-code"), false);
  assert.equal(weekly.encodes.length, 1);
  assert.equal(weekly.encodes[0].day, null);
  const evening = await run({ day: "2026-12-04", trackId: "monza", evening: true });
  assert.equal(evening.G.els.resultsTitle.textContent, "Monza — EVENING RUN OPEN");
  assert.equal(evening.dom.has("res-daily-share-code"), false);
  assert.equal(evening.encodes.length, 1);
  assert.equal(evening.encodes[0].day, null, "an evening lap must not restage the Daily");
  assert.equal(evening.dom.byId("res-daily-share").textContent, "COPY EVENING RESULT");
  const plain = await run({ day: "2026-12-04", trackId: "monza" });
  assert.equal(plain.dom.byId("res-daily-share-code").textContent, "COPY DAILY CODE");
  assert.equal(plain.encodes[0].day, "2026-12-04");
  for (const cls of ["open", "standard"]) {
    const classed = await run({ day: "2026-12-04", trackId: "monza", class: cls });
    assert.equal(classed.encodes[0].class, cls, "the link carries the Daily's class (#14888)");
  }
  assert.equal(plain.dom.byId("res-daily-share").textContent, "COPY DAILY RESULT");
});

test("time-trial results offer link, code, and file only for a shareable local ghost", () => {
  const none = resultsHarness();
  assert.equal(none.dom.has("res-ghost-copy-link"), false);
  assert.equal(none.dom.has("res-ghost-download"), false);

  const shared = resultsHarness({ ghost: fixture });
  assert.equal(shared.dom.byId("res-ghost-copy-link").textContent, "COPY LINK");
  assert.equal(shared.dom.byId("res-ghost-copy-code").textContent, "COPY CODE");
  assert.equal(shared.dom.byId("res-ghost-download").textContent, "DOWNLOAD");
});

test("the ghost share buttons name the saved lap when it is not the session best (#14919)", () => {
  const ids = ["res-ghost-copy-link", "res-ghost-copy-code", "res-ghost-download"];
  const sheet = (time, best) => {
    const h = resultsHarness({ ghost: { ...fixture, time }, records: { acceptedBest: () => best } });
    const kids = h.dom.byId("results-table").children;
    return { kids, note: kids.find((c) => c.id === "res-ghost-lap"), buttons: ids.map((id) => kids.find((c) => c.id === id)) };
  };
  for (const best of [80.25, Infinity]) {
    const { kids, note, buttons } = sheet(79.5, best);
    assert.equal(note.textContent, "SENDS YOUR SAVED LAP 79.500");
    assert.equal(kids[kids.indexOf(buttons[0]) - 1], note, "the line sits just before COPY LINK");
    for (const btn of buttons) assert.equal(btn.getAttribute("aria-describedby"), "res-ghost-lap");
  }
  for (const best of [79.5, 79.5001]) {
    const { note, buttons } = sheet(79.5, best);
    assert.equal(note, undefined, "no line when both print the same time");
    for (const btn of buttons) assert.ok(!btn.getAttribute("aria-describedby"));
  }
});

test("a refused clipboard reuses ONE select-and-copy box across taps (no duplicate ids)", async () => {
  const ApexClipboard = { write: async () => false, copySelection() {} };
  const h = resultsHarness({ ghost: fixture, extra: { ApexClipboard } });
  const table = h.dom.byId("results-table");
  const after = (btn) => { btn.insertAdjacentElement = (_, node) => { node.remove(); table.appendChild(node); }; return btn; };
  const link = after(h.dom.byId("res-ghost-copy-link")), code = after(h.dom.byId("res-ghost-copy-code"));
  await link.onclick();
  await link.onclick();
  await code.onclick();
  const boxes = table.children.filter((c) => c.id === "res-ghost-copy-fallback");
  assert.equal(boxes.length, 1, "each refused tap reuses the box");
  assert.equal(boxes[0].value, "APXG1.p.code", "the box shows the latest tap's value");
});

test("a refused copy keeps each daily button's label and shows the text in one line after it (#14412)", async () => {
  const plan = { day: "2026-12-04", trackId: "monza" };
  for (const refuse of [async () => false, async () => { throw new Error("denied"); }]) {
    let write = refuse;
    const extra = {
      ApexClipboard: { write: (text) => write(text), copySelection() {} },
      ShareCode: { encode: () => ({ ok: true, code: "APXS1.daily" }) },
      Paddock: { decodeResult: () => null },
      realCard: true,
    };
    const h = resultsHarness({ extra, daily: { isActive: () => true, current: () => plan, shareText: () => "APEX 26 DAILY · MONZA", shareResult: () => ({}) },
      paddock: { activeLeague: () => ({}), postedTodayNudge: () => ({ label: "" }), buildDailyResult: () => ({ ok: true, code: "APXP1.result" }) } });
    const table = h.dom.byId("results-table");
    for (const [id, label, text] of [["res-daily-share", "COPY DAILY RESULT", "APEX 26 DAILY · MONZA"],
      ["res-daily-share-code", "COPY DAILY CODE", "APXS1.daily"], ["res-paddock-post", "POST TO PADDOCK", "APXP1.result"]]) {
      const btn = h.dom.byId(id);
      Object.defineProperty(btn, "nextSibling", { get: () => table.children[table.children.indexOf(btn) + 1] || null });   // mini-dom has none
      const lines = () => table.children.filter((c) => c.textContent === text);
      const tap = async () => { btn.onclick(); await new Promise((r) => setTimeout(r, 0)); };
      write = refuse;
      await tap(); await tap();
      assert.equal(btn.textContent, label, id);
      assert.equal(lines().length, 1, id + ": one line, reused by the second tap");
      assert.equal(lines()[0], table.children[table.children.indexOf(btn) + 1], id + ": right after its button");
      assert.ok("copyRefused" in lines()[0].dataset, id + ": the element css/overlays.css makes selectable");
      write = async () => true;
      await tap();
      assert.equal(btn.textContent, "COPIED", id);
      assert.equal(lines().length, 0, id + ": a copy that works clears the line");
    }
  }
});

test("COPY DAILY / EVENING / WEEKLY RESULT ends the copied text with that run's link", async () => {
  for (const kind of ["", "evening", "weekly"]) {
    const copied = [];
    const extra = { ApexClipboard: { write: async (text) => { copied.push(text); return true; }, copySelection() {} },
      ShareCode: { encode: () => ({ ok: true, code: "APXS1.daily" }) }, DailyGrid: { mount() {}, playLine: (p) => "\nlink:" + (p.weekly ? "weekly" : p.evening ? "evening" : "daily") }, realCard: true };
    const plan = { day: "2026-12-04", trackId: "monza", ...(kind && { [kind]: true }) };
    const h = resultsHarness({ extra, daily: { isActive: () => true, current: () => plan, shareText: () => "RESULT", shareResult: () => ({}) } });
    h.dom.byId("res-daily-share").onclick();
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(copied, ["RESULT\nlink:" + (kind || "daily")]);
  }
});

test("the refused-copy line can be selected and wraps (#14412)", () => {
  const rules = cssRules(fs.readFileSync(path.join(ROOT, "css/overlays.css"), "utf8"));
  const want = { "overflow-wrap": "anywhere", "-webkit-user-select": "text", "user-select": "text", "white-space": "pre-line" };
  assert.deepEqual(Object.fromEntries(Object.keys(want).map((p) => [p, decl(rules, "[data-copy-refused]", p)])), want);
});

test("CLEAR GHOST rebuilds the sheet inside TopModal.keepFocus on the results root", () => {
  const scopes = [];
  const TopModal = { keepFocus(scope, fn) { scopes.push(scope); fn(); } };
  const h = resultsHarness({ ghost: fixture, extra: { TopModal } });
  h.dom.byId("res-ghost-clear").onclick();
  assert.equal(scopes.length, 0, "the first tap only arms CLEAR GHOST");
  h.dom.byId("res-ghost-clear").onclick();
  assert.equal(scopes.length, 1);
  assert.equal(scopes[0], h.G.els.results, "focus is kept within #results across the rebuild");
});

test("#9564: the TT sheet's BEST EVER MEDAL line reads the stored class medal and survives CLEAR GHOST", () => {
  const none = resultsHarness({ ghost: fixture });
  assert.equal(none.dom.has("res-tt-best-medal"), false, "no stored medal: no line");
  let rebuilt = 0;
  const TopModal = { keepFocus(scope, fn) { rebuilt++; fn(); } };
  const h = resultsHarness({ ghost: fixture, records: { classMedal: () => "gold" }, extra: { TopModal } });
  const line = () => h.dom.byId("res-tt-best-medal").children.map((c) => c.textContent).join(" ");
  assert.equal(line(), "BEST EVER MEDAL GOLD");
  const clr = h.dom.byId("res-ghost-clear");
  clr.onclick(); clr.onclick();
  assert.equal(rebuilt, 1, "the PB ghost was cleared and the sheet rebuilt");
  assert.equal(line(), "BEST EVER MEDAL GOLD", "the rebuilt sheet still shows the stored medal");
});

test("Results retains the clear control on refusal and keeps the local PB when clearing a guest", () => {
  let allowed = false, writes = 0, rebuilt = 0;
  const TopModal = { keepFocus(scope, fn) { rebuilt++; fn(); } };
  const Ghost = { hasGhost: () => true, bestTime: () => 80, snapshot: () => null,
    clear() { writes++; return allowed; } };
  const h = resultsHarness({ ghost: fixture, guest: true, extra: { Ghost, TopModal } });
  const confirm = btn => { btn.onclick(); btn.onclick(); };
  const guest = h.dom.byId("res-ghost-clear");
  assert.equal(guest.textContent, "✕ CLEAR RIVAL GHOST");
  confirm(guest);
  assert.equal(writes, 0, "clearing the in-memory rival never writes to storage");
  const local = h.dom.byId("res-ghost-clear");
  assert.equal(local.textContent, "✕ CLEAR GHOST");
  confirm(local);
  assert.equal(writes, 1);
  assert.equal(rebuilt, 1, "a refused deletion preserves the active sheet");
  assert.equal(local.textContent, "GHOST KEPT — RETRY CLEAR");
  allowed = true;
  confirm(local);
  assert.equal(writes, 2);
  assert.equal(rebuilt, 2, "the successful retry rebuilds the sheet");
});

test("time-trial results identify a loaded guest as the rival ghost", () => {
  const h = resultsHarness({ ghost: fixture, guest: true });
  const row = h.dom.byId("results-table").children.find((child) =>
    child.children && child.children.some((part) => part.textContent === "RIVAL GHOST"));
  assert.ok(row, "the delta row names the guest rival instead of the player's PB");
  assert.ok(h.dom.byId("results-table").children.some(child => /Rival settings are unavailable/.test(child.textContent)));
});

test("timed result compares the accepted class lap to the pre-lap board PB with or without a replay", () => {
  function results(best, prior, options) {
    const records = { acceptedBest: () => best, acceptedPriorBest: () => prior, acceptedNewRecord: () => best < prior };
    const h = resultsHarness({ records, ...options });
    return Object.fromEntries(h.dom.byId("results-table").children.filter(row => row.children.length === 2)
      .map(row => Array.from(row.children, part => part.textContent)));
  }
  const first = results(76, Infinity, { ghost: fixture });
  assert.equal(first["PERSONAL BEST"], "FIRST COMPARABLE LAP");
  assert.equal(first["VS PRIOR PB"], undefined);
  assert.equal(results(80, 81)["VS PRIOR PB"], "-1.000s");
  assert.equal(results(81, 80)["VS PRIOR PB"], "+1.000s");
  assert.equal(results(80, 80.0004)["VS PRIOR PB"], "TIED");
  assert.equal(results(Infinity, Infinity)["SESSION BEST"], "NO VALID LAP");
  const rival = results(80, 81, { guest: true });
  assert.equal(rival["VS PRIOR PB"], "-1.000s");
  assert.equal(rival["RIVAL GHOST"], "+1.000s");
  const mismatched = resultsHarness({ guest: true, records: { matchesContext: () => false } });
  assert.equal(mismatched.dom.byId("results-table").children.some(row =>
    row.children.some(part => part.textContent === "RIVAL GHOST")), false);
});

const lapContext = () => ({ physics: 7, tune: [0.84, 0], difficulty: "normal", tyreWear: true,
  weather: "dry", weatherPlan: null, tod: "day", car: ["haas", 4, { brakes: 1, engine: 2 }],
  controls: { steer: "keyboard", assist: 0 }, layout: [1, 500, 5793] });

test("wind, damage and vehicle distinguish ghost classes in both directions", () => {
  const { GhostShare } = harness();
  for (const [option, label] of [[{ wind: "off" }, "weather"], [{ damage: true }, "driving model"], [{ vehicle: "F3" }, "car setup"]]) {
    const normal = lapContext(), custom = { ...normal, ...option };
    for (const [a, b] of [[normal, custom], [custom, normal]]) {
      assert.equal(GhostShare.contextNotice(JSON.stringify(a), b), `Rival settings differ: ${label}.`);
    }
    assert.equal(GhostShare.contextNotice(custom, custom), "Rival settings match this session.");
  }
});

test("#16044 V4: a wet ghost from before the wet grip change reads as different; a dry one is unaffected", () => {
  const { GhostShare } = harness();
  const old = { ...lapContext(), weather: "rain" }, now = { ...old, wetPhysics: "w2" };
  for (const [a, b] of [[old, now], [now, old]]) {
    assert.equal(GhostShare.contextNotice(JSON.stringify(a), b), "Rival settings differ: driving model.");
  }
  assert.equal(GhostShare.contextNotice(now, now), "Rival settings match this session.");
  assert.equal(GhostShare.contextNotice(JSON.stringify(lapContext()), lapContext()), "Rival settings match this session.");
});

test("ghost share cards use the same class decision as the results table", () => {
  for (const matches of [true, false]) {
    let card;
    const extra = {
      ShareCardChips: { append(_table, id, build) { if (id === "res-ghost-card") card = build; } },
      ShareCardData: { fromGhost: (_lap, rival) => rival },
    };
    resultsHarness({ ghost: fixture, guest: true, records: { matchesContext: () => matches }, extra });
    assert.equal(card(), matches ? fixture : null);
  }
});

test("rival context compares actual weather, setup, model and controls independent of object key order", () => {
  const { GhostShare } = harness();
  const recorded = lapContext(), current = lapContext();
  current.car[2] = { engine: 2, brakes: 1 };
  assert.equal(GhostShare.contextNotice(JSON.stringify(recorded), current), "Rival settings match this session.");
  current.weather = "wet"; current.car[0] = "mclaren"; current.physics = 8; current.controls.assist = 1;
  assert.equal(GhostShare.contextNotice(JSON.stringify(recorded), current),
    "Rival settings differ: weather, car setup, driving model, controls.");
  assert.equal(recorded.weather, "dry", "comparison does not mutate the imported settings");
});

test("older and partial ghost contexts never claim full compatibility", () => {
  const { GhostShare } = harness();
  for (const context of [null, "standard", "{}", "[]", "{broken"]) {
    assert.equal(GhostShare.contextNotice(context, lapContext()), "Rival settings are unavailable to compare.");
  }
  const selected = lapContext(); delete selected.car; delete selected.layout;
  assert.equal(GhostShare.contextNotice(JSON.stringify(lapContext()), selected),
    "Compared rival settings match. Not yet compared: car setup, circuit version.");
  let deep = {}; for (let i = 0; i < 30; i++) deep = { deep };
  assert.equal(GhostShare.contextNotice({ ...lapContext(), controls: deep }, lapContext()),
    "Rival settings are unavailable to compare.");
});

test("TT results keep the guest comparison visible beside its delta", () => {
  const current = lapContext(); current.car[0] = "mclaren";
  const h = resultsHarness({ guest: true, recordedContext: JSON.stringify(lapContext()), sessionContext: JSON.stringify(current) });
  assert.ok(h.dom.byId("results-table").children.some(child => child.textContent === "Rival settings differ: car setup."));
});

test("starting TT compares the built car once per rival and session configuration", () => {
  const { GhostShare } = harness(), notices = [];
  const G = { player: { team: { id: "haas" }, tierV: 4, mods: {}, aeroLoad: 1, ersDeploy: 1,
    ersRegen: 1, tread: "soft", brakeBias: 0.6, rollBalance: 0.5 },
    track: { def: { id: "monza" }, n: 500, total: 5793 }, store: { rev: 0 },
    recordControls: () => ({ steer: "keyboard" }), raceWeather: "dry", raceTyreWear: true,
    difficulty: "normal", raceTimeOfDay: "day", announce: message => notices.push(message) };
  const ctx = vm.createContext({ G, GhostShare, PhysicsConsts: { REVISION: 7 },
    Ghost: { contextKey: JSON.stringify, setTrack() {}, bestTime: () => Infinity }, GameStore: { ttBoard: () => [] } });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/session-phys.js"), "utf8"), ctx, { filename: absSrc("js/race/session-phys.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/session-records.js"), "utf8"), ctx, { filename: absSrc("js/race/session-records.js") });
  const records = ctx.SessionRecords.create(G);
  const recorded = records.config(); recorded.car[0] = "mclaren";
  GhostShare.installGuest({ ghost: fixture, track: "monza", context: JSON.stringify(recorded) });
  records.begin(); records.begin();
  assert.equal(notices.length, 1);
  assert.match(notices[0], /Rival settings differ: car setup/);
  G.raceWeather = "wet";
  records.begin();
  assert.equal(notices.length, 2);
  assert.match(notices[1], /weather, car setup/);
  GhostShare.installGuest({ ghost: fixture, track: "spa", context: JSON.stringify(recorded) });
  records.begin();
  assert.equal(notices.length, 2, "a rival for another circuit is not compared");
});

test("Phase 1 wires sharing into load order, results, boot/hashchange, HUD, and world replay", () => {
  const read = (name) => fs.readFileSync(path.join(ROOT, name), "utf8");
  const manifest = read("tools/manifest.cjs");
  const results = read("js/ui/results-sheet.js");
  const game = gameSource();   // game.js + its carved modules (title-flow.js among them)
  const hud = read("js/ui/hud.js");

  assert.match(manifest, /"js\/car\/ghost\.js",\s*"js\/car\/ghost-share\.js"/);
  assert.match(results, /res-ghost-copy-link/);
  assert.match(results, /res-ghost-copy-code/);
  assert.match(results, /res-ghost-download/);
  assert.match(game, /GhostShare\.consumeHash/);
  assert.match(game, /addEventListener\("hashchange"/);
  // Bug hunt 2026-09-27: a ghost link arriving MID-RACE yanked the player to the
  // time-trial select. It must bail BEFORE consumeHash strips the fragment, and
  // quitToMenu must pick the deferred link up (the #353 invite-link rule).
  const ghostFn = game.slice(game.indexOf("async function consumeGhostHash()"));
  assert.ok(ghostFn.indexOf("UiLayers.inRace()") >= 0 &&
            ghostFn.indexOf("UiLayers.inRace()") < ghostFn.indexOf("GhostShare.consumeHash"),
    "the race guard must run before the fragment is consumed");
  const quit = game.slice(game.indexOf("function quitToMenu()"));
  assert.match(quit.slice(0, quit.indexOf("\n}\n")), /consumeGhostHash\(\)/,
    "returning to the menu lands a ghost link deferred while racing");
  assert.match(game, /GhostShare\.hasGuest\(\)\s*\?\s*GhostShare\s*:\s*Ghost/);
  assert.match(hud, /GhostShare\.hasGuest\(\)\s*\?\s*GhostShare\s*:\s*Ghost/);
  assert.match(hud, /RIVAL GHOST/);
});

// ── the claimed time is bound to the trace (2026-10-04) ────────────────────
// validGhost checked only `time > 0`, so a hand-edited link could show any
// "best time" against an ordinary trace.
test("a link whose lap time does not match its own trace is refused", async () => {
  const { GhostShare } = harness({ plain: true });
  const g = trace(40, 90);
  assert.equal(GhostShare.fileExport({ ...g, time: 60 }, { track: "monza" }).ok, false,
    "a 60 s claim on a trace that ends at 90 s is not exportable");
  const body = JSON.parse(GhostShare.fileExport(g, { track: "monza" }).text);
  assert.equal(typeof body.h, "string", "the envelope carries the trace hash");
  assert.equal((await GhostShare.decode(JSON.stringify(body))).ok, true, "the untouched export decodes");
  // Edit the time AND the last sample together: still bound, but the hash breaks.
  const edited = { ...body, time: 80, t: [...body.t.slice(0, -1), 80] };
  assert.equal((await GhostShare.decode(JSON.stringify(edited))).ok, false, "an edit after export no longer matches h");
  // Edit the time alone on an old (hashless) link: refused by the binding.
  const old = { ...body, time: 70 };
  delete old.h;
  assert.equal((await GhostShare.decode(JSON.stringify(old))).ok, false, "a hashless link must still bind its time");
  const oldOk = { ...body };
  delete oldOk.h;
  assert.equal((await GhostShare.decode(JSON.stringify(oldOk))).ok, true, "an old link that binds still loads");
});

test("a thinned link keeps its time bound to the trace", async () => {
  const { GhostShare } = harness();
  const long = trace(9000, 135, 7004);
  const r = await GhostShare.encode(long, { track: "spa" });
  assert.equal(r.ok, true);
  assert.ok(r.thinned > 0, "precondition: the link copy was thinned");
  const back = await GhostShare.decode(r.code);
  assert.equal(back.ok, true, "thinning keeps the last sample, so the time still binds and the hash matches");
  assert.equal(back.ghost.time, 135);
});

// SEC2-3 / CAR-4: `h` is an unkeyed hash the sender computes, so a crafted link
// can carry any finite number. The guest is drawn at `smp.p + r * g.x`, so the
// samples are bounded to what a recorded lap can hold, and `meta` (shown by the
// results sheet) keeps only the keys session-records writes.
test("a crafted ghost with absurd x, s, t or sample count is refused (CORRUPT)", async () => {
  const { GhostShare } = harness({ plain: true });
  const ok = trace(40, 90);
  const body = (patch) => JSON.stringify({ ...JSON.parse(GhostShare.fileExport(ok, { track: "monza" }).text), ...patch });
  const mutate = (key, i, v) => { const a = ok[key].slice(); a[i] = v; return { [key]: a }; };
  assert.equal((await GhostShare.decode(body({}))).ok, true, "the untouched export decodes");
  for (const [what, patch] of [
    ["x = 1e308", mutate("x", 5, 1e308)],
    ["x = 61 m", mutate("x", 5, 61)],
    ["s = 1e6", mutate("s", 39, 1e6)],
    ["s < 0", mutate("s", 0, -1)],
  ]) {
    const r = await GhostShare.decode(body(patch));   // no `h` change: an old / crafted link omits or recomputes it
    const noHash = JSON.parse(body(patch)); delete noHash.h;
    assert.equal(r.ok, false, what + " is refused");
    assert.equal((await GhostShare.decode(JSON.stringify(noHash))).ok, false, what + " is refused without h too");
  }
  const edge = JSON.parse(body({})); edge.x[3] = -60; edge.x[4] = 60; delete edge.h;
  assert.equal((await GhostShare.decode(JSON.stringify(edge))).ok, true, "|x| = 60 m (half-width + run-off) is still a lap");
  const long = trace(13000, 650); const longBody = JSON.stringify({ ...JSON.parse(GhostShare.fileExport(trace(40, 90), { track: "monza" }).text), time: 650, t: long.t, s: long.s, x: long.x });
  assert.equal((await GhostShare.decode(longBody)).ok, false, "a lap past 600 s / 12000 samples is refused");
  assert.equal(GhostShare.fileExport({ ...ok, x: ok.x.map((v, i) => i === 5 ? 1e308 : v) }, { track: "monza" }).ok, false);
});

test("a shared ghost must cover one circuit within the declared length tolerance", async () => {
  const { GhostShare } = harness({ plain: true, lengths: { monza: 5.8, spa: 7 } });
  const lap = trace(40, 90, 5800);
  const body = GhostShare.fileExport(lap, { track: "monza" }).envelope;
  delete body.h; // A legacy link has no track-bound hash.
  for (const distance of [5568, 5800, 6032])
    assert.equal((await GhostShare.decode(JSON.stringify({ ...body, ...trace(40, 90, distance) }))).ok, true);
  for (const distance of [5567, 6033])
    assert.equal((await GhostShare.decode(JSON.stringify({ ...body, ...trace(40, 90, distance) }))).ok, false);
  assert.equal((await GhostShare.decode(JSON.stringify({ ...body, track: "spa" }))).ok, false);
  assert.equal((await GhostShare.decode(JSON.stringify({ ...body, ...trace(40, 100, 7000) }))).ok, false);
  assert.equal((await GhostShare.decode(JSON.stringify({ ...body, s: lap.s.map(v => 5500 + v / 20) }))).ok, false,
    "a trace starting near the finish still has to cover the circuit");
});

test("full laps near the observed built circuit lengths survive the portable link path", async () => {
  const lengths = { monaco: 3.337, monza: 5.793, spa: 7.004 };
  const { GhostShare } = harness({ tracks: Object.keys(lengths), lengths });
  for (const [track, builtRatio] of [["monaco", 0.9717], ["monza", 1], ["spa", 1.0051]]) {
    const g = trace(200, 100, lengths[track] * 1000 * builtRatio);
    const result = await GhostShare.encode(g, { track });
    assert.equal(result.ok, true, track);
    assert.equal((await GhostShare.decode(result.url)).ok, true, track);
  }
});

test("the average lap speed is bounded even for hashless and correctly hashed files", async () => {
  const { GhostShare } = harness({ plain: true, lengths: { monza: 5.8 } });
  const g = trace(40, 100, 5800);
  const body = GhostShare.fileExport(g, { track: "monza" }).envelope;
  body.time /= 10;
  body.t = body.t.map(t => t / 10);
  delete body.h;
  assert.equal((await GhostShare.decode(JSON.stringify(body))).ok, false);
  const ctx = vm.createContext({});
  seedHash32(ctx);
  body.h = vm.runInContext("Hash32", ctx).fnv1a(JSON.stringify([body.track, body.time, body.t, body.s, body.x])).toString(36);
  assert.equal((await GhostShare.decode(JSON.stringify(body))).ok, false);
  assert.equal(GhostShare.fileExport(body, { track: body.track }).ok, false);
  assert.equal(GhostShare.installGuest({ track: body.track, ghost: body }), false);
});

test("shared ghost meta keeps only the whitelisted keys, strings <= 32 chars", async () => {
  const { GhostShare } = harness({ plain: true });
  const raw = JSON.parse(GhostShare.fileExport(trace(40, 90), { track: "monza" }).text);
  raw.meta = JSON.parse('{"__proto__":{"p":1},"name":"<img src=x onerror=alert(1)>","medal":"gold","pole":71.5,' +
    '"context":"' + "c".repeat(33) + '","weather":{"a":1},"pace":1,"difficulty":"hard"}');
  delete raw.h;
  const r = await GhostShare.decode(JSON.stringify(raw));
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.meta).sort(), ["difficulty", "medal", "pace", "pole"]);
  assert.deepEqual(Object.keys(r.ghost.meta).sort(), ["difficulty", "medal", "pace", "pole"]);
  assert.equal(r.meta.medal, "gold");
  assert.equal(({}).p, undefined, "no prototype pollution");
  const out = GhostShare.fileExport({ ...trace(40, 90), meta: { medal: "gold", evil: "x" } }, { track: "monza" });
  assert.deepEqual(Object.keys(out.envelope.meta), ["medal"], "an export carries the same whitelist");
});


test("TT records find historical wear classes without crossing other settings", () => {
  const G = { session: "tt", player: { team: { id: "haas" }, mods: {} },
    track: { def: { id: "monza" } }, store: { rev: 0 }, recordControls: () => ({}),
    raceTyreWear: "real", raceWeather: "dry", announce() {},
    daily: { current: () => null, isActive: () => false }, fmtTime: String };
  const saved = new Map(), board = new Map(), compared = [];
  let guestContext = null;
  const ghost = () => ({ contextKey: JSON.stringify, track: () => "monza", setTrack(id, key) { this.selected = key; },
    bestTime() { return saved.get(this.selected) || Infinity; },
    medal: () => null, startLap() {}, finishLap(time) { saved.set(this.selected, time); return true; } });
  const Ghost = ghost(), InputGhost = { ...ghost(), startLap() {} };
  const ctx = vm.createContext({ G, Ghost, InputGhost, PhysicsConsts: { REVISION: 7 },
    GhostShare: { hasGuest: () => !!guestContext, guest: () => ({ context: guestContext }),
      contextNotice(a, b) { compared.push([a, b]); return "comparison"; } },
    Quali: { medalFor: () => null, MEDAL_RANK: { bronze: 1, silver: 2, gold: 3 } },
    GameStore: { ttBoard: (id, key) => board.get(key) || [],
      ttBoardAdd(id, entry) { board.set(entry.context, [entry]); } } });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/session-phys.js"), "utf8"), ctx, { filename: absSrc("js/race/session-phys.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/session-records.js"), "utf8"), ctx, { filename: absSrc("js/race/session-records.js") });
  const records = ctx.SessionRecords.create(G), normalized = records.current();
  for (const wear of ["real", "light", "off"]) {
    saved.clear(); board.clear();
    const old = JSON.stringify({ ...records.config(), tyreWear: wear });
    saved.set(old, 90); board.set(old, [{ t: 90, context: old }]);
    guestContext = old;
    for (const preference of ["off", "light", "real"]) {
      G.raceTyreWear = preference;
      assert.equal(records.begin(), normalized);
      assert.equal(compared.at(-1)[0], normalized, "compatible historical guest compares as current class");
      assert.equal(G.ttRecord, 90);
      assert.equal(Ghost.bestTime(), 90); assert.equal(InputGhost.bestTime(), 90);
      assert.equal(records.board("monza")[0].t, 90);
    }
    records.finish(89, [], 90);
    records.begin();
    assert.equal(G.ttRecord, 89, "new canonical board record survives reload");
    assert.equal(Ghost.bestTime(), 89, "faster ghost remains discoverable through legacy key");
    assert.equal(InputGhost.bestTime(), 89);
    G.raceWeather = "wet"; records.begin();
    assert.equal(G.ttRecord, Infinity); assert.equal(Ghost.bestTime(), Infinity);
    G.raceWeather = "dry";
  }
  G.session = "race"; G.raceTyreWear = "real"; const real = records.current();
  G.raceTyreWear = "off"; assert.notEqual(records.current(), real);
});

// ── #5783 / #5999 I3 track-in-hash (appended only; DAD 2026-11-21) ──────────
test("I3: export hash covers the track id; a kept-h relabel is refused (#5783/#5999)", async () => {
  const { GhostShare } = harness({ plain: true, lengths: { monza: 5.8, spa: 5.8 } });
  const g = trace(40, 90, 5800);
  const file = GhostShare.fileExport(g, { track: "monza" });
  assert.equal(file.ok, true);
  assert.equal((await GhostShare.decode(file.text)).ok, true, "honest monza export imports");
  const body = JSON.parse(file.text);
  body.track = "spa";
  assert.equal((await GhostShare.decode(JSON.stringify(body))).ok, false,
    "same arc, wrong track, h kept: refused once the hash includes the track");
});

test("I3: legacy pre-track h still verifies when the track field is honest (#5783/#5999)", async () => {
  const { GhostShare } = harness({ plain: true });
  const g = trace(40, 90);
  const body = JSON.parse(GhostShare.fileExport(g, { track: "monza" }).text);
  // Simulate a pre-track envelope: recompute h over [time,t,s,x] only.
  const text = JSON.stringify([body.time, body.t, body.s, body.x]);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  body.h = (h >>> 0).toString(36);
  assert.equal((await GhostShare.decode(JSON.stringify(body))).ok, true,
    "old links hashed without the track still load");
});

test("Guest ghosts follow the fitted vehicle without losing the imported lap", () => {
  let context = JSON.stringify({ vehicle: "F3" });
  const { GhostShare } = harness({ Ghost: { track: () => "monza", context: () => context, ...ghostSampler(minSampleSpan()) } });
  const install = key => assert.ok(GhostShare.installGuest({ track: "monza", ghost: fixture, context: key }));
  install(JSON.stringify({ vehicle: "F2", weather: "wet" }));
  assert.equal(GhostShare.hasGuest(), false);
  assert.equal(GhostShare.bestTime(), Infinity);
  assert.equal(GhostShare.at(1), null);
  context = JSON.stringify({ vehicle: "F2", weather: "dry" });
  assert.ok(GhostShare.hasGuest(), "other setup differences remain advisory");
  assert.equal(GhostShare.bestTime(), fixture.time);
  context = "{}";
  assert.equal(GhostShare.hasGuest(), false);
  install(null);
  assert.ok(GhostShare.hasGuest(), "legacy ghosts are F1");
  context = JSON.stringify({ vehicle: "GT" });
  assert.equal(GhostShare.hasGuest(), false);
  install(context);
  assert.ok(GhostShare.hasGuest(), "replacing a guest refreshes the cached comparison");
  assert.equal(GhostShare.hasGuest("spa"), false);
});
