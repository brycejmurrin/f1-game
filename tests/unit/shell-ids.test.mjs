// shell-ids — the shell<->JS id contract, which nothing checked until now.
//
// `js/game.js` defines `const $ = (id) => document.getElementById(id)` and
// hands it out on the G facade, so most modules reach the DOM through
// `$("some-id")`. `$` returns null for an id that is not there, and the
// overwhelming majority of call sites dereference immediately —
// `$("mb-race").onclick = ...` — so a renamed shell id is a TypeError inside an
// IIFE, not a no-op. Tags are `defer`, so the DOM is always parsed by then:
// this fires on a rename, never on a race.
//
// The project had already found this and guarded ONE call —
// js/game.js: "Optional markup must not turn one missing screen into a
// whole-app boot failure" — while the primary menu buttons beside it went
// unguarded. This finishes it.
//
// It has to be STATIC. tools/lib/game-vm.cjs manufactures an element for any
// id on demand (it must, or game.js could not boot headlessly), so the 248 VM
// tests are blind to this class by construction.
import { test } from "node:test";
import { load as loadRatchets } from "../../tools/check/ratchets.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scan, RUNTIME_IDS } from "../../tools/check/shell-ids.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { ROOT } from "../helpers/root.mjs";


test("every id the source looks up by name exists", () => {
  const { missing } = scan();
  assert.deepEqual(missing, [],
    "a lookup returns null and the call site almost certainly dereferences it — " +
    "restore the id, or add it to RUNTIME_IDS in tools/check/shell-ids.mjs with the reason");
});

test("no shell id is declared twice", () => {
  // getElementById returns the FIRST match. A second element with the same id
  // is unreachable — measured when pm-brakecue was both a set-row and a range.
  const { duplicates } = scan();
  assert.deepEqual(duplicates, [],
    "duplicate ids: " + duplicates.map((d) => `${d.id}×${d.count}`).join(", "));
});

