// HudSkin.skinAccent: --accent-ink for an appended (custom) team meets WCAG AA 4.5:1 (#4351, re-land of #4613).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "js/ui/hud-skin.js"), "utf8").replace(/^const\b/gm, "var");
// The real CvdPalette (manifest loads it first): HudSkin linearises through CvdPalette.srgbToLinear (#7444).
const CVD = (() => {
  const c = vm.createContext({ Math, Number, String });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/cvd-palette.js"), "utf8").replace(/^const\b/gm, "var"), c, { filename: absSrc("js/ui/cvd-palette.js") });
  return c.CvdPalette;
})();
const Teams = (() => {
  const c = vm.createContext({});
  for (const f of ["js/core/mat4.js", "js/data/teams.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), c, { filename: absSrc(f) });
  }
  return vm.runInContext("Teams", c);
})();

const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const wcag = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
const cssCol = (c) => "#" + c.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
const parseHex = (h) => {
  const d = h.length === 4 ? [1, 2, 3].map((i) => h[i] + h[i]).join("") : h.slice(1);
  return [0, 2, 4].map((i) => parseInt(d.slice(i, i + 2), 16) / 255);
};

function skinProps(color, tokens, team = { color }) {
  const props = new Map();
  const ctx = vm.createContext({
    Math, String, parseInt,
    document: { documentElement: { style: { setProperty: (k, v) => props.set(k, v), removeProperty: (k) => props.delete(k) } } },
    getComputedStyle: () => ({ getPropertyValue: (k) => tokens[k] || "" }),
    Teams: { isReal: () => false, ink: Teams.ink },
    CvdPalette: CVD,
  });
  vm.runInContext(SRC, ctx, { filename: absSrc("js/ui/hud-skin.js") });
  ctx.HudSkin.skinAccent(team, { cssCol });
  return props;
}

function inkFor(color, tokens) {
  return skinProps(color, tokens).get("--accent-ink");
}

test("a mid-grey custom accent between two mid-grey tokens gets black ink, not a sub-4.5:1 token", () => {
  // 0.5 grey: 3.98:1 on white, 5.28:1 on black; #777 / #888 tokens are both under 2:1 against it.
  assert.equal(inkFor([0.5, 0.5, 0.5], { "--text": "#888888", "--bg": "#777777" }), "#000");
});

test("a dark custom accent between two dark tokens gets white ink", () => {
  assert.equal(inkFor([0.1, 0.1, 0.3], { "--text": "#333333", "--bg": "#222222" }), "#fff");
});

test("a token that already reaches 4.5:1 is kept", () => {
  assert.equal(inkFor([0.9, 0.1, 0.1], { "--text": "#ffffff", "--bg": "#0a0a0a" }), "var(--text)", "4.67:1 on white beats 4.24:1 on #0a0a0a");
});

test("#16673: --accent is Teams.ink with readable ink on a dark custom body", () => {
  const team = { color: [0.059, 0.059, 0.157], color2: [0, 0.706, 0.667] };
  const onScreen = Teams.ink(team);
  const tokens = { "--text": "#ffffff", "--bg": "#0c0c14" };
  const props = skinProps(team.color, tokens, team);
  const accent = props.get("--accent");
  const accentInk = props.get("--accent-ink");
  assert.equal(accent.toLowerCase(), cssCol(onScreen).toLowerCase());
  assert.notEqual(accent.toLowerCase(), cssCol(team.color).toLowerCase(), "precondition: body paint is darker than ink");
  const plate = parseHex(accent);
  const inkRgb = accentInk.startsWith("#") ? parseHex(accentInk)
    : accentInk === "var(--text)" ? parseHex(tokens["--text"])
      : parseHex(tokens["--bg"]);
  assert.ok(wcag(plate, inkRgb) >= 4.5, `--accent-ink ${accentInk} on ${accent}`);
});