#!/usr/bin/env node
// @doc Shipped lighting layers per knob for track|tod|wx, plus LightStore's resolved value (Node VM).
// @skill lighting-tuner
//
// lighting-tuner steps 2-4 read the track row, the `*|tod|wx` stamp and the resolved value by hand for every
// complaint. This loads the REAL js/lighting/presets.js, knobs.js and profiles.js in a Node VM (no game boot), so the
// `resolved` column is LightStore's own shipped() answer, and lists each shipped layer (references/precedence.md
// steps 1-5) beside it so the winning layer is named. Player layers (localStorage) are not read: a fresh device.
// Desktop class (GLX.isMobile unset): a phone's def/shippedMax differ for perChunkLights / carEnvCube.
//
//   node tools/lighting/resolve-knob.mjs <track> <dawn|day|dusk|night|default> <dry|wet|rain|fog|overcast|storm> [knob,knob…]
//        [--changed] [--json]
//   no knob list: every knob that some shipped layer sets for this condition (--changed: only where resolved != def)
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { strictFlags } from "../lib/cli-args.mjs";
import { isMain } from "../lib/is-main.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const FILES = ["js/lighting/presets.js", "js/lighting/knobs.js", "js/lighting/profiles.js"];
export const TODS = ["dawn", "day", "dusk", "night", "default"];
// Every runtime weather (js/lighting/atmosphere.js); storm is an alias LightStore.profileKey folds into rain.
export const WXS = ["dry", "wet", "rain", "fog", "overcast", "storm"];
export const LAYERS = ["def", "*", "*|tod|wx", "track", "*|tod"];

/** Load the three lighting files into one VM; returns { presets, defs, profileKey, createStore }. */
export function loadLighting(root = ROOT) {
  const ctx = { console, Math, Number, Object, Array, Set, Map, JSON, isFinite };
  ctx.window = ctx;
  ctx.Log = { info() {}, debug() {}, warn() {}, error() {}, enabled: () => false, DEBUG: 4 };
  vm.createContext(ctx);
  // One script per file, each under its own absolute filename; top-level consts share the context's script scope.
  for (const f of FILES) vm.runInContext(fs.readFileSync(path.join(root, f), "utf8"), ctx, { filename: path.join(root, f) });
  const { LightKnobs, LightStore } = vm.runInContext("globalThis.LightTune = LightKnobs; ({ LightKnobs, LightStore })", ctx,
    { filename: path.join(root, "tools/lighting/resolve-knob.mjs") });
  return {
    presets: ctx.LightPresets,
    defs: LightKnobs.TUNE_DEFS,
    profileKey: LightStore.profileKey,
    /** A fresh store (no player layers) on track `id` at tod/wx; `.shipped(id)` is the real resolver. */
    createStore: (id, tod, wx, night) => LightStore.create({
      store: { get: () => null, set() {} },
      clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
      track: { def: { id, night: !!night } }, raceTimeOfDay: tod, raceWeather: wx,
    }),
  };
}

/** The circuit's `night:` flag (decides tod "default"); false when the file has none. */
export function circuitNight(src) {
  const m = /\bnight:\s*(true|false)\b/.exec(src || "");
  return !!m && m[1] === "true";
}

/** Each shipped layer's value for one knob at key k ("track|tod|wx"); sun knobs read the |dry slot. */
export function layerValues(presets, d, k) {
  const tod = k.split("|")[1];
  const kk = d.id === "sunElev" || d.id === "sunAzim" ? k.slice(0, k.lastIndexOf("|")) + "|dry" : k;
  const num = (o) => (o && typeof o[d.id] === "number" ? o[d.id] : null);
  return {
    def: d.def,
    "*": num(presets["*"]),
    "*|tod|wx": num(presets["*" + kk.slice(kk.indexOf("|"))]),
    track: num(presets[kk]),
    "*|tod": num(presets["*|" + tod]),
    key: kk,
  };
}

