/* season-recap.test.mjs — the SEASON RECAP share card (#13596 part 2): stat derivation
 * (ShareCardData.recapOf / fromRecap) from the stored daily history, TT medals and badges,
 * the DailyChallenge.recapLaps + Badges climb sources, and the card layout at every size.
 *
 * Run: node --test tests/unit/season-recap.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedStore } from "../helpers/seed-store.mjs";
import { seedHash32 } from "../helpers/seed-hash32.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { ensureGameModes } from "../helpers/game-modes-vm.mjs";

const host = (v) => JSON.parse(JSON.stringify(v));
const run = (ctx, file) => vm.runInContext(readFileSync(join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });

function boot(extra) {
  const ctx = vm.createContext(Object.assign({ Object, Array, String, Number, JSON, Math, isFinite }, extra));
  run(ctx, "js/ui/share-code.js");
  run(ctx, "js/share/share-card-data.js");
  run(ctx, "js/share/share-card-layout.js");
  return ctx;
}
const ctx0 = boot();
const Data = vm.runInContext("ShareCardData", ctx0);
const Layout = vm.runInContext("ShareCardLayout", ctx0);
const valueOf = (model, name) => model.rows.find((r) => r.name === name).value;

test("empty or junk history derives zeros and nulls, and the card still builds", () => {
  for (const src of [undefined, null, {}, { laps: "x", medals: [], badges: 3, streak: "7", climb: { gained: -2 } }]) {
    const s = host(Data.recapOf(src));
    assert.deepEqual(s, { favourite: null, laps: 0, longest: 0,
      medals: { platinum: 0, gold: 0, silver: 0, bronze: 0 }, badges: 0, climb: null });
  }
  const model = Data.fromRecap({});
  assert.deepEqual(Object.keys(model), Array.from(Data._test.MODEL_KEYS), "MODEL_KEYS order");
  assert.ok(Object.isFrozen(model) && Object.isFrozen(model.rows));
  assert.equal(model.kind, "recap");
  assert.equal(model.hero.value, "0");
  assert.equal(model.subtitle, "NO LAPS YET · DRIVE A DAILY TO START");
  for (const r of model.rows) assert.ok(r.value === "—" || r.value === "0", r.name + " is empty");
});

test("favourite circuit, total laps, longest streak, medals, badges and best overtake", () => {
  const laps = [
    { kind: "daily", key: "2026-03-01", trackId: "monza", trackName: "Monza", laps: 4 },
    { kind: "daily", key: "2026-03-02", trackId: "spa", trackName: "Spa", laps: 3 },
    { kind: "daily", key: "2026-03-03", trackId: "spa", trackName: "Spa", laps: 2 },
    { kind: "daily", key: "2026-03-05", trackId: "monza", trackName: "Monza", laps: 1 },   // a gap: a new run
    { kind: "evening", key: "2026-03-04", trackId: "spa", trackName: "Spa", laps: 6 },     // laps count, the streak does not
    { kind: "weekly", key: "2026-W10", trackId: "suzuka", trackName: "Suzuka", laps: 2 },
    { kind: "daily", key: "2026-03-06", trackId: "x", laps: 0 },                           // no lap: ignored
    { kind: "daily", key: "nonsense", trackId: "monza", trackName: "Monza", laps: 1.5 },   // not a whole lap count
  ];
  const s = host(Data.recapOf({
    laps, streak: { count: 2, last: "2026-03-05" },
    medals: { monza: { a: "silver", b: "gold" }, spa: { a: "platinum" }, suzuka: { a: "bronze" }, imola: { a: "tin" }, bad: 7 },
    badges: { got: { first_win: 10, podium: 20, junk: -1 } },
    climb: { gained: 7, trackId: "spa", trackName: "SPA-FRANCORCHAMPS" },
  }));
  assert.equal(s.laps, 18);
  assert.deepEqual(s.favourite, { trackId: "spa", trackName: "Spa", laps: 11 });
  assert.equal(s.longest, 3, "03-01..03-03 is the longest Daily run");
  assert.deepEqual(s.medals, { platinum: 1, gold: 1, silver: 0, bronze: 1 }, "each circuit's best medal, once");
  assert.equal(s.badges, 2);
  assert.deepEqual(s.climb, { gained: 7, trackName: "SPA-FRANCORCHAMPS" });

  const model = Data.fromRecap({ laps, streak: { count: 9 }, medals: { spa: { a: "gold" } }, climb: { gained: 1, trackId: "spa" } }, { year: 2026 });
  assert.equal(model.title, "SEASON RECAP · 2026");
  assert.equal(model.hero.value, "18");
  assert.equal(valueOf(model, "FAVOURITE CIRCUIT"), "SPA");
  assert.equal(valueOf(model, "LONGEST STREAK"), "9 DAYS", "the stored live streak wins over a shorter kept window");
  assert.equal(valueOf(model, "MEDALS"), "1 GOLD");
  assert.equal(valueOf(model, "BEST OVERTAKE"), "+1 PLACES");
  assert.equal(model.trackId, "spa");
});

test("a lap tie goes to the lower circuit id, whatever the input order", () => {
  const a = { kind: "daily", key: "2026-01-01", trackId: "zandvoort", trackName: "Z", laps: 2 };
  const b = { kind: "daily", key: "2026-01-03", trackId: "baku", trackName: "B", laps: 2 };
  assert.equal(Data.recapOf({ laps: [a, b] }).favourite.trackId, "baku");
  assert.equal(Data.recapOf({ laps: [b, a] }).favourite.trackId, "baku");
});

test("the sources: DailyChallenge.recapLaps over the three stores and the Badges best climb", () => {
  const VENUES = ["monza", "spa", "suzuka"];
  const ls = new Map();
  const ctx = boot({ Date, Map, Set, isNaN, parseInt, console,
    localStorage: { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k),
      key: (i) => [...ls.keys()][i] ?? null, get length() { return ls.size; } },
    SeasonCal: { REAL_2026: VENUES.map((id) => ({ id })) },
    Tracks: { LIST: VENUES.map((id) => ({ id, name: id.toUpperCase() })) } });
  seedLog(ctx); seedStore(ctx); seedHash32(ctx); ensureM4(ctx); ensureGameModes(ctx);
  ctx.Tracks.SEASON = ctx.Tracks.LIST;
  run(ctx, "js/career/badges.js");
  run(ctx, "js/race/daily-challenge.js");
  const B = vm.runInContext("Badges", ctx), D = vm.runInContext("DailyChallenge", ctx);
  const stored = new Map();
  const G = { store: { get: (k, d) => (stored.has(k) ? JSON.parse(stored.get(k)) : d), set: (k, v) => stored.set(k, JSON.stringify(v)) },
    flow: "gp", timeTrial: false, startRace() {} };
  const d = D.create(G, { ttDistance: 4 });
  assert.deepEqual(host(d.recapLaps()), [], "no history: no rows");
  for (const day of ["2026-09-01", "2026-09-02"]) { d.select(day, "open"); d.record(81); d.record(80); }
  d.stop(); d.select("2026-09-02", "open", "evening"); d.record(90);
  d.stop(); d.select("2026-09-02", "open", "weekly"); d.record(85);
  const rows = host(d.recapLaps());
  assert.deepEqual(rows.map((r) => [r.kind, r.laps]), [["daily", 2], ["daily", 2], ["evening", 1], ["weekly", 1]]);
  for (const r of rows) {
    const p = r.kind === "weekly" ? D.weeklyPlan(r.key) : D.plan(r.key);
    assert.equal(r.trackId, p.trackId, r.kind + " " + r.key + " is on its plan's circuit");
  }

  // Best overtake: only a classified race that climbed from its grid slot, never downgraded.
  assert.equal(B.noteClimb({ pos: 3, grid: 9, trackId: "spa" }, 100), true);
  assert.equal(B.noteClimb({ pos: 2, grid: 5, trackId: "monza" }, 200), false, "a smaller climb keeps the best");
  assert.equal(B.noteClimb({ pos: 1, grid: 20, retired: true }, 300), false, "a retirement is not a climb");
  assert.equal(B.noteClimb({ pos: 4, grid: 4 }, 400), false, "no places gained");
  B.onRace({ pos: 1, grid: 2, finished: true, trackId: "monza" }, 500);   // an unlock must keep the stored climb
  assert.deepEqual(host(B.read().climb), { gained: 6, trackId: "spa", ts: 100 });

  const recap = Data.recapOf({ laps: rows, streak: d.data().streak, badges: B.read(),
    climb: { gained: B.read().climb.gained, trackName: B.trackName(B.read().climb.trackId) } });
  assert.equal(recap.laps, 6);
  assert.equal(recap.longest, 2);
  assert.ok(recap.badges >= 3, "the monza win's badges count");
  assert.equal(recap.climb.trackName, "SPA");
});

test("the recap card stays in bounds at portrait (4:5), landscape and square, linked or not", () => {
  const measure = (text, size) => String(text).length * size * 0.62;
  const long = "AUTODROMO INTERNAZIONALE ENZO E DINO FERRARI WITH A LONG NAME";
  const full = Data.fromRecap({
    laps: [{ kind: "daily", key: "2026-02-01", trackId: "imola", trackName: long, laps: 999 }],
    medals: { a: { x: "platinum" }, b: { x: "gold" }, c: { x: "silver" }, d: { x: "bronze" } },
    badges: { got: { a: 1 } }, climb: { gained: 19, trackName: long },
  }, { year: 2026, link: "https://example.test/#recap=x" });
  for (const model of [full, Data.fromRecap({}), Data.fromRecap({}, { link: "https://example.test/#r" })]) {
    for (const [name, spec] of Object.entries(Layout.SPECS)) {
      const ops = Layout.layout(model, name, measure);
      const label = `${name} ${model.hero.value} ${model.link ? "linked" : "bare"}`;
      for (const op of ops) {
        assert.ok(op.x >= 0 && op.y >= 0, `${label} ${op.id} starts in bounds`);
        if (op.width != null) assert.ok(op.x + op.width <= spec.width + 0.001, `${label} ${op.id} width`);
        if (op.height != null) assert.ok(op.y + op.height <= spec.height + 0.001, `${label} ${op.id} height`);
        if (op.op === "text") assert.ok(measure(op.text, op.size) <= op.maxWidth + 0.001, `${label} ${op.id} text fit`);
      }
      for (let i = 0; i < model.rows.length; i++) assert.ok(ops.find((op) => op.id === "row-" + i + "-value"), `${label} row ${i}`);
      assert.ok(ops.find((op) => op.id === "hero-value"), label + " hero");
      const qr = ops.find((op) => op.op === "qr");
      assert.equal(!!qr, !!model.link, label + " QR only when linked");
      if (qr) {
        for (const op of ops.filter((o) => /^row-\d+-value$/.test(o.id))) {
          assert.ok(op.x <= qr.x || op.y >= qr.y + qr.height || op.y <= qr.y, `${label} ${op.id} clears the QR`);
        }
      }
    }
  }
});
