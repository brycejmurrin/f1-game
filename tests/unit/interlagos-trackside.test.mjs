// Interlagos trackside pins (trackside-accuracy pass, 2026-11-30).
//
// Source-level pins on js/circuits/scenery/interlagos.js:
//   1. Senna S T1 outside wall is TecPro at the SAME gap the tyre stack had
//      (gap 5), so recordBarrier keeps the driving limit unchanged.
//   (Catch fences behind the Armco were dropped: +4.7 % props tris against a 0.5 % ratchet.)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SRC = fs.readFileSync(path.join(ROOT, "js/circuits/scenery/interlagos.js"), "utf8");

const calls = (name) => [...SRC.matchAll(new RegExp(`\\b${name}\\(([^;\\n()]*)\\);`, "g"))]
  .map((m) => m[1].split(",").map((x) => x.trim()));

test("Senna S T1 outside wall is TecPro at the original gap", () => {
  const t1 = calls("tyreWall").find((a) => a[0] === "0.04" && a[1] === "0.07" && a[2] === "1");
  assert.ok(t1, "T1 outside tyreWall(0.04, 0.07, 1, …) present");
  assert.equal(t1[3], "5", "gap unchanged: the driving limit must not move");
  assert.equal(t1.slice(4, 7).join(","), "[0.16,0.34,0.70]", "TecPro body blue");
  assert.equal(t1[t1.length - 1].replace(/\s/g, ""), '{style:"tecpro"}', "TecPro style");
});
