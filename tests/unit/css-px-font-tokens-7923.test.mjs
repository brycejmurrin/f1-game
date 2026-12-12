/* css-px-font-tokens-7923.test.mjs — #7923 m12.
 *
 * Five sheets (career, carsetup, data, overlays, tuner) carried 21
 * `font-size: <n>px` declarations. Each one whose px equals a bare --fs-*
 * rung in the first :root of css/tokens.css (the ladder tree-counts and
 * hud-feel read, before the TEXT SIZE and --fs-floor overrides) now reads
 * that token. A literal with no identical rung stays, and is named below.
 *
 * Shrink-only: LITERAL_PX_CEILING is the post-change count. A new literal
 * fails the `>` check; removing one fails the equality until the ceiling
 * drops in the same change. tools/check/ratchets.mjs is not the pin.
 *
 * Run: node --test tests/unit/css-px-font-tokens-7923.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { read } from "../helpers/root.mjs";

const FILES = [
  "css/career.css",
  "css/carsetup.css",
  "css/data.css",
  "css/overlays.css",
  "css/tuner.css",
];

/** Post-change count of `font-size: <n>px` in FILES. Lower it when one leaves. */
const LITERAL_PX_CEILING = 2;

const LITERAL = /font-size:\s*([0-9.]+)px/g;

/** No bare rung is 22px or 68px. The room-code box and the desktop gear stay literal. */
const KEPT = [
  { file: "css/overlays.css", px: "22", near: "#vsfriend .vs-codebox" },
  { file: "css/overlays.css", px: "68", near: "#hud-gear" },
];

/**
 * One row per declaration this change moved. `px` is the literal that left
 * the sheet; the token's bare rung must be that same number.
 */
const MOVED = [
  { file: "css/career.css", needle: ".cr-meter-val { font-family: var(--font-hud); font-size: var(--fs-2);", token: "--fs-2", px: 15 },
  { file: "css/career.css", needle: ".cr-nr-name { font-size: var(--fs-5);", token: "--fs-5", px: 18 },
  { file: "css/career.css", needle: ".cr-flavour-name { font-size: var(--fs-micro);", token: "--fs-micro", px: 14 },
  { file: "css/carsetup.css", needle: "font-size: var(--fs-5); font-weight: 700; color: rgba(255,255,255,0.6);", token: "--fs-5", px: 18 },
  { file: "css/carsetup.css", needle: ".cs-liv-edit {\n  flex: 0 0 auto; align-self: center;\n  width: var(--chip-h); height: var(--chip-h); min-width: var(--chip-h); min-height: var(--chip-h);\n  border-radius: var(--r-md);\n  display: flex; align-items: center; justify-content: center;\n  font-size: var(--fs-micro); font-weight: 700;", token: "--fs-micro", px: 14 },
  { file: "css/data.css", needle: "font-size: var(--fs-4); font-weight: 800; font-style: italic; color: var(--text);", token: "--fs-4", px: 17 },
  { file: "css/data.css", needle: ".dh-gval { font-family: var(--font-hud); font-size: var(--fs-6);", token: "--fs-6", px: 20 },
  { file: "css/data.css", needle: ".dh-gval { font-size: var(--fs-4); }", token: "--fs-4", px: 17 },
  { file: "css/data.css", needle: ".dh-telem-side .dh-gval { font-size: var(--fs-2); }", token: "--fs-2", px: 15 },
  { file: "css/overlays.css", needle: "font-size: var(--fs-6);\n  letter-spacing: 0.08em;", token: "--fs-6", px: 20 },
  { file: "css/overlays.css", needle: "#vsfriend .vs-codebox[maxlength=\"64\"] { font-size: var(--fs-micro);", token: "--fs-micro", px: 14 },
  { file: "css/overlays.css", needle: "#hud-ot, #hud-aero { font-size: var(--fs-2);", token: "--fs-2", px: 15 },
  { file: "css/tuner.css", needle: "font-size: var(--fs-2); font-weight: 700; color: var(--text);", token: "--fs-2", px: 15 },
  { file: "css/tuner.css", needle: "padding: 0; font-size: var(--fs-2);", token: "--fs-2", px: 15 },
  { file: "css/tuner.css", needle: "font-size: var(--fs-3); background: color-mix(in oklab, var(--text) 15%, transparent);", token: "--fs-3", px: 16 },
  { file: "css/tuner.css", needle: "#flyby-inner[data-density=\"compact\"] #fb-head h2 { font-size: var(--fs-3); }", token: "--fs-3", px: 16 },
  { file: "css/tuner.css", needle: "#flyby-inner[data-density=\"compact\"][data-rail=\"on\"] #fb-head h2 { font-size: var(--fs-2); }", token: "--fs-2", px: 15 },
  { file: "css/tuner.css", needle: "#ct-head h2 { font-size: var(--fs-3); }", token: "--fs-3", px: 16 },
  { file: "css/tuner.css", needle: "#lt-head h2 { font-size: var(--fs-2); }", token: "--fs-2", px: 15 },
];

