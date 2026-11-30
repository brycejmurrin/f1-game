// Interlagos trackside pins (trackside-accuracy pass, 2026-11-30).
//
// Source-level pins on js/circuits/scenery/interlagos.js:
//   1. Senna S T1 outside wall is TecPro at the SAME gap the tyre stack had
//      (gap 5), so recordBarrier keeps the driving limit unchanged.
//   2. Every Armco run carries a catch fence just behind it (fence() only
//      indexes geometry, never the driving limit).
//   3. The outer side of the pit straight and the Subida dos Boxes carry a
//      catch fence on the stand side.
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

test("every Armco run has a catch fence just behind it", () => {
  const fences = calls("fence");
  for (const g of calls("guardrail")) {
    const [s0, s1, side, gap] = g;
    const f = fences.find((a) => a[0] === s0 && a[1] === s1 && a[2] === side);
    assert.ok(f, `catch fence over guardrail ${s0}-${s1} side ${side}`);
    assert.ok(Number(f[3]) > Number(gap), `fence ${s0}-${s1} stands behind the rail`);
  }
});

test("pit straight and Subida dos Boxes carry an outer catch fence", () => {
  const fences = calls("fence").filter((a) => a[2] === "STAND");
  assert.ok(fences.some((a) => a[0] === "0.88" && a[1] === "0.96"), "Subida dos Boxes fence");
  assert.ok(fences.some((a) => a[0] === "0.96" && a[1] === "0.04"), "pit straight outer fence");
  const wall = calls("wall").find((a) => a[0] === "0.88" && a[1] === "0.96");
  const fenceOnWall = fences.find((a) => a[0] === "0.88");
  assert.ok(wall && fenceOnWall, "Subida wall and its fence present");
  assert.ok(Number(fenceOnWall[4]) > Number(wall[4]), "fence rises above the 4.5 m wall");
});
