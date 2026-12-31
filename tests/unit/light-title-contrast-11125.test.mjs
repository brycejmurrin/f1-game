/* light-title-contrast-11125.test.mjs — the light-theme title screen, pinned (#11125).
 *
 * The #11113 probe measured, in light theme: #mb-career's dark ink at 2.27:1
 * against the hero gradient's dark end (AA asks 4.5:1), and a black 80% halo
 * behind #title's dark letters. This computes WCAG contrast from the tokens
 * themselves (css/tokens.css :root + its light block, css/menus.css's light
 * hero overrides, css/touch-controls.css's light #ios-install plate) for every named menu accent, so a token or gradient edit
 * that walks an ink back under 4.5:1 fails here, not on Bryce's phone.
 *
 * The OKLab resolver mirrors tests/unit/nontext-contrast.test.mjs (checked
 * there against Chromium's computed values); this copy carries only the
 * operands these rules use.
 *
 * Run: node --test tests/unit/light-title-contrast-11125.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { cssRules } from "../helpers/css-rules.mjs";
import { ROOT } from "../helpers/root.mjs";
import * as css from "./css-contrast.mjs";

const read = (name) => fs.readFileSync(path.join(ROOT, name), "utf8");
const tokenRules = cssRules(read("css/tokens.css"));
const menuRules = cssRules(read("css/menus.css"));
const titleRules = cssRules(read("css/title.css"));
const touchRules = cssRules(read("css/touch-controls.css"));

// `@layer` wrappers are cascade order, not a condition: match on the @media chain alone.
const conds = (r) => r.context.filter((c) => !c.startsWith("@layer")).join("|");
const block = (rules, selector, context = []) => {
  const r = rules.find((x) => x.selector === selector && conds(x) === context.join("|"));
  assert.ok(r, `missing rule ${selector}${context.length ? ` inside ${context.join(" ")}` : ""}`);
  return r.decls;
};
// Every unconditional bare :root block, merged in source order (later wins).
const ROOT_DECLS = new Map(tokenRules.filter((x) => x.selector === ":root" && conds(x) === "").flatMap((x) => [...x.decls]));
const LIGHT_DECLS = block(tokenRules, ':root[data-ui-theme="light"]');
const SYSTEM_LIGHT = ["@media (prefers-color-scheme: light)"];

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
  if ((m = v.match(/^color-mix\(\s*in oklab\s*,\s*(.+)\)$/i))) {
    const ops = splitTop(m[1]).map((s) => {
      const p = s.match(/^(.*?)\s+([\d.]+)%$/);
      return p ? { c: resolve(p[1], get), p: +p[2] / 100 } : { c: resolve(s, get), p: null };
    });
    assert.equal(ops.length, 2, `two-operand color-mix expected: ${v}`);
    const pA = ops[0].p != null ? ops[0].p : 1 - ops[1].p;
    const pB = ops[1].p != null ? ops[1].p : 1 - pA;
    assert.ok(Math.abs(pA + pB - 1) < 1e-9, `an alpha-scaling mix is not opaque: ${v}`);
    const A = toOklab(ops[0].c), B = toOklab(ops[1].c);
    return fromOklab(A.map((x, i) => x * pA + B[i] * pB));
  }
  assert.fail(`cannot resolve opaque colour: ${v}`);
}

/** The colour stops of `linear-gradient(<angle> in oklab, stop [pos], …)`. */
function stops(gradient, get) {
  let g = String(gradient).trim(), v;
  while ((v = g.match(/^var\((--[\w-]+)\)$/))) g = String(get(v[1])).trim();
  const m = g.match(/^linear-gradient\((.+)\)$/);
  assert.ok(m, `not a linear-gradient: ${g}`);
  return splitTop(m[1]).slice(1).map((s) => s.replace(/\s+[\d.]+%$/, ""));
}

const ACCENTS = { brand: "#e10600", ember: "#ff4d1a", amber: "#ffb000", cyan: "#00a3e0", violet: "#7a5cff", lime: "#b7e11b" };
const WHITE_INK = ["brand", "violet"];
const DARK_INK = ["ember", "amber", "cyan", "lime"];
const HERO_TARGETS = "#mb-career,#mb-continue,#fl-quick";
const HERO_WHITE = `:root[data-ui-theme="light"]:is([data-menu-accent="brand"], [data-menu-accent="violet"]) :is(#mb-career, #mb-continue, #fl-quick)`;
const HERO_DARK = `:root[data-ui-theme="light"]:is([data-menu-accent="ember"], [data-menu-accent="amber"], [data-menu-accent="cyan"], [data-menu-accent="lime"]) :is(#mb-career, #mb-continue, #fl-quick)`;

// The ramps are declared once on each hero fill (#mb-career, #mb-continue, #fl-quick #14591); the theme rules pick one.
const RAMPS = new Map(menuRules.filter((x) => x.selector === ":is(#mb-career, #mb-continue, #fl-quick)" && conds(x) === "").flatMap((x) => [...x.decls]));

