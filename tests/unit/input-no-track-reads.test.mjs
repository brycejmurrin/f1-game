/* input-no-track-reads.test.mjs — #7928 member 6 (#7509 Ph10): the input layer never reads the track.
 * "The arc must not reach the driver" (AGENTS.md §Physics): js/input/* turns devices into a steer/throttle/brake
 * command; nothing there may sample road curvature or the racing line. (The behavioural proof is
 * curvature-contract-vm.test.mjs, which also pins the ROAD_FOLLOW setter guard; this is the source-level fence.)
 * Run: node --test tests/unit/input-no-track-reads.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const dir = new URL("../../js/input/", import.meta.url);
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1")
  .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""');
const BANNED = [
  ["\\bTracks\\b", "the Tracks engine"], ["\\bTrackGraph\\b", "TrackGraph"], ["\\bTrackSpline\\b", "TrackSpline"],
  ["\\bcurvature\\b", "curvature"], ["\\blineRoadK\\b", "lineRoadK"],
  ["\\.(?:curv|lineIn|lineOut|lineW)\\b", "a racing-line / curvature table"],
];

test("js/input/*.js reads no track curvature or racing-line table", () => {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".js"));
  assert.ok(files.length >= 10, "the input directory is found (" + files.length + " files)");
  for (const f of files) {
    const src = strip(fs.readFileSync(new URL(f, dir), "utf8"));
    for (const [re, what] of BANNED) assert.equal(src.search(new RegExp(re)), -1, `js/input/${f} reads ${what}`);
  }
});
