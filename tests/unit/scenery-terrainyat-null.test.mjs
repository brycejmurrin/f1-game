// terrainYAt(x, z) is null off the rendered ribbon (docs/SCENERY-API.md). Used
// straight in arithmetic, `terrainYAt(x, z) - 1.5` reads null as 0: Dijon's two
// horizon ridges stood ~22 m above the floor slab and Mont-Tremblant's ski
// mountains sank 23 m into it (#7292). A circuit file must take the null branch
// first (an anchor height, the road height, pyMin) — never add to the bare call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { ROOT } from "../helpers/root.mjs";
const DIR = path.join(ROOT, "js/circuits/scenery");
// A terrainYAt(...) call (one level of nested parens) followed by + or -.
const BARE = /terrainYAt\((?:[^()]|\([^()]*\))*\)\s*[-+]/;

test("no circuit scenery adds to a bare terrainYAt() (null off the ribbon)", () => {
  const hits = [];
  for (const f of readdirSync(DIR).filter((n) => n.endsWith(".js")).sort()) {
    readFileSync(path.join(DIR, f), "utf8").split("\n").forEach((line, i) => {
      if (!line.trim().startsWith("//") && BARE.test(line)) hits.push(`${f}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(hits, [], "fall back before the arithmetic:\n" + hits.join("\n"));
});

test("the pattern catches the shape it guards", () => {
  const lines = [
    "ridge(x, z, terrainYAt(x, z) - 1.5, ang)",
    "mountain(p[0], p[2], terrainYAt(p[0], p[2]) - 30, 2300)",
    "const y = terrainYAt(a.c[0], a.c[2]);",
    "(gy != null ? gy : a.c[1]) - 1.5",
  ];
  assert.deepEqual(lines.map((l) => BARE.exec(l) !== null), [true, true, false, false]);
});

// Off the ribbon anchor() and place() fall back to the node query groundYAt(k, dist, side). Without `side` it reads the
// symmetric cross-section: no flattening under the pit complex, no berm on a banked corner (#16221).
test("anchor() and place() off the ribbon stand on their own SIDE's ground", () => {
  const { Tracks } = createRequire(import.meta.url)("../../tools/lib/track-build-vm.cjs").buildContext({});
  const terrainY = Tracks.terrainY;
  let row = null;
  const scenery = (api) => {
    Tracks.terrainY = () => null;   // every point is off the ribbon
    try {
      for (let q = 0; q < api.track.n && !row; q++) for (const side of [1, -1]) for (const dist of [8, 14, 20, 30]) {
        const a = api.anchor(q, side, dist), own = api.groundYAt(a.k, dist, side), flat = api.groundYAt(a.k, dist);
        if (Math.abs(own - flat) < 0.4) continue;
        const sink = a.c[1] - own;
        const p = api.place(q, side, dist, [2, 3, 2], [1, 1, 1]);
        if (p) { row = { own, flat, sink, foot: p.top[1] - 3 * p.basis[1][1] }; break; }
      }
    } finally { Tracks.terrainY = terrainY; }
  };
  Tracks.build({ ...Tracks.LIST.find((d) => d.id === "zandvoort"), id: "side_ground", berms: true, scenery });
  assert.ok(row, "anti-vacuity: a spot where the two sides differ took a prop");
  assert.ok(Math.abs(row.sink + 0.3) < 0.15, `anchor sits 0.3 m under its own side's ground (${row.sink})`);
  assert.ok(Math.abs(row.foot - (row.own - 0.8)) < 0.15, `the box stands on ${row.own}, not ${row.flat} (foot ${row.foot})`);
});
