// #15375: five circuit briefs (docs/tracks/*.md) put the pits on the wrong side of the road and nothing
// compared them with the game. Each landmark-table row that places the pits (building, garages, wall, lane)
// must name the side the engine builds them on (TrackPit.resolve, +1 = the driver's right).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { Tracks, TrackPit } = require("../../tools/lib/track-build-vm.cjs").buildContext();

const PIT = /\bpits?(?: and paddock|\/paddock|\/control| \/ paddock)?[ -](?:building|block|garages?|wall|lane|bays?|stalls|slab|canopy|terrace|frontage|complex)\b|\bpit\/(?:paddock|control)\b/i;
// A row can mention the pits only to place something else ("opposite the pit lane"), or be about a retired building.
const OTHER = /\b(?:old|opposite|facing|behind|under|along)\b/i;

const sideOf = (cell) => {
  const m = /^\s*(?:([LR])\b|([+\u2212-])1\b)/.exec(cell);
  if (!m) return 0;
  return m[1] ? (m[1] === "R" ? 1 : -1) : (m[2] === "+" ? 1 : -1);
};

/** Every table row of a brief that states which side the pits are on: [{ line, side, text }]. */
function pitRows(md) {
  const rows = [];
  let sideCol = -1, descCol = -1;
  md.split("\n").forEach((text, i) => {
    if (!text.startsWith("|")) { sideCol = -1; return; }
    const cells = text.split("|").slice(1, -1).map((c) => c.trim());
    if (cells.includes("Side")) { sideCol = cells.indexOf("Side"); descCol = cells.length - 1; return; }
    if (sideCol < 0) return;
    const desc = (cells[descCol] || "").replace(/\*\*/g, "");
    if (/^both$/i.test(cells[sideCol])) {
      // "Pit straight: long low pit building L, stepped grandstand R"
      const m = /\bpit[ -](?:building|garage)(?: box)? ([LR])\b/.exec(desc);
      if (m) rows.push({ line: i + 1, side: m[1] === "R" ? 1 : -1, text });
      return;
    }
    // The subject of the row: its words up to the first punctuation mark.
    const wing = /^The Wing \((pit[^)]*)\)/.exec(desc);
    const subject = wing ? wing[1] : desc.split(/[:;,.(—]/)[0];
    const side = sideOf(cells[sideCol]);
    const pit = PIT.exec(subject);
    if (side && pit && !OTHER.test(subject.slice(0, pit.index))) rows.push({ line: i + 1, side, text });
  });
  return rows;
}

// Spread: LIST is a VM-realm array, and deepEqual compares prototypes.
const briefs = [...Tracks.LIST].map((def) => {
  const file = path.join(ROOT, "docs/tracks", `${def.id}.md`);
  return { id: def.id, side: TrackPit.resolve(def).side, md: fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "" };
}).filter((b) => b.md);

const wrong = (id, side, md) => pitRows(md).filter((r) => r.side !== side)
  .map((r) => `docs/tracks/${id}.md:${r.line} says ${r.side > 0 ? "right" : "left"}, the game builds the pits on the ${side > 0 ? "right" : "left"}`);

test("every brief that states a pit side states the side the game uses", () => {
  assert.deepEqual(briefs.flatMap((b) => wrong(b.id, b.side, b.md)), []);
});

test("the pit row is found, not skipped", () => {
  // A reworded row must not drop a brief out of the check unnoticed.
  const read = briefs.filter((b) => pitRows(b.md).length).map((b) => b.id);
  const expected = ["qatar", "spa", "zandvoort", "redbull", "mexico", "montreal", "vegas", "cota", "singapore", "abudhabi", "buddh"];
  assert.deepEqual(expected.filter((id) => !read.includes(id)), [], "no pit row read from these briefs");
  assert.ok(read.length >= 30, `only ${read.length} briefs give a pit side: ${read.join(" ")}`);
});

test("a pit row on the wrong side is reported", () => {
  const table = (row) => `| s | Side | Distance | Box |\n|---|---|---|---|\n${row}\n`;
  for (const row of [
    "| 0.00 | L | close | **Pit building**: Guinness 402 m white slab, 50 garage doors |",
    "| 0.00 | L | near | Modern pit/paddock: long low white-grey box |",
    "| 0.00 | L | near | The Wing (pit building): long low white slab box |",
    "| 0.02 | L | near | Pit/paddock block: low wide white box |",
    "| 0.005 | \u22121 | 14 | Pit garages. They sit inside the loop |",
    "| 0.00 | both | near | Pit straight: long low pit building L, stepped grandstand R |",
  ]) assert.equal(wrong("x", 1, table(row)).length, 1, row);
  assert.deepEqual(pitRows(table("| 0.00 | L | near | Main grandstand opposite the pit lane |")), []);
  assert.deepEqual(pitRows(table("| 0.10 | L | far | Old pit building: weathered box |")), []);
});
