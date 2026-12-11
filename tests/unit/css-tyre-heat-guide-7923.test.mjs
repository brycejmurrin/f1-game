/* css-tyre-heat-guide-7923.test.mjs — #7923 m16.
 *
 * The Tyre Thermal Lab strip-chart card used to repeat the LEARN guide shell.
 * This pins the declaration map that copy produced (base, shown, canvas, the
 * short-screen top and padding, strong, span, and the RETRY chip) and requires
 * both ids to live only inside grouped selector lists. The plate rule's
 * text-align:center is the one declaration the copy did not set; it stays on
 * the eight older cards and off this id.
 *
 * Run: node --test tests/unit/css-tyre-heat-guide-7923.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { cssRules } from "../helpers/css-rules.mjs";

const GUIDE = "learn-tyre-heat-guide";
const RETRY = "learn-tyre-heat-retry";

/** Recorded from css/overlays.css on f43a1452, before the copy was folded in; z-index 8 -> 12 over #hud (#10975). */
const FIXTURE = {
  base: {
    background: "var(--plate)",
    border: "1px solid var(--plate-line)",
    "border-radius": "var(--r-md)",
    color: "var(--text)",
    "font-family": "var(--font-hud)",
    left: "50%",
    "max-width": "52vw",
    padding: "var(--pad) calc(var(--pad) * 1.5)",
    "pointer-events": "none",
    position: "fixed",
    top: "max(calc(var(--sat) + 3.25rem), 17%)",
    transform: "translateX(-50%)",
    width: "max-content",
    "z-index": "12",
  },
  notHidden: {
    "align-items": "center",
    display: "flex",
    gap: ".65rem",
    "text-align": "left",
  },
  canvas: {
    background: "var(--hud-ink-dark)",
    "border-radius": "var(--r-md)",
    flex: "none",
    height: "auto",
    width: "clamp(5.5rem, 10vw, 8.75rem)",
  },
  media: {
    padding: ".25rem .45rem",
    top: "max(calc(var(--sat) + 2rem), 13%)",
  },
  strong: {
    display: "block",
    "font-size": "var(--fs-3)",
  },
  span: {
    color: "var(--dim)",
    display: "block",
    "font-size": "var(--fs-2)",
  },
  retry: {
    flex: "none",
    font: "inherit",
    "font-weight": "700",
    "min-height": "var(--tap)",
    "min-width": "var(--tap)",
    padding: "0 var(--pad)",
    "pointer-events": "auto",
  },
};

function sheet() {
  return fs.readFileSync(path.join(ROOT, "css/overlays.css"), "utf8");
}

