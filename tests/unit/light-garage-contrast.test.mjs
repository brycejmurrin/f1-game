/* light-garage-contrast.test.mjs — the Garage's light-theme inks, pinned (#11856).
 *
 * css/carsetup.css hard-coded dark-theme inks (#4df cyan, #f5c842 gold, #0c8 green,
 * white washes) that sat at ~1.5:1 on the light plates. They are now --cs-* tokens on
 * #carsetup with ONE light override (explicit LIGHT, and SYSTEM inside
 * `@media (prefers-color-scheme: light)`). This computes WCAG contrast from the tokens
 * themselves for every garage ink against every light surface it sits on, and pins the
 * canonical 2-row portrait grid (#11853: never the reverted 3-row grid).
 *
 * Colour maths copied from tests/unit/light-title-contrast-11125.test.mjs.
 *
 * Run: node --test tests/unit/light-garage-contrast.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cssRules } from "../helpers/css-rules.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (name) => fs.readFileSync(path.join(ROOT, name), "utf8");
const tokenRules = cssRules(read("css/tokens.css"));
const csRules = cssRules(read("css/carsetup.css"));

const conds = (r) => r.context.filter((c) => !c.startsWith("@layer")).join("|");
const block = (rules, selector, context = []) => {
  const r = rules.find((x) => x.selector === selector && conds(x) === context.join("|"));
  assert.ok(r, `missing rule ${selector}${context.length ? ` inside ${context.join(" ")}` : ""}`);
  return r.decls;
};
const ROOT_DECLS = new Map(tokenRules.filter((x) => x.selector === ":root" && conds(x) === "").flatMap((x) => [...x.decls]));
const LIGHT_DECLS = block(tokenRules, ':root[data-ui-theme="light"]');
const SYSTEM_LIGHT = ["@media (prefers-color-scheme: light)"];
const GARAGE_LIGHT = block(csRules, ':root[data-ui-theme="light"] #carsetup');
const GARAGE_DARK = new Map(csRules.filter((x) => x.selector === "#carsetup" && conds(x) === "").flatMap((x) => [...x.decls]));

/* ── sRGB / OKLab ────────────────────────────────────────────────────────── */
const s2l = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const l2s = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
function toOklab([r, g, b]) {
  const R = s2l(r / 255), G = s2l(g / 255), B = s2l(b / 255);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
          1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
          0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
}
function fromOklab([L, a, bb]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * bb) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * bb) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * bb) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
          -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
          -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s]
    .map((v) => Math.max(0, Math.min(255, l2s(v) * 255)));
}
function lum([r, g, b]) {
  const c = [r, g, b].map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const ratio = (a, b) => {
  const x = lum(a), y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const hex = (h) => (h.length === 4
  ? [1, 2, 3].map((i) => parseInt(h[i] + h[i], 16))
  : [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));

/** Split at top-level commas (commas inside parens belong to the operand). */
function splitTop(s) {
  const out = []; let d = 0, last = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") d++;
    else if (s[i] === ")") d--;
    else if (s[i] === "," && d === 0) { out.push(s.slice(last, i).trim()); last = i + 1; }
  }
  out.push(s.slice(last).trim());
  return out;
}

/** Resolve an OPAQUE colour value against `get` (a custom-property lookup). */
function resolve(value, get) {
  const v = String(value).trim();
  let m;
  if (v.startsWith("#")) return hex(v);
  if ((m = v.match(/^var\((--[\w-]+)\)$/))) return resolve(get(m[1]), get);
  if ((m = v.match(/^color-mix\(\s*in (?:oklab|(srgb))\s*,\s*(.+)\)$/i))) {
    const ops = splitTop(m[2]).map((s) => {
      const p = s.match(/^(.*?)\s+([\d.]+)%$/);
      return p ? { c: resolve(p[1], get), p: +p[2] / 100 } : { c: resolve(s, get), p: null };
    });
    assert.equal(ops.length, 2, `two-operand color-mix expected: ${v}`);
    const pA = ops[0].p != null ? ops[0].p : 1 - ops[1].p;
    const pB = ops[1].p != null ? ops[1].p : 1 - pA;
    assert.ok(Math.abs(pA + pB - 1) < 1e-9, `an alpha-scaling mix is not opaque: ${v}`);
    if (m[1]) return ops[0].c.map((x, i) => x * pA + ops[1].c[i] * pB);
    const A = toOklab(ops[0].c), B = toOklab(ops[1].c);
    return fromOklab(A.map((x, i) => x * pA + B[i] * pB));
  }
  assert.fail(`cannot resolve opaque colour: ${v}`);
}

/** A translucent colour as {c, a}: rgba(), `color-mix(in oklab, X p%, transparent)`, var(), else opaque. */
function paint(value, get) {
  const v = String(value).trim();
  let m;
  if ((m = v.match(/^var\((--[\w-]+)\)$/))) return paint(get(m[1]), get);
  if ((m = v.match(/^rgba\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)$/))) return { c: [+m[1], +m[2], +m[3]], a: +m[4] };
  if ((m = v.match(/^color-mix\(\s*in oklab\s*,\s*(.+?)\s+([\d.]+)%\s*,\s*transparent\s*\)$/i))) return { c: resolve(m[1], get), a: +m[2] / 100 };
  return { c: resolve(v, get), a: 1 };
}
const over = ({ c, a }, base) => c.map((x, i) => x * a + base[i] * (1 - a));

