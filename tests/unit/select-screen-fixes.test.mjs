/* select-screen-fixes.test.mjs — two picker behaviours that moved the player's
 * selection without being asked (round-2 hunt, G3 and M3).
 *
 *  - G3: tapping the team you ALREADY have in the team picker is a dismiss. It
 *    used to fall through and reset the driver seat to the first free one
 *    (seat 1 -> 0), and on LEGENDS that switched to Schumacher and reseeded the
 *    tuned build.
 *  - M3: unstarring the ACTIVE circuit under the FAVOURITES filter snapped the
 *    selection to the first remaining favourite while CIRCUIT DETAIL still
 *    described the old one. The active tile now stays until another is picked.
 *
 *  - #4671: a re-open re-attaches the cached circuit tiles (re-land).
 *  - #5889: a search that hides the active circuit selects the first match.
 *    Only while typing: a rebuild with a query kept (TODAY'S CHALLENGE) must
 *    not click a match, or the row handler stops the daily it just armed.
 *  - #5062: CIRCUIT DETAIL drew its elevation strip while the modal was hidden
 *    (zero box), multiplying the buffer by dpr on every open; it now waits for
 *    the post-reveal pass.
 *
 * select-screen.js runs in a Node VM on tests/helpers/mini-dom.mjs.
 * Run: node --test tests/unit/select-screen-fixes.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { readCssSource } from "../helpers/css-source.mjs";
import { cssRules, declares, rulesFor } from "../helpers/css-rules.mjs";
import { i18nStub } from "../helpers/i18n-stub.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { ROOT } from "../helpers/root.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { ensureGameModes } from "../helpers/game-modes-vm.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { seedHash32 } from "../helpers/seed-hash32.mjs";
import { loadJs } from "../../tools/lib/game-vm.cjs";

const src = (p) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/^const\b/gm, "var");

// The DRS label helpers and drawElevProfile live in the real TrackMaps (#7052); the rest of the stub stays.
const realMaps = (dpr = 1) => {
  const sb = { devicePixelRatio: dpr, Math, Array, Object, JSON, Number, String, Map, Set, isFinite, isNaN, console };
  sb.window = sb;
  vm.runInNewContext(src("js/ui/track-maps.js"), sb, { filename: absSrc("js/ui/track-maps.js") });
  const { drsZoneWraps, drsZoneLapMetre, drsZoneRow } = sb.TrackMaps;
  return { drsZoneWraps, drsZoneLapMetre, drsZoneRow };
};

function boot(disk = {}, o = {}) {
  const dom = makeDom();
  let appearanceApplied = 0;
  dom.body.insertAdjacentHTML = () => {};
  const data = new Map(Object.entries(disk).map(([k, v]) => [k, JSON.stringify(v)]));
  const store = {
    broken: null, rev: 0, subscribe: () => () => {},
    get: (k, d) => (data.has(k) ? JSON.parse(data.get(k)) : d),
    set: (k, v) => { if (v === undefined) data.delete(k); else data.set(k, JSON.stringify(v)); store.rev++; return true; },
    rawDel: (k) => { data.delete(k); return true; },
  };
  const LIST = o.roster || [
    { id: "monza", name: "Monza", country: "Italy" },
    { id: "spa", name: "Spa", country: "Belgium" },
    { id: "imola", name: "Imola", country: "Italy", classic: true },
  ];
  const TEAMS = [
    { id: "ferrari", name: "Ferrari", color: [1, 0, 0], color2: [1, 1, 1], drivers: [{ name: "A B", code: "AAA", num: 1 }, { name: "C D", code: "CCC", num: 2 }] },
    { id: "legends", name: "Legends", legends: true, color: [1, 0, 0], color2: [1, 1, 1], drivers: [{ name: "E F", code: "EEE", num: 3 }, { name: "G H", code: "GGG", num: 4 }] },
  ];
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, Promise, Date, parseFloat, parseInt, isFinite,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: dom.document, addEventListener() {}, removeEventListener() {},
    setTimeout: () => 0, clearTimeout() {},
    getComputedStyle: () => ({ getPropertyValue: () => "", display: "flex", flexDirection: "row", gridTemplateColumns: "none", paddingTop: "0px", paddingBottom: "0px" }),
    innerWidth: 1000, innerHeight: 600, requestAnimationFrame: o.raf || (() => 0), devicePixelRatio: o.dpr || 1,
    Tracks: { LIST }, Teams: { LIST: TEAMS }, Flags: { svg: () => "" },
    AppearanceOpts: { applyAll() { appearanceApplied++; } },
    SeasonCal: { canRace: () => true, rounds: () => 0 },
    TrackMaps: Object.assign({
      ...realMaps(o.dpr || 1),
      corners: () => [], direction: () => "CW", elevRange: () => 0,
      drsZones: o.trackMapsDrs || (() => []),
      cornerSpeed: () => null,
      sectorColors: () => ["#ffd700", "#c0c0c0", "#cd9b5a"], classColor: () => "", aeroColor: () => "#26a5f5",
      aspect: () => 1.5, elevProfile: () => null,
      fitCanvas: () => ({ w: 100, h: 60 }), draw() {},
    }, o.trackMaps),
  };
  sb.window = sb;
  // drawElevProfile reads the elevation through TrackMaps.elevProfile/elevRange, so it runs
  // here against THIS sandbox's stub: lift its source out of track-maps.js (#7052).
  const drawSrc = src("js/ui/track-maps.js").match(/function drawElevProfile\([\s\S]*?\n  }\n/)[0];
  vm.runInNewContext(drawSrc + "\nthis.drawElevProfile = drawElevProfile;", sb, { filename: absSrc("js/ui/track-maps.js") });
  sb.TrackMaps.drawElevProfile = sb.drawElevProfile;
  // LoadingCard (FULL, eager) owns the one circuit-length format the panel prints (#14165).
  vm.runInNewContext(src("js/ui/loading-card.js"), sb, { filename: absSrc("js/ui/loading-card.js") });
  const installTrackDetail = () => vm.runInNewContext(src("js/ui/circuit-details-panel.js"), sb, { filename: absSrc("js/ui/circuit-details-panel.js") });
  const installDaily = () => vm.runInNewContext(src("js/ui/select-daily.js"), sb, { filename: absSrc("js/ui/select-daily.js") });
  if (!o.loadTrackDetail) installTrackDetail();
  if (!o.loadDaily) installDaily();
  if (o.loadTrackDetail || o.loadDaily) {
    sb.ScriptLoader = { create: () => ({ load(files, ...args) {
      return files[0] === "js/ui/select-daily.js" ? o.loadDaily(installDaily, files, ...args)
        : o.loadTrackDetail(installTrackDetail, files, ...args);
    } }) };
  }
  vm.runInNewContext(src("js/race/session-phys.js"), sb, { filename: absSrc("js/race/session-phys.js") });
  loadDom(sb);   // Dom.paintPressed / rovingStep: dom.js is eager and earlier in the page
  vm.runInNewContext(src("js/ui/select-screen.js"), sb, { filename: absSrc("js/ui/select-screen.js") });
  const $ = (id) => dom.byId(id);
  const selTracks = $("sel-tracks");
  Object.defineProperty(selTracks, "textContent", { get: () => "", set() { selTracks.children.length = 0; } });
  const selTeams = $("sel-teams");
  Object.defineProperty(selTeams, "textContent", { get: () => "", set() { selTeams.children.length = 0; } });
  let built = 0;
  const G = {
    $, store, cssCol: () => "#000", fmtTime: String, ttBoard: () => [], tickUi() {}, scheduleFlybyTrack() {},
    getLiveryId: (id) => store.get("livery." + id, "default"),
    getLiveries: (team) => [{ id: "default", c1: team.color, c2: team.color2 }].concat(store.get("livery.custom." + team.id, [])),
    els: { select: $("select"), selTracks, selGo: $("sel-go"), selTitle: $("sel-title"), selTrackSection: $("sel-track-section"),
      selCircuitLabel: $("sel-circuit-label"), selPreviewMap: $("sel-preview-map"), selPreviewName: $("sel-preview-name"),
      selPreviewGp: $("sel-preview-gp"), selPreviewMeta: $("sel-preview-meta"), selPreviewRec: $("sel-preview-rec"), selTeams },
    trackIdx: 1, teamIdx: 0, driverIdx: 0, timeTrial: false, seasonMode: false, netRoom: false, daily: null, soundOn: false,
    announce() {}, buildSetup: () => { built++; }, ...o,
  };
  const menus = sb.Menus.create(G, undefined, o.hourFor);
  menus.buildSelect();
  const tiles = () => selTracks.querySelectorAll(".track-row");
  return { sb, dom, data, G, menus, tiles, selTeams, built: () => built, appearanceApplied: () => appearanceApplied, LIST,
    teamPicker: () => dom.byId("teampicker") };
}

test("G3: tapping the ACTIVE team tile does not touch the seat or the stored driver", () => {
  const h = boot({ team: 0, driver: 1 }, { teamIdx: 0, driverIdx: 1 });
  h.menus.setTeamPicker(true);
  const tile = h.selTeams.querySelectorAll(".team-tile")[0];
  tile.onclick();
  assert.equal(h.G.teamIdx, 0);
  assert.equal(h.G.driverIdx, 1, "seat 1 stays seat 1");
  assert.equal(JSON.parse(h.data.get("driver")), 1, "nothing written");
  assert.equal(h.built(), 0, "no garage rebuild for a no-op");
  assert.equal(h.teamPicker().hidden, true, "the tap still dismisses the sheet");
});

test("G3: the LEGENDS tile re-tapped while active keeps the legend seat", () => {
  const h = boot({}, { teamIdx: 1, driverIdx: 1 });
  h.menus.setTeamPicker(true);
  h.selTeams.querySelectorAll(".team-tile")[1].onclick();
  assert.equal(h.G.driverIdx, 1, "legend seat unchanged (it used to reset to 0 = Schumacher)");
});

test("G3: picking ANOTHER team still takes the first free seat", () => {
  const h = boot({}, { teamIdx: 1, driverIdx: 1 });
  h.menus.setTeamPicker(true);
  h.selTeams.querySelectorAll(".team-tile")[0].onclick();
  assert.equal(h.G.teamIdx, 0);
  assert.equal(h.G.driverIdx, 0);
  assert.equal(h.built(), 1);
});

test("dirty livery requires a fresh confirmation when the team picker reopens", () => {
  const h = boot({ team: 0, driver: 0 });
  const open = () => {
    h.menus.setTeamPicker(true, () => true);
    return h.selTeams.querySelectorAll(".team-tile")[1];
  };
  open().onclick();
  assert.equal(h.built(), 0);
  assert.equal(h.teamPicker().hidden, false);
  h.menus.setTeamPicker(false);
  const tile = open();
  tile.onclick();
  assert.equal(JSON.parse(h.data.get("team")), 0);
  assert.equal(h.built(), 0);
  assert.equal(h.appearanceApplied(), 0);
  h.G.peerSeats = () => [{ team: "legends", driver: 0 }];
  tile.onclick();
  assert.equal(h.G.teamIdx, 1);
  assert.equal(h.G.driverIdx, 1, "seat availability is checked again at commit");
  assert.equal(h.built(), 1);
  assert.equal(h.teamPicker().hidden, true);
});

test("a newly full team cannot discard the draft by confirming", () => {
  const h = boot();
  h.menus.setTeamPicker(true, () => true);
  const tile = h.selTeams.querySelectorAll(".team-tile")[1];
  tile.onclick();
  h.G.peerSeats = () => [0, 1].map(driver => ({ team: "legends", driver }));
  tile.onclick();
  assert.equal(h.teamPicker().hidden, false);
  assert.equal(h.G.teamIdx, 0);
  assert.equal(h.built(), 0);
  h.G.peerSeats = () => [];
  tile.onclick();
  assert.equal(h.built(), 0, "freeing the seat requires fresh confirmation");
});

test("a reverted livery draft and the current team need no discard confirmation", () => {
  const h = boot();
  h.menus.setTeamPicker(true, () => true);
  h.selTeams.querySelectorAll(".team-tile")[0].onclick();
  assert.equal(h.teamPicker().hidden, true);
  assert.equal(h.built(), 0);
  h.menus.setTeamPicker(true, () => false);
  h.selTeams.querySelectorAll(".team-tile")[1].onclick();
  assert.equal(h.built(), 1);
});

test("team selection reapplies TEAM appearance accents immediately", () => {
  const h = boot({}, { teamIdx: 1, driverIdx: 1 });
  h.menus.setTeamPicker(true);
  h.selTeams.querySelectorAll(".team-tile")[0].onclick();
  assert.equal(h.G.teamIdx, 0);
  assert.equal(h.appearanceApplied(), 1);
});

test("M3: unstarring the ACTIVE circuit under FAVOURITES keeps it selected and on the strip", () => {
  // spa (idx 1, active) and imola (idx 2) are favourites, filter = fav.
  const h = boot({ favTracks: ["spa", "imola"], trackFilter: "fav" }, { trackIdx: 1 });
  assert.deepEqual(h.tiles().map((r) => r.dataset.trackIdx), ["1", "2"]);
  h.menus.openTrackDetail();
  const btn = h.dom.byId("track-detail-fav");
  assert.equal(btn.getAttribute("aria-pressed"), "true");
  btn.onclick();                                   // unstar the circuit being read
  assert.deepEqual(JSON.parse(h.data.get("favTracks")), ["imola"]);
  assert.equal(h.G.trackIdx, 1, "the selection did not jump to the first remaining favourite");
  assert.equal(h.data.has("trackId"), false, "no selection write either");
  assert.deepEqual(h.tiles().map((r) => r.dataset.trackIdx), ["1", "2"], "the active tile is not filtered out");
});

test("M3: the pin ends when another circuit is picked", () => {
  const h = boot({ favTracks: ["spa", "imola"], trackFilter: "fav" }, { trackIdx: 1 });
  h.menus.openTrackDetail();
  h.dom.byId("track-detail-fav").onclick();
  const imola = h.tiles().find((r) => r.dataset.trackIdx === "2");
  imola.onclick();
  assert.equal(h.G.trackIdx, 2);
  h.menus.buildSelect();
  assert.deepEqual(h.tiles().map((r) => r.dataset.trackIdx), ["2"], "the unstarred circuit leaves the strip once it is not active");
});

test("#14986: toggling a favourite preserves unknown circuit ids in storage", () => {
  const h = boot({ favTracks: ["spa", "future-circuit"], trackFilter: "all" }, { trackIdx: 1 });
  const monza = h.tiles().find((r) => r.dataset.trackIdx === "0");
  h.dom.dispatch(monza, { type: "keydown", key: "f", bubbles: true });
  assert.deepEqual(JSON.parse(h.data.get("favTracks")).sort(),
    ["future-circuit", "monza", "spa"].sort(), "unknown id from a newer build stays in storage");
});

test("M3: unstarring a circuit that is NOT active still filters as before", () => {
  const h = boot({ favTracks: ["spa", "imola"], trackFilter: "fav" }, { trackIdx: 1 });
  // toggle imola (not active) through the F key on its tile
  const imola = h.tiles().find((r) => r.dataset.trackIdx === "2");
  h.dom.dispatch(imola, { type: "keydown", key: "f", bubbles: true });
  assert.equal(h.G.trackIdx, 1);
  assert.deepEqual(h.tiles().map((r) => r.dataset.trackIdx), ["1"]);
});

test("Removing a favourite with F returns focus to a visible search match", () => {
  const roster = [
    { id: "spa", name: "Spa", country: "Belgium" },
    { id: "monza", name: "Monza", country: "Italy" },
    { id: "imola", name: "Imola", country: "Italy" },
  ];
  const h = boot({ favTracks: ["spa", "monza", "imola"], trackFilter: "fav" }, { roster, trackIdx: 1 });
  const search = h.dom.byId("sel-track-search");
  search.value = "italy";
  search.oninput();
  const imola = h.tiles()[2];
  imola.focus();
  h.dom.dispatch(imola, { type: "keydown", key: "f", bubbles: true });
  assert.deepEqual(h.tiles().filter(r => !r.hidden).map(r => r.dataset.trackIdx), ["1"]);
  assert.ok(h.dom.document.activeElement === h.tiles()[1], "focus should land on Monza, skipping hidden Spa");
});

test("circuit search resets on a menu-door reopen but survives returns and in-place rebuilds", () => {
  const h = boot({}, { trackIdx: 1 });
  const search = () => h.dom.byId("sel-track-search");
  search().value = "spa";
  search().oninput();
  assert.deepEqual(h.tiles().filter((r) => !r.hidden).map((r) => r.dataset.trackIdx), ["1"]);
  h.menus.buildSelect();                            // a return (race setup / garage back): title not up
  assert.equal(search().value, "spa", "a return keeps the player's search");
  h.dom.body.querySelectorAll(".sel-chip").find((c) => c.dataset.filter === "all")
    .onclick({ stopPropagation() {} });            // in-place chip rebuild
  assert.equal(search().value, "spa", "an in-place rebuild keeps the search");
  h.G.els.overlay = { hidden: false };              // entered from the title screen
  h.menus.buildSelect();
  assert.equal(search().value, "", "a menu door opens an unfiltered picker");
  assert.deepEqual(h.tiles().filter((r) => !r.hidden).map((r) => r.dataset.trackIdx), ["0", "1", "2"]);
});

test("#5889: a search that hides the active circuit selects the first match", () => {
  const h = boot({}, { trackIdx: 1 });             // Spa active
  const search = h.dom.byId("sel-track-search");
  search.value = "monza";
  search.oninput();
  assert.equal(h.G.trackIdx, 0, "RACE SETUP must not start the hidden Spa");
  assert.equal(JSON.parse(h.data.get("trackId")), "monza");
  assert.equal(h.G.els.selPreviewName.textContent, "Monza", "the preview follows");
  search.value = "italy";                          // Monza still matches: kept
  search.oninput();
  assert.equal(h.G.trackIdx, 0);
  search.value = "zzz";                            // no match: selection left alone
  search.oninput();
  assert.equal(h.G.trackIdx, 0);
});

function dailyStub(G) {
  let cur = null;
  const plan = { day: "2026-11-20", trackId: "spa", trackName: "Spa", weather: "dry", tod: "day" };
  return {
    plan: () => plan, today: () => null, current: () => cur, isActive: () => !!cur,
    select(_day, mode = "standard", variant) {
      const extra = variant === "weekly" ? { weekly: true, week: "2026-W47", laps: 5 }
        : variant === "evening" ? { evening: true, tod: "night", laps: 3 } : {};
      cur = { ...plan, ...extra, class: mode }; G.trackIdx = 1;
    },
    stop() { cur = null; },
  };
}

async function sharedPicker(filter, savedId) {
  const roster = [
    { id: "monza", name: "Monza", country: "Italy" },
    { id: "bahrain", name: "Bahrain", country: "Bahrain", classic: true },
    { id: "brands-hatch", name: "Brands Hatch", country: "UK", classic: true },
    { id: "madrid", name: "Madrid", country: "Spain" },
    { id: "qatar", name: "Qatar", country: "Qatar" },
  ];
  const saved = { trackFilter: filter, trackId: savedId, track: roster.findIndex(t => t.id === savedId) };
  const h = boot(saved, { roster, trackIdx: saved.track });
  const { G, sb, menus, dom } = h;
  const reads = [];
  G.els.overlay = dom.byId("overlay");
  G.els.overlay.hidden = false;
  G.els.select.hidden = true;
  Object.defineProperty(G, "timeTrial", { get: () => G.session === "tt", set(v) { G.session = v ? "tt" : "race"; } });
  G.buildSelect = menus.buildSelect;
  G.scheduleFlybyTrack = () => reads.push(roster[G.trackIdx].id);
  // Keep the real plan generator deterministic on this fixture's one-event season.
  sb.Tracks.SEASON = [roster[4]];
  Object.assign(sb, {
    I18n: { ...i18nStub(), onChange() {} }, TextEncoder, TextDecoder, btoa, atob, URL, URLSearchParams,
    location: { origin: "https://example.test", pathname: "/", search: "", hash: "", href: "https://example.test/" },
    UiLayers: { inRace: () => false, top: () => null }, UiExperience: { leavePracticePick() {} },
    Screens: { go(id, { hide }) { hide.forEach(name => { G.els[name].hidden = true; }); G.els[id].hidden = false; } },
  });
  const ctx = ensureGameModes(sb);
  ensureM4(ctx); seedHash32(ctx);
  for (const file of ["js/race/daily-challenge.js", "js/ui/share-code.js", "js/car/ghost-share.js", "js/ui/deep-link.js", "js/ui/title-flow.js"]) {
    vm.runInContext(src(file), ctx, { filename: absSrc(file) });
  }
  G.records = { restoreDaily() {}, prepareDaily() {} };
  G.daily = sb.DailyChallenge.create(G, { ttDistance: 3 });
  const restoreFreePlaySelection = () => { G.trackIdx = roster.findIndex(t => t.id === G.store.get("trackId")); };
  const title = sb.TitleFlow.create(G, { vt: fn => fn(), restoreFreePlaySelection });
  await Promise.resolve();      // settle the initial empty-hash consumer
  return {
    ...h, title, reads, roster, saved,
    async consume(hash) {
      sb.location.hash = hash;
      sb.location.href = "https://example.test/" + hash;
      await title.consumeGhostHash();
    },
    assertStaged(id) {
      assert.equal(roster[G.trackIdx].id, id);
      assert.equal(G.els.selGo.disabled, false);
      const active = h.tiles().find(r => !r.hidden && r.classList.contains("active"));
      assert.equal(roster[Number(active?.dataset.trackIdx)]?.id, id);
      assert.equal(reads.at(-1), id, "the picker warms the staged circuit");
      for (const [key, value] of Object.entries(saved)) assert.equal(G.store.get(key), value, key);
    },
  };
}

test("#9822: a linked ghost stays staged through incompatible filters and passive picker rebuilds", async () => {
  const lap = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/fixtures/ghost-monza-short.json"), "utf8"));
  for (const [filter, savedId, linked] of [
    ["season", "monza", "brands-hatch"], ["classic", "bahrain", "madrid"], ["all", "monza", "brands-hatch"],
  ]) {
    const h = await sharedPicker(filter, savedId);
    const { sb, G, menus } = h;
    const encoded = await sb.GhostShare.encode(lap, { track: linked, cond: { weather: "fog", tod: "dusk" } });
    assert.equal(encoded.ok, true);
    await h.consume("#ghost=" + encoded.code);
    assert.equal(sb.GhostShare.guest()?.track, linked);
    h.assertStaged(linked);
    menus.buildSelect({ inPlace: true, refreshToolbar: true });
    menus.buildSelect();        // return from Race Settings or the garage
    h.assertStaged(linked);
    G.els.overlay.hidden = false;
    G.$("mb-tt").onclick();
    assert.equal(h.roster[G.trackIdx].id, savedId, "a fresh trial uses the saved free-play pick");
    assert.equal(h.tiles().some(r => Number(r.dataset.trackIdx) === h.roster.findIndex(t => t.id === linked)),
      filter === "all", "the out-of-filter pin was cleared");
  }
});

test("#9822: shared OPEN Daily uses the actual plan until a player picks a new circuit or filter", async () => {
  for (const [filter, savedId, mode, explicit] of [
    ["classic", "bahrain", "open", "track"], ["classic", "bahrain", "open", "filter"],
    ["all", "monza", "open", "track"], ["classic", "bahrain", "standard", "filter"],
  ]) {
    const h = await sharedPicker(filter, savedId);
    const { sb, G, menus } = h;
    const day = sb.DailyChallenge.dayKey();
    const encoded = sb.ShareCode.encode("daily", { day, track: "monza", trackName: "Monza", class: mode });
    assert.equal(encoded.ok, true);
    await h.consume("#share=" + encoded.code);
    assert.equal(G.daily.current().trackId, "qatar", "the local plan owns the circuit");
    assert.equal(G.daily.current().class, mode);
    h.assertStaged("qatar");
    menus.buildSelect();
    h.assertStaged("qatar");
    const tile = id => h.tiles().find(r => h.roster[Number(r.dataset.trackIdx)].id === id);
    const warmCount = h.reads.length;
    tile("qatar").click();
    assert.equal(h.reads.length, warmCount + 1, "reselecting still warms the circuit");
    menus.buildSelect({ inPlace: true });
    assert.equal(G.daily.current()?.trackId, "qatar", "the plan survives a reselect and rebuild");
    h.assertStaged("qatar");
    if (explicit === "track") {
      tile("brands-hatch").click();
      assert.equal(G.store.get("trackId"), "brands-hatch", "choosing a different circuit writes free-play preferences");
    } else h.dom.body.querySelector('[data-filter="classic"]').onclick({ stopPropagation() {} });
    assert.equal(G.daily.current(), null, "ordinary cancellation still applies");
    menus.buildSelect();
    assert.notEqual(h.roster[G.trackIdx].id, "qatar", "an explicit action clears the staged pick");
  }
});

test("the circuit picker accepts only its saved filter IDs without rewriting storage", () => {
  const allTracks = ["Monza", "Spa", "Imola", "Test Loop"];
  const hostile = { toString() { throw new Error("The saved filter must not be coerced"); } };
  const cases = [
    ["all", "all", allTracks],
    ["season", "season", ["Monza", "Spa"]],
    ["classic", "classic", ["Imola"]],
    ["custom", "custom", ["Test Loop"]],
    ["fav", "fav", ["Spa"]],
    ["daily-open", "daily-open", ["Spa"]],
    ...["removed", "FAV", " fav ", null, undefined, 0, [], new String("fav"), Symbol("fav"), hostile]
      .map((value) => [value, "all", allTracks]),
  ];
  for (const [value, expectedFilter, expectedTracks] of cases) {
    const reads = [], writes = [];
    const store = {
      subscribe: () => () => {},
      get(key, fallback) {
        if (key === "trackFilter") { reads.push([key, fallback]); return value; }
        return key === "favTracks" ? ["spa"] : fallback;
      },
      set(key, next) { writes.push([key, next]); return true; },
    };
    const h = boot({}, { store });
    h.LIST.push({ id: "test-loop", name: "Test Loop", country: "Test", custom: true });
    h.G.timeTrial = true;
    h.G.daily = dailyStub(h.G);
    h.G.daily.select(undefined, "open");
    h.menus.buildSelect();

    const chips = h.dom.byId("sel-track-filter").querySelectorAll("[data-filter]");
    assert.deepEqual(chips.map((chip) => [chip.dataset.filter, chip.textContent]), [
      ["daily-open", "DAILY OPEN · YOUR CAR"], ["all", "ALL"], ["season", "SEASON"],
      ["classic", "CLASSICS"], ["custom", "MY CIRCUITS"], ["fav", "♥ FAVOURITES"],
    ]);
    assert.deepEqual(chips.filter((chip) => chip.getAttribute("aria-pressed") === "true")
      .map((chip) => chip.dataset.filter), [expectedFilter]);
    assert.deepEqual(h.tiles().map((row) => row.getAttribute("aria-label")), expectedTracks);
    assert.deepEqual(reads, [["trackFilter", "all"]]);
    assert.deepEqual(writes.filter(([key]) => key === "trackFilter"), []);
  }
});

test("#5889 regression: TODAY'S CHALLENGE with a search typed still arms the daily", () => {
  const h = boot({}, { trackIdx: 1, timeTrial: true });
  h.G.daily = dailyStub(h.G);
  h.menus.buildSelect();
  const search = () => h.dom.byId("sel-track-search");
  search().value = "monza";
  search().oninput();
  assert.equal(h.G.trackIdx, 0, "typing still selects the first match");
  h.dom.byId("sel-daily").onclick({ stopPropagation() {} });
  assert.ok(h.G.daily.isActive(), "the daily stays armed");
  assert.equal(h.G.trackIdx, 1, "the daily circuit stays selected");
  const chip = h.dom.byId("sel-daily");
  assert.equal(chip.getAttribute("aria-pressed"), "true");
  assert.deepEqual([chip.textContent, chip.querySelector("span").textContent.split(" · ")[1]], ["DAILY STANDARD", "SPA"]);
});

test("the first Daily chip loads once and mounts only on the current Time Trial toolbar", async () => {
  const loads = [];
  let finish;
  const h = boot({}, { loadDaily(install, files) {
    loads.push(...files);
    return new Promise(resolve => { finish = () => { install(); resolve(true); }; });
  } });
  h.G.daily = dailyStub(h.G);
  h.menus.buildSelect();
  assert.equal(loads.length, 0, "Grand Prix does not request the Daily chip");
  h.G.timeTrial = true;
  h.menus.buildSelect();
  const first = h.dom.byId("sel-track-filter");
  h.menus.buildSelect();
  const current = h.dom.byId("sel-track-filter");
  assert.deepEqual(loads, ["js/ui/select-daily.js"], "rebuilds share the pending load");
  assert.equal(current.querySelector("#sel-daily"), null);
  finish();
  await new Promise(setImmediate);
  assert.deepEqual([first.querySelector("#sel-daily"), current.firstChild.id], [null, "sel-daily"]);
});

test("filters select the first visible search result and keep exact query text", () => {
  const h = boot({}, { trackIdx: 1 });
  const chip = (id) => h.dom.body.querySelectorAll(".sel-chip").find((c) => c.dataset.filter === id);
  h.LIST.push({ id: "mugello", name: "Mugello", country: "Italy", classic: true });
  h.menus.buildSelect();
  const search = h.dom.byId("sel-track-search");
  search.value = "  ITALY ";
  search.oninput();
  assert.equal(h.G.els.selPreviewName.textContent, "Monza");
  chip("classic").onclick({ stopPropagation() {} });
  assert.equal(h.G.els.selPreviewName.textContent, "Imola");
  assert.equal(h.dom.byId("sel-track-search").value, "  ITALY ");
  assert.deepEqual(h.tiles().filter((r) => !r.hidden).map((r) => r.getAttribute("aria-label")), ["Imola", "Mugello"]);
  search.value = "spa";
  search.oninput();
  assert.equal(h.G.els.selGo.disabled, true);
  assert.equal(h.dom.byId("sel-track-preview").hidden, true);
  assert.equal(JSON.parse(h.data.get("trackId")), "imola", "an empty search does not save another pick");
  search.value = "";
  search.oninput();
  assert.equal(h.G.els.selGo.disabled, false);
  assert.equal(h.dom.byId("sel-track-preview").hidden, false);
});

test("Daily Standard puts the personal-car option beside the challenge and keeps the same plan", () => {
  const h = boot({}, { timeTrial: true });
  h.G.daily = dailyStub(h.G);
  h.menus.buildSelect();
  const tap = { stopPropagation() {} };
  h.dom.byId("sel-daily").onclick(tap);
  const bar = h.dom.byId("sel-track-filter");
  assert.equal(bar.children[0].id, "sel-daily");
  assert.equal(bar.children[0].getAttribute("aria-label").split(" · ")[0], "Today's challenge, Daily Standard, fixed McLaren");
  const open = bar.children[1];
  assert.equal(open.textContent, "DAILY OPEN · YOUR CAR");
  const fixed = h.G.daily.current();
  assert.equal(fixed.class, "standard");
  open.onclick(tap);
  assert.deepEqual(h.G.daily.current(), { ...fixed, class: "open" });
  assert.equal(h.dom.byId("sel-daily").getAttribute("aria-pressed"), "false");
  assert.equal(h.dom.byId("sel-track-filter").children[1].getAttribute("aria-pressed"), "true");
});

test("#14000: a staged Weekly Cup or Evening Run names itself on the chip and the sheet title", () => {
  for (const [variant, name, title, laps] of [["weekly", "WEEKLY CUP", "WEEKLY CUP", "5 LAPS"], ["evening", "EVENING RUN", "EVENING RUN", "3 LAPS"], [undefined, "DAILY STANDARD", "TIME TRIAL", null]]) {
    const h = boot({}, { timeTrial: true });
    h.G.daily = dailyStub(h.G);
    h.G.daily.select(undefined, "standard", variant);
    h.menus.buildSelect();
    const chip = h.dom.byId("sel-daily");
    assert.deepEqual([chip.textContent, chip.querySelector("span").textContent.split(" · ")[1]], [name, "SPA"], String(variant));
    assert.equal(h.G.els.selTitle.textContent, title, String(variant));
    assert.equal(chip.getAttribute("aria-pressed"), "true");
    assert.equal(chip.getAttribute("aria-label").includes("LAPS"), !!laps);
    if (laps) assert.ok(chip.getAttribute("aria-label").includes(laps));
    // Re-tapping the chip re-arms the same variant, not the Daily.
    chip.onclick({ stopPropagation() {} });
    assert.equal(!!h.G.daily.current().weekly, variant === "weekly");
    assert.equal(!!h.G.daily.current().evening, variant === "evening");
  }
});

for (const variant of ["weekly", "evening"]) test(`#15662: leaving ${variant} resets the title and chip`, () => {
  const h = boot({}, { timeTrial: true });
  h.G.daily = dailyStub(h.G);
  h.G.daily.select(undefined, "standard", variant);
  h.menus.buildSelect();
  h.tiles().find((row) => row.getAttribute("aria-label") !== "Spa").onclick({ stopPropagation() {} });
  const chip = h.dom.byId("sel-daily");
  assert.equal(chip.getAttribute("aria-pressed"), "false");
  assert.deepEqual([chip.textContent, chip.querySelector("span").textContent.split(" · ")[1]], ["TODAY'S CHALLENGE", "SPA"]);
  for (const text of [chip.getAttribute("aria-label"), chip.title]) assert.ok(!/LAPS|Weekly|week's|Evening|Tonight/.test(text), text);
  assert.equal(h.G.els.selTitle.textContent, "TIME TRIAL");
});

test("#14000: with a staged daily the ALL chip is not active; exactly one chip carries .active", () => {
  const h = boot({}, { timeTrial: true });
  h.G.daily = dailyStub(h.G);
  h.menus.buildSelect();
  const active = () => h.dom.byId("sel-track-filter").querySelectorAll(".sel-chip")
    .filter((c) => c.classList.contains("active")).map((c) => c.id || c.dataset.filter);
  assert.deepEqual(active(), ["all"]);
  h.dom.byId("sel-daily").onclick({ stopPropagation() {} });
  assert.deepEqual(active(), ["sel-daily"]);
  // visibleTrackFilter() is null: no filter chip is pressed; ALL keeps the group's tab stop.
  const chips = h.dom.byId("sel-track-filter").querySelectorAll("[data-filter]");
  assert.deepEqual(chips.filter((c) => c.getAttribute("aria-pressed") === "true").map((c) => c.dataset.filter), []);
  assert.deepEqual(chips.filter((c) => c.tabIndex === 0).map((c) => c.dataset.filter), ["all"]);
  h.dom.byId("sel-track-filter").querySelectorAll("[data-filter]").find((c) => c.dataset.filter === "all").onclick({ stopPropagation() {} });
  assert.deepEqual(active(), ["all"]);
});

test("DAILY OPEN clears previous search for pointer and keyboard activation", () => {
  for (const key of [null, "Home", "ArrowLeft"]) {
    const h = boot({}, { trackIdx: 1, timeTrial: true });
    h.G.daily = dailyStub(h.G);
    h.menus.buildSelect();
    const chip = (id) => h.dom.body.querySelectorAll(".sel-chip").find((c) => c.dataset.filter === id);
    const search = h.dom.byId("sel-track-search");
    search.value = "monza";
    search.oninput();
    const event = { key, preventDefault() {}, stopPropagation() {} };
    if (key) chip("all").onkeydown(event); else chip("daily-open").onclick(event);
    assert.equal(h.dom.byId("sel-track-search").value, "");
    assert.equal(h.G.daily.current().class, "open");
    assert.deepEqual(h.tiles().filter((r) => !r.hidden).map((r) => r.getAttribute("aria-label")), ["Spa"]);
    assert.equal(h.G.els.selGo.disabled, false);
  }
});

test("compact labels mark repeated rendered flags including country aliases and the fallback", () => {
  const h = boot();
  h.sb.Flags.svg = (country) => `<svg data-flag="${{ Italy: "it", IT: "it", Belgium: "be" }[country] || "xx"}"></svg>`;
  h.LIST.push(
    { id: "custom-1", name: "Track One", country: "IT", custom: true },
    { id: "custom-2", name: "Track Two", country: "Unknown", custom: true },
    { id: "custom-3", name: "Track Three", country: "", custom: true },
  );
  h.menus.buildSelect();
  const shared = () => h.tiles().filter((r) => r.classList.contains("shares-flag")).map((r) => r.getAttribute("aria-label"));
  assert.deepEqual(shared(), ["Monza", "Imola", "Track One", "Track Two", "Track Three"]);
  const search = h.dom.byId("sel-track-search");
  search.value = "monza";
  search.oninput();
  assert.equal(h.tiles()[0].classList.contains("shares-flag"), true, "search does not move the label");
  search.value = "";
  search.oninput();
  h.dom.body.querySelectorAll(".sel-chip").find((c) => c.dataset.filter === "season").onclick({ stopPropagation() {} });
  assert.deepEqual(shared(), [], "unique flags in this filter need no extra labels");
});

test("a delayed edit respects picker navigation and refreshes removed custom rows on return", async () => {
  const h = boot({ trackId: "custom-a" }, { trackIdx: 1 });
  const a = { id: "custom-a", name: "Track A", custom: true };
  const b = { id: "custom-b", name: "Track B", custom: true };
  const detail = h.dom.byId("sel-detail-chip");
  detail.after = (node) => detail.parentNode.appendChild(node);
  h.LIST.push(a, b);
  h.G.trackIdx = 3;
  h.G.els.select.hidden = false;
  let finish, opened;
  const pending = new Promise((resolve) => { finish = resolve; });
  h.sb.CustomTracks = { badge: () => null, ensureEditor: () => pending, get: (id) => h.LIST.find((t) => t.id === id) };
  h.sb.TrackDesigner = { open: (options) => { opened = options; } };
  h.menus.buildSelect();

  const edit = h.dom.byId("sel-edit-chip");
  const request = edit.onclick();
  h.G.els.select.hidden = true;
  finish(true);
  await request;
  assert.equal(opened, undefined, "back cancels a cold pending edit");

  h.G.els.select.hidden = false;
  await edit.onclick();
  assert.equal(opened.design, a);
  const oldTile = h.tiles().find((r) => r.getAttribute("aria-label") === "Track A");
  h.LIST.splice(3, 1);
  h.G.trackIdx = 0;
  h.G.store.set("trackId", "monza");
  oldTile.onclick();
  assert.equal(JSON.parse(h.data.get("trackId")), "monza", "a stale row cannot select its removed track");
  opened.onClose(false);
  assert.equal(h.G.els.selPreviewName.textContent, "Monza");
  assert.equal(h.tiles().some((r) => r.getAttribute("aria-label") === "Track A"), false);
  assert.equal(h.tiles().some((r) => r.getAttribute("aria-label") === "Track B"), true);
});

test("CLASSICS filter refreshes the hero preview when the active circuit is hidden", () => {
  const h = boot({}, { trackIdx: 1 });
  assert.equal(h.G.els.selPreviewName.textContent, "Spa");
  h.dom.body.querySelectorAll(".sel-chip").find((c) => c.dataset.filter === "classic")
    .onclick({ stopPropagation() {} });
  assert.equal(h.G.trackIdx, 2);
  assert.equal(h.G.els.selPreviewName.textContent, "Imola", "preview follows the snapped classic");
  const count = h.dom.byId("sel-track-count"), search = h.dom.byId("sel-track-search");
  assert.equal(count.textContent, "1 CIRCUIT · MORE →");
  search.value = "spa";
  search.oninput();
  assert.equal(count.textContent, "0 CIRCUITS · MORE →");
});

for (const [filter, index, visible] of [["season", 0, ["0", "1"]], ["classic", 2, ["2"]], ["fav", 1, ["1"]]]) {
  test(`explicit ${filter} filter leaves a selected custom circuit`, () => {
    const h = boot({ trackFilter: "season", favTracks: ["spa"] });
    h.LIST.push({ id: "custom-test", name: "Test Loop", country: "Test", custom: true });
    h.G.trackIdx = 3;
    h.menus.buildSelect();
    assert.equal(h.G.trackIdx, 3, "passive designer entry preserves its custom selection");
    assert.deepEqual(h.tiles().map((r) => r.dataset.trackIdx), ["0", "1", "2", "3"], "custom is visible despite saved season filter");
    h.dom.body.querySelectorAll(".sel-chip").find((c) => c.dataset.filter === filter)
      .onclick({ stopPropagation() {} });
    assert.equal(h.G.trackIdx, index, "the explicit filter selects a matching circuit");
    assert.deepEqual(h.tiles().map((r) => r.dataset.trackIdx), visible);
    const chip = h.dom.body.querySelectorAll(".sel-chip").find((c) => c.dataset.filter === filter);
    assert.equal(chip.getAttribute("aria-pressed"), "true");
    assert.equal(h.G.els.selPreviewName.textContent, h.LIST[index].name);
    assert.equal(JSON.parse(h.data.get("trackId")), h.LIST[index].id);
    assert.equal(JSON.parse(h.data.get("trackFilter")), filter);
  });
}

test("DRS zone labels name an S/F wrap with arrow markers", () => {
  const h = boot({}, {
    trackIdx: 0,
    trackMapsDrs: () => [{ a: 0.93, b: 0.1, wrap: true }],
  });
  h.LIST[0].lengthKm = 5.771;
  const tm = realMaps();
  assert.equal(tm.drsZoneWraps({ a: 0.5, b: 0.4 }), true);
  assert.equal(tm.drsZoneWraps({ a: 0.2, b: 0.8 }), false);
  h.menus.openTrackDetail();
  // #14165: the panel prints the length through LoadingCard.lengthText, the loading card's own format.
  const metaParts = h.dom.byId("track-detail-meta").textContent.split("  ·  ");
  assert.equal(metaParts.indexOf(h.sb.LoadingCard.lengthText(5.771)) >= 0 && metaParts.indexOf("5.8 km") >= 0, true, metaParts.join(" | "));
  const [zone] = h.dom.byId("track-detail-drs-list").children;
  const [marker, distance] = zone.children;
  assert.equal(zone.className, "tdd-zone", "the panel row comes from TrackMaps.drsZoneRow");
  assert.equal(zone.children.length, 2, "a wrap row is the start text, the S/F marker and the finish");
  assert.equal(zone.textContent, "Zone 1: 5367 m");
  assert.equal(marker.textContent, " → S/F → ");
  assert.equal(marker.getAttribute("aria-label"), "crossing start/finish");
  assert.equal(distance.textContent, "577 m");
});

test("track detail names its map and elevation canvases for the selected circuit", () => {
  const h = boot({}, { trackIdx: 1 });
  h.menus.openTrackDetail();
  assert.equal(h.dom.byId("track-detail-canvas").getAttribute("aria-label"), "Spa circuit map · Overview");
  assert.equal(h.dom.byId("track-detail-elev").getAttribute("aria-label"), "Spa elevation profile");
});

test("opening Circuit Details loads the panel once and displays the requested circuit", async () => {
  let loads = 0;
  let finish;
  const { dom, menus } = boot({}, { loadTrackDetail(install, files, _edges, options) {
    loads++;
    assert.deepEqual(Array.from(files), ["js/ui/circuit-details-panel.js"]);
    return new Promise(resolve => { finish = () => { install(); resolve(options.ready()); }; });
  } });
  dom.byId("track-detail").hidden = true;
  const first = menus.openTrackDetail();
  assert.equal(menus.openTrackDetail(), first);
  assert.equal(loads, 1);
  assert.equal(dom.byId("track-detail").hidden, true);
  finish();
  await first;
  assert.equal(dom.byId("track-detail").hidden, false);
  assert.equal(dom.byId("track-detail-canvas").getAttribute("aria-label"), "Spa circuit map · Overview");
});

// #4671 (re-landed after the Nov 6 rollback): re-opening the picker re-attaches
// the cached tiles instead of rebuilding every flag SVG and closure.
test("#4671: a re-open re-uses the circuit tiles and moves only the highlight", () => {
  const h = boot({}, { trackIdx: 1 });
  const first = Array.from(h.tiles());
  assert.ok(first.length >= 2);
  h.G.trackIdx = 0;
  h.menus.buildSelect();
  const again = Array.from(h.tiles());
  assert.equal(again.length, first.length);
  again.forEach((row, k) => assert.equal(row, first[k], "tile " + k + " is the same node"));
  assert.equal(again[0].getAttribute("aria-pressed"), "true");
  assert.equal(again[1].getAttribute("aria-pressed"), "false");
  assert.equal(again[1].classList.contains("active"), false);
});

test("#4671: a changed favourite rebuilds the tiles", () => {
  const h = boot({}, { trackIdx: 1 });
  const first = h.tiles()[0];
  h.data.set("favTracks", JSON.stringify(["monza"]));
  h.menus.buildSelect();
  assert.notEqual(h.tiles()[0], first, "a different signature builds fresh tiles");
  assert.equal(h.tiles()[0].dataset.fav, "1");
});

test("#9721: only the selected circuit can publish its map and elevation after a cold switch", async () => {
  const loads = new Map(), idle = [], workers = [], draws = [];
  const cached = new Set(["spa"]);
  const h = boot({}, {
    ensureCircuit: (idx) => loads.get(idx)?.promise ?? Promise.resolve(),
    trackMaps: {
      cachedIds: () => [...cached], elevProfile: () => [0, 12, 4, 0], elevRange: () => 12,
      draw: (_map, def) => { draws.push(def.id); return true; },
    },
  });
  h.sb.requestIdleCallback = (fn) => idle.push(fn);
  h.sb.TrackBuildClient = {
    enabled: () => true,
    previewMap: () => { const work = Promise.withResolvers(); workers.push(work); return work.promise; },
  };
  Object.assign(h.dom.byId("sel-hero"), { _rect: { width: 800, height: 320, top: 0, left: 0 }, clientTop: 0 });
  const elev = h.dom.byId("sel-preview-elev"), map = h.G.els.selPreviewMap;
  Object.assign(elev, { _rect: { width: 280, height: 36 }, getContext: () => ({
    setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {},
    closePath() {}, fillText() {}, measureText: () => ({ width: 10 }),
  }) });
  const pick = (idx) => h.tiles()[idx].onclick();
  const hydrate = (idx) => { h.LIST[idx].path = { pts: [0, 1, 2] }; };
  const shown = () => ["drawn" in map.dataset, !elev.hidden];
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const monza = Promise.withResolvers(), rejectedImola = Promise.withResolvers();
  loads.set(0, monza);
  loads.set(2, rejectedImola);

  hydrate(1);
  pick(1);
  assert.deepEqual(shown(), [true, true]);
  pick(0);
  assert.equal(h.G.els.selPreviewName.textContent, "Monza");
  assert.deepEqual(shown(), [false, false], "the old Spa outline and elevation are cleared during hydration");
  pick(2);
  hydrate(0);
  monza.resolve();
  await settle();
  assert.deepEqual(draws, ["spa"], "a late Monza payload cannot paint under Imola");
  rejectedImola.reject(new Error("offline"));
  await settle();
  assert.deepEqual(shown(), [false, false], "failed hydration leaves both previews cleared");

  pick(1);
  assert.deepEqual(shown(), [true, true], "cached Spa is restored immediately");
  pick(0);
  idle.shift()();
  pick(1);
  pick(0);
  idle.shift()();
  workers[0].resolve();
  await settle();
  assert.deepEqual(shown(), [false, false], "an old worker answer cannot repaint even after returning to its circuit");
  workers[1].resolve();
  await settle();
  assert.deepEqual(shown(), [true, true]);
  assert.equal(draws.at(-1), "monza");

  const retriedImola = Promise.withResolvers();
  loads.set(2, retriedImola);
  pick(2);
  assert.deepEqual(shown(), [false, false]);
  hydrate(2);
  cached.add("imola");
  retriedImola.resolve();
  await settle();
  assert.deepEqual(shown(), [true, true], "the current cold circuit paints when its payload arrives");
  assert.equal(draws.at(-1), "imola");
});

test("#5062: CIRCUIT DETAIL's elevation strip does not grow while hidden and draws after the reveal", () => {
  const frames = [];
  const h = boot({}, { trackIdx: 1, dpr: 3, raf: (fn) => { frames.push(fn); return frames.length; },
    trackMaps: { elevRange: () => 10, elevProfile: () => [0, 12, 4, 0], themeColor: () => "#fff" } });
  const cv = h.dom.document.createElement("canvas");
  cv.id = "track-detail-elev"; cv.width = 720; cv.height = 144;
  cv.getContext = () => ({ setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {},
    closePath() {}, fillText() {}, measureText: () => ({ width: 10 }), createLinearGradient: () => ({ addColorStop() {} }) });
  h.dom.document.body.appendChild(cv);
  for (let k = 0; k < 3; k++) { h.menus.openTrackDetail(); h.menus.closeTrackDetail(); }
  assert.equal(cv.width, 720, "no box: the buffer must not be multiplied by dpr");
  assert.equal(cv.height, 144);
  h.menus.openTrackDetail();
  cv._rect = { width: 200, height: 40 };   // the modal is shown: the strip has its box
  while (frames.length) frames.shift()();
  assert.equal(cv.width, 600, "the post-reveal pass sizes it to 200 x dpr 3");
  assert.equal(cv.height, 120);
  assert.equal(h.dom.byId("track-detail-elev-wrap").hidden, false);
});


test("#10977: read-only season calendar tiles take keyboard focus and carry their data-tip", () => {
  const h = boot();
  h.sb.SeasonCal = { canRace: () => true, rounds: () => 2, track: (r) => h.LIST[r] };
  Object.assign(h.G, { seasonMode: true, season: { round: 0 } });
  h.menus.buildSelect();
  const rows = h.tiles();
  assert.equal(rows.length, 2, "one tile per calendar round");
  rows.forEach((row, r) => {
    assert.equal(row.tagName, "DIV", "the calendar tile is read-only");
    assert.equal(row.tabIndex, 0, "…but Tab reaches it");
    assert.equal(row.dataset.tip, h.LIST[r].name + " · " + h.LIST[r].country, "the name it reveals on :focus-visible");
  });
  h.G.seasonMode = false;
  h.menus.buildSelect();
  assert.ok(h.tiles().every((r) => r.tagName === "BUTTON" && !r.dataset.tip), "pick-mode tiles stay buttons with a title");
});

test("#11317 H1: Alt+ArrowLeft on a filter chip is left to the browser (Back), a plain arrow still roves", () => {
  const h = boot({}, { trackIdx: 1 });
  const chips = () => h.dom.byId("sel-track-filter").querySelectorAll("[data-filter]");
  const pressed = () => chips().filter((c) => c.getAttribute("aria-pressed") === "true").map((c) => c.dataset.filter);
  const before = pressed();
  const ev = (o) => ({ ...o, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} });
  const chip = chips().find((c) => c.getAttribute("aria-pressed") === "true");
  const alt = ev({ key: "ArrowLeft", altKey: true });
  chip.onkeydown(alt);
  assert.deepEqual(pressed(), before, "the filter is unchanged");
  assert.equal(alt.defaultPrevented, false, "the browser keeps its Back shortcut");
  const plain = ev({ key: "ArrowRight" });
  chips().find((c) => c.getAttribute("aria-pressed") === "true").onkeydown(plain);
  assert.equal(plain.defaultPrevented, true);
  assert.notDeepEqual(pressed(), before, "a plain arrow still moves the filter");
});

test("#11676 T2: an offline pick starts ONE circuit load across preview refits, and fn throws log as their own", async () => {
  const loads = [], warns = [];
  const h = boot({}, { trackIdx: 1, ensureCircuit: (idx) => { loads.push(idx); return Promise.reject(new Error("offline")); } });
  h.sb.Log.warn = (tag, msg) => warns.push(msg);
  const settle = () => new Promise(resolve => setImmediate(resolve));
  h.menus.updateTrackPreview();
  h.menus.updateTrackPreview();
  await settle();
  h.menus.updateTrackPreview();
  await settle();
  assert.deepEqual(loads, [1], "the open and three refits of the same failed pick start one load");
  let whenCircuit = null;
  h.sb.CircuitDetailsPanel = { create: (deps) => { whenCircuit = deps.whenCircuit; return {
    openTrackDetail() { whenCircuit(h.LIST[h.G.trackIdx], () => {}); }, closeTrackDetail() {} }; } };
  h.menus.openTrackDetail();
  await settle();
  assert.deepEqual(loads, [1, 1], "an explicit CIRCUIT DETAIL open retries the failed load");
  loads.length = 0;
  h.tiles()[0].onclick();   // a new pick retries
  await settle();
  h.tiles()[1].onclick();
  h.menus.updateTrackPreview();
  h.menus.updateTrackPreview();
  await settle();
  assert.deepEqual(loads.slice(-2), [0, 1], "a changed pick loads again, once");
  assert.ok(warns.every((m) => /could not load circuit/.test(m)));

  // A throw inside the refresh fn is logged under its own message, not as a load failure.
  h.G.ensureCircuit = (idx) => { loads.push(idx); return Promise.resolve().then(() => { h.LIST[idx].path = { pts: [0, 1, 2] }; }); };
  h.tiles()[2].onclick();
  warns.length = 0;
  whenCircuit(h.LIST[2], () => { throw new Error("boom"); });
  await settle();
  assert.ok(warns.some((m) => /boom/.test(m) && !/could not load circuit/.test(m)), "fn's throw logs as itself: " + warns.join(" | "));
  assert.ok(!warns.some((m) => /could not load circuit/.test(m)), "the load did not fail");
});

test("#14883: the Steward chip repaints on the first tap after midnight and launches on the second", async () => {
  let time = new Date(2026, 11, 24, 12, 0, 0).getTime();
  class ClockDate extends Date { constructor(...args) { super(...(args.length ? args : [time])); } }
  const dayKey = () => {
    const d = new ClockDate();
    const p = (n) => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  };
  const dom = makeDom();
  const stStore = new Map();
  const store = { get: (k, d) => (stStore.has(k) ? JSON.parse(stStore.get(k)) : d), set: (k, v) => { stStore.set(k, JSON.stringify(v)); } };
  let launchCalls = 0;
  const ctx = vm.createContext({ document: dom.document, DailyChallenge: { dayKey }, Date: ClockDate,
    setTimeout, setInterval, clearInterval,
    Dom: { paintPressed() {} }, ScriptLoader: { create: () => ({ load: async () => true }) },
    UiLayers: { top: () => ({ id: "select" }) }, DrillRegistry: { ensureDefined() {} },
    navigator: {}, ApexClipboard: { write: async () => false }, GameResults: { ensureLoaded: async () => false } });
  seedHash32(ctx);
  const run = (file) => loadJs(ctx, file, { constToVar: true });
  run("js/race/steward-daily.js");
  run("js/ui/select-daily.js");
  const S = ctx.StewardDaily;
  for (const stars of [1, 2, 3]) S.bank(store, stars);
  const bar = dom.document.createElement("div");
  const make = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const n = make(tag);
    n.after = (x) => bar.insertBefore(x, bar.children[bar.children.indexOf(n) + 1] || null);
    return n;
  };
  const game = {
    store,
    drills: () => ({ launch: () => { launchCalls++; return true; }, lastResult: () => null, active: () => null, failure: () => "" }),
    daily: { isActive: () => false, stop() {} },
    announce() {},
  };
  const plan = { trackName: "Monza", weather: "dry", tod: "day", day: dayKey() };
  ctx.SelectDaily.mount(bar, { current: () => null, plan: () => plan, today: () => null, game: () => game }, String, () => {});
  await null;   // the chip lands a microtask later, after the picker's search field (#15753)
  const chip = bar.querySelector("#sel-steward");
  const yDay = dayKey(), yLabel = S.plan(yDay).label;
  time = new Date(2026, 11, 25, 0, 5, 0).getTime();
  const tap = () => chip.onclick({ stopPropagation() {} });
  const sLeft = (btn) => {
    const m = /(\d)\/3 LEFT/.exec(btn.textContent);
    return m ? +m[1] : 0;
  };
  const state = () => ({ launchCalls, stewardDay: chip.dataset.stewardDay, label: S.plan(chip.dataset.stewardDay || yDay).label, left: sLeft(chip) });
  await tap();
  const nDay = dayKey(), nLabel = S.plan(nDay).label;
  assert.notEqual(nLabel, yLabel);
  assert.deepEqual(state(), { launchCalls: 0, stewardDay: nDay, label: nLabel, left: 3 }, "first tap after midnight only repaints");
  await tap();
  assert.deepEqual(state(), { launchCalls: 1, stewardDay: nDay, label: nLabel, left: 3 }, "second tap launches today's drill");
});

test("#11676 T4: buildSelect reads the daily plan once under DAILY OPEN", () => {
  const h = boot({ trackFilter: "daily-open" }, { trackIdx: 1 });
  h.G.timeTrial = true;
  const stub = dailyStub(h.G);
  let plans = 0;
  h.G.daily = Object.assign({}, stub, { plan: () => { plans++; return stub.plan(); } });
  h.G.daily.select(undefined, "open");
  h.menus.buildSelect();
  // One read for the roster pass; select-daily.js's chip captions the staged plan from current() (#14000).
  const build = () => { plans = 0; h.menus.buildSelect(); return plans; };
  const before = build();
  assert.deepEqual(h.tiles().map((row) => row.getAttribute("aria-label")), ["Spa"]);
  assert.equal(before, 1, "the roster pass reads plan() once, not once per tile");
  for (let k = 0; k < 10; k++) h.LIST.push({ id: "x" + k, name: "X" + k, country: "Italy" });
  assert.equal(build(), before, "ten more circuits cost no extra plan() call");
});

/* #14213 (archive#117 f29, f32, f33): the select family's Customize columns, practice map guard
   and even footer. CSS is read as rules (tests/helpers/css-rules.mjs); the map guard runs the real
   fitPreviewMapBand on mini-dom boxes. */
