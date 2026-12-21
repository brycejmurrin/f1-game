// vm-boot-pool.mjs — one booted game VM per option set, shared by the tests of ONE file, leak-guarded (#7917 m1,
// after #6706's race-flow-fixes-vm pool).
//
// A cold createGame({ track: "monza" }) is ~0.5 s of boot plus ~1.8 s for the first monza build; a second race on
// the same game is ~12 ms (the circuit is cached). A test that asks for nothing but the default boot takes the shared
// game from freshRace() and starts on the game's own fresh-race path: the test's own spies undone, queued timers run
// out, QUIT TO MENU, the sim stream put back where the boot left it, then the same race() createGame runs.
//
// THE GUARD. Game state is never reset here. After every fresh race a fingerprint (G's start settings, the RNG
// stream: same seed AND same stream position, the start grid, the track tables, the guarded module globals and their
// function members, the guarded G sub-objects' function members, the shell's sheets, storage, pending timers) is
// compared with the boot's first fresh-path race. Any difference throws naming the field, and the poisoned boot is
// dropped: one leak fails one test, not the rest of the file. (No trajectory replay: a VM race is not replay-exact
// for a fixed seed — two fresh races on one game part by ~0.4 m within 90 frames — so only the start is compared.)
// APEX_VM_BOOT_PER_TEST=1 gives every test its own cold boot (the A/B control).
//
// SPIES. A test that swaps a VM global (`X = Object.assign({}, X, …)`) or a member (`G.pits.held = …`) on a shared
// game declares it first: g.patchGlobal("X") / g.patchProp(obj, "key"). The fresh path puts those back (a harness
// surface, like #6706's agent toggles); an undeclared swap is a leak the guard names.
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const SNIP = { filename: "vm-snippet:vm-boot-pool" };
const G_KEYS = ["state", "session", "flow", "seasonMode", "practice", "timeTrial", "paused", "frozen",
  "headlessMode", "raceGrid", "raceWeather", "raceLaps", "raceChangeable", "raceTimeOfDay", "raceTyreWear", "trackIdx",
  "soundOn", "setupPreviewOn", "PACE", "DRIFT", "PLAYER_GRIP", "FRONT_GRIP", "ROAD_FOLLOW", "raceT", "camMode"];

/**
 * @param {object} cfg
 * @param {string[]} [cfg.race]      the race createGame runs: [track, tod, wx]
 * @param {string[]} [cfg.records]   game-written storage records put back to the boot's values (full apex26.* keys)
 * @param {string[]} [cfg.modules]   VM globals whose identity and function members the guard pins
 * @param {string[]} [cfg.gObjects]  G sub-objects whose function members the guard pins
 * @param {string[]} [cfg.sheets]    element ids whose `hidden` the guard pins and the fresh path restores
 * @param {(g: any) => object} [cfg.extra]  more fingerprint fields
 * @param {string[]} [cfg.pin]       circuits read from their frozen fixture (createGame pinCircuits; #14201)
 */
