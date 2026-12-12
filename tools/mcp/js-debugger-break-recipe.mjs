#!/usr/bin/env node
// @doc Emit debugger_break JSON that pauses a function in-race at a dash km/h (line found, trigger built).
// @skill js-debugger
//
// The in-race pause recipe (js-debugger references/step-loop.md §Pause the player at a speed) is re-derived each
// session: the trigger string (headless, race, go, jump, setInput, step), the kph/3.6 conversion, and the line.
// This prints it. The line is the first body statement past leading early returns, found by text; confirm it with
// `lsp_definition {symbol, body:true}` when the function is not a plain `function name(` declaration.
//
//   node tools/mcp/js-debugger-break-recipe.mjs --fn updateCar --kph 80 [--track bahrain] [--tod day] [--wx dry]
//        [--frac 0.02] [--file js/game.js] [--var c] [--all-cars] [--json]
// Prints the debugger_break arguments as JSON (always JSON: it is pasted into the tool call) plus, on stderr, the
// threshold quoted back in both units. Valid only at default PACE: the dash shows vStd(v) × 3.6.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { strictFlags } from "../lib/cli-args.mjs";
import { isMain } from "../lib/is-main.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Dash km/h → ground m/s at default PACE (dashKph(v) = vStd(v) × 3.6), rounded to 0.1. */
export const kphToMs = (kph) => Math.round((kph / 3.6) * 10) / 10;

const ID = /^[A-Za-z_$][\w$]*$/;

/** Find `function NAME(params) {` in src; returns { line, bodyLine, params } (ONE-based lines) or null. */
export function findFunction(src, name) {
  if (!ID.test(name)) throw new Error(`not an identifier: ${name}`);
  const lines = src.split("\n");
  const sig = new RegExp(`^\\s*(?:async\\s+)?function\\s*\\*?\\s*${name.replace(/\$/g, "\\$")}\\s*\\(([^)]*)\\)`);
  const i = lines.findIndex((l) => sig.test(l));
  if (i < 0) return null;
  const params = sig.exec(lines[i])[1].split(",").map((p) => p.replace(/=.*$/, "").trim()).filter(Boolean);
  let j = i + 1;
  let inBlock = false;
  for (; j < lines.length; j++) {
    const t = lines[j].trim();
    if (inBlock) { if (t.includes("*/")) inBlock = false; continue; }
    if (!t || t.startsWith("//")) continue;
    if (t.startsWith("/*")) { inBlock = !t.includes("*/"); continue; }
    if (/^if\s*\(.*\)\s*return\b[^{]*;\s*(\/\/.*)?$/.test(t)) continue; // a one-line early return
    break;
  }
  if (j >= lines.length || lines[j].trim() === "}") j = i; // empty body: break on the signature line
  return { line: i + 1, bodyLine: j + 1, params };
}

/** The headless in-race trigger: race, go, jump to `jumpMs`, hold throttle, step frames. */
export function buildTrigger({ track = "bahrain", tod = "day", wx = "dry", frac = 0.02, jumpMs, steps = 5 }) {
  for (const [k, v] of Object.entries({ track, tod, wx })) if (!/^[a-z0-9_-]+$/i.test(v)) throw new Error(`bad --${k}: ${v}`);
  return `(async()=>{ __apex.headless(true); await __apex.race('${track}','${tod}','${wx}'); __apex.go(); `
    + `__apex.jump(${frac}, ${jumpMs}); __apex.setInput({throttle:true}); __apex.step(1/60, ${steps}); })()`;
}

/** The full debugger_break argument object. */
export function recipe({ file, bodyLine, carVar, kph, allCars = false, track, tod, wx, frac }) {
  const ms = kphToMs(kph);
  if (!ID.test(carVar)) throw new Error(`not an identifier: ${carVar}`);
  const condition = `${allCars ? "" : `${carVar}.isPlayer && `}${carVar}.speed > ${ms}`;
  return {
    breakpoints: [{ url: file, line: bodyLine, condition }],
    trigger: buildTrigger({ track, tod, wx, frac, jumpMs: Math.ceil(ms) + 5 }),
    awaitPromise: true,
    timeoutMs: 30000,
  };
}

const USAGE = `usage: node tools/mcp/js-debugger-break-recipe.mjs --fn <name> --kph <dash km/h> [--track bahrain] [--tod day]
       [--wx dry] [--frac 0.02] [--file js/game.js] [--var <car param>] [--all-cars] [--json]
  Prints the debugger_break arguments (JSON). --var defaults to the function's first parameter; the condition is
  scoped to the player unless --all-cars. Default PACE only (kph/3.6). --json adds the lookup (file, lines, m/s).`;

if (isMain(import.meta.url)) {
  const f = strictFlags(process.argv.slice(2),
    ["--fn", "--kph", "--track", "--tod", "--wx", "--frac", "--file", "--var", "--all-cars", "--json"], USAGE);
  const fn = f.flag("--fn");
  const kph = Number(f.flag("--kph"));
  if (!fn || !(kph > 0)) { console.error(USAGE); process.exit(2); }
  const file = f.flag("--file", "js/game.js");
  const abs = path.resolve(ROOT, file);
  if (!abs.startsWith(ROOT + path.sep) || !fs.existsSync(abs)) { console.error(`no such file under the repo: ${file}`); process.exit(2); }
  const hit = findFunction(fs.readFileSync(abs, "utf8"), fn);
  if (!hit) {
    console.error(`no \`function ${fn}(\` in ${file}; pass --file, or read the line from lsp_definition {symbol:"${fn}", body:true}`);
    process.exit(1);
  }
  const carVar = f.flag("--var", hit.params[0] || "c");
  const frac = Number(f.flag("--frac", "0.02"));
  const args = recipe({ file, bodyLine: hit.bodyLine, carVar, kph, allCars: f.has("--all-cars"),
    track: f.flag("--track", "bahrain"), tod: f.flag("--tod", "day"), wx: f.flag("--wx", "dry"), frac });
  const out = f.has("--json") ? { fn, file, defLine: hit.line, bodyLine: hit.bodyLine, kph, ms: kphToMs(kph), debugger_break: args } : args;
  console.log(JSON.stringify(out, null, 2));
  console.error(`${fn} @ ${file}:${hit.bodyLine} (def ${hit.line}); ${kph} km/h dash = ${kphToMs(kph)} m/s at default PACE — quote that back.`);
}
