// validation-cli-lighting.test.mjs — bounded negative contracts: an invalid or uncovered
// request cannot report green. tools/lighting/preset-validation.mjs and the lighting-tuner scripts: one snapshot validator, and --check reports real deltas without writing shipped presets.
// Regrouped per tool out of validation-cli.test.mjs (#3043 T5-30), assertions unchanged.
// Run: node --test tests/unit/validation-cli-lighting.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { validatePresets, presetChanges } from "../../tools/lighting/preset-validation.mjs";
import { ROOT, cli, fixture } from "../helpers/validation-cli.mjs";

test("lighting snapshots share exact profile/knob/range/grid validation", () => {
  assert.deepEqual(validatePresets({ "monza|night|wet": { keyMul: 1.005 }, "*|dusk": { keyMul: 1 }, "*|dawn|dry": { ambientMul: 0.5 }, "custom-1234abcd|day|dry": { keyMul: 1 } }), []);
  for (const obj of [{ invalid: { keyMul: 1 } }, { "monza|night|wet": { typo: 1 } }, { "monza|day|dry": { keyMul: 100 } }, { "monza|day|dry": { keyMul: 1.0001 } }])
    assert.ok(validatePresets(obj).length > 0);
  assert.deepEqual(presetChanges({ z: { keyMul: 1 }, a: { keyMul: 1 } }, { a: { keyMul: 2 }, b: {} }), { added: ["b"], deleted: ["z"], changed: ["a"] });
});

test("lighting check mode reports actual snapshot/delta changes without writing shipped presets", (t) => {
  const dir = fixture(t), before = fs.readFileSync(path.join(ROOT, "js/lighting/presets.js"));
  const snapshot = path.join(dir, "snapshot.json"), edits = path.join(dir, "edits.js");
  fs.writeFileSync(snapshot, JSON.stringify({ "*": { keyMul: 1 } }));
  fs.writeFileSync(edits, 'window.LightEdits = {"monza|night|wet":{"keyMul":1.005}};');
  for (const [tool, input] of [["bake", snapshot], ["merge-proposals", edits]]) {
    const result = cli(`.claude/skills/lighting-tuner/scripts/${tool}.mjs`, [input, "--check", "--json", ...(tool === "bake" ? ["--force"] : [])]);
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.mode, "check");
    if (tool === "merge-proposals") {
      assert.deepEqual(report.changes, { added: [], deleted: [], changed: ["monza|night|wet"] });
    } else {
      // bake is a FULL replace: the one-profile snapshot changes "*" and deletes the rest
      assert.deepEqual([report.changes.added, report.changes.changed], [[], ["*"]]);
      assert.ok(report.changes.deleted.includes("monza|night|wet"), "bake reports shipped profiles it would delete");
      assert.equal(report.profiles, 1);
    }
  }
  assert.deepEqual(fs.readFileSync(path.join(ROOT, "js/lighting/presets.js")), before);
  fs.writeFileSync(edits, 'window.LightEdits = {"monza|night|wet":{"typo":1}};');
  const bad = cli(".claude/skills/lighting-tuner/scripts/merge-proposals.mjs", [edits, "--check"]);
  assert.equal(bad.status, 1);
  assert.ok(bad.stderr.includes(path.relative(ROOT, edits)), "diagnostic retains the input path");
  for (const input of [
    'window.LightEdits = {"monza|night|wet":{"wetness":0.5}};',
    JSON.stringify({ track: "monza", combos: { "night|wet": { wetness: 0.5 } } }),
  ]) {
    fs.writeFileSync(edits, input);
    const wet = cli(".claude/skills/lighting-tuner/scripts/merge-proposals.mjs", [edits, "--check"]);
    assert.equal(wet.status, 1, "physics wetness cannot be baked through either proposal shape");
    assert.match(wet.stderr, /wetness must not be baked/);
  }
  assert.deepEqual(fs.readFileSync(path.join(ROOT, "js/lighting/presets.js")), before);
});

// ── merge-proposals splices rows; bake refuses a shrink (skill audit 2026-12-14) ──
// Both run on a COPY of the real js/lighting/presets.js (--presets=), so the shipped file is never written.
const vm = (await import("node:vm")).default;
const PRESETS = path.join(ROOT, "js/lighting/presets.js");
const evalFile = (file, expr) => {
  const ctx = vm.createContext({ window: {} });
  return vm.runInContext(fs.readFileSync(file, "utf8") + ";\n" + expr, ctx, { filename: path.resolve(file) });
};
const comments = (file) => fs.readFileSync(file, "utf8").split("\n").filter((l) => l.trimStart().startsWith("//")).length;
const MERGE = ".claude/skills/lighting-tuner/scripts/merge-proposals.mjs", BAKE = ".claude/skills/lighting-tuner/scripts/bake.mjs";