/** First bare rung of each --fs-* token: `14px` or `var(--fs-micro)`, not a later max(). */
function bareRungPx(name, src = read("css/tokens.css").replace(/\/\*[\s\S]*?\*\//g, "")) {
  const first = new Map();
  for (const m of src.matchAll(/(--fs-[\w-]+)\s*:\s*([^;]+);/g)) {
    if (!first.has(m[1])) first.set(m[1], m[2].trim());
  }
  const seen = new Set();
  const walk = (token) => {
    if (seen.has(token)) return null;
    seen.add(token);
    const raw = first.get(token);
    if (!raw) return null;
    const lit = /^(\d+(?:\.\d+)?)px$/.exec(raw);
    if (lit) return Number(lit[1]);
    const alias = /^var\(\s*(--fs-[\w-]+)\s*\)$/.exec(raw);
    return alias ? walk(alias[1]) : null;
  };
  return walk(name);
}

function literals() {
  const found = [];
  for (const file of FILES) {
    const src = read(file);
    for (const m of src.matchAll(LITERAL)) {
      const at = src.lastIndexOf("\n", m.index) + 1;
      const line = src.slice(at, src.indexOf("\n", m.index) === -1 ? src.length : src.indexOf("\n", m.index));
      const before = src.slice(Math.max(0, m.index - 120), m.index);
      found.push({ file, px: m[1], line: line.trim(), before });
    }
  }
  return found;
}

test("literal px font-size declarations in the five sheets only shrink", () => {
  const found = literals();
  assert.ok(found.length <= LITERAL_PX_CEILING,
    `${found.length} literal px font-sizes > ceiling ${LITERAL_PX_CEILING}: ` +
    found.map((f) => `${f.file} ${f.line}`).join("; "));
  assert.equal(found.length, LITERAL_PX_CEILING,
    `migrated — lower LITERAL_PX_CEILING to ${found.length}`);
  assert.equal(KEPT.length, LITERAL_PX_CEILING, "KEPT must name every remaining literal");
  for (const keep of KEPT) {
    const hit = found.find((f) => f.file === keep.file && f.px === keep.px && f.before.includes(keep.near));
    assert.ok(hit, `kept literal ${keep.px}px beside ${keep.near} in ${keep.file} is gone or moved`);
  }
});

test("each replaced font-size is the --fs-* rung with that same px", () => {
  assert.equal(MOVED.length, 19, "the migration table drifted from the 19 swaps");
  for (const row of MOVED) {
    const src = read(row.file);
    assert.ok(src.includes(row.needle), `${row.file} no longer has ${row.needle}`);
    assert.equal(bareRungPx(row.token), row.px,
      `${row.token} bare rung is ${bareRungPx(row.token)}px, the literal it replaced was ${row.px}px`);
  }
});
