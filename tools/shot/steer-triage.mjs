#!/usr/bin/env node
/**
 * @doc Steer triage: from one `__apex.inputState()` JSON, the source `Input.steer()` picks and the symptom reference.
 * @skill input-controls
 *
 *   node tools/shot/steer-triage.mjs --from <inputState.json> [--json]     # a saved apex_eval / evaluate_script result
 *   node tools/shot/steer-triage.mjs --from - < state.json                 # the same from stdin
 *
 * The order is the code's, not a doc's: `steerNow` in js/input/input.js walks DEVICE_SOURCES (key > phone > pad;
 * "screen" never steers), then on-screen buttons (`steerMode` "buttons"), tilt, canvas drag. A held key under a menu
 * centres the wheel; an engaged phone outranks a deflected pad, a quiet one yields to it. What the readout cannot see
 * (a key's release ramp, tilt freshness, `remoteDriveReady`) is named as an assumption, never guessed. Symptoms come
 * from the skill's references: ramp vs latch (`btn.*`), a ghost pointer (a non-zero `holdPointers` / `canvasTouches`
 * count, which the readout cannot tell from a finger still down), the `gate` typing / anyOpen leak, `padRestOffset` 0
 * with a nonzero `pad.steer`. No browser: the parent session reads inputState (skill mcp-probe) and saves it.
 */
import fs from "node:fs";
import { exitIfHelp } from "../lib/cli-args.mjs";
import { isMain } from "../lib/is-main.mjs";

const USAGE = `usage: node tools/shot/steer-triage.mjs --from <inputState.json | -> [--json]
  Names the steer source Input.steer() picks from one __apex.inputState() readout, and the symptom reference to open.
  --from <f>  the saved inputState JSON (or an evaluate_script envelope holding it); - reads stdin
  --json      the result as JSON
  exit: 0 triaged, 1 unreadable or not an inputState, 2 bad args`;

const REF = {
  leak: ".claude/skills/input-controls/references/menu-leak-touch.md",
  drift: ".claude/skills/input-controls/references/pad-drift.md",
  sources: ".claude/skills/input-controls/references/sources-and-files.md",
};
const EPS = 0.001;
// `holdPointers` holds one count per hold button, in wireHold() call order (js/input/input.js): gas, brake, left, right.
const HOLD_NAMES = ["gas", "brake", "left", "right"];
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/**
 * The winning steer source and the symptom notes for one inputState readout. Pure.
 * @returns {{source:string, value:number|null, why:string, assume:string[], symptoms:{note:string, ref:string}[]}}
 */
