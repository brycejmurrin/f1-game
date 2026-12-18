#!/usr/bin/env node
// @doc Runs one duration-balanced piece of a browser group's spec files (the renderer-macos Metal shards).
// @section runner
//
// WHY (CI review 2026-12-03b item 8). renderer-macos ran test:gfx as one serial job: p90 25.5 of its 30 min
// cap, killed at the cap once (job 143245435865), the last job on 44% of trains. It is two matrix rows now.
// Playwright's own `--shard=1/2` measured badly for this group: its count split put image-grade-visual,
// track-switch-memory and (by megaShardPlan) tlx-probes on one side, ~800 s against ~440 s. So each row runs
// a FILE piece instead: the group's files from tests/groups.json (the one roster; a new spec needs no edit
// here), packed longest-first onto the lighter piece by the measured Metal seconds below. A file missing from
// the table is priced at the table's median, never dropped. The packing is deterministic, so every row
// computes the same plan, and the pieces are a partition of the group: each spec runs exactly once.
//
// CLI: node tools/ci/gfx-shard.mjs test:<group> <i>/<n> [--print] [-- <playwright options>]
//   runs `node tools/ci/run-playwright.mjs <options> <piece i's spec files>`; --print lists the piece only.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

/** Median seconds per spec file (sum of its tests, retries included) on the macos-latest Metal runner: 8 green
 *  renderer-macos jobs of 2026-12-03, 144627023161 144630182429 144655882514 144661373185 144662436225
 *  144672285333 144691340674 144693013744. Re-measure when a piece's job wall passes ~70% of its cap. */
export const METAL_SEC = {
  "tests/specs/image-grade-visual.spec.js": 260,
  "tests/specs/tlx-probes.spec.js": 256,
  "tests/specs/race-cycle-memory.spec.js": 188,
  "tests/specs/track-switch-memory.spec.js": 106,
  "tests/specs/webgl-probes.spec.js": 91,
  "tests/specs/hud-mirror.spec.js": 77,
  "tests/specs/lighting-tuner-grade.spec.js": 70,
  "tests/specs/lighting-ab.spec.js": 52,
  "tests/specs/instanced-draw.spec.js": 42,
  "tests/specs/glx-fallback.spec.js": 41,
  // PROVISIONAL (#13546): not yet measured on Metal; seeded from Linux SwiftShader (~31 s first present plus
  // the black-frame test). Replace with the figure from its first green renderer-macos log.
  "tests/specs/render-boot-webgpu.spec.js": 40,
  "tests/specs/session-quit-memory.spec.js": 22,
  "tests/specs/ctx-lost-retry.spec.js": 19,
  "tests/specs/render-boot.spec.js": 14,
};

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** files → n pieces (arrays of files), longest first onto the least-loaded piece; ties by name, then piece. */
export function pieces(files, n, sec = METAL_SEC) {
  if (!(Number.isInteger(n) && n >= 1)) throw new Error(`piece count must be a whole number >= 1, got ${n}`);
  const fallback = median(Object.values(sec));
  const rows = [...new Set(files)].map((f) => ({ f, s: sec[f] ?? fallback }))
    .sort((a, b) => b.s - a.s || (a.f < b.f ? -1 : a.f > b.f ? 1 : 0));
  const load = new Array(n).fill(0);
  const out = Array.from({ length: n }, () => []);
  for (const r of rows) {
    let k = 0;
    for (let i = 1; i < n; i++) if (load[i] < load[k]) k = i;
    load[k] += r.s;
    out[k].push(r.f);
  }
  return out.map((p) => p.sort());
}

/** A group's spec files from tests/groups.json (browser groups only). */
export function groupFiles(group, doc = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/groups.json"), "utf8"))) {
  const g = doc.groups[group];
  if (!g) throw new Error(`${group} is not in tests/groups.json`);
  if (g.kind !== "browser" || !(g.files || []).length) throw new Error(`${group} is not a browser group with files`);
  return g.files;
}

/** argv → { group, index, total, print, rest }. */
export function parseArgs(argv) {
  const dd = argv.indexOf("--");
  const own = dd < 0 ? argv : argv.slice(0, dd);
  const rest = dd < 0 ? [] : argv.slice(dd + 1);
  const [group, piece] = own.filter((a) => !a.startsWith("--"));
  const m = /^(\d+)\/(\d+)$/.exec(piece || "");
  if (!/^test:[\w-]+$/.test(group || "") || !m) throw new Error("usage: node tools/ci/gfx-shard.mjs test:<group> <i>/<n> [--print] [-- <playwright options>]");
  const index = Number(m[1]), total = Number(m[2]);
  if (index < 1 || index > total) throw new Error(`piece ${index}/${total} is out of range`);
  return { group, index, total, print: own.includes("--print"), rest };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const own = argv.includes("--") ? argv.slice(0, argv.indexOf("--")) : argv;
  if (own.includes("--help") || own.includes("-h")) {
    console.log("usage: node tools/ci/gfx-shard.mjs test:<group> <i>/<n> [--print] [-- <playwright options>]\n"
      + "  Runs piece i of n of a browser group's spec files (packed longest-first by measured Metal seconds)\n"
      + "  through tools/ci/run-playwright.mjs. --print lists the piece and runs nothing. --help: this text.");
    process.exit(0);
  }
  let a;
  try { a = parseArgs(argv); } catch (e) { console.error(String(e.message)); process.exit(2); }
  const all = pieces(groupFiles(a.group), a.total);
  const mine = all[a.index - 1];
  if (a.print) { console.log(mine.join("\n")); process.exit(0); }
  const est = (p) => Math.round(p.reduce((s, f) => s + (METAL_SEC[f] ?? median(Object.values(METAL_SEC))), 0));
  console.error(`[gfx-shard] ${a.group} piece ${a.index}/${a.total}: ${mine.length} spec(s), ~${est(mine)} s measured (pieces: ${all.map(est).join(" / ")} s)`);
  const r = spawnSync(process.execPath, [path.join(ROOT, "tools/ci/run-playwright.mjs"), ...a.rest, ...mine], { cwd: ROOT, stdio: "inherit" });
  process.exit(r.status ?? 1);
}