export function bootPool(cfg = {}) {
  const RACE = cfg.race || ["monza", "day", "dry"];
  const RECORDS = cfg.records || [];
  const MODULES = cfg.modules || [];
  const G_OBJECTS = cfg.gObjects || [];
  const SHEETS = cfg.sheets || [];
  const PIN = cfg.pin ? { pinCircuits: cfg.pin } : {};
  const PER_TEST = process.env.APEX_VM_BOOT_PER_TEST === "1";
  const pool = new Map();
  const stats = { boots: 0, uses: 0 };

  function fingerprint(g) {
    const { G, apex: a, sandbox: sb, ctx } = g, ls = sb.localStorage, doc = sb.document, fp = {};
    for (const k of G_KEYS) fp["G." + k] = G[k];
    fp["photoMode"] = g.made.Photomode.photoState.mode;   // the photo state lives off G (#9281 m3)
    fp["gfx.isMobile"] = G.gfx && G.gfx.isMobile;
    fp.caution = JSON.stringify(a.caution());
    fp.flagHold = a.flagHold().on;
    fp.seed = G.simSeed() + "/" + G.simSeed(undefined, true);
    fp.daily = JSON.stringify(G.daily && G.daily.current ? G.daily.current() : null);
    fp.season = JSON.stringify(G.season);
    fp.wxArcPlan = JSON.stringify(G.wxArcPlan);
    fp.grid = G.cars.map((c) => [c.team && c.team.name, c.human ? "H" : "A", c.s.toFixed(3), c.x.toFixed(3), c.speed.toFixed(3), c.dnfAt].join(":")).join(" ");
    const T = G.track;
    fp.track = T.def.id + ":" + T.n + ":" + Array.prototype.reduce.call(T.toTurnIn, (s, v) => s + v, 0).toFixed(3);
    fp.tsCams = JSON.stringify(T._tsCams) + "/" + T._tsFallback;
    for (const m of MODULES) {
      const mod = vm.runInContext(`typeof ${m} === "undefined" ? null : ${m}`, ctx, SNIP);
      fp["mod." + m] = mod;
      if (mod) for (const k of Object.keys(mod)) if (typeof mod[k] === "function") fp[`mod.${m}.${k}`] = mod[k];
    }
    for (const o of G_OBJECTS) {
      const obj = G[o];
      fp["G." + o] = obj;
      if (obj) for (const k of Object.keys(obj)) if (typeof obj[k] === "function") fp[`G.${o}.${k}`] = obj[k];
    }
    for (const id of SHEETS) { const el = doc.getElementById(id); fp["#" + id] = el && el.hidden; }
    fp.bodyClass = doc.body.className;
    fp.qsa = doc.querySelectorAll;
    fp.docHidden = doc.hidden;
    const keys = [];
    for (let i = 0; i < ls.length; i++) keys.push(ls.key(i));
    const spec = vm.runInContext("SettingsExport.SPEC", ctx, SNIP), defs = new Map(spec.map((r) => ["apex26." + r.k, r.def]));
    const isDefault = (k, v) => defs.has(k) && (v === JSON.stringify(defs.get(k)) || v === String(defs.get(k)));
    for (const k of keys) fp["ls." + k] = { v: ls.getItem(k), def: isDefault(k, ls.getItem(k)) };
    fp.timers = g.resourceSnapshot().timers;
    if (cfg.extra) Object.assign(fp, cfg.extra(g));
    return fp;
  }

  const show = (v) => String(v && typeof v === "object" && "v" in v ? v.v : v).slice(0, 80);

  async function raceFresh(e) {
    const { g } = e, doc = g.sandbox.document;
    // Harness surfaces go back to the boot's: declared spies (newest first), agent toggles, sheet flags, records.
    for (const u of e.undo.splice(0).reverse()) u();
    g.apex.setInput({ throttle: false, brake: false, steer: 0 });
    g.apex.headless(false);
    for (const [id, h] of e.sheets) { const el = doc.getElementById(id); if (el) el.hidden = h; }
    for (const [k, v] of e.records) { if (v == null) g.sandbox.localStorage.removeItem(k); else g.sandbox.localStorage.setItem(k, v); }
    g.flushTimers();
    g.G.quitToMenu();
    g.flushTimers();
    g.G.simSeed(e.stream[0], e.stream[1]);
    await g.race(...RACE);
  }

  function handleFor(e) {
    const h = Object.create(e.g);
    h.close = () => {};   // the test's finally closes nothing; closeAll() does
    h.patchGlobal = (name) => {
      const orig = vm.runInContext(name, e.g.ctx, SNIP);
      e.undo.push(() => { e.g.ctx.__poolUndo = orig; vm.runInContext(`${name} = __poolUndo; delete globalThis.__poolUndo;`, e.g.ctx, SNIP); });
    };
    h.patchProp = (obj, key) => {
      const had = Object.prototype.hasOwnProperty.call(obj, key), orig = obj[key];
      e.undo.push(() => { if (had) obj[key] = orig; else delete obj[key]; });
    };
    return h;
  }

  async function bootShared(opts) {
    // createGame with the circuit seeded but not raced, so the stream position the first race starts from can be
    // read and handed back before every later race. Even the first test runs through raceFresh, so every shared
    // test starts from one state and the guard compares like with like.
    const g = await createGame({ ...PIN, ...opts, track: undefined, storage: { trackId: RACE[0] } });
    stats.boots++;
    const e = { g, stream: [g.G.simSeed(), g.G.simSeed(undefined, true)], uses: 0, undo: [] };
    await g.race(...RACE);
    const doc = g.sandbox.document;
    e.records = RECORDS.map((k) => [k, g.sandbox.localStorage.getItem(k)]);
    e.sheets = SHEETS.map((id) => [id, doc.getElementById(id) ? doc.getElementById(id).hidden : null]);
    await raceFresh(e);
    e.base = fingerprint(g);
    return e;
  }

  async function check(e, key) {
    await raceFresh(e);
    const now = fingerprint(e.g);
    const same = (k) => k.startsWith("ls.")
      ? (now[k] ? now[k].v : null) === (e.base[k] ? e.base[k].v : null) || (!e.base[k] && now[k].def)
      : Object.is(now[k], e.base[k]);
    const diff = [...new Set([...Object.keys(e.base), ...Object.keys(now)])].filter((k) => !same(k))
      .map((k) => `${k} ${show(now[k])} (boot ${show(e.base[k])})`);
    if (diff.length) {
      pool.delete(key); e.g.close();
      throw new Error(`shared boot ${key}: state leaked from the previous test (use #${e.uses}): ` + diff.join("; ") +
        " — give the leaking test its own createGame, or declare its spy with patchGlobal/patchProp");
    }
  }

  return {
    stats,
    /** A game on the default race: the shared boot (guarded) or, with APEX_VM_BOOT_PER_TEST=1, a cold one. */
    async freshRace(opts = {}) {
      stats.uses++;
      if (PER_TEST) {
        stats.boots++;
        const g = await createGame({ ...PIN, ...opts, track: RACE[0], tod: RACE[1], wx: RACE[2] });
        const h = Object.create(g);
        h.patchGlobal = () => {}; h.patchProp = () => {};
        return h;
      }
      const key = JSON.stringify(opts);
      let e = pool.get(key);
      if (!e) pool.set(key, e = await bootShared(opts));
      else await check(e, key);
      e.uses++;
      return handleFor(e);
    },
    /** after(): the last test of each shared boot is guarded too, then every shared game closes. */
    async closeAll() {
      try { for (const [key, e] of [...pool]) await check(e, key); }
      finally { for (const { g } of pool.values()) g.close(); pool.clear(); }
    },
  };
}
