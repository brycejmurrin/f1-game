// #15301: a launch spec is refused when the issue's Done-when names a repo path that is neither owned nor marked
// read-only. The fixture is #15269's body as launched: its Done-when had the worker check js/ui/hud-minimap.js, OWNED
// left it out, and the bug there became a second issue, worker and PR (#15281).
import { test } from "node:test";
import assert from "node:assert/strict";
import { main } from "../../tools/ci/brief.mjs";
import { specFromIssue, doneWhenTexts, doneWhenGaps, readOnlyPaths, ownsPath } from "../../tools/ci/lib/brief-from-issue.mjs";

const HUD = "js/ui/hud-minimap.js", MAPS = "js/ui/track-maps.js", TRACKS = "js/track/tracks.js";
const B15269 = `**Problem.** \`buildMap\` (\`js/track/tracks.js:511\`) samples the lap at a whole-number stride, so the last interval is shorter than the rest. The HUD minimap and \`js/ui/track-maps.js:282\` index those points as if they were evenly spaced by lap fraction, so a car's dot sits off its real place.

**Done when**
- Map point i of m is the track centre at lap fraction i/m, within 1 mm, on every circuit; point count and bounds stay the same.
- Every reader of \`track.map\` is checked: \`js/ui/hud-minimap.js\`, \`js/ui/track-maps.js\`, and any saved or baked copy.
- The test fails on the old code (Codex's did, red on old, green with the patch). The PR states the before and after worst error.
- Physics, AI and the racing line do not change.

Codex's patch applies cleanly. Use it as a reference and check it yourself.

Skill: \`new-track\`
**Files (OWNED):** \`js/track/tracks.js\`, \`tests/unit/track-centerline-seam.test.mjs\`, \`docs/changelog.d/\` (one fragment).`;
const NO_REG = () => ({ add: [], protected: [], fresh: [] });
const spec = (body, opts = {}) => specFromIssue({ number: 15269, title: "Minimap dots", body, state: "open", labels: [] }, { registration: NO_REG, ...opts });
/** The paths a refusal names, in order; [] when the spec passes. */
const named = (r) => (r.error ? r.error.slice(r.error.indexOf("names ") + 6, r.error.indexOf(", which OWNED")).split(", ") : []);
const body = (done, owned = `\`${TRACKS}\``) => `## Done when\n${done}\n\nFiles (OWNED): ${owned}`;

test("#15269's text is refused and the refusal names hud-minimap.js", () => {
  const r = spec(B15269);
  assert.equal(r.code, 1);
  assert.equal(r.error, `#15269: the Done-when names ${HUD}, ${MAPS}, which OWNED leaves out: add it to the issue's \`Files (OWNED):\` line, or mark it there as read-only ("Read-only: \`${HUD}\`")`);
});

test("brief.mjs spec prints the refusal and exits 1", () => {
  const out = [];
  const issue = { number: 15269, title: "Minimap dots", body: B15269, state: "open", labels: [] };
  const code = main(["spec", "--issue", "15269"], { log: (l) => out.push(l), api: () => ({ json: issue }), readDoneTip: () => null, readTip: () => null, readHold: () => null, listOpen: () => ({ json: [] }) });
  assert.equal(code, 1);
  assert.equal(out.at(-1), `= brief spec-refused — ${spec(B15269).error}`);
});

test("it passes once the paths are owned, or marked read-only, and still names the one left", () => {
  const own = (extra) => B15269.replace("`js/track/tracks.js`, `tests/", `\`js/track/tracks.js\`, ${extra}\`tests/`);
  assert.equal(spec(own(`\`${HUD}\`, \`${MAPS}\`, `)).error, undefined);
  assert.equal(spec(own("`js/ui/`, ")).error, undefined, "an owned dir covers its files");
  assert.equal(spec(`${B15269}\n\nRead-only: \`${HUD}\`, \`${MAPS}\``).error, undefined);
  assert.deepEqual(named(spec(`${B15269}\n\nRead-only: \`${MAPS}\``)), [HUD]);
});

test("evidence elsewhere, a command's script, a bare dir, output and a test's subject do not count", () => {
  assert.equal(spec(`Seen in \`${HUD}\`.\n\n${body("- the dot is right")}`).error, undefined);
  for (const done of ["- `node tools/check/vstd-lint.mjs` is clean", "- node tools/check/vstd-lint.mjs is clean", "- any js/ file reads the same",
    "- the log is in artifacts/logs/run.txt", `- a test covers \`${HUD}\` and fails on the old code`])
    assert.equal(spec(body(done)).error, undefined, done);
  assert.deepEqual(named(spec(body(`- a test covers \`${HUD}\`. Fix \`${MAPS}\``))), [MAPS], "the exemption ends with its sentence");
});

test("a registration file prep adds for a new owned file is covered; the git read runs only on a gap", () => {
  const reg = () => ({ add: [{ path: "tests/groups.json" }], protected: [], fresh: [] });
  const b = body("- `docs/agent-index.json` lists it");
  assert.deepEqual(named(spec(b, { registration: reg })), ["docs/agent-index.json"]);
  assert.equal(spec(b, { registration: () => ({ add: [{ path: "docs/agent-index.json" }], protected: [] }) }).error, undefined);
  assert.equal(spec(body(`- \`${TRACKS}\` is right`), { registration: () => assert.fail("no gap, no git read") }).error, undefined);
});

test("a batch member is judged on its own Done-when, wherever its row puts it", () => {
  const b = ["## Members", `- [ ] **m1 — one.** Fix. **Done when:** \`${TRACKS}\` is right.`, "- [ ] **m2 — two.** Fix.", `  - **Done when:** \`${HUD}\` is right.`, "", `Files (OWNED): \`${TRACKS}\``].join("\n");
  assert.equal(spec(b, { member: "m1" }).error, undefined);
  assert.deepEqual(named(spec(b, { member: "m2" })), [HUD]);
  assert.deepEqual(named(spec(b)), [HUD]);
});

test("doneWhenTexts reads each label form and stops at the next label, item or heading", () => {
  assert.deepEqual(doneWhenTexts("## Done when\n- a\n\n- b\n## Next\n- c"), ["- a\n- b"]);
  assert.deepEqual(doneWhenTexts("**Done when**\n- a\n\nprose"), ["- a"]);
  assert.deepEqual(doneWhenTexts("1. one\n   - Done when: a\n     more\n2. two `js/x`\n   - Done when: b"), ["a\n     more", "b"]);
  assert.deepEqual(doneWhenTexts("- [ ] **m1.** x **Done when:** a. **Collides:** b"), ["a."]);
  assert.deepEqual(doneWhenTexts("**Done when.** a\nFiles (OWNED): b"), ["a"]);
});

test("the path helpers: globs, dirs, and a read-only mark that covers its own clause only", () => {
  assert.ok(ownsPath(["js/ui/*.js"], HUD) && ownsPath(["js/**"], HUD) && !ownsPath(["js/*.js"], HUD) && !ownsPath(["js/ui"], HUD));
  assert.deepEqual(readOnlyPaths(`\`${HUD}\` is read-only; change \`${MAPS}\`. Not owned: \`${TRACKS}\``), [HUD, TRACKS]);
  assert.deepEqual(doneWhenGaps([`\`${HUD}:264\` and \`${HUD}\``], [TRACKS]), [HUD]);
});
