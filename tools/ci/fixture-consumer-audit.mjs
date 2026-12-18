#!/usr/bin/env node
// fixture-consumer-audit — how many specs actually use tests/helpers/fixtures.js.
// @doc RATCHET on `tests/helpers/fixtures.js` adoption: `FLOOR` only rises, and fails when it lags adoption by > `FLOOR_SLACK`.
// @section runner
//
// This tool used to hold a hardcoded four-name allow-list and print
// "✓ 4 intended fixture consumers use shared fixtures", which is true and says
// nothing: it measured a list, not a policy. Meanwhile AGENTS.md and
// docs/TESTING.md both tell you to import from ./fixtures.js "unless you have a
// reason not to", and the majority of specs did not — so the convention was
// documented, believed, and unenforced.
//
// It is now a RATCHET. It counts real adoption and fails if that count drops.
// A ratchet rather than a hard rule because plenty of specs legitimately do not
// want the fixture (pure-DOM tests, tests that need a raw context), and a rule
// that would have to exempt half the suite is a rule nobody can read. What must
// not happen is adoption going BACKWARDS while the docs keep claiming it.
//
// Raise FLOOR whenever you migrate specs. Never lower it to make a run green —
// lowering it is the bug this file exists to catch.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(fileURLToPath(import.meta.url), "../../..");

// Ratchet: specs importing tests/helpers/fixtures.js must not fall below this.
// 61 -> 67: image-grade-visual, lighting-ab and lighting-tuner-grade now import
// the shared BOOT_MS / TRACK_MS budgets from tests/helpers/fixtures.js rather
// than each carrying its own 8000/15000/20000 ms guess. That is the adoption
// this ratchet is asking for, so the floor follows it up.
export const FLOOR = 169;   // 2026-12-18: tests/specs/render-boot-webgpu.spec.js (#13546) imports fixtures (adoption 169); floor had lagged at 163 with the tip at 168 (the backlog, five behind). Set to adoption. 2026-12-17: tests/specs/player-only-branches.spec.js (#13168) imports fixtures (adoption 168). 2026-11-25: tests/specs/perf-boost-press-post-gl.spec.js (#6673) imports fixtures (adoption 162); floor had lagged at 156 (six behind, over FLOOR_SLACK). Set to adoption. 2026-11-11: TK2-17 (#3039) folded 13 foundation specs into circuit-foundation.spec.js (each imported fixtures; their case modules still do, but the audit counts spec files) — adoption 156; floor follows measured count, as the D·DP3 fold below. 2026-10-29: tests/specs/results-flow.spec.js (#4071) imports fixtures; merged with the deploy tip adoption is 167 (floor had lagged at 161, over FLOOR_SLACK). Set to adoption. 2026-10-27: tests/specs/overlay-live.spec.js (#1551) imports fixtures (adoption 161); floor had lagged at 155 (six behind, over FLOOR_SLACK). Set to adoption. 2026-10-22: D·DP3 geo-stable pin folded into car-effects.spec.js (no extra consumer) — adoption 155; floor follows measured count (was 156 while race-geo-stable.spec.js was a separate file). 2026-10-22: race-geo-stable.spec.js (D·DP3) + tip garage-close / other adopters — adoption 156; floor had lagged at 150 (six behind, over FLOOR_SLACK). Set to adoption. 2026-10-19: set to adoption (150) on the deploy tip so the open PRs adding fixture adopters (151) sit inside the slack band without each editing this line. 2026-10-18: 2026-10-18: tests/specs/picker-edit-button.spec.js imports fixtures (adoption 145); floor had lagged at 139 (the deploy tip was already at the slack limit with 144). Set to adoption. 2026-10-17: dev-tools-dom, persistence-dom and agent-determinism-frame import fixtures (adoption 139); floor had lagged at 133 (six behind, over FLOOR_SLACK). Set to adoption. 2026-10-17: tests/specs/watch-transport-layout.spec.js imports fixtures (adoption 133); floor had lagged at 127 (five behind, the slack limit). Set to adoption. 2026-10-09: tests/specs/garage-first-frame.spec.js imports fixtures (adoption 127); floor had lagged at 121 (six behind, over FLOOR_SLACK). Set to adoption. 2026-10-01: tests/specs/track-designer.spec.js (the custom track designer's screen) imports fixtures, taking adoption 120 -> 121; the floor had lagged at 115 since 09-22 (five specs adopted since, exactly the slack), so this raise is the backlog plus the new spec. Set to adoption, as the rule below says. 2026-09-22: render-boot.spec.js imports fixtures, taking adoption 114 -> 115. The floor was ALREADY six behind at 109 — exactly at the 5-slack limit with 114/119 — so one new spec tipped it, and the raise is the backlog rather than this file's doing. Set to adoption, not to adoption-minus-slack: slack is room for the ratchet to notice drift, not a budget to spend up front. 2026-09-01: every spec with a boot wait imports BOOT_MS from fixtures (was 67). 2026-09-22: a bulk swap of 16 specs' `test` import onto fixtures.js was REVERTED — the fixtures pin GLX + tyre wear off, and bahrain-foundation's scenery audit failed on CI under them; the import is not a no-op (tools/ci/twinned-specs.mjs ADAPTED doc).
                            // 110 -> 109 on 2026-09-03: tlx-probes.spec.js was a CONSUMER and left with
                            // the WGX/TLX spike-out, so both sides of the ratio dropped by one. Adoption
                            // is unchanged at 100% of the specs that remain — nothing migrated off.

