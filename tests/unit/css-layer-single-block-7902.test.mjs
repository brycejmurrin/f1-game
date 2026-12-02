/* #7902 m1: css/tuner.css opens each cascade layer once. A layer's rank is fixed by tokens.css, so a second
   `@layer components {` block adds no ordering power; it only scatters the sheet. One block per layer, components
   first, then hud (the #pc-toggle overrides live in the real top-level hud layer, never nested). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = fs.readFileSync(path.join(ROOT, "css/tuner.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

test("tuner.css: one top-level block per layer, components before hud", () => {
  const opens = [...src.matchAll(/^@layer\s+([\w-]+)\s*\{/gm)].map((m) => m[1]);
  assert.deepEqual(opens, ["components", "hud"]);
});
