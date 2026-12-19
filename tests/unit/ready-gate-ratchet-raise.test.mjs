// @doc ready-gate flags a ratchets.d raise with no `ratchet-raise` label (#13182 R3): printed and in --json, never a block or a label.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ratchetRaiseFlag, RAISE_LABEL, main } from "../../tools/ci/ready-gate.mjs";
import { RAISE_LABEL as GATE_RAISE_LABEL } from "../../tools/ci/merge-gate.mjs";

const frag = (patch, o = {}) => ({ filename: ["tests/data/ratchets.d", "claude--x-1.json"].join("/"), status: "added", patch, ...o });
const ADDED = '@@ -0,0 +1,5 @@\n+{\n+  "tree": {\n+    "eagerCodeBytes": 64,\n+    "assertPins": 5\n+  }\n+}';

test("R3: a new or grown ratchets.d value is flagged; a lowered or unchanged one, a removal or a label is not", () => {
  assert.equal(RAISE_LABEL, GATE_RAISE_LABEL, "the inlined label matches merge-gate's");
  const v = ratchetRaiseFlag([frag(ADDED)], []);
  assert.equal(v.flagged, true);
  assert.deepEqual(v.raised, ["eagerCodeBytes +64 (claude--x-1.json)", "assertPins +5 (claude--x-1.json)"]);
  assert.match(v.evidence, /never add the label yourself/);
  const grown = ratchetRaiseFlag([frag('@@ -2 +2 @@\n-    "assertPins": 5\n+    "assertPins": 9', { status: "modified" })]);
  assert.deepEqual(grown.raised, ["assertPins +4 (claude--x-1.json)"]);
  assert.equal(ratchetRaiseFlag([frag('@@ -2 +2 @@\n-    "assertPins": 9\n+    "assertPins": 5', { status: "modified" })]).flagged, false, "lowered");
  assert.equal(ratchetRaiseFlag([frag(ADDED, { status: "removed" })]).flagged, false, "removed");
  assert.equal(ratchetRaiseFlag([frag(ADDED)], [{ name: RAISE_LABEL }]).flagged, false, "labelled");
  assert.equal(ratchetRaiseFlag([frag(ADDED, { filename: "tests/data/ratchets.json" })]).flagged, false, "only fragments");
  assert.equal(ratchetRaiseFlag([frag(undefined)]).flagged, true, "no patch counts as raised");
});

test("R3: main prints the flag before the verdict and keeps the exit code; --json carries ratchetRaise", () => {
  const H = "a".repeat(40);
  const pull = { head: { sha: H, ref: "claude/x" }, base: { ref: "deploy" }, state: "open", draft: true, changed_files: 1, labels: [], body: "## Plan\n- [x] a\n- [ ] land: x\n", user: { login: "u" } };
  const request = (p) => (p === "pulls/7" ? { json: pull } : p.startsWith("pulls/7/files") ? { json: [frag(ADDED)] } : { error: `unexpected ${p}` });
  const judge = () => ({ state: "passed", code: 0, sha: H, evidence: "Structural guards success", source: "ci" });
  const lines = [];
  const code = main(["--pr", "7"], { request, judge, receipt: () => {}, log: (...a) => lines.push(a.join(" ")) });
  assert.equal(code, 0, lines.join("\n"));
  const flag = lines.findIndex((l) => l.includes("flag: ratchet-raise"));
  assert.ok(flag >= 0 && flag < lines.length - 1, lines.join("\n"));
  assert.match(lines.at(-1), /^\[ready-gate\] = ready-gate /);
  const js = [];
  main(["--pr", "7", "--json"], { request, judge, receipt: () => {}, log: (l) => js.push(l) });
  assert.equal(JSON.parse(js.at(-1)).ratchetRaise.flagged, true);
});