// The other failure mode: migrate a batch of specs, never raise the floor, and
// the ratchet silently stops ratcheting (it sat at 31 while real adoption was
// 54). A floor more than this far below the measured count has lost its grip.
export const FLOOR_SLACK = 5;

// These four are load-bearing consumers — they rely on the fixture's mocks and
// failure telemetry, not merely on `test`/`expect`. Each must keep importing it.
export const FIXTURE_CONSUMERS = [
  "audio-smoke.spec.js",
  "f1-track-accuracy.spec.js",
  "smoke.spec.js",
  "ui-audit.spec.js",
];

const IMPORTS_FIXTURES = /from\s+["']\.\.\/helpers\/fixtures\.js["']/;

export function fixtureImportViolations(files, consumers = FIXTURE_CONSUMERS) {
  return consumers.filter((file) => {
    const source = files.get(file);
    return source == null || !IMPORTS_FIXTURES.test(source);
  });
}

export function adoption(specSources) {
  let uses = 0;
  for (const src of specSources.values()) if (IMPORTS_FIXTURES.test(src)) uses++;
  return { uses, total: specSources.size };
}

export function readSpecs(dir = path.join(ROOT, "tests", "specs")) {
  return new Map(fs.readdirSync(dir)
    .filter((f) => f.endsWith(".spec.js"))
    .map((f) => [f, fs.readFileSync(path.join(dir, f), "utf8")]));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const specs = readSpecs();
  const violations = fixtureImportViolations(specs);
  const { uses, total } = adoption(specs);
  if (violations.length) {
    console.error(`fixture consumers must import ../helpers/fixtures.js: ${violations.join(", ")}`);
    process.exitCode = 1;
  }
  if (uses < FLOOR) {
    console.error(`fixture adoption fell to ${uses}/${total}; the ratchet floor is ${FLOOR}. ` +
                  `Migrating a spec OFF the shared fixture also drops its failure attachments.`);
    process.exitCode = 1;
  }
  if (uses - FLOOR > FLOOR_SLACK) {
    console.error(`fixture adoption is ${uses} but the floor is ${FLOOR} — raise FLOOR so the ` +
                  `ratchet keeps working (it allows ${FLOOR_SLACK} of slack, no more).`);
    process.exitCode = 1;
  }
  if (!process.exitCode) {
    console.log(`✓ ${uses}/${total} specs use tests/helpers/fixtures.js (floor ${FLOOR}); ` +
                `${FIXTURE_CONSUMERS.length} load-bearing consumers intact`);
  }
}