/** Custom-property lookup: theme override, the #mb-career ramps, the light block (with the accent's --red), :root. */
const lookup = (hero, accent) => (name) => {
  if (hero.has(name)) return hero.get(name);
  if (RAMPS.has(name)) return RAMPS.get(name);
  if (name === "--red") return ACCENTS[accent];
  if (LIGHT_DECLS.has(name)) return LIGHT_DECLS.get(name);
  assert.ok(ROOT_DECLS.has(name), `css/tokens.css :root must declare ${name}`);
  return ROOT_DECLS.get(name);
};

test("light theme: hero fills (#mb-career, #mb-continue, #fl-quick) ink clears 4.5:1 at both gradient stops, every accent", () => {
  assert.deepEqual([...WHITE_INK, ...DARK_INK].sort(), Object.keys(ACCENTS).sort(), "every accent is in one ink group");
  const bad = [];
  for (const [sel, group] of [[HERO_WHITE, WHITE_INK], [HERO_DARK, DARK_INK]]) {
    const hero = block(menuRules, sel);
    for (const accent of group) {
      const get = lookup(hero, accent);
      const ink = resolve(get("--menu-accent-ink"), get);
      for (const g of ["--grad-primary", "--grad-primary-hot"]) {
        for (const stop of stops(get(g), get)) {
          const r = ratio(ink, resolve(stop, get));
          if (r < 4.5) bad.push(`${accent} ${g} ${stop}: ${r.toFixed(2)}:1`);
        }
      }
    }
  }
  assert.deepEqual(bad, [], "a light-theme hero stop is under AA 4.5:1 against its ink");
});

test("the issue's measurement: the shipped :root gradient fails dark ink on ember, so the override is load-bearing", () => {
  const get = lookup(new Map(), "ember");
  const dark = stops(get("--grad-primary"), get).map((s) => ratio(resolve(get("--text"), get), resolve(s, get)));
  assert.ok(Math.min(...dark) < 4.5, `the base gradient now passes (${dark.map((r) => r.toFixed(2))}); the light override may be dead`);
});

test("SYSTEM theme on a light OS carries the same hero overrides as LIGHT", () => {
  for (const sel of [HERO_WHITE, HERO_DARK]) {
    const light = block(menuRules, sel);
    const system = block(menuRules, sel.replace('[data-ui-theme="light"]', '[data-ui-theme="system"]'), SYSTEM_LIGHT);
    assert.deepEqual([...system], [...light], `${sel}: the system/light copy drifted`);
  }
});

const blackAlpha = (shadow) => [...shadow.matchAll(/rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*([\d.]+)\s*\)/g)].map((m) => +m[1]);

test("light theme: #title's text-shadow carries no rgba(0,0,0,>=0.5) layer, with its tokens expanded", () => {
  for (const [sel, ctx] of [[':root[data-ui-theme="light"] #title', []], [':root[data-ui-theme="system"] #title', SYSTEM_LIGHT]]) {
    const shadow = block(titleRules, sel, ctx).get("text-shadow");
    assert.ok(shadow, `${sel} must declare text-shadow`);
    const expanded = shadow.replace(/var\((--[\w-]+)\)/g, (_, n) => LIGHT_DECLS.get(n) ?? ROOT_DECLS.get(n) ?? "");
    const heavy = blackAlpha(expanded).filter((a) => a >= 0.5);
    assert.deepEqual(heavy, [], `${sel}: a dark halo behind dark letters (${expanded})`);
  }
  // Guard the guard: the dark-theme rule this overrides still has the heavy layer.
  assert.ok(blackAlpha(block(titleRules, "#title").get("text-shadow")).some((a) => a >= 0.5));
});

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

test("the filled PLAY/PAUSE (.as-tbtn-main) stands off its plate in light AND dark (#11463)", () => {
  const main = block(cssRules(read("css/tuner.css")), ".as-tbtn-main");
  const themes = { light: lookup(new Map(), "brand"), dark: (n) => ROOT_DECLS.get(n) };
  const seen = {};
  for (const [theme, get] of Object.entries(themes)) {
    const plate = over(paint(get("--plate"), get), resolve(get("--bg"), get));
    for (const prop of ["background", "border-color"]) {
      const r = ratio(over(paint(main.get(prop), get), plate), plate);
      seen[`${theme} ${prop}`] = r.toFixed(2);
      assert.ok(r >= 1.15, `${theme}: .as-tbtn-main ${prop} (${main.get(prop)}) is ${r.toFixed(2)}:1 on the plate, invisible`);
    }
  }
  // Guard the guard: the old white wash really did vanish on the light plate.
  const get = themes.light, plate = over(paint(get("--plate"), get), resolve(get("--bg"), get));
  assert.ok(ratio(over(paint("rgba(255,255,255,0.15)", get), plate), plate) < 1.15, `the 1.15 floor no longer catches a white wash (${JSON.stringify(seen)})`);
});