/** The highest layer that set a value (perChunkLights: max(track pin, *|tod) is noted by the caller's resolved). */
export function winner(layers, resolved) {
  for (const l of [...LAYERS].reverse()) if (layers[l] !== null && layers[l] !== undefined && layers[l] === resolved) return l;
  return resolved === layers.def ? "def" : "clamp/cap";
}

export function resolveKnobs({ track, tod, wx, ids = null, changed = false, lighting = loadLighting(), night = false }) {
  if (!TODS.includes(tod)) throw new Error(`tod: one of ${TODS.join(", ")}`);
  if (!WXS.includes(wx)) throw new Error(`wx: one of ${WXS.join(", ")}`);
  if (!/^[a-z0-9_]+$/.test(track)) throw new Error(`track: a circuit id, not ${track}`);
  const { presets, defs, profileKey, createStore } = lighting;
  const k = profileKey(track, tod, night, wx);
  const stormKey = wx === "storm" ? k.slice(0, -4) + "storm" : null;
  const store = createStore(track, tod, wx, night);
  const byId = new Map(defs.map((d) => [d.id, d]));
  const unknown = (ids || []).filter((id) => !byId.has(id));
  if (unknown.length) throw new Error(`unknown knob id(s): ${unknown.join(", ")}`);
  const pick = ids ? ids.map((id) => byId.get(id)) : defs;
  const rows = [];
  for (const d of pick) {
    const layers = layerValues(presets, d, k);
    if (stormKey && layers.key === k && typeof presets[stormKey]?.[d.id] === "number") {
      layers.track = presets[stormKey][d.id];
      layers.key = stormKey;
    }
    const resolved = store.shipped(d.id);
    const setByLayer = ["*", "*|tod|wx", "track", "*|tod"].some((l) => layers[l] !== null);
    if (!ids && !setByLayer) continue;
    if (changed && resolved === d.def) continue;
    rows.push({ id: d.id, ...layers, resolved, from: winner(layers, resolved) });
  }
  return { key: k, rows };
}

export function format({ key, rows }) {
  const c = (v) => (v === null || v === undefined ? "-" : String(+Number(v).toFixed(4)));
  const out = [`${key}  (shipped layers, lowest → highest; player localStorage not read)`,
    `${"knob".padEnd(20)} ${"def".padStart(8)} ${"*".padStart(8)} ${"*|tod|wx".padStart(9)} ${"track".padStart(8)} ${"*|tod".padStart(8)} ${"resolved".padStart(9)}  from`];
  for (const r of rows) {
    out.push(`${r.id.padEnd(20)} ${c(r.def).padStart(8)} ${c(r["*"]).padStart(8)} ${c(r["*|tod|wx"]).padStart(9)} ${c(r.track).padStart(8)} ${c(r["*|tod"]).padStart(8)} ${c(r.resolved).padStart(9)}  ${r.from}${r.key !== key ? ` (${r.key})` : ""}`);
  }
  if (!rows.length) out.push("(no knob set by a shipped layer for this condition)");
  return out.join("\n");
}

const USAGE = `usage: node tools/lighting/resolve-knob.mjs <track> <${TODS.join("|")}> <${WXS.join("|")}> [knob,knob…] [--changed] [--json]
  Shipped layers per knob (def, "*", "*|tod|wx", track row, "*|tod") and LightStore's resolved value, Node VM only.
  json keys: { key, rows }`;

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  const f = strictFlags(argv, ["--changed", "--json"], USAGE);
  const [track, tod, wx, list] = argv.filter((a) => !a.startsWith("--"));
  if (!track || !tod || !wx) { console.error(USAGE); process.exit(2); }
  try {
    const circuit = path.join(ROOT, "js/circuits", `${track}.js`);
    if (!/^[a-z0-9_]+$/.test(track) || !fs.existsSync(circuit)) throw new Error(`no circuit js/circuits/${track}.js`);
    const res = resolveKnobs({ track, tod, wx, ids: list ? list.split(",").filter(Boolean) : null,
      changed: f.has("--changed"), night: circuitNight(fs.readFileSync(circuit, "utf8")) });
    console.log(f.has("--json") ? JSON.stringify(res, null, 2) : format(res));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
