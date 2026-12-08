// `gen-test-groups.mjs --add <test> --like <sibling>` (friction 2026-12-08 r2 row 6). A hand edit of tests/groups.json
// failed merge-hygiene's normalizer at commit or widened the `--changed` floor to the whole tree; the flag's diff is
// file entries ADDED where the sibling is, in normal form, so the floor stays narrow and the normalizer is a no-op.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { addLike, addLikeText, listsOf, renderGroupsJson } from "../../tools/gen/gen-test-groups.mjs";
import { renderGroups } from "../../tools/check/merge-hygiene.mjs";
import { groupsMembershipDelta } from "../../tools/ci/tooling-fast-select.mjs";
import { ROOT } from "../helpers/root.mjs";

// Fixture names go through T() so docs-integrity does not read them as dangling file references.
const T = (name) => `tests/unit/${name}.test.mjs`;
const fixture = () => ({
  toolingFast: ["// a note glued to a", T("a"), T("sib")],
  groups: {
    "test:x": { kind: "node", files: [T("sib"), T("z")] },
    "test:y": { kind: "node", files: [T("z")] },
    "test:xy": { kind: "node", union: ["test:x", "test:y"], files: [T("sib"), T("z")] },
  },
});

test("addLike puts the test in every list its sibling is in, never a union's derived list", () => {
  const doc = fixture();
  const { doc: next, lists } = addLike(doc, T("new"), T("sib"));
  assert.deepEqual(lists, ["toolingFast", "test:x"]);
  assert.deepEqual(listsOf(next, T("new")), ["toolingFast", "test:x"]);
  assert.deepEqual(next.groups["test:y"], doc.groups["test:y"]);
  assert.deepEqual(next.groups["test:xy"], doc.groups["test:xy"], "the union is re-derived later, not edited");
  assert.deepEqual(doc, fixture(), "the input is not mutated");
});

test("addLike refuses an unlisted sibling, an already-listed test and the same file twice", () => {
  assert.throws(() => addLike(fixture(), T("new"), T("nope")), /in no tests\/groups\.json list/);
  assert.throws(() => addLike(fixture(), T("z"), T("sib")), /already listed in test:x, test:y/);
  assert.throws(() => addLike(fixture(), T("sib"), T("sib")), /same file/);
});

test("addLikeText re-derives the union and sorts, so the next text is in normal form", async () => {
  const { text } = await addLikeText(JSON.stringify(fixture(), null, 2) + "\n", T("new"), T("sib"));
  const doc = JSON.parse(text);
  assert.deepEqual(doc.groups["test:x"].files, [T("new"), T("sib"), T("z")]);
  assert.deepEqual(doc.groups["test:xy"].files, [T("new"), T("sib"), T("z")]);
  assert.deepEqual(doc.toolingFast, ["// a note glued to a", T("a"), T("new"), T("sib")]);
  assert.equal(renderGroups(doc), text, "merge-hygiene's normalizer is a no-op on the result");
});

test("on the real tests/groups.json the diff is file entries added, in normal form: the floor stays narrow", async () => {
  const before = fs.readFileSync(path.join(ROOT, "tests/groups.json"), "utf8");
  const like = "tests/unit/ratchets.test.mjs";
  const add = T("__gen-test-groups-add-probe__");
  const { text, lists } = await addLikeText(before, add, like);
  assert.deepEqual(lists, listsOf(JSON.parse(before), like));
  const delta = groupsMembershipDelta(before, text);
  assert.equal(delta.benign, true, "tooling-fast-select reads it as an add, not WIDENED");
  assert.deepEqual(delta.files, [add]);
  assert.equal(renderGroups(JSON.parse(text)), text, "merge-hygiene --check passes");
  assert.equal(renderGroupsJson(text), text, "gen-test-groups --check passes");
});