test("light theme: the iOS install banner's text clears 4.5:1 against its (opaque) background", () => {
  const get = lookup(new Map(), "brand");
  const ink = resolve(get("--text"), get);
  assert.equal(block(touchRules, "#ios-install").get("color"), "var(--text)", "the banner's ink is still --text");
  for (const [sel, ctx] of [[':root[data-ui-theme="light"] #ios-install', []], [':root[data-ui-theme="system"] #ios-install', SYSTEM_LIGHT]]) {
    const bg = block(touchRules, sel, ctx).get("background");
    assert.ok(bg, `${sel} must declare background`);
    const r = ratio(ink, resolve(bg, get));
    assert.ok(r >= 4.5, `${sel}: --text on ${bg} is ${r.toFixed(2)}:1`);
  }
});

/* Light-theme text on the other screens that shipped under 4.5:1 (#15771 and siblings). Each test reads
   the real pair from css/ through css-contrast.mjs, in LIGHT and in SYSTEM on a light OS, for every named
   accent plus a grid of CUSTOM/TEAM colours, and checks that the dark theme kept its value. */
{
  const { over, paint, ratio, stops } = css;
  const sheet = (name) => cssRules(read(name));
  const conds = (r) => r.context.filter((c) => !c.startsWith("@layer")).join("|");
  /** Declarations of every rule with exactly this selector (and at-rule), later wins. */
  const decls = (rules, selector, cond = "") =>
    new Map(rules.filter((r) => r.selector === selector && conds(r) === cond).flatMap((r) => [...r.decls]));

  const TOKENS = sheet("css/tokens.css");
  const DARK = decls(TOKENS, ":root");
  const OS_LIGHT = "@media (prefers-color-scheme: light)";
  const LIGHT = ':root[data-ui-theme="light"]';
  const SYSTEM = ':root[data-ui-theme="system"]';
  const ACCENTS = { brand: "#e10600", ember: "#ff4d1a", amber: "#ffb000", cyan: "#00a3e0", violet: "#7a5cff", lime: "#b7e11b" };
  /** CUSTOM and TEAM can be any colour: every channel at 0, 51 … 255. */
  const STEPS = [0, 51, 102, 153, 204, 255];
  const ANY = STEPS.flatMap((r) => STEPS.flatMap((g) => STEPS.map((b) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`)));

  /** [theme name, declarations of `selector` under that theme, the theme's token lookup]. */
  const lightThemes = (rules, selector) => [[LIGHT, ""], [SYSTEM, OS_LIGHT]].map(([root, cond]) => {
    const own = decls(rules, `${root}${selector}`, cond);
    assert.ok(own.size, `missing ${root}${selector}`);
    return { name: root, own, tokens: new Map([...DARK, ...decls(TOKENS, root, cond)]) };
  });
  const getter = (...maps) => (name) => {
    for (const m of maps) if (m.has(name)) return m.get(name);
    assert.fail(`undeclared ${name}`);
  };
  const AA = 4.5;
  /** Collects "label ratio" rows under AA. */
  const collect = () => {
    const bad = [];
    return { bad, see: (label, ink, ground) => { const r = ratio(ink, ground); if (r < AA) bad.push(`${label} ${r.toFixed(2)}:1`); } };
  };
  /** The sheet's own ground: --panel over --bg. */
  const panel = (get) => over(paint("var(--panel)", get), paint("var(--bg)", get).c);

  test("the YOU row reads on its light row in every list (#15771; reduced transparency: #15935 below)", () => {
    const career = sheet("css/career.css"), overlays = sheet("css/overlays.css");
    const { bad, see } = collect();
    for (const { name, own, tokens } of lightThemes(career, " .res-row.you")) {
      const get = getter(tokens);
      const ground = paint(decls(overlays, ".res-row.you").get("background"), get);
      assert.equal(ground.a, 1, "the sticky row stays opaque");
      see(name, paint(own.get("color"), get).c, ground.c);
    }
    assert.deepEqual(bad, []);
    assert.equal(decls(overlays, ".res-row.you").get("color"), "var(--you)", "the other themes keep the lime ink");
  });

  test("Home career doors read on the FLAT skin's light fill, any accent (#15777)", () => {
    const { bad, see } = collect();
    for (const { name, own, tokens } of lightThemes(sheet("css/title.css"), " :is(#mb-career, #mb-continue)")) {
      // `var(--home-flat) X` is X when the Flat skin is on, and invalid (so the Racing fallback) when it is off.
      const flat = (prop) => {
        const m = own.get(prop).match(/^var\(--home-flat\) (.+)$/);
        assert.ok(m, `${prop} must stay switched by --home-flat`);
        return m[1];
      };
      for (const red of [...Object.values(ACCENTS), ...ANY]) {
        const get = getter(new Map([["--red", red]]), tokens);
        see(`${name} ${red}`, paint(flat("--flat-ink"), get).c, paint(flat("--flat-hero"), get).c);
      }
    }
    assert.deepEqual(bad, []);
    const base = decls(sheet("css/menu-destinations.css"), "#menu-buttons");
    assert.equal(base.get("--flat-ink"), "var(--home-flat) var(--hud-ink-light)", "the dark theme's ink is untouched");
  });

  test("pause QUIT TO MENU reads on its plate, resting, hovered, pressed and armed (#15794)", () => {
    const dialogs = sheet("css/dialogs.css");
    const armed = decls(dialogs, "#pausemenu .sheet-body.stack > button:is(#pm-quit, #pm-restart):not(#pm-resume).armed");
    const { bad, see } = collect();
    for (const { name, own, tokens } of lightThemes(dialogs, " #pm-quit")) {
      for (const red of [...Object.values(ACCENTS), ...ANY]) {
        const get = getter(new Map([["--red", red]]), tokens);
        const ink = paint(own.get("color"), get).c;
        // Reduced transparency swaps the glass sheet for a solid --surf-1 (css/components.css).
        for (const [glass, sheetBg] of [["glass", panel(get)], ["solid", paint("var(--surf-1)", get).c]]) {
          for (const plate of ["--plate", "--plate-hover", "--plate-press"]) see(`${name} ${red} ${glass} ${plate}`, ink, over(paint(`var(${plate})`, get), sheetBg));
          see(`${name} ${red} ${glass} armed`, paint(armed.get("color"), get).c, over(paint(armed.get("background"), get), sheetBg));
        }
      }
    }
    assert.deepEqual(bad, []);
    assert.equal(decls(dialogs, "#pm-quit").get("color"), "color-mix(in oklab, var(--red) 62%, var(--ink-on-accent))", "the dark theme's ink is untouched");
  });

  test("the standings' round line reads on the light sheet and keeps its grey elsewhere (#15795)", () => {
    const line = read("js/ui/results-sheet.js").match(/info\.style\.cssText = "[^"]*color:var\((--[\w-]+),(#\w+)\)/);
    assert.ok(line, "the round line takes its ink from a property with the shipped grey as fallback");
    assert.equal(line[2], "#9a9aa5");
    const ground = decls(sheet("css/dialogs.css"), "#standings .sheet").get("background");
    const { bad, see } = collect();
    for (const { name, own, tokens } of lightThemes(sheet("css/career.css"), " #standings")) {
      const get = getter(tokens);
      see(name, paint(own.get(line[1]), get).c, paint(ground, get).c);
    }
    assert.deepEqual(bad, []);
  });

  const FILLED = ":where(.bigbtn:not(.alt), #pm-resume)";
  const WHITE_INK = ':is([data-menu-accent="brand"], [data-menu-accent="violet"])';
  const DARK_INK = ':is([data-menu-accent="ember"], [data-menu-accent="amber"], [data-menu-accent="cyan"], [data-menu-accent="lime"])';
  /** The real AppearanceOpts over a light root: menuInk(hex) is the ink it writes for that accent. */
  function menuInkIn(tokens) {
    const root = { dataset: {}, className: "", style: { setProperty() {}, removeProperty() {} }, getAttribute: () => null };
    const sb = vm.createContext({
      window: {}, GameStore: { store: { get: (_, d) => d, set() {} } }, Dom: { oneOf: (v, list, d) => (list.includes(v) ? v : d) },
      document: { documentElement: root, readyState: "loading", addEventListener() {}, getElementById: () => null },
      getComputedStyle: () => ({ getPropertyValue: (k) => tokens.get(k) }),
    });
    for (const f of ["js/ui/cvd-palette.js", "js/ui/appearance-opts.js"]) vm.runInContext(read(f).replace(/^const\b/gm, "var"), sb, { filename: absSrc(f) });
    const A = sb.AppearanceOpts;
    return (hex) => A.inkOn(A.gradLightStop(hex));
  }

  test("filled primary buttons read at both ends of their light ramp, any accent (#15797)", () => {
    const css = sheet("css/dialogs.css");
    const ramps = new Map([...decls(css, FILLED), ...decls(css, FILLED, "@supports (color: oklch(from red l c h))")]);
    const base = lightThemes(css, ` ${FILLED}`), armed = lightThemes(css, " .bigbtn.armed:not(.alt)"), off = lightThemes(css, " .bigbtn:disabled:not(.alt):where(:not(#menu-buttons *))");
    // .bigbtn labels read --menu-accent-ink (css/experience.css); RESUME must take the same ink.
    for (const { name, own } of lightThemes(css, " #pm-resume")) assert.equal(own.get("color"), "var(--menu-accent-ink)", name);
    const { bad, see } = collect();
    base.forEach(({ name, own, tokens }, i) => {
      const menuInk = menuInkIn(tokens);
      const check = (id, red, extra) => {
        const jsInk = new Map([["--red", red], ["--menu-accent-ink", menuInk(red)]]);
        const get = getter(extra, own, ramps, jsInk, tokens);
        for (const fill of ["--grad-primary", "--grad-primary-hot"]) {
          for (const stop of stops(`var(${fill})`, get)) see(`${name} ${id} ${fill}`, paint("var(--menu-accent-ink)", get).c, stop.c);
        }
        const a = getter(armed[i].own, jsInk, tokens);
        see(`${name} ${id} armed`, paint("var(--menu-accent-ink)", a).c, over(paint("var(--armed-fill)", a), panel(a)));
        const d = getter(off[i].own, jsInk, tokens);
        assert.equal(off[i].own.get("opacity"), "1", "a faded disabled label cannot reach AA");
        see(`${name} ${id} disabled`, paint("var(--menu-accent-ink)", d).c, stops("var(--grad-primary)", d)[0].c);
      };
      const named = new Map([WHITE_INK, DARK_INK].flatMap((sel) => {
        const map = lightThemes(css, `${sel} ${FILLED}`)[i].own;
        return [...sel.matchAll(/accent="(\w+)"/g)].map((m) => [m[1], map]);
      }));
      assert.deepEqual([...named.keys()].sort(), Object.keys(ACCENTS).sort(), "every named accent has a ramp");
      for (const [id, map] of named) check(id, ACCENTS[id], map);
      // COLOUR VISION deutan/protan repaints every named accent's --red (css/tokens.css).
      const cvdRed = decls(TOKENS, ':root[data-cvd="deutan"], :root[data-cvd="protan"]').get("--red");
      const cvd = lightThemes(css, `:is([data-cvd="deutan"], [data-cvd="protan"])${DARK_INK} ${FILLED}`)[i].own;
      for (const [id, map] of named) check(`${id} cvd`, cvdRed, DARK_INK.includes(`"${id}"`) ? cvd : map);
      for (const red of ANY) check(`custom ${red}`, red, new Map());
    });
    assert.deepEqual(bad, []);
  });

  test("the shipped ramp fails dark ink, and themed overrides replace it (#15797, #16082)", () => {
    const { bad, see } = collect();
    const get = getter(new Map([["--red", ACCENTS.ember]]), decls(TOKENS, LIGHT), DARK);
    for (const stop of stops("var(--grad-primary)", get)) see("ember", paint("var(--text)", get).c, stop.c);
    assert.equal(bad.length, 1, "the override is load-bearing");
    const themedGrad = sheet("css/dialogs.css").filter((r) => r.selector.includes(FILLED) && r.decls.has("--grad-primary"));
    assert.ok(themedGrad.some((r) => r.selector.includes(LIGHT)), "light theme overrides filled primaries");
    assert.ok(themedGrad.some((r) => r.selector.includes('data-ui-theme="dark"')), "dark theme overrides filled primaries");
    assert.ok(!themedGrad.some((r) => r.selector === `:where(${FILLED})` && conds(r) === ""), "the base ramp is not used without a theme gate");
  });

  const DARK_THEME = ':root[data-ui-theme="dark"]';
  const OS_DARK = "@media (prefers-color-scheme: dark)";
  const darkThemes = (rules, selector) => [[DARK_THEME, ""], [SYSTEM, OS_DARK]].map(([root, cond]) => {
    const own = decls(rules, `${root}${selector}`, cond);
    assert.ok(own.size, `missing ${root}${selector}`);
    return { name: root, own, tokens: new Map([...DARK]) };
  });

  test("dark theme: hero fills (#mb-career, #mb-continue, #fl-quick) ink clears 4.5:1 at both gradient stops, every accent (#16082)", () => {
    const menus = sheet("css/menus.css");
    const dialogs = sheet("css/dialogs.css");
    const fillRamps = new Map([...decls(dialogs, FILLED), ...decls(dialogs, FILLED, "@supports (color: oklch(from red l c h))")]);
    const menuRamps = new Map([...decls(menus, ":is(#mb-career, #mb-continue, #fl-quick)")]);
    const HERO = " :is(#mb-career, #mb-continue, #fl-quick)";
    const heroDarkInk = decls(dialogs, `:root[data-ui-theme="dark"]${DARK_INK}${HERO}`);
    const heroWhiteDark = decls(dialogs, `:root[data-ui-theme="dark"]${WHITE_INK}${HERO}`);
    assert.ok(heroDarkInk.size && heroWhiteDark.size, "dark hero overrides are declared in deferred dialogs.css");
    assert.ok(decls(dialogs, `${SYSTEM}${DARK_INK}${HERO}`, OS_DARK).size, "system+dark OS warm heroes use --fill-dark");
    const heroInk = decls(sheet("css/experience.css"), ".bigbtn:not(.alt)").get("color");
    const { bad, see } = collect();
    const heroGet = (accent, hero) => (name) => {
      if (hero.has(name)) return hero.get(name);
      if (fillRamps.has(name)) return fillRamps.get(name);
      if (menuRamps.has(name)) return menuRamps.get(name);
      if (name === "--red") return ACCENTS[accent];
      assert.ok(DARK.has(name), `undeclared ${name}`);
      return DARK.get(name);
    };
    for (const accent of ["ember", "amber", "cyan", "lime"]) {
      assert.equal(heroDarkInk.get("--menu-accent-ink"), "var(--bg)", `${accent} hero ink from css`);
      const get = heroGet(accent, heroDarkInk);
      for (const g of ["--grad-primary", "--grad-primary-hot"]) {
        for (const stop of stops(`var(${g})`, get)) see(`dark ${accent} ${g}`, paint(heroInk, get).c, stop.c);
      }
    }
    for (const accent of ["brand", "violet"]) {
      const get = heroGet(accent, heroWhiteDark);
      for (const g of ["--grad-primary", "--grad-primary-hot"]) {
        for (const stop of stops(`var(${g})`, get)) see(`dark ${accent} ${g}`, paint(heroInk, get).c, stop.c);
      }
    }
    assert.deepEqual(bad, [], "a dark-theme hero stop is under AA 4.5:1 against its ink");
  });

  test("dark warm --fill-dark keeps tokens.css light (0%) stops (#16082)", () => {
    const ramps = new Map([
      ...decls(sheet("css/dialogs.css"), FILLED),
      ...decls(sheet("css/dialogs.css"), FILLED, "@supports (color: oklch(from red l c h))"),
    ]);
    assert.equal(ramps.get("--fill-dark-0"), "color-mix(in oklab, var(--red-fill) 76%, var(--ink-on-accent))", "primary light stop");
    assert.equal(ramps.get("--fill-dark-0-hot"), "color-mix(in oklab, var(--red-fill) 58%, var(--ink-on-accent))", "hot light stop");
    assert.equal(ramps.get("--fill-dark"), "linear-gradient(135deg in oklab, var(--fill-dark-0), var(--red-fill))");
    assert.equal(ramps.get("--fill-dark-hot"), "linear-gradient(135deg in oklab, var(--fill-dark-0-hot), color-mix(in oklab, var(--red-fill) 90%, var(--ink-on-accent)))");
    const shipped = decls(TOKENS, ":root");
    const warmFilled = decls(sheet("css/dialogs.css"), `:root[data-ui-theme="dark"]${DARK_INK} ${FILLED}`);
    assert.equal(warmFilled.get("--menu-accent-ink"), "var(--bg)");
    const get = getter(ramps, warmFilled, new Map([["--red", ACCENTS.ember]]), DARK);
    const same0 = (grad, ref) => {
      assert.deepEqual(stops(grad, get)[0].c, paint(ref, get).c);
    };
    same0(shipped.get("--grad-primary"), ramps.get("--fill-dark-0"));
    same0(shipped.get("--grad-primary-hot"), ramps.get("--fill-dark-0-hot"));
    same0(ramps.get("--fill-dark"), ramps.get("--fill-dark-0"));
    same0(ramps.get("--fill-dark-hot"), ramps.get("--fill-dark-0-hot"));
  });

  test("dark warm --fill-dark light and dark stops differ in luminance, not a flat fill (#16082)", () => {
    const ramps = new Map([
      ...decls(sheet("css/dialogs.css"), FILLED),
      ...decls(sheet("css/dialogs.css"), FILLED, "@supports (color: oklch(from red l c h))"),
    ]);
    const FLAT_GUARD = 1.15; /* ~1:1 flat salmon on ember failed goldens */
    const EMBER_SPREAD = 1.3; /* orchestrator floor for the tightest warm ramp */
    for (const accent of ["ember", "amber", "cyan", "lime"]) {
      const get = getter(ramps, new Map([["--red", ACCENTS[accent]]]), DARK);
      for (const token of ["--fill-dark", "--fill-dark-hot"]) {
        const [lightStop, darkStop] = stops(`var(${token})`, get);
        const lLight = lum(lightStop.c), lDark = lum(darkStop.c);
        assert.ok(lLight > lDark, `${accent} ${token}: light stop must be brighter than --red-fill end`);
        const spread = (lLight + 0.05) / (lDark + 0.05);
        const minSpread = accent === "ember" && token === "--fill-dark" ? EMBER_SPREAD : FLAT_GUARD;
        assert.ok(spread >= minSpread, `${accent} ${token}: luminance spread ${spread.toFixed(2)} < ${minSpread} (flat fill guard)`);
      }
    }
  });

  test("dark warm filled primaries pin --menu-accent-ink: var(--bg) in css, not var(--text) (#16082)", () => {
    const css = sheet("css/dialogs.css");
    const HERO = " :is(#mb-career, #mb-continue, #fl-quick)";
    const textRgb = resolve("var(--text)", (n) => DARK.get(n));
    const bgRgb = resolve("var(--bg)", (n) => DARK.get(n));
    for (const [root, cond, label] of [[DARK_THEME, "", "dark"], [SYSTEM, OS_DARK, "system@dark OS"]]) {
      for (const accent of ["ember", "amber", "cyan", "lime"]) {
        for (const [sel, what] of [[`${root}${DARK_INK} ${FILLED}`, "filled"], [`${root}${DARK_INK}${HERO}`, "hero"]]) {
          const own = decls(css, sel, cond);
          assert.ok(own.size, `${label} ${accent} ${what}`);
          assert.equal(own.get("--menu-accent-ink"), "var(--bg)", `${label} ${accent} ${what}`);
          assert.notEqual(own.get("--menu-accent-ink"), "var(--text)");
        }
        const inkRgb = resolve("var(--bg)", (n) => DARK.get(n));
        assert.deepEqual(inkRgb, bgRgb);
        assert.ok(ratio(inkRgb, textRgb) > 4.5, `${accent} painted ink is dark --bg, not light --text`);
      }
    }
  });

  test("dark theme: filled primary buttons read at both ends of their ramp, any accent (#16082)", () => {
    const css = sheet("css/dialogs.css");
    const ramps = new Map([...decls(css, FILLED), ...decls(css, FILLED, "@supports (color: oklch(from red l c h))")]);
    const base = darkThemes(css, ` ${FILLED}`);
    const btnInk = decls(sheet("css/experience.css"), ".bigbtn:not(.alt)").get("color");
    const { bad, see } = collect();
    base.forEach(({ name, own, tokens }, i) => {
      const menuInk = menuInkIn(tokens);
      const checkCss = (id, red, accentOwn) => {
        const get = getter(accentOwn, own, ramps, new Map([["--red", red]]), tokens);
        for (const fill of ["--grad-primary", "--grad-primary-hot"]) {
          for (const stop of stops(`var(${fill})`, get)) see(`${name} ${id} ${fill}`, paint(btnInk, get).c, stop.c);
        }
      };
      const checkOpts = (id, red) => {
        const jsInk = new Map([["--red", red], ["--menu-accent-ink", menuInk(red)]]);
        const get = getter(new Map(), own, ramps, jsInk, tokens);
        for (const fill of ["--grad-primary", "--grad-primary-hot"]) {
          for (const stop of stops(`var(${fill})`, get)) see(`${name} ${id} ${fill}`, paint(btnInk, get).c, stop.c);
        }
      };
      const named = new Map([WHITE_INK, DARK_INK].flatMap((sel) => {
        const map = darkThemes(css, `${sel} ${FILLED}`)[i].own;
        return [...sel.matchAll(/accent="(\w+)"/g)].map((m) => [m[1], map]);
      }));
      assert.deepEqual([...named.keys()].sort(), Object.keys(ACCENTS).sort());
      const whiteOwn = darkThemes(css, `${WHITE_INK} ${FILLED}`)[i].own;
      for (const [id, map] of named) checkCss(id, ACCENTS[id], map);
      const cvdRed = decls(TOKENS, ':root[data-cvd="deutan"], :root[data-cvd="protan"]').get("--red");
      const cvd = darkThemes(css, `:is([data-cvd="deutan"], [data-cvd="protan"])${DARK_INK} ${FILLED}`)[i].own;
      for (const accent of ["ember", "amber", "cyan", "lime"]) checkCss(`${accent} cvd`, cvdRed, cvd);
      for (const accent of ["brand", "violet"]) checkCss(`${accent} cvd`, cvdRed, whiteOwn);
      for (const red of ANY) checkOpts(`custom ${red}`, red);
    });
    assert.deepEqual(bad, []);
  });

  test("the circuit name and type badges read on the preview photo, whatever the photo (#15808)", () => {
    const css = sheet("css/race-setup.css");
    const { bad, see } = collect();
    for (const { name, own, tokens } of lightThemes(css, " #sel-preview-name")) {
      const ground = paint(own.get("background"), getter(tokens));
      assert.equal(ground.a, 1, "the name's plate must hide the photo");
      see(`${name} name`, paint("var(--text)", getter(tokens)).c, ground.c);
    }
    const base = lightThemes(css, " #sel-preview-facts .trb");
    for (const kind of ["", "-night", "-street", "-classic", "-custom", "[data-stale]"]) {
      const kinds = kind ? lightThemes(css, ` #sel-preview-facts .trb${kind}`) : base;
      kinds.forEach(({ name, own }, i) => {
        for (const red of [...Object.values(ACCENTS), ...ANY]) {
          const get = getter(new Map([["--red", red]]), own, base[i].own, base[i].tokens);
          const ground = paint(base[i].own.get("background"), get);
          assert.equal(ground.a, 1, "a badge plate must hide the photo");
          see(`${name} trb${kind} ${red}`, paint(base[i].own.get("color"), get).c, ground.c);
        }
      });
    }
    assert.deepEqual(bad, []);
  });

  const RED_CVD = ':root[data-cvd="deutan"], :root[data-cvd="protan"]';
  const VISION = { off: new Map(), "deutan/protan": decls(TOKENS, RED_CVD), tritan: decls(TOKENS, ':root[data-cvd="tritan"]') };

  test("every cell of the light YOU row reads, podium metals included, in every COLOUR VISION mode (#15935)", () => {
    const career = sheet("css/career.css"), overlays = sheet("css/overlays.css");
    const solid = "@media (prefers-reduced-transparency: reduce)";
    const { bad, see } = collect();
    lightThemes(career, " .res-row.you").forEach(({ name, own, tokens }, i) => {
      const reduced = decls(career, `${name} .res-row.you`, i ? `${solid}|${OS_LIGHT}` : solid);
      for (const [mode, vision] of Object.entries(VISION)) {
        const get = getter(vision, tokens);
        for (const [glass, bg] of [["glass", decls(overlays, ".res-row.you").get("background")], ["solid", reduced.get("background")]]) {
          const ground = paint(bg, get);
          assert.equal(ground.a, 1, "the sticky row stays opaque");
          for (const ink of [own.get("color"), "var(--dim)", "var(--gold)", "var(--silver)", "var(--bronze)"]) see(`${name} ${mode} ${glass} ${ink}`, paint(ink, get).c, ground.c);
        }
      }
    });
    assert.deepEqual(bad, []);
    assert.equal(decls(overlays, ".res-row.you").get("color"), "var(--you)", "the dark themes keep the lime ink");
  });

  test("Career, Continue and Quick Lap read on their light ramp in every COLOUR VISION mode (#15935)", () => {
    const menus = sheet("css/menus.css"), dialogs = sheet("css/dialogs.css"), HERO = " :is(#mb-career, #mb-continue, #fl-quick)";
    const { bad, see } = collect();
    const white = lightThemes(menus, `${WHITE_INK}${HERO}`), dark = lightThemes(menus, `${DARK_INK}${HERO}`);
    const cvd = lightThemes(dialogs, `:is([data-cvd="deutan"], [data-cvd="protan"])${DARK_INK}${HERO}`);
    const unfixed = [];
    white.forEach(({ name, tokens }, i) => {
      for (const [id, accent] of Object.entries(ACCENTS)) for (const [mode, vision] of Object.entries(VISION)) {
        const named = WHITE_INK.includes(`"${id}"`) ? white[i].own : dark[i].own;
        const own = named === dark[i].own && vision.has("--red") ? cvd[i].own : named;
        for (const fill of ["--grad-primary", "--grad-primary-hot"]) {
          for (const [rule, report] of [[own, see], [named, (_, ink, ground) => unfixed.push(ratio(ink, ground))]]) {
            const get = getter(rule, decls(menus, ":is(#mb-career, #mb-continue, #fl-quick)"), decls(dialogs, FILLED), vision, new Map([["--red", accent]]), tokens);
            for (const stop of stops(`var(${fill})`, get)) report(`${name} ${id} ${mode} ${fill}`, paint("var(--menu-accent-ink)", get).c, stop.c);
          }
        }
      }
    });
    assert.deepEqual(bad, []);
    assert.ok(Math.min(...unfixed) < AA, "the COLOUR VISION rule is load-bearing");
  });

  test("a disabled Home tile and the refused VS FRIEND buttons read in light without a fade (#15935)", () => {
    const { bad, see } = collect();
    const home = sheet("css/menu-destinations.css"), files = sheet("css/save-health.css");
    const racing = decls(home, "#overlay #menu-buttons :is(#menu-retention, #menu-primary, #menu-garage, #menu-explore, #menu-create) .bigbtn").get("background");
    const plate = racing.match(/border-box, (color-mix\(.+\))\)$/);
    assert.ok(plate, `the Racing tile plate moved: ${racing}`);
    const tile = " #menu-buttons .bigbtn:disabled:not(#mb-career, #mb-continue)";
    for (const { name, own, tokens } of lightThemes(sheet("css/experience.css"), tile)) {
      const get = getter(tokens);
      assert.equal(own.get("opacity"), "1", name);
      for (const ground of [plate[1], "var(--surf-1)"]) see(`${name} tile on ${ground}`, paint(own.get("color"), get).c, paint(ground, get).c);
    }
    for (const { name, own } of lightThemes(sheet("css/experience.css"), `${tile} .mb-sub`)) assert.equal(own.get("color"), "inherit", name);
    for (const { name, own } of lightThemes(sheet("css/experience.css"), `${tile}::before`)) assert.equal(own.get("opacity"), "0", `${name}: the hover tint darkens the plate under the grey ink`);

    const refused = '#vsfriend :is(#vs-start, #vs-invite-more)[aria-disabled="true"]';
    for (const [root, cond] of [[LIGHT, ""], [SYSTEM, OS_LIGHT]]) {
      const own = decls(files, `:where(${root}) ${refused}`, cond);
      const get = getter(own, decls(TOKENS, root, cond), DARK);
      assert.equal(own.get("opacity"), "1", root);
      assert.equal(own.get("filter"), "none", root);
      for (const ink of ["var(--menu-accent-ink)", own.get("color")]) see(`${root} vs`, paint(ink, get).c, paint(own.get("background"), get).c);
    }
    // #15958: busy file buttons, and VS FRIEND's native :disabled ones; SHARE / COPY own a plate in the overlays layer.
    const busy = ':is(#pm-panel-files, .save-health-panel, #cs-garage-file, #cr-career-file) button[aria-disabled="true"]';
    const native = "#vsfriend button:disabled", code = "#vsfriend :is(#vs-code-share, #vs-code-copy):disabled";
    for (const [root, cond] of [[LIGHT, ""], [SYSTEM, OS_LIGHT]]) for (const [rules, sel] of [[files, [busy, native]], [sheet("css/dialogs.css"), [code]]]) {
      const own = decls(rules, sel.map((s) => `:where(${root}) ${s}`).join(", "), cond), get = getter(own, decls(TOKENS, root, cond), DARK);
      if (rules === files) assert.equal(own.get("opacity"), "1", `${root} ${sel}`);
      see(`${root} ${sel}`, paint(own.get("color"), get).c, paint(own.get("background"), get).c);
    }
    assert.deepEqual(bad, []);
    assert.equal(decls(files, busy).get("opacity"), "0.55", "the dark themes keep the fade");
    assert.equal(decls(files, refused).get("opacity"), "0.4", "the dark themes keep the fade");
  });
}