const get = (name) => {
  if (GARAGE_LIGHT.has(name)) return GARAGE_LIGHT.get(name);
  if (LIGHT_DECLS.has(name)) return LIGHT_DECLS.get(name);
  assert.ok(ROOT_DECLS.has(name), `css/tokens.css :root must declare ${name}`);
  return ROOT_DECLS.get(name);
};
const INKS = [...GARAGE_DARK.keys()].filter((k) => k.startsWith("--cs-") && !/-(w|h|at)$/.test(k) && !k.startsWith("--cs-sheet") && !k.startsWith("--cs-chrome") && !k.startsWith("--cs-chip"));

// The light plates the garage's text sits on, and the tinted tag chips composited over the darkest of them.
const BG = resolve(get("--bg"), get), CARBON = resolve(get("--carbon"), get);
const SURFACES = {
  "--bg": BG,
  "--carbon": CARBON,
  "--plate-strong": resolve(get("--plate-strong"), get),
  "--plate on --bg": over(paint(get("--plate"), get), BG),
  "gold tag on --carbon": over(paint("rgba(255,200,40,0.18)", get), CARBON),
  "cyan tag on --carbon": over(paint("rgba(80,210,255,0.18)", get), CARBON),
  "green chip on --carbon": over(paint("rgba(0,204,136,0.18)", get), CARBON),
  "aero lit on --carbon": over(paint("rgba(34,211,238,0.16)", get), CARBON),
};

test("light theme: every garage ink token is overridden and clears 4.5:1 on every light surface", () => {
  assert.ok(INKS.length >= 6, `the garage ink tokens on #carsetup: ${INKS}`);
  const bad = [];
  for (const ink of INKS) {
    assert.ok(GARAGE_LIGHT.has(ink), `${ink} has no light override`);
    const c = resolve(get(ink), get);
    for (const [name, s] of Object.entries(SURFACES)) {
      const r = ratio(c, s);
      if (r < 4.5) bad.push(`${ink} (${get(ink)}) on ${name}: ${r.toFixed(2)}:1`);
    }
  }
  assert.deepEqual(bad, [], "a garage ink is under AA 4.5:1 in light theme");
});

test("guard the guard: the dark inks really fail on the light plates, so the override is load-bearing", () => {
  const dark = (n) => GARAGE_DARK.get(n) ?? get(n);
  const fails = INKS.filter((ink) => ratio(over(paint(dark(ink), dark), CARBON), CARBON) < 4.5);
  assert.ok(fails.length >= INKS.length - 1, `dark inks that already pass on light: ${INKS.filter((i) => !fails.includes(i))}`);
});

