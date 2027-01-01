/* share-code.test.mjs — APXS/APXL/APXD envelopes, #share= staging, Continue hints.
 *
 * Run: node --test tests/unit/share-code.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { ROOT } from "../helpers/root.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";
const SRC = "js/ui/share-code.js";
const j = (v) => JSON.parse(JSON.stringify(v));

function harness(opts = {}) {
  const bag = new Map();
  const store = {
    get(k, d) { return bag.has(k) ? bag.get(k) : d; },
    set(k, v) { bag.set(k, v); return true; },
  };
  const writes = [];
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
    btoa,
    atob,
    URL,
    location,
    history,
    Teams: { LIST: (opts.teams || ["mercedes", "ferrari"]).map((id) => ({ id })) },
    Liveries: { FIELDS: opts.liveryFields, forTeam: () => (opts.catalog || ["default"]).map((id) => ({ id })) },
    Tracks: {
      LIST: (opts.tracks || ["monza", "spa"]).map((id) => ({ id, name: id.toUpperCase() })),
      SEASON: (opts.tracks || ["monza", "spa"]).map((id) => ({ id, name: id.toUpperCase() })),
    },
    Career: {
      data: () => opts.career || null,
      load: () => opts.career || null,
      ...(opts.calendar ? { calendar: () => opts.calendar.map((id) => ({ id, name: id.toUpperCase() })) } : {}),
      ...(opts.careerApi || {}),
    },
    DailyChallenge: {
      prevDay: (day) => {
        const d = new Date(day + "T00:00:00Z");
        d.setUTCDate(d.getUTCDate() - 1);
        return d.toISOString().slice(0, 10);
      },
      plan: (day) => ({ day, trackId: "monza", trackName: "Monza" }),
    },
  };
  if (opts.SetupTune) sandbox.SetupTune = opts.SetupTune;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/car/custom-liveries.js"), "utf8"), ctx, { filename: absSrc("js/car/custom-liveries.js") });
  // ShareCode's livery sanitiser is SettingsExport._core.cleanLivery (#7052): load the real one.
  sandbox.Log = { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false };
  ensureM4(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/settings-export.js"), "utf8"), ctx, { filename: absSrc("js/ui/settings-export.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, SRC), "utf8"), ctx, { filename: absSrc(SRC) });
  const ShareCode = sandbox.module.exports || vm.runInContext("ShareCode", ctx);
  return { ShareCode, store, bag, location, writes, sandbox };
}

test("setup encode/decode round-trip", () => {
  const { ShareCode } = harness();
  const tune = { arbF: 7, arbR: 6, rideF: 22, rideR: 62, brakeBias: 56 };
  const encoded = ShareCode.encode("setup", { team: "mercedes", tune });
  assert.equal(encoded.ok, true);
  assert.match(encoded.code, /^APXS1\.p\.[A-Za-z0-9_-]+$/);
  assert.equal(encoded.url, "https://example.test/f1-game/#share=" + encoded.code);
  const decoded = ShareCode.decode(encoded.code);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.kind, "setup");
  assert.equal(decoded.team, "mercedes");
  assert.deepEqual(j(decoded.tune), tune);
});

test("livery encode/decode keeps colours", () => {
  const { ShareCode } = harness();
  const liv = { id: "mine", name: "Mine", c1: [1, 0, 0], c2: [0, 0, 1], finish: "gloss" };
  const encoded = ShareCode.encode("livery", { team: "ferrari", id: "mine", livery: liv });
  assert.equal(encoded.ok, true);
  assert.match(encoded.code, /^APXL1\.p\./);
  const decoded = ShareCode.decode(encoded.code);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.team, "ferrari");
  assert.equal(decoded.id, "mine");
  assert.deepEqual(j(decoded.livery.c1), [1, 0, 0]);
});

test("a fully customized editor livery round-trips every optional paint field", () => {
  const editor = fs.readFileSync(path.join(ROOT, "js/garage/setup-sheet.js"), "utf8");
  const ctx = vm.createContext({ hexToRgb: () => [0.2, 0.4, 0.6] });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/car/liveries.js"), "utf8"), ctx, { filename: absSrc("js/car/liveries.js") });
  vm.runInContext(editor.slice(editor.indexOf("const LIV_DRAFT_COLORS"), editor.indexOf("const LIV_ROW_HINT")) +
    editor.slice(editor.indexOf("function livDraftTo("), editor.indexOf("function csTabId(")), ctx, { filename: absSrc("js/garage/setup-sheet.js") });
  const optional = vm.runInContext(`(() => {
    const d = Object.assign({ wingCarbon: "carbon", sponsors: "clean", tcam: "black", coverVents: "gills" },
      Object.fromEntries(LIV_DRAFT_COLORS.map(k => [k, "#336699"])));
    for (const k in LIV_DRAFT_PILLS) {
      if (k === "finish" || /Finish$/.test(k)) d[k] = "satin";
      else if (/^pattern/.test(k) && /^\\d+$/.test(LIV_DRAFT_PILLS[k])) d[k] = String(+LIV_DRAFT_PILLS[k] === 100 ? 99 : +LIV_DRAFT_PILLS[k] + 1);
      else if (/^decal/.test(k)) d[k] = "off";
    }
    return livDraftTo(d, false);
  })()`, ctx);
  assert.ok(Object.keys(optional).length > 64, "fixture exercises the previous truncation boundary");
  const fields = vm.runInContext("Liveries.FIELDS", ctx);
  const { ShareCode } = harness({ liveryFields: fields });
  const livery = { id: "mine", c1: [1, 0, 0], c2: [0, 0, 1], ...optional };
  const encoded = ShareCode.encode("livery", { team: "ferrari", id: "mine", livery });
  assert.equal(encoded.ok, true);
  const decoded = ShareCode.decode(encoded.code);
  assert.equal(decoded.ok, true);
  assert.deepEqual(j(decoded.livery), j(livery));
  const oversized = { ...livery };
  for (let i = 0; i < 500; i++) oversized["extra" + i] = "satin";
  const bounded = ShareCode.decode(ShareCode.encode("livery", { team: "ferrari", id: "mine", livery: oversized }).code);
  assert.equal(bounded.ok, true);
  assert.ok(Object.keys(bounded.livery).length < Object.keys(oversized).length, "hostile additive fields remain bounded");
});

test("daily encode/decode", () => {
  const { ShareCode } = harness();
  const encoded = ShareCode.encode("daily", {
    day: "2026-10-10", track: "monza", trackName: "Monza", weather: "dry",
    best: 81.234, medal: "gold", streak: 3, class: "standard",
  });
  assert.equal(encoded.ok, true);
  assert.match(encoded.code, /^APXD1\.p\./);
  const decoded = ShareCode.decode(encoded.code);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.day, "2026-10-10");
  assert.equal(decoded.best, 81.234);
  assert.equal(decoded.streak, 3);
  // #8619: an Evening Run or Weekly Cup result never encodes as a daily code (it would restage the plain Daily).
  assert.equal(ShareCode.encode("daily", { day: "2026-10-10", track: "monza", best: 74.25, evening: true }).ok, false);
  assert.equal(ShareCode.encode("daily", { day: "2026-10-10", track: "monza", best: 74.25, weekly: true }).ok, false);
});

// #5887 (audit A4): a daily link from another day opens the recipient's own daily (title-flow
// openDaily), so the toast must not name the sender's circuit.
test("a daily link from another day says it has ended; today's names its circuit", () => {
  const { ShareCode, store } = harness();
  for (const [day, msg] of [["2026-10-26", "That daily challenge has ended — here is today's."],
    ["2026-10-27", "Daily challenge — MONZA."]]) {
    const decoded = ShareCode.decode(ShareCode.encode("daily", { day, track: "monza", trackName: "Monza", best: 81.2 }).code);
    let opened = 0;
    const result = ShareCode.apply(decoded, { store, today: "2026-10-27", openDaily: () => opened++ });
    assert.equal(opened, 1, day);
    assert.equal(ShareCode.messageFor(result), msg, day);
  }
});

test("a daily link from tomorrow says it has not started yet; a past day still says ended (#14884)", () => {
  const { ShareCode, store } = harness();
  const today = "2026-10-27";
  for (const [day, msg] of [["2026-10-28", "That daily challenge has not started for you yet — here is today's."],
    ["2026-10-26", "That daily challenge has ended — here is today's."]]) {
    const decoded = ShareCode.decode(ShareCode.encode("daily", { day, track: "monza", trackName: "Monza", best: 81.2 }).code);
    let opened = 0;
    const result = ShareCode.apply(decoded, { store, today, openDaily: () => opened++ });
    assert.equal(opened, 1, day);
    assert.equal(ShareCode.messageFor(result), msg, day);
    assert.equal(result.future, day > today);
    assert.equal(result.expired, day < today);
  }
});

test("corrupt and unknown-team codes are refused", () => {
  const { ShareCode } = harness();
  assert.equal(ShareCode.decode("APXS1.p.not-valid").ok, false);
  const bad = ShareCode.encode("setup", { team: "imaginary", tune: { arbF: 1, arbR: 1, rideF: 15, rideR: 40, brakeBias: 50 } });
  assert.equal(bad.ok, false);
});

test("apply setup writes store and never calls startRace", () => {
  const { ShareCode, store } = harness();
  const encoded = ShareCode.encode("setup", {
    team: "mercedes",
    tune: { arbF: 8, arbR: 5, rideF: 20, rideR: 60, brakeBias: 55 },
  });
  const decoded = ShareCode.decode(encoded.code);
  let starts = 0;
  let garage = 0;
  const applied = ShareCode.apply(decoded, {
    store,
    startRace: () => { starts++; },
    openGarage: () => { garage++; },
    selectTeam: () => {},
  });
  assert.equal(applied.ok, true);
  assert.equal(starts, 0);
  assert.equal(garage, 1);
  assert.deepEqual(store.get("setup.mercedes"), decoded.tune);
});

test("#5036: a setup share code applies to the ACTIVE sheet (SetupTune.keyFor), stamped for a career", () => {
  const { ShareCode, store } = harness({ SetupTune: {
    keyFor: (t) => "careerSetup.driver.0." + t,
    stamp: (_t, v) => Object.assign({}, v, { seed: 7 }),
  } });
  const tune = { arbF: 8, arbR: 5, rideF: 20, rideR: 60, brakeBias: 55 };
  const decoded = ShareCode.decode(ShareCode.encode("setup", { team: "mercedes", tune }).code);
  assert.equal(ShareCode.apply(decoded, { store, openGarage() {}, selectTeam() {} }).ok, true);
  assert.deepEqual(store.get("careerSetup.driver.0.mercedes"), Object.assign({}, decoded.tune, { seed: 7 }));
  assert.equal(store.get("setup.mercedes"), undefined, "the free-play sheet is untouched");
});

test("hash consumer clears #share= and does not invoke startRace", async () => {
  const { ShareCode, store, location, writes } = harness();
  const encoded = ShareCode.encode("livery", {
    team: "ferrari", id: "default",
  });
  location.hash = "#share=" + encoded.code;
  location.href = "https://example.test/f1-game/" + location.hash;
  let starts = 0;
  const result = await ShareCode.consumeHash({
    apply: (decoded) => ShareCode.apply(decoded, {
      store,
      startRace: () => { starts++; },
      openGarage: () => {},
      selectTeam: () => {},
    }),
  });
  assert.equal(result.ok, true);
  assert.equal(starts, 0);
  assert.equal(writes.length, 1);
  assert.equal(new URL(writes[0].href).hash, "");
});

test("title-flow source never calls startRace from share apply hooks", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/ui/title-flow.js"), "utf8");
  assert.match(src, /ShareCode\.consumeHash/);
  assert.match(src, /startRace:\s*\(\)\s*=>\s*\{\s*started\.n\+\+;?\s*\}/);
  assert.doesNotMatch(src, /openDaily:\s*\([^)]*\)\s*=>\s*\{[^}]*G\.startRace/);
});

test("lastSession round-trips and continueHint prefers career then daily then session", () => {
  const { ShareCode, store } = harness({ career: null });
  assert.equal(ShareCode.recordSession(store, { trackId: "spa", session: "tt", trackName: "Spa" }), true);
  const last = ShareCode.lastSession(store);
  assert.equal(last.trackId, "spa");
  assert.equal(last.session, "tt");

  const withCareer = harness({
    career: { year: 2026, season: { round: 2 }, team: "mercedes", flavour: "driver" },
  });
  const hintC = withCareer.ShareCode.continueHint({
    store: withCareer.store,
    daily: null,
  });
  assert.equal(hintC.kind, "career");

  const day = new Date().toISOString().slice(0, 10);
  const withDaily = harness({ career: null });
  withDaily.ShareCode.recordSession(withDaily.store, { trackId: "spa", session: "race" });
  const hintD = withDaily.ShareCode.continueHint({
    store: withDaily.store,
    daily: {
      dayKey: () => day,
      data: () => ({ days: {}, streak: { count: 4, last: day } }),
      liveStreak: () => 4,
      today: () => null,
    },
  });
  assert.equal(hintD.kind, "daily");
  assert.match(hintD.sub, /STREAK 4/);

  const hintS = withDaily.ShareCode.continueHint({
    store: withDaily.store,
    daily: {
      dayKey: () => day,
      data: () => ({ days: { [day]: { best: 80, laps: 1 } }, streak: { count: 4, last: day } }),
      liveStreak: () => 4,
      today: () => ({ best: 80, laps: 1 }),
    },
  });
  assert.equal(hintS.kind, "session");
});

test("CONTINUE names the saved time-trial lap, and a save from before #16327 still loads", () => {
  const { ShareCode, store, bag } = harness({ career: null });
  const hint = () => ShareCode.continueHint({ store, daily: null });
  ShareCode.recordSession(store, { trackId: "monza", session: "tt", trackName: "Monza", time: 94.2 });
  assert.equal(ShareCode.lastSession(store).time, 94.2);
  assert.equal(hint().sub, "MONZA · 1:34.2");
  assert.equal(hint().detail, "MONZA · 1:34.2, start this time trial");
  ShareCode.recordSession(store, { trackId: "monza", session: "tt", trackName: "Monza", time: 59.96 });
  assert.equal(hint().sub, "MONZA · 1:00.0", "rounding carries into the minute");
  // Written by an older build: no time, so the old label and the picker.
  bag.set("lastSession", { trackId: "monza", session: "tt", flow: "gp", trackName: "Monza", at: 1 });
  assert.equal(ShareCode.lastSession(store).time, null);
  assert.equal(ShareCode.lastSession(store).trackId, "monza");
  assert.equal(hint().sub, "MONZA · TIME TRIAL");
  for (const time of [0, -3, Infinity, NaN, "94", null]) {
    ShareCode.recordSession(store, { trackId: "monza", session: "tt", time });
    assert.equal(ShareCode.lastSession(store).time, null, String(time));
  }
  ShareCode.recordSession(store, { trackId: "monza", session: "race", time: 94.2 });
  assert.equal(ShareCode.lastSession(store).time, null, "a race has no lap to beat");
  // Career still takes the button first.
  const c = harness({ career: { year: 2026, season: { round: 2 }, team: "mercedes", flavour: "driver" } });
  c.ShareCode.recordSession(c.store, { trackId: "monza", session: "tt", time: 94.2 });
  assert.equal(c.ShareCode.continueHint({ store: c.store, daily: null }).kind, "career");
});

// #2160: the career CONTINUE subtitle named Tracks.SEASON (the build's calendar), so a
// save stamped with another calendar showed a different circuit and round count from
// the career hub, which reads Career.calendar().
test("career continueHint names the save's own calendar, not the build's Tracks.SEASON", () => {
  const { ShareCode, store } = harness({
    tracks: ["monza", "spa", "suzuka", "imola"],
    calendar: ["imola", "suzuka", "baku"],
    career: { year: 2026, season: { round: 1 }, team: "mercedes", flavour: "driver" },
  });
  const hint = ShareCode.continueHint({ store, daily: null });
  assert.equal(hint.kind, "career");
  assert.equal(hint.title, "CONTINUE CAREER");
  assert.equal(hint.sub, "R2 · SUZUKA");
  assert.equal(hint.detail, "round 2 of 3, SUZUKA");
  const last = harness({
    tracks: ["monza", "spa", "suzuka", "imola"],
    calendar: ["imola", "suzuka"],
    career: { year: 2026, season: { round: 2 }, team: "mercedes", flavour: "driver" },
  });
  assert.equal(last.ShareCode.continueHint({ store: last.store, daily: null }).sub, "REVIEW 2026 SEASON");
});

test("career continueHint names a My Team save's pending teammate decision", () => {
  const { ShareCode, store } = harness({
    career: { year: 2027, season: { round: 0 }, flavour: "myteam",
      myTeamIdentity: { customTeam: { name: "Apex Racing" } } },
    careerApi: { hirePending: () => ({ kind: "renew" }) },
  });
  const hint = ShareCode.continueHint({ store, daily: null });
  assert.equal(hint.title, "CONTINUE MY TEAM");
  assert.equal(hint.sub, "SIGN A TEAMMATE · APEX RACING");
  assert.equal(hint.detail, "Apex Racing, sign a teammate");
});

// #14943: the last rollover can leave hire.pending on a career the cap (or RETIRE) already sealed.
test("#14943: an ended career continueHint is CAREER COMPLETE, not SIGN A TEAMMATE", () => {
  const endedTeam = harness({
    career: { year: 2031, season: { round: 0 }, flavour: "myteam",
      ended: { reason: "cap", year: 2031 },
      myTeamIdentity: { customTeam: { name: "Apex Racing" } } },
    careerApi: { hirePending: () => ({ kind: "renew" }) },
  });
  const hint = endedTeam.ShareCode.continueHint({ store: endedTeam.store, daily: null });
  assert.equal(hint.kind, "career");
  assert.equal(hint.title, "CONTINUE MY TEAM");
  assert.equal(hint.sub, "CAREER COMPLETE · APEX RACING");
  assert.equal(hint.detail, "Apex Racing, career complete");

  const retired = harness({
    tracks: ["monza", "spa", "suzuka"],
    calendar: ["imola", "suzuka"],
    career: { year: 2026, season: { round: 2 }, team: "mercedes", flavour: "driver",
      ended: { reason: "retired", year: 2026 } },
  });
  const retiredHint = retired.ShareCode.continueHint({ store: retired.store, daily: null });
  assert.equal(retiredHint.kind, "career");
  assert.equal(retiredHint.title, "CONTINUE CAREER");
  assert.equal(retiredHint.sub, "CAREER COMPLETE");
  assert.equal(retiredHint.detail, "career complete");
});

// #2155: an unfinished YESTERDAY daily card staged TODAY's daily (title-menu dropped hint.day,
// and every other path — share codes, the picker chip — deliberately replays only today).
// The card is retired: CONTINUE never offers a past day it cannot open.
test("continueHint never offers yesterday's daily", () => {
  const day = new Date().toISOString().slice(0, 10);
  const d = new Date(day + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - 1);
  const y = d.toISOString().slice(0, 10);
  const h = harness({ career: null });
  const daily = (streak) => ({
    dayKey: () => day,
    data: () => ({ days: { [y]: { best: null, laps: 3 } }, streak: { count: streak, last: y } }),
    liveStreak: () => streak,
    today: () => null,
  });
  const none = h.ShareCode.continueHint({ store: h.store, daily: daily(0) });
  assert.equal(none, null, "no streak and no last session: no CONTINUE card");
  const live = h.ShareCode.continueHint({ store: h.store, daily: daily(2) });
  assert.equal(live.kind, "daily");
  assert.equal(live.day, day, "the daily CONTINUE card is today's, which is what the title stages");
  assert.doesNotMatch(live.sub, /YESTERDAY/);
});

// Round-3 hunt 6-F1: the livery branch did next.slice(0, 32) — a player with 40 custom
// liveries lost 33–40 for good and the shared one (appended last) was cut too, while the
// pick pointed at it and the toast said "Livery loaded". At the cap it now refuses whole.
test("a livery code never trims the player's customs; at the cap it refuses honestly", async () => {
  const { ShareCode, store, location, writes } = harness();
  const mine = Array.from({ length: 40 }, (_, i) => ({ id: "c" + i, c1: [1, 0, 0], c2: [0, 0, 1] }));
  store.set("livery.custom.ferrari", mine);
  store.set("livery.ferrari", "c3");
  const shared = { id: "custom_friend", c1: [0, 1, 0], c2: [1, 1, 1] };
  const encoded = ShareCode.encode("livery", { team: "ferrari", id: shared.id, livery: shared });
  location.hash = "#share=" + encoded.code;
  location.href = "https://example.test/f1-game/" + location.hash;
  const notices = [];
  await ShareCode.consumeHash({
    apply: (d) => ShareCode.apply(d, { store, openGarage() {}, selectTeam() {} }),
    notify: (msg, result) => notices.push({ msg, ok: result.ok }),
  });
  const after = store.get("livery.custom.ferrari");
  assert.equal(after.length, 40, "no custom livery deleted");
  assert.deepEqual(after.map((l) => l.id), mine.map((l) => l.id));
  assert.equal(store.get("livery.ferrari"), "c3", "selection untouched when refused");
  assert.equal(notices.length, 1);
  assert.equal(notices[0].ok, false);
  assert.doesNotMatch(notices[0].msg, /Livery loaded/);
  assert.match(notices[0].msg, /not added .*32-livery limit/);
  assert.equal(writes.length, 0, "#14806: refused apply keeps #share= for retry");
  assert.match(location.hash, /^#share=/);

  // Under the cap: the shared livery is stored AND selected; re-sharing it replaces in place.
  store.set("livery.custom.ferrari", mine.slice(0, 10));
  const ok = ShareCode.apply(ShareCode.decode(encoded.code), { store });
  assert.equal(ok.ok, true);
  const got = store.get("livery.custom.ferrari");
  assert.equal(got.length, 11);
  assert.ok(got.some((l) => l.id === shared.id));
  assert.equal(store.get("livery.ferrari"), shared.id);
  ShareCode.apply(ShareCode.decode(encoded.code), { store });
  assert.equal(store.get("livery.custom.ferrari").length, 11);
});

test("a shared custom livery that collides with the catalog is renamed and selected", () => {
  const { ShareCode, store } = harness({ catalog: ["default", "special"] });
  const imported = { id: "default", c1: [1, 0, 1], c2: [0, 1, 1] };
  const decoded = ShareCode.decode(ShareCode.encode("livery", {
    team: "ferrari", id: imported.id, livery: imported,
  }).code);
  assert.equal(ShareCode.apply(decoded, { store }).ok, true);
  const kept = store.get("livery.custom.ferrari");
  assert.equal(kept[0].id, "default_imported");
  assert.deepEqual(j(kept[0].c1), [1, 0, 1]);
  assert.equal(store.get("livery.ferrari"), "default_imported");
});

test("catalog-collision import preserves an unrelated custom using the synthesized suffix", () => {
  const { ShareCode, store } = harness({ catalog: ["default"] });
  const own = { id: "default_imported", name: "Mine", c1: [0, 1, 0], c2: [0, 0, 1] };
  store.set("livery.custom.ferrari", [own]);
  const shared = { id: "default", name: "Friend", c1: [1, 0, 1], c2: [1, 1, 0] };
  const decoded = ShareCode.decode(ShareCode.encode("livery", { team: "ferrari", id: "default", livery: shared }).code);
  assert.equal(ShareCode.apply(decoded, { store }).ok, true);
  const after = store.get("livery.custom.ferrari");
  assert.deepEqual(after.map((l) => l.id), ["default_imported", "default_imported_2"]);
  assert.deepEqual(j(after[0]), own, "the suffix alone cannot authorize replacement");
  assert.equal(store.get("livery.ferrari"), "default_imported_2");
  assert.equal(ShareCode.apply(decoded, { store }).ok, true, "identical re-import replaces its repaired copy");
  assert.equal(store.get("livery.custom.ferrari").length, 2);
  assert.equal(store.get("livery.ferrari"), "default_imported_2", "re-import keeps the repaired paint selected");
});

test("selected-only livery share falls back when its id is absent", () => {
  const { ShareCode, store } = harness({ catalog: ["default"] });
  store.set("livery.custom.ferrari", [{ id: "own", c1: [1, 0, 0], c2: [0, 0, 1] }]);
  const decoded = ShareCode.decode(ShareCode.encode("livery", { team: "ferrari", id: "stale_v3" }).code);
  assert.equal(ShareCode.apply(decoded, { store }).ok, true);
  assert.equal(store.get("livery.ferrari"), "default");
  assert.equal(store.get("livery.custom.ferrari").length, 1, "unrelated paint is untouched");
});

// Round-3 hunt 6-F2: opening a #share= setup/livery link replaced the team's stored
// sheet / livery pick with no way back. apply() now keeps the previous values, the
// toast says so, and pasting UNDO (SETTINGS › FILES) restores them. A link cannot undo.
test("a setup code keeps the player's previous sheet and UNDO restores it", async () => {
  const { ShareCode, store, bag, location } = harness();
  const own = { arbF: 3, arbR: 4, rideF: 30, rideR: 70, brakeBias: 58 };
  store.set("setup.ferrari", own);
  const encoded = ShareCode.encode("setup", { team: "ferrari", tune: { arbF: 11, arbR: 11, rideF: 15, rideR: 40, brakeBias: 62 } });
  location.hash = "#share=" + encoded.code;
  location.href = "https://example.test/f1-game/" + location.hash;
  const notices = [];
  await ShareCode.consumeHash({
    apply: (d) => ShareCode.apply(d, { store, openGarage() {}, selectTeam() {} }),
    notify: (msg) => notices.push(msg),
  });
  assert.equal(store.get("setup.ferrari").arbF, 11, "the shared sheet is applied");
  assert.match(notices[0], /UNDO/, "the toast names the way back");
  // #share=UNDO is not a door: only a pasted word undoes.
  location.hash = "#share=UNDO";
  location.href = "https://example.test/f1-game/" + location.hash;
  assert.equal((await ShareCode.consumeHash({ apply: (d) => ShareCode.apply(d, { store }) })).ok, false);
  assert.equal(store.get("setup.ferrari").arbF, 11);
  const undone = ShareCode.apply(ShareCode.decode("undo"), { store });
  assert.equal(undone.ok, true);
  assert.deepEqual(j(store.get("setup.ferrari")), own);
  assert.equal(ShareCode.apply(ShareCode.decode("UNDO"), { store }).ok, false, "one-deep");
  // A team with no sheet of its own goes back to having none.
  ShareCode.apply(ShareCode.decode(ShareCode.encode("setup", { team: "mercedes", tune: own }).code), { store });
  ShareCode.apply(ShareCode.decode("UNDO"), { store });
  assert.equal(bag.get("setup.mercedes"), undefined);
});

// #5896 (decision A): each link overwrote the one undo record, so a second link (or the same
// link twice) left UNDO restoring the first link's sheet and the player's own was gone.
test("a second or repeated link keeps the player's own setup as the undo point", () => {
  const { ShareCode, store } = harness();
  const own = { arbF: 3, arbR: 4, rideF: 30, rideR: 70, brakeBias: 58 };
  const a = { arbF: 11, arbR: 11, rideF: 15, rideR: 40, brakeBias: 62 };
  const b = { arbF: 7, arbR: 2, rideF: 20, rideR: 50, brakeBias: 55 };
  const link = (tune) => ShareCode.decode(ShareCode.encode("setup", { team: "ferrari", tune }).code);
  store.set("setup.ferrari", own);
  assert.equal(ShareCode.apply(link(a), { store }).ok, true);
  const first = j(store.get("shareUndo"));
  assert.equal(ShareCode.apply(link(a), { store }).ok, true, "the same link again still loads");
  assert.deepEqual(j(store.get("shareUndo")), first, "a link that changes nothing leaves the undo record alone");
  assert.equal(ShareCode.apply(link(b), { store }).ok, true);
  assert.deepEqual(j(store.get("setup.ferrari")), b);
  assert.equal(ShareCode.apply(ShareCode.decode("UNDO"), { store }).ok, true);
  assert.deepEqual(j(store.get("setup.ferrari")), own, "UNDO restores the player's own sheet, not link A");
});

test("a sheet the player edited after a link is the new undo point; other links' keys stay undoable", () => {
  const { ShareCode, store, bag } = harness();
  const own = { arbF: 3, arbR: 4, rideF: 30, rideR: 70, brakeBias: 58 };
  const edited = { arbF: 9, arbR: 9, rideF: 25, rideR: 45, brakeBias: 60 };
  const link = (team, tune) => ShareCode.decode(ShareCode.encode("setup", { team, tune }).code);
  store.set("setup.ferrari", own);
  ShareCode.apply(link("ferrari", { arbF: 11, arbR: 11, rideF: 15, rideR: 40, brakeBias: 62 }), { store });
  store.set("setup.ferrari", edited);   // the player's own garage edit confirms the import
  ShareCode.apply(link("ferrari", { arbF: 1, arbR: 1, rideF: 10, rideR: 30, brakeBias: 50 }), { store });
  ShareCode.apply(link("mercedes", own), { store });
  assert.equal(ShareCode.apply(ShareCode.decode("UNDO"), { store }).ok, true);
  assert.deepEqual(j(store.get("setup.ferrari")), edited, "their edit, not the pre-link sheet");
  assert.equal(bag.get("setup.mercedes"), undefined, "the later link's team is undone too");
});

// Round-3 hunt 6-F3: lastSession kept any flow string and CONTINUE restored it into the
// FREE picker — a season round came back with seasonMode on, a deleted career's "career"
// with isCareer() true and no save. Only free play's flow is recorded or restored.
test("CONTINUE's lastSession never carries a season or career flow", () => {
  const { ShareCode, store, bag } = harness();
  ShareCode.recordSession(store, { trackId: "monza", flow: "season" });
  assert.equal(ShareCode.lastSession(store).flow, "gp");
  bag.set("lastSession", { trackId: "monza", session: "race", flow: "career" });
  assert.equal(ShareCode.lastSession(store).flow, "gp");
  const menu = fs.readFileSync(path.join(ROOT, "js/ui/title-menu.js"), "utf8");
  assert.doesNotMatch(menu, /G\.flow\s*=\s*hint\.session\.flow/, "CONTINUE does not trust the stored flow");
});

// Real GameStore deliberately updates its cache even when localStorage refuses.
function quotaHarness() {
  const disk = new Map();
  let refuse = () => false;
  const storage = {
    get length() { return disk.size; },
    key(i) { return [...disk.keys()][i] || null; },
    getItem(k) { return disk.get(k) ?? null; },
    setItem(k, v) { if (refuse(k, v, false)) throw Object.assign(new Error("full"), { name: "QuotaExceededError" }); disk.set(k, v); },
    removeItem(k) { if (refuse(k, undefined, true)) throw Object.assign(new Error("blocked"), { name: "SecurityError" }); disk.delete(k); },
  };
  function reload() {
    const { ShareCode, sandbox } = harness();
    sandbox.localStorage = storage;
    sandbox.Log = { warn() {}, info() {} };
    sandbox.SaveMigrate = { migrateCareer() {}, CAREER_V: 1 };
    const ctx = vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/store.js"), "utf8"), ctx, { filename: absSrc("js/core/store.js") });
    return { ShareCode, store: vm.runInContext("GameStore.store", ctx) };
  }
  return { reload, fail(fn) { refuse = fn; }, disk };
}
const oldTune = { arbF: 3, arbR: 4, rideF: 30, rideR: 70, brakeBias: 58 };
const newTune = { ...oldTune, arbF: 11 };
const setupImport = (ShareCode) => ShareCode.decode(ShareCode.encode("setup", { team: "ferrari", tune: newTune }).code);

test("UNDO preserves garage paint saved after the link, even across a failed setup restore", () => {
  const q = quotaHarness();
  let { ShareCode, store } = q.reload();
  store.set("setup.ferrari", oldTune);
  const livery = { id: "friend", c1: [0, 1, 0], c2: [1, 1, 1] };
  const code = ShareCode.encode("livery", { team: "ferrari", id: livery.id, livery }).code;
  assert.equal(ShareCode.apply(ShareCode.decode(code), { store }).ok, true);
  assert.equal(ShareCode.apply(setupImport(ShareCode), { store }).ok, true);
  const edited = [...store.get("livery.custom.ferrari"), { ...livery, id: "mine", c1: [1, 0, 0] }];
  store.set("livery.custom.ferrari", edited);
  store.set("livery.ferrari", "mine");
  ({ ShareCode, store } = q.reload());
  q.fail((k) => k === "apex26.setup.ferrari");
  assert.equal(ShareCode.undo(store).reason, "undo-restore-failed");
  q.fail(() => false);
  ({ ShareCode, store } = q.reload());
  assert.equal(ShareCode.undo(store).ok, true);
  ({ store } = q.reload());
  assert.deepEqual(j(store.get("setup.ferrari")), oldTune);
  assert.equal(store.get("livery.ferrari"), "mine");
  assert.deepEqual(j(store.get("livery.custom.ferrari")), j(edited));
});

test("UNDO with only an edited sheet left reports nothing to undo and keeps the edit", () => {
  const q = quotaHarness(), { ShareCode, store } = q.reload();
  assert.equal(ShareCode.apply(setupImport(ShareCode), { store }).ok, true);
  const edited = { ...newTune, arbR: 8 };
  store.set("setup.ferrari", edited);
  assert.equal(ShareCode.apply(ShareCode.decode("UNDO"), { store }).reason, "nothing-to-undo");
  assert.deepEqual(j(q.reload().store.get("setup.ferrari")), edited);
});

test("quota-refused backup never overwrites setup or prior recovery, even after reload/retry", () => {
  const q = quotaHarness();
  let { ShareCode, store } = q.reload();
  store.set("setup.ferrari", oldTune);
  const prior = { keys: ["setup.mercedes"], prev: { "setup.mercedes": oldTune } };
  store.set("shareUndo", prior);
  q.fail((k) => k === "apex26.shareUndo");
  let opened = 0;
  const result = ShareCode.apply(setupImport(ShareCode), { store, openGarage() { opened++; } });
  assert.equal(result.reason, "undo-save-failed");
  assert.equal(opened, 0);
  assert.deepEqual(j(store.get("setup.ferrari")), oldTune);
  assert.deepEqual(j(store.get("shareUndo")), prior);
  q.fail(() => false);
  store.retryFailed();
  ({ ShareCode, store } = q.reload());
  assert.deepEqual(j(store.get("setup.ferrari")), oldTune);
  assert.deepEqual(j(store.get("shareUndo")), prior);
});

test("partial livery durability rolls back session values and keeps reload recovery", () => {
  const q = quotaHarness();
  let { ShareCode, store } = q.reload();
  const own = [{ id: "own", c1: [1, 0, 0], c2: [0, 0, 1] }];
  store.set("livery.custom.ferrari", own);
  store.set("livery.ferrari", "own");
  // Customs persist, selection fails, and rollback of the customs then fails.
  let customsWrites = 0;
  q.fail((k) => k === "apex26.livery.ferrari" || (k === "apex26.livery.custom.ferrari" && ++customsWrites > 1));
  const livery = { id: "friend", c1: [0, 1, 0], c2: [1, 1, 1] };
  const decoded = ShareCode.decode(ShareCode.encode("livery", { team: "ferrari", id: livery.id, livery }).code);
  assert.equal(ShareCode.apply(decoded, { store }).reason, "import-save-failed");
  assert.deepEqual(j(store.get("livery.custom.ferrari")), own);
  assert.equal(store.get("livery.ferrari"), "own");
  ({ ShareCode, store } = q.reload());
  assert.equal(store.get("livery.custom.ferrari").length, 2, "partial disk write really happened");
  const recovery = j(store.get("shareUndo"));
  assert.equal(recovery.pending, true);
  assert.equal(ShareCode.apply(setupImport(ShareCode), { store }).reason, "recovery-pending");
  assert.deepEqual(j(store.get("shareUndo")), recovery);
  q.fail(() => false);
  assert.equal(ShareCode.undo(store).ok, true);
  ({ store } = q.reload());
  assert.deepEqual(j(store.get("livery.custom.ferrari")), own);
  assert.equal(store.get("livery.ferrari"), "own");
});

test("Undo retains recovery across failed restore and failed cleanup, then retries", () => {
  const q = quotaHarness();
  let { ShareCode, store } = q.reload();
  store.set("setup.ferrari", oldTune);
  assert.equal(ShareCode.apply(setupImport(ShareCode), { store }).ok, true);
  q.fail((k) => k === "apex26.setup.ferrari");
  assert.equal(ShareCode.undo(store).reason, "undo-restore-failed");
  assert.ok(store.get("shareUndo"));
  ({ ShareCode, store } = q.reload());
  assert.deepEqual(j(store.get("setup.ferrari")), newTune);
  q.fail((k, _v, deleting) => k === "apex26.shareUndo" && deleting);
  assert.equal(ShareCode.undo(store).reason, "undo-cleanup-failed");
  assert.ok(store.get("shareUndo"), "failed deletion must not hide cached recovery");
  ({ ShareCode, store } = q.reload());
  assert.deepEqual(j(store.get("setup.ferrari")), oldTune);
  assert.ok(store.get("shareUndo"));
  q.fail(() => false);
  assert.equal(ShareCode.undo(store).ok, true);
  assert.equal(q.reload().store.get("shareUndo", null), null);
});

test("partial multi-key Undo blocks replacement after reload; completed imports keep the undo point", () => {
  const q = quotaHarness();
  let { ShareCode, store } = q.reload();
  const own = [{ id: "own", c1: [1, 0, 0], c2: [0, 0, 1] }];
  store.set("livery.custom.ferrari", own);
  store.set("livery.ferrari", "own");
  const livery = { id: "friend", c1: [0, 1, 0], c2: [1, 1, 1] };
  const decoded = ShareCode.decode(ShareCode.encode("livery", { team: "ferrari", id: livery.id, livery }).code);
  assert.equal(ShareCode.apply(decoded, { store }).ok, true);
  assert.equal(store.get("shareUndo").pending, false);
  q.fail((k) => k === "apex26.livery.ferrari");
  assert.equal(ShareCode.undo(store).reason, "undo-restore-failed");
  ({ ShareCode, store } = q.reload());
  assert.deepEqual(j(store.get("livery.custom.ferrari")), own);
  assert.equal(store.get("livery.ferrari"), "friend");
  const recovery = j(store.get("shareUndo"));
  assert.equal(ShareCode.apply(setupImport(ShareCode), { store }).reason, "recovery-pending");
  assert.deepEqual(j(store.get("shareUndo")), recovery);
  q.fail(() => false);
  assert.equal(ShareCode.undo(store).ok, true);
  assert.equal(ShareCode.apply(decoded, { store }).ok, true);
  assert.equal(ShareCode.apply(setupImport(ShareCode), { store }).ok, true, "completed recovery can be replaced");
  // #5896: the livery link's keys stay undoable beside the setup link's.
  assert.deepEqual(j(store.get("shareUndo").keys), ["livery.custom.ferrari", "livery.ferrari", "setup.ferrari"]);
});

test("failed completion marker leaves durable pending recovery; failed Undo marker changes no values", () => {
  const q = quotaHarness();
  let { ShareCode, store } = q.reload();
  store.set("setup.ferrari", oldTune);
  q.fail((k, v) => k === "apex26.shareUndo" && v && JSON.parse(v).pending === false);
  assert.equal(ShareCode.apply(setupImport(ShareCode), { store }).reason, "import-save-failed");
  assert.equal(store.get("shareUndo").pending, true);
  ({ ShareCode, store } = q.reload());
  assert.deepEqual(j(store.get("setup.ferrari")), oldTune);
  assert.equal(ShareCode.apply(setupImport(ShareCode), { store }).reason, "recovery-pending");
  q.fail(() => false);
  assert.equal(ShareCode.undo(store).ok, true);
  assert.equal(ShareCode.apply(setupImport(ShareCode), { store }).ok, true);
  const rec = j(store.get("shareUndo"));
  q.fail((k) => k === "apex26.shareUndo");
  assert.equal(ShareCode.undo(store).reason, "undo-restore-failed");
  assert.deepEqual(j(store.get("setup.ferrari")), newTune);
  assert.deepEqual(j(store.get("shareUndo")), rec);
  q.fail(() => false);
  store.retryFailed();
  assert.deepEqual(j(q.reload().store.get("shareUndo")), rec);
});

// #2191: the undo snapshot read store.get(), which falls back to GarageDefaults
// (setup.mercedes, livery.* ship there). UNDO then wrote the shipped default as a
// STORED value, pinning it so a later default change never reached the player.
test("UNDO of a setup code on an empty store leaves the key absent, not pinned to the garage default (#2191)", () => {
  const { ShareCode, sandbox } = harness();
  const disk = new Map();
  sandbox.localStorage = makeStorage(disk);
  sandbox.Log = { warn() {}, info() {}, debug() {}, error() {}, enabled: () => false };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  ensureM4(ctx);
  for (const f of ["js/data/garage-defaults.js", "js/core/hash32.js", "js/career/save-migrate.js", "js/core/store.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  }
  const store = vm.runInContext("GameStore.store", ctx);
  assert.ok(store.get("setup.mercedes", null), "the shipped default is visible through get()");
  assert.equal(store.getStored("setup.mercedes"), undefined);
  const code = ShareCode.encode("setup", { team: "mercedes", tune: { arbF: 11, arbR: 11, rideF: 15, rideR: 40, brakeBias: 62 } }).code;
  assert.equal(ShareCode.apply(ShareCode.decode(code), { store }).ok, true);
  assert.equal(store.getStored("setup.mercedes").arbF, 11);
  assert.equal(ShareCode.apply(ShareCode.decode("UNDO"), { store }).ok, true);
  assert.equal(store.getStored("setup.mercedes"), undefined, "absent again, so the shipped default keeps following releases");
});

function qrCapacity() {
  const ctx = vm.createContext({ Uint8Array, Array, Math, Object, String, Number, TextEncoder, Int8Array, Int32Array, Uint16Array, Uint32Array });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/net/qr.js"), "utf8"), ctx, { filename: absSrc("js/net/qr.js") });
  return vm.runInContext("NetQr.capacity()", ctx);
}

test("card lap codes (APXC1) round-trip in a short link that fits the QR", () => {
  const { ShareCode, location } = harness({ tracks: ["monza", "mont_tremblant"] });
  location.origin = "https://brycejmurrin.github.io"; location.pathname = "/f1-game/";
  const encoded = ShareCode.encode("lap", { track: "mont_tremblant", day: "2026-10-27", time: 81.3456, extra: "drop" });
  assert.equal(encoded.ok, true);
  assert.equal(encoded.code, "APXC1.l.mont_tremblant~20261027~81346");
  assert.ok(encoded.url.length < 120, encoded.url);
  assert.ok(encoded.url.length <= qrCapacity(), "the link fits NetQr.capacity()");
  const decoded = ShareCode.decode(encoded.url);
  assert.deepEqual(j(decoded), { ok: true, v: 1, kind: "lap", track: "mont_tremblant", day: "2026-10-27", time: 81.346 });
  assert.deepEqual(j(ShareCode.decode(encoded.code)), j(decoded));
  assert.match(ShareCode.messageFor(decoded), /^Lap challenge — MONT_TREMBLANT · BEAT 1:21\.346\.$/);
  const bare = ShareCode.encode("lap", { track: "monza" });
  assert.equal(bare.code, "APXC1.l.monza~-~-");
  assert.deepEqual(j(ShareCode.decode(bare.code)), { ok: true, v: 1, kind: "lap", track: "monza" });
  assert.equal(ShareCode.decode("APXC1.l.atlantis~-~-").reason, "unknown-track");
  for (const bad of ["APXC1.l.monza~2026~1", "APXC1.l.monza", "APXC1.l.MONZA~-~-", "APXD1.l.monza~-~-"]) {
    assert.equal(ShareCode.decode(bad).ok, false, bad);
  }
  assert.equal(ShareCode.encode("lap", { track: "atlantis" }).ok, false);
  // #10715: encode never writes a time >= 3600 s, so a code carrying one is corrupt, not a target-less challenge.
  for (const ms of ["0", "3600000", "9999999"]) assert.equal(ShareCode.decode("APXC1.l.monza~-~" + ms).ok, false, ms);
  const edge = ShareCode.decode("APXC1.l.monza~-~3599999");
  assert.equal(edge.ok, true);
  assert.equal(edge.time, 3599.999);
});

test("consuming a lap link stages only: never startRace or gridUp, and a past day never selects the Daily", async () => {
  for (const [day, expectDaily] of [["2026-10-20", false], ["2026-10-27", true]]) {
    const { ShareCode, store, location } = harness();
    const encoded = ShareCode.encode("lap", { track: "spa", day, time: 101.5 });
    location.hash = "#share=" + encoded.code;
    location.href = "https://example.test/f1-game/" + location.hash;
    const calls = [];
    const result = await ShareCode.consumeHash({
      apply: (decoded) => ShareCode.apply(decoded, {
        store, today: "2026-10-27",
        startRace: () => calls.push("startRace"), gridUp: () => calls.push("gridUp"),
        openDaily: (_d, ctx) => calls.push("daily:" + ctx.mode), openTrack: (d) => calls.push("track:" + d.track),
      }),
    });
    assert.equal(result.ok, true);
    assert.deepEqual(calls, [expectDaily ? "daily:standard" : "track:spa"], day);
    assert.equal(location.hash, "", "the fragment is consumed");
  }
});

// #15121: open-setup Daily laps carry ~open on the share-card APXC1 link only; legacy 3-field stays standard.
test("open-setup Daily lap share-card links call openDaily with mode open; other laps stay byte-identical (#15121)", () => {
  const { ShareCode, location } = harness({ tracks: ["monza", "spa", "mont_tremblant"] });
  location.origin = "https://brycejmurrin.github.io";
  location.pathname = "/f1-game/";
  const day = "2026-10-27";
  const stdDaily = ShareCode.encode("lap", { track: "spa", day, time: 81.25 });
  const openDaily = ShareCode.encode("lap", { track: "spa", day, time: 81.25, class: "open" });
  assert.equal(stdDaily.code, "APXC1.l.spa~20261027~81250");
  assert.equal(openDaily.code, "APXC1.l.spa~20261027~81250~open");
  const freePlay = ShareCode.encode("lap", { track: "monza", time: 90.012 });
  assert.equal(freePlay.code, "APXC1.l.monza~-~90012");
  assert.equal(ShareCode.encode("lap", { track: "spa", day, time: 81.25, class: "standard" }).code, stdDaily.code);
  const modes = [];
  ShareCode.apply(ShareCode.decode(openDaily.code), {
    store: { get: (_k, d) => d, set() { return true; } },
    today: day,
    openDaily: (_d, ctx) => modes.push(ctx.mode),
  });
  assert.deepEqual(modes, ["open"]);
  modes.length = 0;
  ShareCode.apply(ShareCode.decode(stdDaily.code), {
    store: { get: (_k, d) => d, set() { return true; } },
    today: day,
    openDaily: (_d, ctx) => modes.push(ctx.mode),
  });
  assert.deepEqual(modes, ["standard"], "legacy three-field link");
  for (const bad of ["APXC1.l.spa~20261027~81250~lava", "APXC1.l.spa~20261027~81250~standard"]) {
    assert.equal(ShareCode.decode(bad).ok, false, bad);
  }
  assert.equal(ShareCode.encode("lap", { track: "spa", day, time: 81.25, class: "nope" }).ok, false);
  assert.equal(ShareCode.encode("lap", { track: "monza", time: 90.012, class: "open" }).code, freePlay.code, "class without a day stays three-field");
  const long = ShareCode.encode("lap", { track: "mont_tremblant", day, time: 3599.999, class: "open" });
  assert.equal(long.ok, true);
  assert.equal(long.code, "APXC1.l.mont_tremblant~20261027~3599999~open");
  assert.ok(long.url.length < 120, long.url);
});

// #5879: a career's sheet lives under careerSetup.<flavour>.<slot>.<team>; the restore filter skipped it, so UNDO
// reported success and left the imported setup in place. Other keys stay outside the filter.
test("UNDO restores a career setup key and still skips keys outside the share-code set", () => {
  const { ShareCode, store } = harness();
  const key = "careerSetup.driver.0.ferrari", prev = { arbF: 3, arbR: 3, rideF: 30, rideR: 45, brakeBias: 58 };
  store.set(key, { arbF: 9, arbR: 9, rideF: 20, rideR: 60, brakeBias: 54 });
  store.set("career.slot0", "kept");
  store.set("shareUndo", { keys: [key, "career.slot0"], prev: { [key]: prev, "career.slot0": null }, at: 1, pending: false });
  assert.equal(ShareCode.undo(store).ok, true);
  assert.deepEqual(j(store.get(key)), prev);
  assert.equal(store.get("career.slot0"), "kept");
});

test("#5891: a lap-challenge link whose '~' was percent-encoded still opens", () => {
  const { ShareCode } = harness();
  const plain = ShareCode.decode("APXC1.l.monza~-~91234");
  assert.equal(plain.ok, true, "the plain form is accepted");
  for (const code of ["APXC1.l.monza%7E-%7E91234", "APXC1.l.monza%7e-%7e91234"]) {
    const enc = ShareCode.decode(code);
    assert.equal(enc.ok, true, code + " is accepted");
    assert.deepEqual(j(enc), j(plain), code + " decodes like the plain form");
  }
  assert.equal(ShareCode.decode("https://example.test/f1-game/#share=APXC1.l.monza%7E-%7E91234").ok, true);
  assert.equal(ShareCode.decode("APXC1.l.monza%E0%A4~-~91234").ok, false, "a malformed escape is still refused");
});

// #5879 row 3 (decision a): a My Team car reads its paint from the career save, so a livery
// code pasted in a live MY TEAM career must land there, and the quick-race keys stay untouched.
function myTeamCareer(opts = {}) {
  const identity = { "livery.custom.custom": [{ id: "old", name: "OLD", c1: [0, 0, 0], c2: [1, 1, 1] }], "livery.custom": "old" };
  const calls = [];
  const careerApi = {
    inCareer: () => true,
    identityValue: (k, d) => (Object.hasOwn(identity, k) && identity[k] != null ? identity[k] : d),
    setIdentityValues: (values) => {
      calls.push(j(values));
      if (opts.refuse) return false;
      Object.assign(identity, j(values));
      return true;
    },
  };
  return { identity, calls, careerApi, career: { flavour: "myteam" } };
}

test("a My Team career imports a livery code into the career save, not the quick-race keys", () => {
  const mt = myTeamCareer();
  const { ShareCode, store, bag } = harness({ teams: ["mercedes", "custom"], career: mt.career, careerApi: mt.careerApi });
  store.set("livery.custom", "gp-paint");
  const liv = { id: "shared", name: "SHARED", c1: [1, 0, 0], c2: [0, 0, 1] };
  const decoded = ShareCode.decode(ShareCode.encode("livery", { team: "custom", id: liv.id, livery: liv }).code);
  const result = ShareCode.apply(decoded, { store });
  assert.equal(result.ok, true);
  assert.equal(result.career, true);
  assert.equal(mt.identity["livery.custom"], "shared", "the My Team car now wears the shared livery");
  assert.deepEqual(mt.identity["livery.custom.custom"].map((l) => l.id), ["old", "shared"], "earlier career liveries kept");
  assert.equal(store.get("livery.custom"), "gp-paint", "quick-race selection untouched");
  assert.equal(bag.has("livery.custom.custom"), false, "quick-race list untouched");
  assert.equal(bag.has("shareUndo"), false, "no quick-race undo record claims this import");
  const msg = ShareCode.messageFor(result);
  assert.match(msg, /MY TEAM career/);
  assert.doesNotMatch(msg, /UNDO/, "the toast must not promise an UNDO that cannot restore career paint");
});

test("a refused career save reports failure instead of 'Livery loaded'", () => {
  const mt = myTeamCareer({ refuse: true });
  const { ShareCode, store } = harness({ teams: ["custom"], career: mt.career, careerApi: mt.careerApi });
  const liv = { id: "shared", name: "SHARED", c1: [1, 0, 0], c2: [0, 0, 1] };
  const decoded = ShareCode.decode(ShareCode.encode("livery", { team: "custom", id: liv.id, livery: liv }).code);
  const result = ShareCode.apply(decoded, { store });
  assert.equal(mt.calls.length, 1, "the career save path was asked");
  assert.equal(result.ok, false);
  assert.equal(result.reason, "career-save-failed");
  assert.equal(mt.identity["livery.custom"], "old");
  assert.equal(store.get("livery.custom", null), null, "no fallthrough into the quick-race keys");
  assert.match(ShareCode.messageFor(result), /^Livery not loaded/);
});

test("outside a My Team career a custom livery code still writes the quick-race keys", () => {
  const mt = myTeamCareer();
  mt.careerApi.inCareer = () => false;
  const { ShareCode, store } = harness({ teams: ["custom"], career: mt.career, careerApi: mt.careerApi });
  const liv = { id: "shared", name: "SHARED", c1: [1, 0, 0], c2: [0, 0, 1] };
  const decoded = ShareCode.decode(ShareCode.encode("livery", { team: "custom", id: liv.id, livery: liv }).code);
  const result = ShareCode.apply(decoded, { store });
  assert.equal(result.ok, true);
  assert.equal(result.career, undefined);
  assert.equal(store.get("livery.custom"), "shared");
  assert.equal(mt.calls.length, 0);
});

// #13596: the livery DESIGN CARD rides the unchanged APXL1 envelope. The editor's chip
// encodes the draft (id "custom" when unsaved); the friend's decode gets the same paint,
// so the card (a pure function of it, share-card-layout.test.mjs) is the same remixable design.
test("design card: the editor's APXL1 payload round-trips the paint a friend remixes", () => {
  const { ShareCode } = harness();
  const draft = { name: "Night Sweep", c1: [0.1, 0.1, 0.2], c2: [1, 0.5, 0], helmetBase: [1, 1, 1], finish: "matte" };
  const id = draft.id || "custom";
  const enc = ShareCode.encode("livery", { team: "ferrari", id, livery: Object.assign({}, draft, { id }) });
  assert.equal(enc.ok, true);
  assert.equal(enc.code.slice(0, 8), "APXL1.p.", "the share code format is unchanged");
  const decoded = ShareCode.decode(enc.url);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.team, "ferrari");
  assert.deepEqual(j(decoded.livery), j(Object.assign({}, draft, { id })));
});
