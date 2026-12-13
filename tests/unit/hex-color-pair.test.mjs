/* hex-color-pair.test.mjs — the one hex <-> 0..1 RGB pair (#9199 row 3).
 *
 * game.js carried hexToArr/arrToHex beside core/store.js hexToRgb/rgbToHex (same 0..1 scale; rgbToHex
 * was arrToHex). The garage now takes the store.js pair. The pin commit recorded both pairs on this table:
 * they agreed on every valid #rrggbb; on bad input hexToArr read its whole-number `|| 0` rule and
 * hexToRgb leaked NaN (e.g. "#fff" -> [1, 15/255, NaN]). The pick (#9195 c7501680580): bad input reads
 * black, never NaN; valid input is unchanged.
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

const by255 = (c) => Array.from(c, (v) => (Number.isNaN(v) ? "NaN" : Math.round(v * 255)));

// Valid #rrggbb: both parsers give the same 0..255 channels.
const VALID = [
  ["#000000", [0, 0, 0]], ["#ffffff", [255, 255, 255]], ["#abcdef", [0xab, 0xcd, 0xef]],
  ["#102030", [0x10, 0x20, 0x30]], ["#FF8000", [255, 128, 0]],
];
// Bad input reads black. Before #9199 hexToRgb returned NaN channels; before #11568 K2 it still
// half-parsed: "ff0000" (no "#") -> [0xf0,0,0], "#1x3456" -> [1,0x34,0x56], "#12345" -> [0x12,0x34,5].
const BAD = ["", "#zzzzzz", "red", undefined, null, "ff0000", "#1x3456", "#12345", "#ff00000", 0xff0000];

test("hexToRgb reads every valid #rrggbb to 0..1 channels", () => {
  const { hexToRgb } = loadStore();
  for (const [hex, want] of VALID) assert.deepEqual(by255(hexToRgb(hex)), want, `hexToRgb ${hex}`);
  // #11568 K2: the short form expands (before, "#fff" read black).
  assert.deepEqual(by255(hexToRgb("#fff")), [255, 255, 255], "#fff expands to white");
  assert.deepEqual(by255(hexToRgb("#1A3")), [0x11, 0xaa, 0x33], "#rgb expands each digit");
});

test("bad hex reads black, never NaN (#9199)", () => {
  const { hexToRgb } = loadStore();
  for (const hex of BAD) assert.deepEqual(by255(hexToRgb(hex)), [0, 0, 0], `hexToRgb ${JSON.stringify(hex)}`);
});

test("rgbToHex: rounding, clamping and out-of-range channels; valid hex round-trips", () => {
  const { rgbToHex } = loadStore();
  const rows = [
    [[0, 0, 0], "#000000"], [[1, 1, 1], "#ffffff"], [[0xab / 255, 0xcd / 255, 0xef / 255], "#abcdef"],
    [[0.5, 0.25, 0.75], "#8040bf"], [[-1, 2, 0.002], "#00ff01"],
  ];
  for (const [c, want] of rows) {
    assert.equal(rgbToHex(c), want, `rgbToHex ${c}`);
  }
  for (const [hex] of VALID) assert.equal(rgbToHex(loadStore().hexToRgb(hex)), hex.toLowerCase(), `round trip ${hex}`);
});

test("rgbToHex never emits NaN: a bad or missing channel is 0 (#11568 K1)", () => {
  const { rgbToHex } = loadStore();
  // Exact "#000000" is stronger than the /^#[0-9a-f]{6}$/ shape (was "#aNaNaN").
  assert.equal(rgbToHex([NaN, undefined, "x"]), "#000000");
  assert.equal(rgbToHex([1, null, "0.5"]), "#ff0080", "a numeric string still reads");
  assert.equal(rgbToHex([1]), "#ff0000", "missing channels are 0");
  for (const c of [undefined, null, []]) assert.equal(rgbToHex(c), "#000000", `rgbToHex ${JSON.stringify(c)}`);
});