const cssOf = async (file) => {
  const { cssRules } = await import("../helpers/css-rules.mjs");
  const { readCssSource } = await import("../helpers/css-source.mjs");
  return cssRules(readCssSource(file));
};
const SHORT_LANDSCAPE = "@media (orientation: landscape) and (max-height: 500px)";

test("#16201 U2: compact Track Select tiles show circuit names at phone landscape", () => {
  const rules = cssRules(readCssSource("css/select.css"));
  const sel = '#sel-inner[data-density="compact"] #sel-tracks .track-row:not(.shares-flag) .track-row-name';
  assert.ok(declares(rules, sel, "display", "block"), "every tile keeps its label visible");
  assert.notEqual(rulesFor(rules, sel).at(-1)?.decls.get("display"), "none");
});

test("#14213 f29, #15753: Customize is two fixed columns with 44px touch controls in short landscape", async () => {
  const { rulesFor } = await import("../helpers/css-rules.mjs");
  const rules = await cssOf("css/race-setup.css");
  const inShort = (re) => rulesFor(rules, re).filter((r) => r.context.includes(SHORT_LANDSCAPE));
  const grid = inShort(/#customize \.sheet\[data-shape="wide"\] #cz-body(,|$)/);
  assert.ok(grid.length, "a short-landscape #cz-body grid rule exists");
  assert.equal(grid.at(-1).decls.get("grid-template-columns"), "repeat(2, minmax(0, 1fr))");
  const rung = inShort(/^#customize #cz-body$/);
  assert.equal(rung.at(-1)?.decls.get("--chip-h"), "max(var(--tap-min), var(--tap-floor44))");
  // #16287 T2: every other wide sheet pairs the same way, so ACCENT never drops to a row of its own.
  for (const body of [/#customize \.sheet\[data-shape="wide"\] #cz-body(,|$)/, /#customize \.sheet\[data-shape="wide"\] #cz-paint-rows(,|$)/]) {
    const wide = rulesFor(rules, body).filter((r) => !r.context.includes(SHORT_LANDSCAPE) && r.decls.has("grid-template-columns"));
    assert.ok(wide.length, `a wide-sheet grid rule exists outside short landscape for ${body}`);
    assert.equal(wide.at(-1).decls.get("grid-template-columns"), "repeat(2, minmax(0, 1fr))");
  }
});

test("#16287 T1: the team tile shows the default My Team driver whole, a real driver by surname", () => {
  const h = boot();
  const team = (id, name, num) => ({ id, name: id, color: [1, 0, 0], color2: [1, 1, 1], drivers: [{ name, code: "AAA", num }] });
  h.sb.Teams.LIST.splice(0, Infinity, team("custom", "Your Name", 99), team("mercedes", "George Russell", 63));
  h.menus.setTeamPicker(true);
  const subs = h.selTeams.querySelectorAll(".team-tile").map((tile) => tile.querySelector(".tm-sub").textContent);
  assert.deepEqual(subs, ["#99 Your Name", "#63 Russell"]);
});

test("#14213 f32: fitPreviewMapBand hides an outline whose band is under the floor, and brings it back", () => {
  const dom = makeDom();
  const sb = { document: dom.document ?? dom, Object, Set, Array, Math, Map, Number, String };
  const Menus = vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/select-screen.js"), "utf8") + "\n;Menus",
    vm.createContext(sb), { filename: absSrc("js/ui/select-screen.js") });
  const el = (id, rect) => { const e = (sb.document.createElement)("div"); e.id = id; e._rect = rect; sb.document.body.appendChild(e); return e; };
  const hero = el("sel-hero", { top: 0, bottom: 127, left: 0, right: 800, width: 800, height: 127 });
  hero.clientTop = 0;
  const map = sb.document.createElement("canvas");
  const cap = el("sel-hero-cap", { top: 4, bottom: 40, left: 10, right: 600, width: 590, height: 36 });
  const info = el("sel-preview-info", { top: 80, bottom: 127, left: 0, right: 800, width: 800, height: 47 });
  // Bryce landscape: caption on top, band at the bottom — 40 own px left, under the 48 floor.
  const left = Menus.fitPreviewMapBand(map, hero);
  assert.ok(left < 48, "band left: " + left);
  assert.equal(map.dataset.map, "off", "a band too small to read hides the outline");
  // A taller hero (desktop): the same overlays leave room, so the flag clears.
  hero._rect = { top: 0, bottom: 320, left: 0, right: 800, width: 800, height: 320 };
  info._rect = { top: 270, bottom: 320, left: 0, right: 800, width: 800, height: 50 };
  assert.ok(Menus.fitPreviewMapBand(map, hero) >= 48);
  assert.equal(map.dataset.map, undefined, "a readable band clears the flag");
  // CIRCUIT DETAIL is an overlay too: a short room's corner chip (upper half) pushes the band top down.
  el("sel-detail-chip", { top: 0, bottom: 290, left: 650, right: 790, width: 140, height: 290 });
  assert.ok(Menus.fitPreviewMapBand(map, hero) < 48, "the doors rect is measured");
  assert.equal(map.dataset.map, "off");
  void cap;
});

test("#14213 f32: the hero-height container query is gone; CIRCUIT DETAIL is outside the numbers scroller", async () => {
  const rules = await cssOf("css/select.css");
  assert.ok(!rules.some((r) => r.context.some((c) => /@container sel-hero\b/.test(c))), "no @container sel-hero query");
  assert.ok(rules.some((r) => r.selector === '#sel-preview-map[data-map="off"]' && r.decls.get("visibility") === "hidden"));
  const shell = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const infoAt = shell.indexOf('<div id="sel-preview-info">'), chipAt = shell.indexOf('id="sel-detail-chip"');
  const infoEnd = shell.indexOf("</div>", shell.indexOf('id="sel-preview-elev"'));
  assert.ok(infoAt > 0 && infoEnd > infoAt, "#sel-preview-info closes after its elevation strip");
  assert.ok(chipAt > infoEnd, "#sel-detail-chip is not a descendant of #sel-preview-info");
  assert.ok(chipAt < shell.indexOf("</section>", infoEnd), "the chip stays in the hero section, a #sel-track-preview item");
});

test("the beside picker numbers column hides its native bar and keeps the pinned thumb colours (#16191)", async () => {
  const { decl } = await import("../helpers/css-rules.mjs");
  const sel = await cssOf("css/select.css");
  const box = '#sel-inner:not([data-shape="tall"]) #sel-preview-info';
  assert.equal(decl(sel, box, "overflow-y"), "auto");
  assert.equal(decl(sel, box, "scrollbar-width"), "none", "ScrollFade paints the one thumb");
  assert.equal(decl(sel, box, "padding-right"), "calc(var(--gap) * 0.4)", "a panel that does not scroll keeps its padding");
  // At the full 12px --gap: 6px thumb + 2px inset in a 9px lane, clear of the numbers.
  assert.equal(decl(sel, box + ".sf-scroll", "padding-right"), "calc(var(--gap) * 0.75)");
  assert.equal(decl(sel, box + ".sf-scroll::before", "margin-right"), "calc(var(--gap) / 6 - var(--gap) * 0.75)");
  assert.equal(decl(sel, box, "scrollbar-color"), "var(--scroll-thumb) transparent");
  assert.equal(decl(sel, box, "--scroll-thumb"), "var(--plate-line)");
  assert.equal(decl(sel, box, "color-scheme"), "dark");
  assert.equal(decl(sel, box + "::-webkit-scrollbar", "width"), "0");
  assert.equal(
    decl(sel, box + ".sf-scroll::before", "margin-bottom"),
    "calc(-1 * var(--sf-h) - var(--gap) * 0.6)",
    "the thumb's extra flex gap is cancelled",
  );
  assert.equal(decl(sel, "#sel-preview-info", "overflow-y"), null, "shapes that do not scroll the panel stay unscrolled");
  assert.equal(decl(sel, "#select .pane, #sel-tracks, #sel-preview-info", "scrollbar-width"), "thin",
    "the base panel keeps its thin native bar");
});

test("#14213 f33: the select foot stretches its buttons and CHANGE CAR's team line is one ellipsised line", async () => {
  const { decl } = await import("../helpers/css-rules.mjs");
  const sel = await cssOf("css/select.css");
  assert.equal(decl(sel, "#sel-car small", "white-space"), "nowrap");
  assert.equal(decl(sel, "#sel-car small", "text-overflow"), "ellipsis");
  assert.equal(decl(sel, "#sel-car small", "overflow"), "hidden");
  // The issue named --text-dim; the tree's dim text token is --dim (css/tokens.css).
  assert.equal(decl(sel, "#sel-car small", "color"), "var(--dim)");
  assert.equal(decl(sel, "#sel-inner > .sheet-foot", "align-items"), "stretch");
  assert.equal(decl(sel, "#sel-inner > .sheet-foot > .bigbtn", "min-height"), "var(--tap)");
  const comp = await cssOf("css/components.css");
  assert.equal(decl(comp, ".sheet-foot", "align-items"), "center", "the global foot rule is unchanged");
});

test("#16042: a staged challenge's own hour decides the moon and the NIGHT RACE badge", () => {
  const h = boot({}, { timeTrial: true });
  h.LIST[1].night = true;   // Spa stands in for a floodlit circuit
  h.G.daily = dailyStub(h.G);
  const plan = { trackId: "spa", trackName: "Spa", weather: "dry", class: "open", laps: 3 };
  h.G.daily.current = () => plan;
  const seen = (tod) => {
    plan.tod = tod; h.dom.byId("sel-preview-facts").children.length = 0; h.menus.updateTrackPreview();
    return [h.dom.byId("sel-preview-name").textContent.includes("☾"),
      Array.from(h.dom.byId("sel-preview-facts").children).some((b) => b.textContent === "NIGHT RACE")];
  };
  assert.deepEqual(seen("dawn"), [false, false], "a DAWN challenge is no night race");
  assert.deepEqual(seen("night"), [true, true]);
  assert.deepEqual(seen("default"), [true, true], "the circuit's own hour is night");
  h.LIST[1].night = false;
  assert.deepEqual(seen("night"), [true, true], "a night challenge on a daytime circuit says so");
  plan.trackId = "monza";
  assert.deepEqual(seen("night"), [false, false], "another circuit's challenge says nothing about this one");
  h.LIST[1].night = true;
  h.G.daily.current = () => null;
  assert.deepEqual(seen("dawn"), [true, true], "no challenge: the circuit speaks for itself");
});

test("#16366: a staged challenge's weather, hour and laps are on its circuit's card, and only there", async () => {
  const h = boot({}, { timeTrial: true });
  h.G.daily = dailyStub(h.G);
  const plan = { trackId: "spa", trackName: "Spa", weather: "rain", tod: "dawn", class: "standard" };
  h.G.daily.current = () => plan;
  const line = () => {
    h.menus.updateTrackPreview();
    const e = Array.from(h.dom.byId("sel-hero-cap").children).find((c) => c.id === "sel-preview-challenge");
    return e && !e.hidden ? e.textContent : null;
  };
  plan.trackId = "monza";
  assert.equal(line(), null, "another circuit's challenge says nothing here");
  plan.trackId = "spa";
  assert.equal(line(), "RAIN · DAWN", "no laps unless the challenge sets them");
  plan.laps = 5;
  assert.equal(line(), "RAIN · DAWN · 5 LAPS");
  plan.tod = "default"; plan.weather = "overcast";
  assert.equal(line(), "CLOUDY · 5 LAPS", "the circuit's own hour is not news");
  h.G.trackIdx = 0;
  assert.equal(line(), null, "picking another circuit clears the line");
  h.G.trackIdx = 1;
  assert.equal(line(), "CLOUDY · 5 LAPS");
  h.G.daily.current = () => null;
  assert.equal(line(), null, "nothing staged");

  // The chip prints the same words, and the card shows them only where the chip's span is hidden.
  const bits = h.sb.SelectDaily.conditions(plan);
  assert.equal(Array.from(bits).join(" · "), "CLOUDY · 5 LAPS");
  const { decl } = await import("../helpers/css-rules.mjs");
  const sel = await cssOf("css/select.css");
  assert.equal(decl(sel, "#sel-preview-challenge", "display"), "none");
  assert.equal(decl(sel, '#sel-inner[data-density="compact"]:not([data-shape="tall"]) #sel-preview-challenge:not([hidden])', "display"), "block");
});

test("#16366: a first visit paints the challenge line once the chip's file is in", async () => {
  let finish;
  const h = boot({}, { timeTrial: true, loadDaily: (install) => new Promise((resolve) => { finish = () => { install(); resolve(true); }; }) });
  h.G.daily = dailyStub(h.G);
  h.G.daily.current = () => ({ trackId: "spa", trackName: "Spa", weather: "wet", tod: "dusk", class: "standard", day: "2027-01-01" });
  const line = () => Array.from(h.dom.byId("sel-hero-cap").children).find((c) => c.id === "sel-preview-challenge");
  h.menus.buildSelect();
  assert.equal(line(), undefined, "the words are not in yet");
  finish();
  await new Promise(setImmediate);
  assert.equal(line().textContent, "WET · DUSK");
});

test("#16366: an upright phone gives CHANGE CAR's team line the button's side padding, never smaller type", async () => {
  const { rulesFor } = await import("../helpers/css-rules.mjs");
  const sel = await cssOf("css/select.css"), rules = rulesFor(sel, /^#sel-inner\[data-shape="tall"\] #sel-car small$/);
  const pad = rulesFor(sel, /^#sel-inner\[data-shape="tall"\] #sel-car$/);
  assert.deepEqual([rules.length, pad.length], [1, 1]);
  assert.deepEqual(pad[0].context, rules[0].context);
  assert.ok(rules[0].context.some((c) => /pointer: coarse/.test(c) && /max-width: 500px/.test(c)), "upright phones only");
  assert.equal(pad[0].decls.get("padding-inline"), "calc(var(--gap) * 0.5) calc(var(--gap) * 0.35)");
  assert.equal(pad[0].decls.get("flex-basis"), "44px", "its neighbours' padding + border (34) plus the longest name's shortfall");
  assert.equal(rules[0].decls.get("letter-spacing"), "0");
  assert.equal(rules[0].decls.get("font-size"), undefined, "the type already paints at the 12 px floor");
});

test("#16098 D5: CIRCUIT DETAIL marks night by the staged challenge's hour, as the picker does", () => {
  const h = boot({}, { timeTrial: true });
  let practice = false;
  h.sb.UiExperience = { isPracticePick: () => practice };
  const plan = { trackId: "spa", trackName: "Spa", weather: "dry", class: "open", laps: 3 };
  h.G.daily = dailyStub(h.G); h.G.daily.current = () => plan;
  const seen = (tod, night) => {
    plan.tod = tod; h.LIST[1].night = night;
    h.menus.updateTrackPreview(); h.menus.openTrackDetail();
    const el = h.dom.byId("tdf-night"), mark = !el.hidden && el.textContent === "NIGHT";
    assert.equal(h.dom.byId("sel-preview-name").textContent.includes("☾"), mark, "picker and sheet agree: " + tod);
    return mark;
  };
  assert.equal(seen("dawn", true), false, "a DAWN challenge on a night track");
  assert.equal(seen("night", false), true);
  assert.equal(seen("default", true), true);
  practice = true;
  assert.equal(seen("dawn", true), true, "PRACTICE does not run the challenge");
  practice = false;
  plan.trackId = "monza";
  assert.equal(seen("dawn", true), true, "another circuit's challenge");
  h.G.daily.current = () => null;
  assert.deepEqual([seen("dawn", true), seen("dawn", false)], [true, false], "no challenge: the circuit speaks for itself");
});

test("#16098 D2: CIRCUIT DETAIL names the Grand Prix the picker names, in and out of a 2026 Season", () => {
  const ids = vm.runInNewContext(src("js/career/season-cal.js").match(/var REAL_2026 = [\s\S]*?\n\][^\n]*\n/)[0] + "REAL_2026.map((r) => r.id);", {}, { filename: absSrc("js/career/season-cal.js") });
  const own = { sepang: "Malaysian GP", catalunya: "Spanish GP" };
  const roster = Array.from(ids, (id) => ({ id, name: id.toUpperCase(), country: "", gp: own[id] || id + " GP" }));
  const seen = (flow, id) => {
    const h = boot({}, { roster, seasonMode: flow === "season", trackIdx: roster.findIndex((t) => t.id === id) });
    Object.assign(h.sb, { GameStore: { store: { get: (k, d) => (k === "seasonCfg" ? { trackIds: Array.from(ids) } : d), set: () => true, subscribe: () => () => {} } } });
    h.sb.Tracks.SEASON = roster; h.sb.Teams.POINTS = [25]; seedSaveMigrate(h.sb);
    loadJs(h.sb, "js/career/season-cal.js", { constToVar: true });
    h.sb.SeasonCal.engage(flow); h.G.flow = flow;
    h.menus.updateTrackPreview(); h.menus.openTrackDetail();
    const gp = h.dom.byId("track-detail-name").textContent.split("  ·  ")[1];
    assert.equal(gp, h.dom.byId("sel-preview-gp").textContent, "picker and sheet agree: " + flow + " " + id);
    return gp;
  };
  assert.equal(seen("season", "catalunya"), "Barcelona-Catalunya GP");
  assert.equal(seen("season", "sepang"), "Bahrain GP");
  assert.equal(seen("gp", "catalunya"), "Spanish GP");
  assert.equal(seen("gp", "sepang"), "Malaysian GP");
});

// #16460 m1: one hour for the card, CIRCUIT DETAIL and the list. Spa (selected) stands in for either kind of circuit.
function hoursOf(h) {
  const $ = h.dom.byId, chips = () => Array.from($("sel-preview-facts").children).map((b) => b.textContent);
  return () => {
    $("sel-preview-facts").children.length = 0;
    h.menus.buildSelect({ inPlace: true }); h.menus.openTrackDetail();
    const row = h.tiles().find((r) => r.dataset.trackIdx === String(h.G.trackIdx));
    const badge = row.querySelectorAll(".trb-night").map((b) => b.textContent);
    return { moon: $("sel-preview-name").textContent.includes("☾"), card: chips().join(), detail: $("tdf-night").hidden ? "" : $("tdf-night").textContent, list: badge.join() };
  };
}
const NIGHT = { moon: true, card: "NIGHT RACE", detail: "NIGHT", list: "NIGHT" }, DAY = { moon: false, card: "", detail: "", list: "" };
const TWILIGHT = (w) => ({ moon: false, card: w, detail: w, list: w });

test("#16460: the card, CIRCUIT DETAIL and the list name the chosen TIME OF DAY", () => {
  const h = boot(), seen = hoursOf(h);
  const at = (tod, night) => { h.G.raceTimeOfDay = tod; h.LIST[1].night = night; return seen(); };
  assert.deepEqual(at("dawn", true), TWILIGHT("DAWN"), "a night circuit set to DAWN");
  assert.deepEqual(at("dusk", true), TWILIGHT("DUSK"));
  assert.deepEqual(Array.from(h.dom.byId("sel-preview-facts").children).map((b) => b.dataset.hour), ["dusk"], "the mark the compact card keeps");
  assert.deepEqual(at("day", true), DAY);
  assert.deepEqual(at("night", false), NIGHT, "a day circuit set to NIGHT");
  assert.deepEqual(at("default", true), NIGHT, "DEFAULT is the circuit's own");
  assert.deepEqual(at("default", false), DAY);
});

test("#16460: a staged challenge's hour beats the chosen one on all three", () => {
  const h = boot({}, { timeTrial: true }), seen = hoursOf(h);
  const plan = { trackId: "spa", trackName: "Spa", weather: "dry", class: "open", laps: 3, tod: "dawn" };
  h.G.daily = dailyStub(h.G); h.G.daily.current = () => plan;
  h.LIST[1].night = true; h.G.raceTimeOfDay = "night";
  assert.deepEqual(seen(), TWILIGHT("DAWN"));
  plan.tod = "night"; h.LIST[1].night = false; h.G.raceTimeOfDay = "day";
  assert.deepEqual(seen(), NIGHT);
});

test("#16460: each tile asks for its own circuit's hour, and a search for night reads the circuit, not the setting", () => {
  const h = boot({}, { hourFor: (t) => (t.id === "spa" ? "night" : "default") });
  const badge = (id) => h.tiles().find((r) => h.LIST[+r.dataset.trackIdx].id === id).querySelectorAll(".trb-night").length;
  assert.deepEqual([badge("monza"), badge("spa")], [0, 1]);
  const spa = h.tiles().find((r) => h.LIST[+r.dataset.trackIdx].id === "spa");
  assert.doesNotMatch(spa.dataset.search, /night/i);
});

test("#16460: the compact landscape card keeps the hour chip alone, and yields to a staged challenge's line", async () => {
  const { decl } = await import("../helpers/css-rules.mjs");
  const sel = await cssOf("css/select.css"), compact = '#sel-inner[data-density="compact"]';
  assert.equal(decl(sel, compact + " #sel-preview-facts", "display"), "none");
  assert.equal(decl(sel, compact + ':not([data-shape="tall"]) #sel-preview-facts', "display"), "flex");
  assert.equal(decl(sel, compact + " #sel-preview-facts .trb:not([data-hour]), " + compact + " :has(#sel-preview-challenge:not([hidden])) > #sel-preview-facts", "display"), "none");
  const land = compact + ':not([data-shape="tall"]) ', short = (p) => decl(sel, land + "#sel-preview-facts", p, { context: /sel-room \(max-height: 120px\)/ });
  assert.deepEqual(["left", "right", "top", "bottom"].map(short), ["var(--pad)", "auto", "auto", "calc(var(--pad) * 0.4)"], "in the short room the top right is CIRCUIT DETAIL's");
  assert.equal(decl(sel, land + "#practice-brief:not([hidden]) ~ * #sel-preview-facts", "display", { context: /sel-room \(max-height: 205px\)/ }), "none");
});