// A track row's pinned knob and a different value another row ships for it (so it is on the slider grid), which
// is not what the layers below resolve to (else the merge unpins instead of changing it).
function pinnedKnob(shipped) {
  const defs = new Map(evalFile(path.join(ROOT, "js/lighting/knobs.js"), "LightKnobs.TUNE_DEFS").map((d) => [d.id, d]));
  for (const [key, row] of Object.entries(shipped)) {
    const [track, tod, wx] = key.split("|");
    if (track === "*" || !wx) continue;
    for (const [id, v] of Object.entries(row)) {
      if (id === "wetness" || !defs.has(id)) continue;
      const below = shipped[`*|${tod}|${wx}`]?.[id] ?? shipped["*"]?.[id] ?? defs.get(id).def;
      for (const other of Object.values(shipped))
        if (id in other && other[id] !== v && other[id] !== below) return { key, id, v: other[id] };
    }
  }
  throw new Error("no pinned track knob with an alternative shipped value");
}

test("merge-proposals splices only the touched rows: comments and every other line stay", (t) => {
  const dir = fixture(t), copy = path.join(dir, "presets.js"), edits = path.join(dir, "edits.js");
  fs.copyFileSync(PRESETS, copy);
  const shipped = evalFile(PRESETS, "window.LightPresets");
  const { key, id, v } = pinnedKnob(shipped);
  const fresh = "custom-0123abcd|" + key.split("|").slice(1).join("|");   // same layers below, so v is not redundant
  fs.writeFileSync(edits, "window.LightEdits = " + JSON.stringify({ [key]: { [id]: v }, [fresh]: { [id]: v } }) + ";\n");
  const check = cli(MERGE, [edits, "--check", `--presets=${copy}`]);
  assert.equal(check.status, 0, check.stderr);
  // One value line rewritten, one three-line row inserted.
  assert.deepEqual(JSON.parse(check.stdout).diff, { added: 4, removed: 1 });
  assert.deepEqual(fs.readFileSync(copy), fs.readFileSync(PRESETS), "--check writes nothing");
  const write = cli(MERGE, [edits, "--json", `--presets=${copy}`]);
  assert.equal(write.status, 0, write.stderr);
  assert.deepEqual(JSON.parse(write.stdout).changes, { added: [fresh], deleted: [], changed: [key] });
  const expected = { ...shipped, [key]: { ...shipped[key], [id]: v }, [fresh]: { [id]: v } };
  assert.deepEqual(JSON.parse(JSON.stringify(evalFile(copy, "window.LightPresets"))), JSON.parse(JSON.stringify(expected)));
  assert.equal(comments(copy), comments(PRESETS));
});

test("a proposal that drops a row deletes only that row's lines", (t) => {
  const dir = fixture(t), copy = path.join(dir, "presets.js"), prop = path.join(dir, "zz.json");
  fs.copyFileSync(PRESETS, copy);
  const shipped = evalFile(PRESETS, "window.LightPresets");
  const key = Object.keys(shipped).find((k) => !k.startsWith("*") && Object.keys(shipped[k]).length);
  const [track, tod, wx] = key.split("|");
  fs.writeFileSync(prop, JSON.stringify({ track, combos: { [`${tod}|${wx}`]: {} } }));
  const lines = fs.readFileSync(PRESETS, "utf8").split("\n").length;
  const r = cli(MERGE, [prop, "--json", `--presets=${copy}`]);
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stdout);
  assert.deepEqual([report.changes.deleted, report.diff.added], [[key], 0]);
  assert.equal(fs.readFileSync(copy, "utf8").split("\n").length, lines - report.diff.removed);
  const expected = { ...shipped };
  delete expected[key];
  assert.deepEqual(JSON.parse(JSON.stringify(evalFile(copy, "window.LightPresets"))), JSON.parse(JSON.stringify(expected)));
  assert.equal(comments(copy), comments(PRESETS));
});

test("bake refuses a snapshot with fewer profiles than shipped unless --force", (t) => {
  const dir = fixture(t), copy = path.join(dir, "presets.js"), snapshot = path.join(dir, "one.json");
  fs.copyFileSync(PRESETS, copy);
  const n = Object.keys(evalFile(PRESETS, "window.LightPresets")).length;
  fs.writeFileSync(snapshot, JSON.stringify({ "*": { keyMul: 1 } }));
  for (const mode of [[], ["--check"]]) {
    const r = cli(BAKE, [snapshot, ...mode, `--presets=${copy}`]);
    assert.equal(r.status, 1);
    assert.equal(r.stderr.split("\n")[0], `REFUSED: this blob has 1 profile(s) vs ${n} in js/lighting/presets.js; a bake would delete ${n - 1}.`);
  }
  assert.deepEqual(fs.readFileSync(copy), fs.readFileSync(PRESETS));
  const forced = cli(BAKE, [snapshot, "--force", `--presets=${copy}`]);
  assert.equal(forced.status, 0, forced.stderr);
  assert.deepEqual(JSON.parse(JSON.stringify(evalFile(copy, "window.LightPresets"))), { "*": { keyMul: 1 } });
});
