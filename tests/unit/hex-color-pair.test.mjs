/* hex-color-pair.test.mjs — the one hex <-> 0..1 RGB pair (#9199 row 3).
 *
 * game.js carried hexToArr/arrToHex beside core/store.js hexToRgb/rgbToHex. Same 0..1 scale, and
 * rgbToHex is arrToHex. This table pins both pairs on valid input (they agree) and records what each
 * does on bad input, before the game.js pair is deleted and the garage takes the store.js pair.
 *
 * Run: node --test tests/unit/hex-color-pair.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { symbolSource, GAME_REL } from "../helpers/game-source.mjs";

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

function loadStore() {
  const disk = new Map();
  const sb = { Math, Object, Array, Number, String, JSON, Map, Set, Date, parseInt, parseFloat, isFinite, console,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    localStorage: { getItem: (k) => disk.get(k) ?? null, setItem: (k, v) => disk.set(k, String(v)), removeItem: (k) => disk.delete(k) } };
  sb.window = sb;
  vm.createContext(sb);
  for (const f of ["js/career/save-migrate.js", "js/core/store.js"])
    vm.runInContext(read(f).replace(/^const\b/gm, "var"), sb, { filename: absSrc(f) });
  return sb.GameStore;
}

// The game.js pair, read from its source (two one-line functions).
function loadGamePair() {
  const sb = { Math, String, parseInt };
  vm.createContext(sb);
  const code = `${symbolSource("function hexToArr(")}\n${symbolSource("function arrToHex(")}\nthis.pair = { hexToArr, arrToHex };`;
  vm.runInContext(code, sb, { filename: absSrc(GAME_REL) });
  return sb.pair;
}

const by255 = (c) => Array.from(c, (v) => (Number.isNaN(v) ? "NaN" : Math.round(v * 255)));

// Valid #rrggbb: both parsers give the same 0..255 channels.
const VALID = [
  ["#000000", [0, 0, 0]], ["#ffffff", [255, 255, 255]], ["#abcdef", [0xab, 0xcd, 0xef]],
  ["#102030", [0x10, 0x20, 0x30]], ["#FF8000", [255, 128, 0]],
];
// Bad input: hexToArr's `|| 0` rule (whole-number parse) vs hexToRgb's per-pair parse.
const BAD = [
  // input        hexToArr           hexToRgb (before #9199)
  ["",            [0, 0, 0],          ["NaN", "NaN", "NaN"]],
  ["#zzzzzz",     [0, 0, 0],          ["NaN", "NaN", "NaN"]],
  ["red",         [0, 0, 0xed],       [0xed, "NaN", "NaN"]],
  ["#fff",        [0, 0x0f, 0xff],    [255, 15, "NaN"]],
  ["#12345",      [0x01, 0x23, 0x45], [0x12, 0x34, 5]],
];

test("hexToRgb (store.js) and hexToArr (game.js) agree on every valid #rrggbb", () => {
  const { hexToRgb } = loadStore(), { hexToArr } = loadGamePair();
  for (const [hex, want] of VALID) {
    assert.deepEqual(by255(hexToRgb(hex)), want, `hexToRgb ${hex}`);
    assert.deepEqual(by255(hexToArr(hex)), want, `hexToArr ${hex}`);
  }
});

test("bad hex: hexToArr reads its whole-number rule; hexToRgb leaks NaN (recorded, not yet fixed)", () => {
  const { hexToRgb } = loadStore(), { hexToArr } = loadGamePair();
  for (const [hex, arr, rgb] of BAD) {
    assert.deepEqual(by255(hexToArr(hex)), arr, `hexToArr ${JSON.stringify(hex)}`);
    assert.deepEqual(by255(hexToRgb(hex)), rgb, `hexToRgb ${JSON.stringify(hex)}`);
  }
});

test("rgbToHex (store.js) is arrToHex (game.js): rounding, clamping and out-of-range channels", () => {
  const { rgbToHex } = loadStore(), { arrToHex } = loadGamePair();
  const rows = [
    [[0, 0, 0], "#000000"], [[1, 1, 1], "#ffffff"], [[0xab / 255, 0xcd / 255, 0xef / 255], "#abcdef"],
    [[0.5, 0.25, 0.75], "#8040bf"], [[-1, 2, 0.002], "#00ff01"],
  ];
  for (const [c, want] of rows) {
    assert.equal(rgbToHex(c), want, `rgbToHex ${c}`);
    assert.equal(arrToHex(c), want, `arrToHex ${c}`);
  }
  for (const [hex] of VALID) assert.equal(rgbToHex(loadStore().hexToRgb(hex)), hex.toLowerCase(), `round trip ${hex}`);
});
