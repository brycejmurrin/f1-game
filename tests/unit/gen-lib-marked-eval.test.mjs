// readMarkedEval and spliceMarked (tools/gen/gen-lib.mjs): one literal eval for the garage and settings
// default blocks, and one marker splice with the two close-marker tails (#7935 m11).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { readDefaults as readGarage } from "../../tools/gen/garage-defaults.mjs";
import { replaceMarked } from "../../tools/gen/gen-shell.mjs";
import { MarkedBlockGone, readMarkedEval, replaceBlock } from "../../tools/gen/gen-lib.mjs";
import { readDefaults as readSettings } from "../../tools/gen/settings-defaults.mjs";
import { ROOT } from "../helpers/root.mjs";

const GARAGE_START = "  // @gen-garage-defaults start";
const GARAGE_END = "  // @gen-garage-defaults end";
const SETTINGS_START = "  // @gen-settings-defaults start";
const SETTINGS_END = "  // @gen-settings-defaults end";

function fixtureRoot(name, rel, text) {
  const base = path.join(ROOT, "artifacts");
  fs.mkdirSync(base, { recursive: true });
  const root = fs.mkdtempSync(path.join(base, name));
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
  return root;
}

test("readMarkedEval evaluates the literal between the markers", () => {
  const src = [
    "head",
    GARAGE_START,
    '  const META = { format: "apex26-garage-v1", count: 1 };',
    '  const DEF = { team: "apex" };',
    GARAGE_END,
    "tail",
  ].join("\n");
  const got = readMarkedEval(src, GARAGE_START, GARAGE_END, "{ DEF, META }");
  assert.deepEqual(got.value, { DEF: { team: "apex" }, META: { format: "apex26-garage-v1", count: 1 } });
  assert.equal(got.a, src.indexOf(GARAGE_START));
  assert.equal(got.b, src.indexOf(GARAGE_END));
  assert.equal(src.slice(got.a + GARAGE_START.length, got.b).trim().startsWith("const META"), true);
});

test("readMarkedEval returns DEF alone for the settings shape", () => {
  const src = [SETTINGS_START, "  const DEF = { sound: false, pace: 1 };", SETTINGS_END].join("\n");
  const got = readMarkedEval(src, SETTINGS_START, SETTINGS_END, "DEF");
  assert.deepEqual(got.value, { sound: false, pace: 1 });
});

test("a missing marker is MarkedBlockGone, a bad literal is not", () => {
  assert.throws(() => readMarkedEval("no markers", SETTINGS_START, SETTINGS_END, "DEF"), MarkedBlockGone);
  assert.throws(() => readMarkedEval(`${SETTINGS_START}\nonly open`, SETTINGS_START, SETTINGS_END, "DEF"), MarkedBlockGone);
  const bad = [SETTINGS_START, "  const DEF = {;", SETTINGS_END].join("\n");
  assert.throws(() => readMarkedEval(bad, SETTINGS_START, SETTINGS_END, "DEF"), (e) => !(e instanceof MarkedBlockGone));
});

test("garage readDefaults reads a fixture and keeps its missing-block text", () => {
  const ok = fixtureRoot("marked-garage-", "js/data/garage-defaults.js", [
    "prefix",
    GARAGE_START,
    '  const META = { format: "apex26-garage-v1", count: 1 };',
    '  const DEF = { team: "apex", driver: "a" };',
    GARAGE_END,
    "suffix",
  ].join("\n"));
  try {
    const got = readGarage(ok);
    assert.equal(got.def.team, "apex");
    assert.equal(got.meta.count, 1);
    assert.equal(got.src.slice(got.a, got.a + GARAGE_START.length), GARAGE_START);
    assert.equal(got.src.slice(got.b, got.b + GARAGE_END.length), GARAGE_END);
  } finally {
    fs.rmSync(ok, { recursive: true, force: true });
  }
  const gone = fixtureRoot("marked-garage-gone-", "js/data/garage-defaults.js", "const DEF = {};\n");
  try {
    assert.throws(() => readGarage(gone), (e) => e.message === "js/data/garage-defaults.js: the @gen-garage-defaults block is gone");
  } finally {
    fs.rmSync(gone, { recursive: true, force: true });
  }
});

test("settings readDefaults reads a fixture and keeps its missing-block text", () => {
  const ok = fixtureRoot("marked-settings-", "js/data/settings-defaults.js", [
    SETTINGS_START,
    "  const DEF = { sound: false };",
    SETTINGS_END,
  ].join("\n"));
  try {
    assert.deepEqual(readSettings(ok).obj, { sound: false });
  } finally {
    fs.rmSync(ok, { recursive: true, force: true });
  }
  const gone = fixtureRoot("marked-settings-gone-", "js/data/settings-defaults.js", `${SETTINGS_START}\n  const DEF = {};\n`);
  try {
    assert.throws(() => readSettings(gone), (e) => e.message === "js/data/settings-defaults.js: the @gen-settings-defaults block is gone");
  } finally {
    fs.rmSync(gone, { recursive: true, force: true });
  }
});

test("replaceBlock keeps the at-marker tail and its error text", () => {
  const doc = "keep\n<!-- GENERATED: demo -->\n  old  \n<!-- /GENERATED -->\nrest";
  assert.equal(replaceBlock(doc, "demo", "  row\n"), "keep\n<!-- GENERATED: demo -->\n  row\n<!-- /GENERATED -->\nrest");
  assert.equal(
    replaceBlock("<!-- GENERATED: n -->\nold\n<!-- /GENERATED -->\n", "n", "row  \n\n"),
    "<!-- GENERATED: n -->\nrow\n<!-- /GENERATED -->\n",
  );
  const earlier = "<!-- /GENERATED -->\n<!-- GENERATED: n -->\nold\n<!-- /GENERATED -->\n";
  assert.equal(replaceBlock(earlier, "n", "row"), "<!-- /GENERATED -->\n<!-- GENERATED: n -->\nrow\n<!-- /GENERATED -->\n");
  assert.throws(
    () => replaceBlock("no markers", "demo", "x"),
    (e) => e.message === "marker <!-- GENERATED: demo --> not found — add it to the doc where the generated block belongs",
  );
  assert.throws(
    () => replaceBlock("<!-- GENERATED: demo -->\nonly open", "demo", "x"),
    (e) => e.message === "closing marker <!-- /GENERATED --> not found after <!-- GENERATED: demo -->",
  );
});

test("replaceMarked keeps the at-line tail and searches after the open marker", () => {
  const text = "keep\n<!-- open -->\n  old\n  <!-- close -->\nrest";
  assert.equal(replaceMarked(text, "<!-- open -->", "<!-- close -->", "  row\n"), "keep\n<!-- open -->\n  row\n  <!-- close -->\nrest");
  assert.equal(replaceMarked("STARTEND\nmiddle\nEND\n", "STARTEND", "END", "body\n"), "STARTEND\nbody\nEND\n");
  assert.throws(() => replaceMarked("x", "OPEN", "CLOSE", "b"), (e) => e.message === 'marker "OPEN" not found');
  assert.throws(
    () => replaceMarked("OPEN only", "OPEN", "CLOSE", "b"),
    (e) => e.message === 'closing marker "CLOSE" not found after "OPEN"',
  );
});