test("SYSTEM theme on a light OS carries the same garage overrides as LIGHT", () => {
  const system = block(csRules, ':root[data-ui-theme="system"] #carsetup', SYSTEM_LIGHT);
  assert.deepEqual([...system], [...GARAGE_LIGHT], "the system/light copy drifted");
});

test("the garage's raw inks go through the tokens (no hard-coded dark ink left on a text rule)", () => {
  const raw = /^(#4df|#f5c842|#0c8|#7df9ff|rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*0?\.[0-9]+\s*\))$/i;
  const left = csRules.filter((r) => r.decls.has("color") && raw.test(r.decls.get("color").trim())).map((r) => `${r.selector} { color: ${r.decls.get("color")} }`);
  assert.deepEqual(left, []);
});

test("the light block leaves the canonical 2-row #carsetup grid alone (#11853)", () => {
  const tracks = (v) => { let d = 0, n = 0, inTok = false; for (const ch of v) { if (ch === "(") d++; else if (ch === ")") d--; if (/\s/.test(ch) && d === 0) inTok = false; else if (!inTok) { inTok = true; n++; } } return n; };
  const grids = csRules.filter((r) => r.selector === "#carsetup" && r.decls.has("grid-template-rows"));
  assert.ok(grids.length >= 1, "a #carsetup grid-template-rows rule exists");
  for (const r of grids) assert.equal(tracks(r.decls.get("grid-template-rows")), 2, `${r.context.join(" ")}: ${r.decls.get("grid-template-rows")}`);
  assert.ok(grids.some((r) => r.decls.get("grid-template-rows") === "minmax(0, 1fr) auto"), "the portrait grid is still minmax(0, 1fr) auto");
  for (const r of csRules.filter((x) => /data-ui-theme/.test(x.selector))) {
    assert.ok(!r.decls.has("grid-template-rows"), `${r.selector} must not touch the grid`);
  }
});

/* #14657 — text whose rule (or whose row) carried an opacity fade: the ink that reaches the eye is the
 * token composited at the PRODUCT of the opacities, over the surface it sits on. */
const darkGet = (name) => {
  assert.ok(ROOT_DECLS.has(name), `css/tokens.css :root must declare ${name}`);
  return ROOT_DECLS.get(name);
};
const selRules = cssRules(read("css/select.css"));
const opacityOf = (rules, selector) => rules.filter((r) => r.selector === selector && r.decls.has("opacity"))
  .reduce((a, r) => a * Number(r.decls.get("opacity")), 1);
function faded(ink, alpha) {
  const out = [];
  for (const [theme, g] of [["light", get], ["dark", darkGet]]) {
    const bg = resolve(g("--bg"), g), carbon = resolve(g("--carbon"), g);
    for (const [name, s] of [["--bg", bg], ["--carbon", carbon], ["--plate on --bg", over(paint(g("--plate"), g), bg)]]) {
      const r = ratio(over({ c: resolve(g(ink), g), a: alpha }, s), s);
      if (r < 4.5) out.push(`${theme} ${ink} on ${name}: ${r.toFixed(2)}:1`);
    }
  }
  return out;
}

test("livery editor zone headings clear 4.5:1 in both themes (#14657)", () => {
  const head = block(csRules, ".cs-liv-ed-sec");
  assert.deepEqual(faded(head.get("color").slice(4, -1), opacityOf(csRules, ".cs-liv-ed-sec")), []);
});

test("raced season rounds clear 4.5:1 in both themes and are marked by a tick, not colour (#14657)", () => {
  const done = "#sel-tracks .track-row[data-done]";
  const row = opacityOf(selRules, done);
  const name = row * opacityOf(selRules, `${done} .track-row-name`), rnd = row * opacityOf(selRules, `${done} .sur-rnd`);
  assert.deepEqual([...faded("--dim", name), ...faded("--bronze", name), ...faded("--red-ink", rnd)], []);
  assert.equal(block(selRules, `${done} .sur-rnd::after`).get("content"), '" ✓"');
});