test("a duplicated shell id is caught", () => {
  const tmp = mkTmpDir("apex-shell-dup-");
  try {
    fs.mkdirSync(path.join(tmp, "js"));
    fs.writeFileSync(path.join(tmp, "index.html"),
      '<div id="twice"></div>\n<input id="twice" type="range">\n<div id="once"></div>\n');
    fs.writeFileSync(path.join(tmp, "js", "a.js"), 'document.getElementById("once");\n');
    const { duplicates } = scan(tmp);
    assert.deepEqual(duplicates, [{ id: "twice", count: 2 }]);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test("the check actually resolves the shell, not an empty set", () => {
  // Anti-vacuity: an empty declared/read set would make the test above pass
  // while checking nothing, which is exactly how a guard rots.
  const { counts } = scan();
  assert.ok(counts.read > 300, `expected 300+ ids looked up, got ${counts.read}`);
  assert.ok(counts.declared > 500, `expected 500+ ids declared, got ${counts.declared}`);
});

test("a renamed shell id is caught", () => {
  // The failure this exists for, exercised on a scratch copy of the real tree
  // rather than trusted. Uses the mover's own idiom: prove the guard bites.
  const tmp = mkTmpDir("apex-shell-ids-");
  try {
    fs.mkdirSync(path.join(tmp, "js"));
    fs.writeFileSync(path.join(tmp, "index.html"), '<div id="kept"></div>\n');
    fs.writeFileSync(path.join(tmp, "js", "a.js"), 'const $ = (id) => document.getElementById(id);\n$("kept").onclick = 1;\n$("gone").onclick = 1;\n');
    const { missing } = scan(tmp);
    assert.deepEqual(missing.map((m) => m.id), ["gone"],
      "an id read but never declared must be reported, and one that exists must not");
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test("isolated cockpit document IDs are checked against their own host", () => {
  const tmp = mkTmpDir("apex-cockpit-host-");
  try {
    fs.mkdirSync(path.join(tmp,"js/camera"),{recursive:true});
    fs.writeFileSync(path.join(tmp,"index.html"),'<div id="view"></div>');
    fs.writeFileSync(path.join(tmp,"cockpit-view.html"),'<canvas id="view"></canvas><div id="err"></div>');
    fs.writeFileSync(path.join(tmp,"js/camera/cockpit-preview.js"),'document.getElementById("view");\ndocument.getElementById("err");');
    assert.deepEqual(scan(tmp).missing,[]);
    fs.writeFileSync(path.join(tmp,"cockpit-view.html"),'<canvas id="renamed"></canvas><div id="err"></div>');
    assert.deepEqual(scan(tmp).missing.map((m)=>m.id),["view"],"index.html cannot satisfy a lookup in the iframe");
  } finally { fs.rmSync(tmp,{recursive:true,force:true}); }
});

test("every RUNTIME_IDS entry is still read, and carries a reason", () => {
  // A stale exemption is worse than none: it hides the next real break behind
  // an id nobody looks up any more.
  const { read } = scan();
  const unused = Object.keys(RUNTIME_IDS).filter((id) => !read.has(id));
  assert.deepEqual(unused, [], "RUNTIME_IDS exempts an id no source reads — drop the entry");
  for (const [id, why] of Object.entries(RUNTIME_IDS)) {
    assert.ok(typeof why === "string" && why.length > 12, `${id} needs a real reason, not a placeholder`);
  }
});

test("the ratcheted dynamic-read count matches the tree", () => {
  // Lookups whose id is built from a variable cannot be checked, only counted.
  // Same report-don't-guess contract tools/gen/move-tree.mjs uses for paths
  // assembled from separate segments.
  const data = loadRatchets() // ratchets.json + the per-branch ratchets.d fragments;
  const entry = data.tree.dynamicIdReads;
  assert.ok(entry, "dynamicIdReads must be a tree ratchet in tests/data/ratchets.json");
  const { counts } = scan();
  assert.ok(counts.dynamic <= (entry.ceiling ?? entry),
    `${counts.dynamic} dynamic id reads against a ceiling of ${entry.ceiling ?? entry} — ` +
    "each one is a lookup no static check can verify; convert it to a literal or raise the ceiling deliberately");
});

test("companion return belongs to both standalone shells and does not exempt other readers", () => {
  const tmp = mkTmpDir("apex-companion-hosts-");
  const id = "companion-appearance-return";
  const shells = ["controller.html", "overlay.html"];
  const markup = '<a id="' + id + '">Back to Appearance</a>';
  const readId = 'document.getElementById("' + id + '");';
  try {
    fs.mkdirSync(path.join(tmp, "js/ui"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "js/ui/companion-return.js"), readId);
    fs.writeFileSync(path.join(tmp, "index.html"), markup);
    for (const shell of shells) fs.writeFileSync(path.join(tmp, shell), markup);
    assert.deepEqual(scan(tmp).missing, []);
    for (const shell of shells) {
      fs.writeFileSync(path.join(tmp, shell), "");
      const [missing] = scan(tmp).missing;
      assert.equal(missing.id, id);
      assert.deepEqual(missing.hosts, [shell]);
      fs.writeFileSync(path.join(tmp, shell), markup);
    }
    fs.writeFileSync(path.join(tmp, "index.html"), "");
    fs.writeFileSync(path.join(tmp, "js/ui/title-menu.js"), readId);
    assert.deepEqual(scan(tmp).missing, [{id, site:"js/ui/title-menu.js:1"}]);
  } finally { fs.rmSync(tmp, { recursive:true, force:true }); }
});

test("single-quoted lookups are checked like double-quoted ones (#10918 G210)", () => {
  const tmp = mkTmpDir("apex-shell-ids-quotes-");
  try {
    fs.mkdirSync(path.join(tmp, "js"));
    fs.writeFileSync(path.join(tmp, "index.html"), '<div id="kept"></div>\n');
    fs.writeFileSync(path.join(tmp, "js", "a.js"), [
      "document.getElementById('kept');",
      "document.getElementById('gone-a');",
      "$('gone-b').onclick = 1;",
      "document.querySelector('#gone-c .row');",
      "document.querySelectorAll(\"#kept\");",
    ].join("\n") + "\n");
    const r = scan(tmp);
    assert.deepEqual(r.missing.map((m) => m.id), ["gone-a", "gone-b", "gone-c"],
      "a single-quoted id that is never declared must be reported");
    assert.equal(r.dynamic.length, 0, "a quoted literal is not a dynamic read");
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