export function triage(s) {
  if (!s || typeof s !== "object" || !("steerMode" in s)) throw new Error("not an inputState() readout (no steerMode)");
  const gate = s.gate || {}, key = s.key || {}, btn = s.btn || {}, pad = s.pad || {}, rem = s.remote || {};
  const assume = [], symptoms = [];
  const padActive = !!pad.connected && Math.abs(num(pad.steer)) > EPS;
  let out = null;

  if (key.left || key.right) {
    out = gate.anyOpen
      ? { source: "key", value: 0, why: "a key is held while a menu layer is open: the wheel centres (the menu owns it)" }
      : { source: "key", value: key.left && key.right ? null : key.left ? -1 : 1, why: "a held arrow wins over every other source" };
  } else assume.push("no key held; a key's release ramp (not in the readout) would still win while the pad is quiet");

  if (!out && rem.steers) {
    const stickVal = rem.stick != null ? num(rem.stick) : null;
    const engaged = stickVal != null ? Math.abs(stickVal) > 0.05 : null;
    if (engaged === null) assume.push("phone tilt engagement unknown (tiltZero is not in the readout)");
    if (padActive && engaged === false) assume.push("a quiet phone yields to the deflected pad");
    else if (padActive && engaged === null) assume.push("roll engagement unobservable with a deflected pad: tiltZero is not in the readout; stick wins");
    else out = { source: "phone", value: stickVal, why: `a paired phone that steers (${stickVal != null ? "stick" : "roll"}), age ${rem.ageMs ?? "?"} ms` };
  }
  if (!out && padActive) out = { source: "pad", value: num(pad.steer), why: "a connected pad with a deflected stick" };
  if (!out) {
    if (s.steerMode === "buttons") out = { source: "buttons", value: gate.anyOpen ? 0 : num(btn.steerVal), why: "steerMode buttons: the on-screen arrows" + (gate.anyOpen ? " (0: a menu is open)" : "") };
    else if (s.steerMode === "tilt") { out = { source: "tilt", value: null, why: "steerMode tilt (a fresh local gyro; else drag)" }; assume.push("tilt sample freshness is not in the readout"); }
    else out = { source: "touch", value: gate.anyOpen ? 0 : num(s.touchSteer), why: "canvas drag" + (s.touchActive ? " (a finger is down)" : " (no finger down)") + (gate.anyOpen ? "; 0: a menu is open" : "") };
  }

  if (gate.typing) symptoms.push({ note: `typing gate: focus is on ${gate.focus && (gate.focus.id || gate.focus.tag) || "an input"}; keys go to it, not the car`, ref: REF.leak });
  if (gate.anyOpen && (key.left || key.right)) symptoms.push({ note: "key held under an open layer: a leak if the car moved, intended if it did not", ref: REF.leak });
  if (btn.left || btn.right) symptoms.push({ note: `btn.${btn.left ? "left" : "right"} still true: a LATCH if no finger is down (four release nets)`, ref: REF.leak });
  else if (Math.abs(num(btn.steerVal)) > EPS) symptoms.push({ note: `btn.left/right false with steerVal ${num(btn.steerVal).toFixed(3)}: the KEY_RAMP_OUT decay, not a latch`, ref: REF.leak });
  const held = (Array.isArray(s.holdPointers) ? s.holdPointers : []).map((n, i) => [HOLD_NAMES[i] || `#${i}`, num(n)]).filter(([, n]) => n > 0);
  if (held.length) symptoms.push({ note: `holdPointers ${held.map(([b, n]) => `${b}:${n}`).join(" ")}: a GHOST pointer if no finger is down (its pointerup was lost; on the phone: ?inputdebug=1)`, ref: REF.leak });
  if (num(s.canvasTouches) > 0) symptoms.push({ note: `canvasTouches ${num(s.canvasTouches)}: a stale canvas touch if no finger is down (its touchend was lost)`, ref: REF.leak });
  if (padActive && num(s.padRestOffset) === 0) symptoms.push({ note: `pad.steer ${num(pad.steer).toFixed(3)} with padRestOffset 0: never calibrated, if the stick is at rest`, ref: REF.drift });
  if (rem.steers && padActive) symptoms.push({ note: "phone and pad both steering: the source fight", ref: REF.sources });
  return { ...out, assume, symptoms };
}

export function formatTriage(t) {
  const lines = [`steer source: ${t.source}${t.value != null ? " = " + Number(t.value).toFixed(3) : ""} (${t.why})`];
  for (const a of t.assume) lines.push(`  assume: ${a}`);
  for (const s of t.symptoms) lines.push(`  symptom: ${s.note} -> ${s.ref}`);
  if (!t.symptoms.length) lines.push("  no symptom in the readout");
  return lines.join("\n");
}

export function parseArgs(argv) {
  const o = { from: null, json: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--json") o.json = true;
    else if (k === "--from") { o.from = argv[++i]; if (o.from == null || (o.from !== "-" && o.from.startsWith("--"))) throw new Error("--from needs a file or -"); }
    else throw new Error(`unknown argument ${k}`);
  }
  if (!o.from) throw new Error("--from <inputState.json | -> is required");
  return o;
}

export function main(argv, { log = console.log, error = console.error, read = (f) => fs.readFileSync(f === "-" ? 0 : f, "utf8") } = {}) {
  let o;
  try { o = parseArgs(argv); } catch (e) { error(`${e.message}\n${USAGE}`); return 2; }
  let t;
  try {
    let s = JSON.parse(read(o.from));
    if (s && s.result && !("steerMode" in s)) s = s.result;   // an evaluate_script envelope
    t = triage(s);
  } catch (e) { error(e.message); return 1; }
  log(o.json ? JSON.stringify(t) : formatTriage(t));
  return 0;
}

if (isMain(import.meta.url)) {
  exitIfHelp(process.argv.slice(2), USAGE);
  process.exitCode = main(process.argv.slice(2));
}
