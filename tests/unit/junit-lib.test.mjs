// tools/lib/junit.mjs — the one junit reader (#7408 row 3, #6552 item 4).
import test from "node:test";
import assert from "node:assert/strict";
import { testcases, testcaseCount, normaliseSpec, unescapeXml, attr, isSpecFile } from "../../tools/lib/junit.mjs";
import * as junitFailed from "../../tools/ci/junit-failed.mjs";
import * as flakeTally from "../../tools/ci/flake-tally.mjs";
import * as specTimings from "../../tools/ci/spec-timings.mjs";

const XML = `<testsuites><testsuite name="specs/active-aero.spec.js" timestamp="2026-12-02T10:00:00" tests="6">
<testcase name="pass" classname="specs/active-aero.spec.js" time="1.5"/>
<testcase name="fails &amp; &lt;wraps&gt;" classname="./tests/specs/active-aero.spec.js" time="2"><failure message="x"/></testcase>
<testcase name="errs" classname="specs/aero-zones.spec.js extra" time="3"><error/></testcase>
<testcase name="skip" classname="specs/agent-determinism.spec.js" time="0"><skipped/></testcase>
<testcase name="setup throw" classname="" time="0"><failure/></testcase>
<testcase name="no class" time="0"><system-out>log</system-out></testcase>
</testsuite></testsuites>`;

test("testcases: one row per case, outcome flags, decoded names, normalised spec", () => {
  const rows = [...testcases(XML)].map(({ name, classname, spec, failed, skipped }) => ({ name, classname, spec, failed, skipped }));
  assert.deepEqual(rows, [
    { name: "pass", classname: "specs/active-aero.spec.js", spec: "tests/specs/active-aero.spec.js", failed: false, skipped: false },
    { name: "fails & <wraps>", classname: "./tests/specs/active-aero.spec.js", spec: "tests/specs/active-aero.spec.js", failed: true, skipped: false },
    { name: "errs", classname: "specs/aero-zones.spec.js extra", spec: "tests/specs/aero-zones.spec.js", failed: true, skipped: false },
    { name: "skip", classname: "specs/agent-determinism.spec.js", spec: "tests/specs/agent-determinism.spec.js", failed: false, skipped: true },
    { name: "setup throw", classname: "", spec: "", failed: true, skipped: false },
    { name: "no class", classname: null, spec: "", failed: false, skipped: false },
  ]);
  assert.equal(testcaseCount(XML), 6);
  assert.equal(testcaseCount(""), 0);
});

test("Playwright CDATA cannot invent failures or hide the failure after system-out", () => {
  const xml = `<testsuites><testsuite timestamp="2026-12-02T10:00:00">
    <testcase name="pass" classname="specs/active-aero.spec.js" time="1">
      <system-out><![CDATA[<failure/><skipped/></testsuite>]]></system-out>
      <system-err>&lt;error/&gt;</system-err>
    </testcase>
    <testcase name="fail" classname="specs/aero-zones.spec.js" time="2">
      <system-out><![CDATA[</testcase><testcase classname="specs/agent-determinism.spec.js"/>]]></system-out>
      <failure><![CDATA[<skipped/>]]></failure>
    </testcase>
    <testcase name="clean" classname="specs/active-aero.spec.js" time="3"/>
  </testsuite></testsuites>`;
  assert.deepEqual(junitFailed.failedSpecsFrom(xml), ["tests/specs/aero-zones.spec.js"]);
  assert.deepEqual(junitFailed.testedSpecsFrom(xml), ["tests/specs/active-aero.spec.js", "tests/specs/aero-zones.spec.js"]);
  assert.equal(testcaseCount(xml), 3);
  assert.deepEqual(flakeTally.parseJunitAttempts(xml, 7), [{ spec: "tests/specs/aero-zones.spec.js", title: "fail", kind: "fail", runId: 7 }]);
  assert.deepEqual(specTimings.parseJunit(xml).map((r) => r.title), ["pass", "clean"]);
});

test("normaliseSpec, unescapeXml, attr, isSpecFile", () => {
  const cases = [["specs/active-aero.spec.js", "tests/specs/active-aero.spec.js"], ["./tests/specs/active-aero.spec.js", "tests/specs/active-aero.spec.js"],
    ["specs/active-aero.spec.js [chromium]", "tests/specs/active-aero.spec.js"], ["", ""], [null, ""], [undefined, ""]];
  assert.deepEqual(cases.map(([i]) => normaliseSpec(i)), cases.map(([, o]) => o));
  assert.equal(unescapeXml("a &amp;lt; b &#65;&#x42; &quot;&apos;"), "a &lt; b AB \"'");
  assert.equal(attr(' name="a&amp;b" time="2"', "time"), "2");
  assert.equal(attr(' name="a&amp;b"', "name"), "a&b");
  assert.equal(attr(' name="a"', "classname"), null);
  assert.deepEqual(["tests/specs/active-aero.spec.js", "tests/", ""].map(isSpecFile), [true, false, false]);
});

test("one definition: the callers re-export the lib's functions, not copies", () => {
  assert.equal(flakeTally.normaliseSpec, normaliseSpec);
  assert.equal(specTimings.normaliseSpec, normaliseSpec);
  assert.equal(junitFailed.testcaseCount, testcaseCount);
});

test("the callers read the shared fixture the same way they read their own", () => {
  assert.deepEqual(junitFailed.failedSpecsFrom(XML), ["tests/specs/active-aero.spec.js", "tests/specs/aero-zones.spec.js"]);
  assert.deepEqual(junitFailed.unattributedFailuresFrom(XML), ["(no spec) setup throw"]);
  assert.deepEqual(junitFailed.testedSpecsFrom(XML), ["tests/specs/active-aero.spec.js", "tests/specs/aero-zones.spec.js", "tests/specs/agent-determinism.spec.js"]);
  // The title with entities keys decoded, the way spec-timings keys it (the drift #7408 row 3 named).
  const events = flakeTally.parseJunitAttempts(XML, 7);
  assert.deepEqual(events.map((e) => e.title).sort(), ["errs", "fails & <wraps>"]);
  const timed = specTimings.parseJunit(XML);
  // A case with no classname falls back to its suite's name (spec-timings' own rule).
  assert.deepEqual(timed.map((r) => [r.spec, r.title, r.sec]), [["tests/specs/active-aero.spec.js", "pass", 1.5], ["tests/specs/active-aero.spec.js", "no class", 0]]);
});
