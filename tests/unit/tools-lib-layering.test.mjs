// tools-lib-layering.test.mjs — tools/lib is the shared layer: it imports nothing from a CLI directory
// (tools/ci, tools/gen, tools/shot, tools/track, tools/perf, …). The edges below predate the rule
// (#7408 row 13 / #7935 m5); the list only shrinks. tools/manifest.cjs is the roster, not a CLI directory.
// Run: node --test tests/unit/tools-lib-layering.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LIB = path.join(ROOT, "tools/lib");

// "<tools/lib file> -> <tools-relative target>": move the helper into tools/lib (or the caller out) to drop a row.
const KNOWN = new Set([
  "browser-workers.mjs -> gen/gen-test-groups.mjs",
  "custom-survey-locations.mjs -> track/verify-track.cjs",
  "harness.mjs -> gen/ensure-built.mjs",
  "mem-census.mjs -> perf/runtime-memory.mjs",
  "pr-snapshot.mjs -> ci/github-api.mjs",
  "pr-snapshot.mjs -> ci/github-token.mjs",
  "stale-rows.mjs -> ci/select-specs.mjs",
  "survey-scenarios.mjs -> gen/ensure-built.mjs",
  "survey-scenarios.mjs -> shot/gen-scenery-locations.cjs",
  "survey-scenarios.mjs -> track/verify-track.cjs",
]);

const SPEC_RE = /(?:\bfrom\s*|\brequire\s*\(\s*|\bimport\s*\(\s*)(["'])([^"']+)\1/g;

function edges() {
  const out = new Set();
  for (const f of fs.readdirSync(LIB, { recursive: true })) {
    if (!/\.(mjs|cjs|js)$/.test(f)) continue;
    const src = fs.readFileSync(path.join(LIB, f), "utf8");
    for (const m of src.matchAll(SPEC_RE)) {
      if (!m[2].startsWith(".")) continue;
      const target = path.relative(path.join(ROOT, "tools"), path.resolve(path.dirname(path.join(LIB, f)), m[2]));
      if (target.startsWith("..") || target.startsWith("lib" + path.sep) || !target.includes(path.sep)) continue;
      out.add(`${f.split(path.sep).join("/")} -> ${target.split(path.sep).join("/")}`);
    }
  }
  return out;
}

test("tools/lib imports nothing from a CLI directory beyond the known edges", () => {
  const found = edges();
  const fresh = [...found].filter((e) => !KNOWN.has(e));
  assert.deepEqual(fresh, [], "a new tools/lib → CLI-directory import: put the helper in tools/lib (or tools/ci/lib for GitHub/CI-run concepts)");
  const gone = [...KNOWN].filter((e) => !found.has(e));
  assert.deepEqual(gone, [], "an allowed edge is gone: drop it from KNOWN so the list only shrinks");
});
