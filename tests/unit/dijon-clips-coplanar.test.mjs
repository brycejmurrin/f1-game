// Dijon Prenois hillside dressing must stay UNDER the saturating clip-severe
// and flatCoplanar baselines (#3348). Tip sat at clip severe 4/4 and ground
// flatCoplanar 5/5 — lap-wide hedgeRuns self-fought on curves, far valley
// hedges landed in other-lap clip corridors, and same-parity crop drapes
// shared top planes. Source clears drop both below cap; this locks the
// measured audit, not a source-string oracle.
//
// Pure Node — audit-circuit builds the track in a VM (~9 s).

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";

const CLIP_CAP = JSON.parse(
  readFileSync(path.join(ROOT, "tools", "track", "clip-baseline.json"), "utf8"),
).dijon;
const FLAT_CAP = JSON.parse(
  readFileSync(path.join(ROOT, "tests", "data", "scenery-audit-baseline.json"), "utf8"),
).flatCoplanar.dijon ?? 0; // The ground audit omits circuits with a zero cap.

function auditDijon() {
  const r = spawnSync(
    process.execPath,
    [
      path.join(ROOT, "tools", "track", "audit-circuit.cjs"),
      "dijon",
      "--json",
      "--checks",
      "clip,ground",
    ],
    { cwd: ROOT, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
  );
  // Exit 1 is a failed check: its name and numbers are in stdout. A kill or crash leaves only the signal or stderr.
  assert.equal(r.status, 0, `audit-circuit exit ${r.status}, signal ${r.signal}, error ${r.error?.message ?? "none"}
stdout: ${r.stdout}
stderr: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

// The pre-#3348 saturating caps. Later trains ratchet the baselines lower
// (#3859 lowered them to the measured 0/2), so the rows must stay under these
// and the measured audit must stay under both the old cap and the live row.
const SATURATED_CLIP = 4;
const SATURATED_FLAT = 5;

test("dijon clip severe and flatCoplanar stay strictly below saturating caps (#3348)", () => {
  assert.ok(CLIP_CAP < SATURATED_CLIP, `clip-baseline dijon row ${CLIP_CAP} must stay below ${SATURATED_CLIP}`);
  assert.ok(
    FLAT_CAP < SATURATED_FLAT,
    `scenery-audit-baseline dijon flatCoplanar row ${FLAT_CAP} must stay below ${SATURATED_FLAT}`,
  );
  const r = auditDijon();
  assert.equal(r.ok, true, JSON.stringify(r.checks));
  const severe = r.checks.clip.severe;
  const flat = r.checks.ground.counts.flatCoplanar;
  assert.ok(
    severe <= CLIP_CAP && severe < SATURATED_CLIP,
    `clip severe ${severe} must stay within cap ${CLIP_CAP} and below ${SATURATED_CLIP}`,
  );
  assert.ok(
    flat <= FLAT_CAP && flat < SATURATED_FLAT,
    `flatCoplanar ${flat} must stay within cap ${FLAT_CAP} and below ${SATURATED_FLAT}`,
  );
});
