#!/usr/bin/env node
/* Apex 26 — rotate a circuit's curated turn apexes onto a corrected start line.
 * @doc Rotates each circuit's `turns` onto a corrected start line by the scenery arc shift, then re-sorts (`--write` applies).
 * @skill new-track
 *
 * A def's `sectors` / `turns` (js/circuits/<id>.js) are authored in RACING-LAP
 * space and deliberately never fmap'd (see the copy site in js/track/tracks.js).
 * So when `startFrac` moves the line, the same PHYSICAL apex acquires a new
 * racing fraction and the stored numbers go stale — silently, because they stay
 * perfectly well-formed.
 *
 * The rotation is the same arc-length shift the scenery uses: a point that was
 * `f` of a lap past the OLD line is `f + shift` past the new one, where `shift`
 * is `def._sceneryShift` (computed in buildCenterline). Direction-agnostic —
 * reversed laps need no special case.
 *
 * Turns are then RE-SORTED. That is the point of the exercise: the array is
 * consumed by index (`signBoard(..., idx + 1)` in tracks.js), so index 0 must be
 * the first apex after the line for Turn 1 to mean Turn 1. Re-sorting is what
 * fixes albert_park and silverstone sorting their FINAL turn before T1.
 *
 * Sectors are left ALONE — see the comment at the sector branch below. They are
 * idealised thirds rather than timing-loop positions, so they are already
 * line-relative and rotating them breaks this file's own contract.
 *
 *   node tools/track/rotate-markings.cjs --check    # report, write nothing
 *   node tools/track/rotate-markings.cjs --write
 *   node tools/track/rotate-markings.cjs --write donington jerez   # ONLY these
 *
 * PASS THE IDS. A bare --write rotates every circuit with a sceneryStartFrac,
 * including the ones already corrected, because the tool cannot tell a rotated
 * file from an un-rotated one (see NOT IDEMPOTENT below).
 *
 * NOT IDEMPOTENT — do not re-run --write against an already-rotated
 * circuit file. `_sceneryShift` is a fixed function of startFrac vs
 * sceneryStartFrac, so it stays nonzero forever once a circuit opts in; this
 * tool has no way to tell "already rotated" from "never rotated" and will add
 * the shift AGAIN on a second run, silently corrupting every turn on that
 * circuit. Measured: a second --check against the correctly-rotated file
 * proposed changing all 27 circuits again, each one a double rotation.
 * `--check` is safe any time; only run `--write` once per circuit, when it
 * first opts into `sceneryStartFrac`. Verify with `t1check.cjs`-style probes
 * (turns[0] against the measured first apex), not by trusting a green --check.
 */
"use strict";

if (require.main === module && process.argv.slice(2).some((a) => a === "--help" || a === "-h" || a === "help")) {
  console.log("Usage: node tools/track/rotate-markings.cjs [options]\nRotates each circuit's `turns` onto a corrected start line by the scenery's arc shift, then re-sorts them (`--write` applies).\n--help prints this and exits 0.");
  process.exit(0);
}
const fs = require("fs");
const path = require("path");
const { buildContext } = require("./verify-track.cjs");

const ROOT = path.resolve(__dirname, "../..");
const circuitFile = (id) => path.join(ROOT, "js/circuits", `${id}.js`);
const wrap01 = (v) => ((v % 1) + 1) % 1;
const r4 = (v) => Number(wrap01(v).toFixed(4));

function main(write, only) {
  const Tracks = buildContext();
  let changed = 0, skipped = [];

  for (const def of Tracks.LIST) {
    // SCOPE, and the reason this exists: the header says "only run --write once
    // per circuit", and without a filter that is impossible to honour — every
    // circuit carrying a sceneryStartFrac reports as "would change" for ever,
    // because the tool cannot tell an un-rotated file from an already-rotated
    // one. A bare --write therefore re-rotates the 26 circuits that are already
    // correct. Name the circuits you are correcting and nothing else moves.
    if (only.length && !only.includes(def.id)) continue;
    // `_sceneryShift` is stamped by buildCenterline, not by resolve(), so it is
    // undefined on a freshly loaded LIST. Build the centreline (cheap — no
    // meshes) to make the def answer for itself rather than recomputing the
    // arc-length lookup here and risking a second, subtly different one.
    Tracks.buildCenterline(def);
    const shift = def._sceneryShift;
    if (!shift) continue;                       // start line did not move
    const M = def;                              // turns/sectors live on the def
    if (!Array.isArray(M.turns) || !M.turns.length) continue;

    // Rewrite the ONE `turns:` line of the circuit file so the edit is
    // surgical — the file is hand-maintained and full of comments worth keeping.
    const file = circuitFile(def.id);
    const src = fs.readFileSync(file, "utf8");
    const line = /^(\s*)turns:\s*\[[^\]]*\],/m;
    if (!line.test(src)) { skipped.push(`${def.id}: no turns: line matched in ${path.relative(ROOT, file)}`); continue; }
    // Rotate, then sort: index 0 becomes the first apex after the new line.
    const turns = M.turns.map((f) => r4(f + shift)).sort((a, b) => a - b);
    const body = src.replace(line,
      (_, ind) => `${ind}turns: [${turns.map((v) => v.toFixed(4)).join(", ")}],`);
    // SECTORS ARE DELIBERATELY NOT ROTATED. They are not timing-loop positions:
    // the whole grid carries the same handful of idealised thirds ([0.30, 0.62],
    // [0.32, 0.68], [0.28, 0.62]), i.e. "about a third of a lap from the line"
    // — which makes them LINE-RELATIVE by construction, and already correct
    // against a corrected line. Rotating them produced [0.7160, 0.0360] at COTA
    // and [0.9953, 0.3453] at Qatar, breaking this file's own
    // `0 < s1 < s2 < 1` contract, which is the shape of an answer that was
    // never physical to begin with. Turns are the opposite case: they were
    // regenerated from the N strongest curvature PEAKS, so they name places on
    // the tarmac and have to move with the origin.
    if (body !== src) { changed++; if (write) fs.writeFileSync(file, body); }
    console.log(`${def.id.padEnd(13)} shift ${(shift * 100).toFixed(2)}% of lap` +
      (M.turns ? `  ${M.turns.length} turns` : "") + (M.sectors ? "  (sectors left alone)" : ""));
  }

  for (const s of skipped) console.log(`  SKIP ${s}`);
  if (write) console.log(`\n${changed} circuit file(s) rewritten`);
  else console.log(`\n${changed} circuit file(s) would change (--write to apply)`);
}

/** Exit 2 on an id the roster does not hold: a typo would otherwise match nothing
 * and exit 0 having done nothing (#11442). */
function cli(argv) {
  const only = argv.filter((a) => !a.startsWith("--"));
  if (only.length) {
    const known = new Set(buildContext().LIST.map((d) => d.id));
    const bad = only.filter((id) => !known.has(id));
    if (bad.length) {
      console.error(`rotate-markings: unknown circuit id(s): ${bad.join(" ")} (not in Tracks.LIST)`);
      return 2;
    }
  }
  main(argv.includes("--write"), only);
  return 0;
}

if (require.main === module) process.exitCode = cli(process.argv.slice(2));
module.exports = { main, cli };