/** Comma-split a selector without breaking inside parentheses. */
function commaSplit(selector) {
  const parts = [];
  let depth = 0;
  let cur = "";
  for (const ch of selector) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      parts.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

/** Expand one :is()/:where() list so `#id` matches a grouped argument. */
function expandIs(part) {
  const norm = part.replace(/\s+/g, " ").trim();
  const m = /:(?:is|where)\(([^()]*)\)/.exec(norm);
  if (!m) return [norm];
  const out = [];
  for (const alt of commaSplit(m[1])) {
    const replaced = (norm.slice(0, m.index) + alt.trim() + norm.slice(m.index + m[0].length)).replace(/\s+/g, " ").trim();
    out.push(...expandIs(replaced));
  }
  return out;
}

function applies(rule, needle) {
  return commaSplit(rule.selector).some((part) => expandIs(part).some((p) => p === needle));
}

function inMedia(rule) {
  return rule.context.some((c) => c.startsWith("@media"));
}

function merged(rules, needle, { media }) {
  const map = new Map();
  for (const rule of rules) {
    const short = rule.context.some((c) => /max-height:\s*500px/.test(c));
    if (media === "only" && !short) continue;
    if (media === "no" && inMedia(rule)) continue;
    if (!applies(rule, needle)) continue;
    for (const [key, value] of rule.decls) map.set(key, value);
  }
  return Object.fromEntries([...map.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

function declarationMap(css) {
  const rules = cssRules(css);
  return {
    base: merged(rules, `#${GUIDE}`, { media: "no" }),
    notHidden: merged(rules, `#${GUIDE}:not([hidden])`, { media: "no" }),
    canvas: merged(rules, `#${GUIDE} canvas`, { media: "no" }),
    media: merged(rules, `#${GUIDE}`, { media: "only" }),
    strong: merged(rules, `#${GUIDE} strong`, { media: "no" }),
    span: merged(rules, `#${GUIDE} span`, { media: "no" }),
    retry: merged(rules, `#${RETRY}`, { media: "no" }),
  };
}

/**
 * Every selector part that names an id. A part is grouped when its rule lists
 * two or more selectors, or the id sits in a multi-argument :is()/:where().
 */
function idSites(css) {
  const sites = [];
  for (const rule of cssRules(css)) {
    const parts = commaSplit(rule.selector);
    for (const part of parts) {
      for (const id of [GUIDE, RETRY]) {
        if (!part.includes(id)) continue;
        const isList = /:(?:is|where)\(([^()]*)\)/.exec(part);
        const grouped = parts.length >= 2 || (isList ? commaSplit(isList[1]).length >= 2 : false);
        const props = [...rule.decls.keys()];
        sites.push({ id, selector: rule.selector, grouped, props });
      }
    }
  }
  return sites;
}

test("the thermal-lab card keeps the declaration map its copy produced", () => {
  assert.deepEqual(declarationMap(sheet()), FIXTURE);
});

test("both thermal-lab ids live only in grouped selector lists", () => {
  const css = sheet();
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const id of [GUIDE, RETRY]) {
    const inSource = stripped.split(id).length - 1;
    const inRules = idSites(css).filter((s) => s.id === id).length;
    assert.equal(inRules, inSource, `${id} appears outside a selector rule`);
    assert.ok(inSource > 0, `${id} left the sheet`);
  }
  const solos = idSites(css).filter((s) => !s.grouped);
  assert.ok(solos.length <= 1, `solo rows: ${JSON.stringify(solos)}`);
  if (solos.length === 1) {
    assert.deepEqual(solos[0].props, ["text-align"], "the one allowed solo row is the text-align difference");
  }
});

test("text-align:center stays a one-declaration row on the eight cards, not the thermal lab", () => {
  const rules = cssRules(sheet()).filter((r) => !inMedia(r) && r.decls.get("text-align") === "center" && commaSplit(r.selector).some((p) => p === "#learn-aero-guide"));
  assert.equal(rules.length, 1);
  assert.deepEqual([...rules[0].decls.keys()], ["text-align"]);
  assert.equal(commaSplit(rules[0].selector).some((p) => p === `#${GUIDE}`), false);
});

/* #10975 (#10779 row 1): the guide cards are body-level fixed layers; under #hud the helmet visor (#hud::before,
   inset 0) tints them, so every guide stacks over #hud, in the #drill-card band. */
test("every LEARN guide card stacks over #hud", () => {
  const readCss = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
  const hud = cssRules(readCss("css/hud.css")).find((r) => r.selector === "#hud" && r.decls.has("z-index"));
  const hudZ = Number(hud?.decls.get("z-index"));
  assert.ok(Number.isFinite(hudZ), "#hud declares a numeric z-index");
  const rules = cssRules(readCss("css/overlays.css"));
  for (const g of ["aero", "grip", "taper", "torque", "telemetry", "charge", "harvest", "dive", "tyre-heat"]) {
    const id = `#learn-${g}-guide`;
    const rule = rules.find((r) => commaSplit(r.selector).includes(id) && r.decls.has("z-index"));
    assert.ok(rule, `${id} declares a z-index`);
    const z = Number(rule.decls.get("z-index"));
    assert.ok(z > hudZ, `${id} z ${z} must exceed #hud z ${hudZ}`);
  }
});
