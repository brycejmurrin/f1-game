// orch-successor.mjs (#13328): the standard successor prompt from the newest Board block.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { blockFields, grantLines, successorPrompt, main } from "../../tools/ci/orch-successor.mjs";

const BLOCK = "Hand-off.\n- grant: Bryce 2026-12-17 19:00Z \"make decisions for me\"\n```orchestrator\nsession: session_01Old\naccount: fullaccess-h\nenv-role: orchestrator\ntriggers: none\nlineage: 2/8\nanchor: session_01Anc (depth 1); backup session_01Bak\nasks: #11148 config-ok\nlaunch: on-ask\nsentinel: session_01Sen\nat: 2026-12-17T19:00:00Z\n```\n";

test("blockFields and grantLines read the newest block and the grants outside fences", () => {
  const kv = blockFields(BLOCK);
  assert.equal(kv.session, "session_01Old");
  assert.equal(kv.launch, "on-ask");
  assert.deepEqual(grantLines(BLOCK), ["grant: Bryce 2026-12-17 19:00Z \"make decisions for me\""]);
});

test("successorPrompt: hand-off, anchor lineage, carried lines, grants, never-list", () => {
  const p = successorPrompt({ kv: blockFields(BLOCK), block: { anchor: "session_01Anc", lineage: { depth: 2, cap: 8 } }, handoffUrl: "https://h", grants: ["g1"] });
  assert.equal(p[1], "HAND-OFF: https://h");
  assert.match(p[2], /^LINEAGE: 2\/8 · ACCOUNT: fullaccess-h · ENV-ROLE: orchestrator · PREDECESSOR: session_01Old$/);
  for (const l of ["  anchor: session_01Anc (depth 1); backup session_01Bak", "  asks: #11148 config-ok", "  launch: on-ask", "  sentinel: session_01Sen", "  g1"]) assert.ok(p.includes(l), l);
  assert.match(p.at(-1), /^NEVER: add or lift hold/);
  assert.match(successorPrompt({ block: { lineage: { depth: 3, cap: 8 } } })[2], /^LINEAGE: 4\/8/);
});

test("main --offline prints one fenced block; no block exits 3; bad arg exits 2", () => {
  const dir = mkTmpDir("orch-successor-");
  const f = path.join(dir, "board.json");
  fs.writeFileSync(f, JSON.stringify([{ user: { login: "brycejmurrin" }, html_url: "https://c/1", body: BLOCK.replace("fullaccess-h", "brycejmurrin") }]));
  const out = [];
  assert.equal(main(["--offline", f], { log: (l) => out.push(l), env: {} }), 0);
  assert.match(out[0], /^```text\n.*\nHAND-OFF: https:\/\/c\/1\n/s);
  fs.writeFileSync(f, "[]");
  assert.equal(main(["--offline", f], { log: () => {}, warn: () => {}, env: {} }), 3);
  assert.equal(main(["--bogus"], { log: () => {}, warn: () => {} }), 2);
});
