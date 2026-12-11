/* #9479: a bare `vh` unit uses the LARGE viewport on iOS Safari, so with the toolbar showing a cap or a size built on it
   overflows what the player sees. Every `height` that uses a plain `<N>vh` keeps it as the fallback and must be followed,
   in the same block, by a declaration of the same property in `svh` or `dvh`. Other properties still require the
   `100vh` pair. No exceptions list: a new bare `vh` fails here. The scan reads declarations in source order; the
   css-rules helper keys declarations by property, so it cannot see a fallback pair. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";

const CSS = path.join(ROOT, "css");
const BARE_100 = /(^|[^\w.-])100vh\b/;
const BARE_HEIGHT_VH = /(^|[^\w.-])\d+(?:\.\d+)?vh\b/;
const SMALL = /\d(svh|dvh)\b/;

function bareVhNeedsPair(d) {
  if (d.prop === "height" && BARE_HEIGHT_VH.test(d.value)) return true;
  return BARE_100.test(d.value);
}

/** Every block's declarations, in source order: [{ prop, value }][] (nested blocks are their own lists). */
function blocks(css) {
  const src = String(css).replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [], stack = [[]];
  let buf = "";
  const flush = () => {
    const m = /^\s*(-{0,2}[\w-]+)\s*:([\s\S]*)$/.exec(buf);
    if (m) stack[stack.length - 1].push({ prop: m[1].toLowerCase(), value: m[2].trim() });
    buf = "";
  };
  for (const ch of src) {
    if (ch === "{") { buf = ""; stack.push([]); }
    else if (ch === ";") flush();
    else if (ch === "}") { flush(); const b = stack.pop(); if (b?.length) out.push(b); if (!stack.length) stack.push([]); }
    else buf += ch;
  }
  return out;
}

/** `file: prop: value` for each bare-vh declaration with no later same-property svh/dvh declaration in its block. */
export function unpaired(css, file = "") {
  const hits = [];
  for (const decls of blocks(css)) {
    decls.forEach((d, i) => {
      if (!bareVhNeedsPair(d)) return;
      const next = decls.slice(i + 1).find((n) => n.prop === d.prop);
      if (!next || !SMALL.test(next.value)) hits.push(`${file}: ${d.prop}: ${d.value}`);
    });
  }
  return hits;
}

const sheets = () => fs.readdirSync(CSS).filter((n) => n.endsWith(".css")).sort()
  .map((f) => [f, fs.readFileSync(path.join(CSS, f), "utf8")]);

test("every bare vh declaration is followed by an svh/dvh declaration of the same property (#9479)", () => {
  const hits = sheets().flatMap(([f, css]) => unpaired(css, f));
  assert.deepEqual(hits, [], "pair each with the same declaration in svh/dvh after it:\n" + hits.join("\n"));
});

test("the lint fails when either #9479 svh companion is removed", () => {
  for (const [file, prop] of [["carsetup.css", "max-height"], ["touch-controls.css", "--btn-room"]]) {
    const css = fs.readFileSync(path.join(CSS, file), "utf8");
    const lines = css.split("\n");
    const at = lines.findIndex((l) => l.trim().startsWith(prop + ":") && /100svh/.test(l));
    assert.ok(at > 0, `${file} carries the ${prop} 100svh companion`);
    lines.splice(at, 1);
    const hits = unpaired(lines.join("\n"), file);
    assert.equal(hits.length, 1, `${file} without its ${prop} svh line: ${hits.join("; ")}`);
    assert.ok(hits[0].startsWith(`${file}: ${prop}: `));
  }
});

test("the lint fails when a bare height vh companion is removed", () => {
  const css = fs.readFileSync(path.join(CSS, "carsetup.css"), "utf8");
  const lines = css.split("\n");
  const at = lines.findIndex((l) => /^\s*height:\s*11svh/.test(l));
  assert.ok(at > 0, "carsetup.css carries the garage bars height 11svh companion");
  lines.splice(at, 1);
  const hits = unpaired(lines.join("\n"), "carsetup.css");
  assert.equal(hits.length, 1, `carsetup without 11svh: ${hits.join("; ")}`);
  assert.ok(hits[0].startsWith("carsetup.css: height: "));
});

test("the scanner reads a fallback pair, a lone vh and a nested block", () => {
  assert.deepEqual(unpaired(".a { height: 100vh; height: 100svh; }"), []);
  assert.deepEqual(unpaired(".a { height: 11vh; height: 11svh; }"), []);
  assert.deepEqual(unpaired(".a { height: 100dvh; }"), []);
  assert.equal(unpaired(".a { height: 100vh; width: 100svh; }").length, 1);
  assert.equal(unpaired("@media (x) { .a { color: red; .b { max-height: calc(100vh - 1px); } } }").length, 1);
  assert.equal(unpaired(".a { height: 100svh; height: 100vh; }").length, 1, "the svh line must come after");
});