// css-vars-defined — every `var(--x)` with no fallback names a custom property that something defines.
// An undefined one computes to the guaranteed-invalid value: the declaration silently drops
// (#7675: `--surf-0` and `--fs-body` were never defined). "Defined" = declared in any css/*.css
// or index.html, or set from js/ (`--x` inside setProperty / style strings / template literals).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const walk = (d, ext, out = []) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, ext, out); else if (ext.test(e.name)) out.push(p);
  }
  return out;
};
// Names JS builds by concatenation ("--look-" + id + "-" + key), so no literal --x appears in js/.
// Each prefix is pinned to the file that builds it, so the allowance dies with the producer.
const RUNTIME_PREFIX = {
  "--look-": ["js/ui/screen-looks.js", '"--look-"'],
  "--touch-custom-": ["js/input/touch-button-actions.js", '"--touch-custom-"'],
};
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "");

test("every var(--x) without a fallback is defined somewhere", () => {
  const cssFiles = walk(path.join(ROOT, "css"), /\.css$/);
  const jsFiles = walk(path.join(ROOT, "js"), /\.js$/);
  const shells = ["index.html", "overlay.html"].map((n) => path.join(ROOT, n)); // overlay.html: the OBS companion's own palette
  const defined = new Set();
  for (const f of [...cssFiles, ...shells]) {
    for (const m of strip(fs.readFileSync(f, "utf8")).matchAll(/(--[\w-]+)\s*:/g)) defined.add(m[1]);
  }
  // js: any quoted/templated `--name` token counts as a runtime definition (setProperty, cssText, registerProperty).
  for (const f of jsFiles) {
    for (const m of fs.readFileSync(f, "utf8").matchAll(/(--[a-zA-Z][\w-]*)/g)) defined.add(m[1]);
  }
  const runtime = (name) => Object.entries(RUNTIME_PREFIX).some(([pre, [file, marker]]) =>
    name.startsWith(pre) && fs.readFileSync(path.join(ROOT, file), "utf8").includes(marker));
  const bad = [];
  for (const f of cssFiles) {
    const css = strip(fs.readFileSync(f, "utf8"));
    for (const m of css.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)) {
      if (!defined.has(m[1]) && !runtime(m[1])) bad.push(`${path.relative(ROOT, f)}: ${m[1]}`);
    }
  }
  assert.deepEqual([...new Set(bad)], [], "undefined custom properties used without a fallback");
});

test("touch-edge borders keep the custom rim colour (longhand width/style, no colour shorthand)", () => {
  const css = strip(fs.readFileSync(path.join(ROOT, "css/touch-button-colors.css"), "utf8"));
  for (const m of css.matchAll(/\[data-touch-edge="\w+"\]\s*\{([^}]*)\}/g)) {
    assert.doesNotMatch(m[1], /border-(?:top|bottom|left|right)\s*:/, "border-<side> shorthand resets the colour");
  }
});
