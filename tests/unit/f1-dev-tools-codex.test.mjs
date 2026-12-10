/* f1-dev-tools-codex.test.mjs — the Codex account package of F1 Dev Tools is an overlay on the shared base
 * (plugins/f1-dev-tools/variants/codex/), built by tools/agent/build-f1-dev-tools.mjs. This proves the build
 * cannot drift: shared files ship byte-identical, only the allowlisted paths are replaced, the derived
 * .codex-plugin manifest matches the root one, no email ships, every link resolves, and the manual-only skills
 * stay manual only. It also proves parity for the repository's own skills: a `.claude/skills` skill with
 * `disable-model-invocation: true` (Claude Code) carries `agents/openai.yaml` with
 * `policy.allow_implicit_invocation: false` (Codex), and the reverse.
 * The package's own tests run here too (imported below): bridge.test.mjs builds its fixture checkout outside the
 * repository on purpose, to prove the bridge resolves the checkout from its env var and never from its cwd.
 * Run: node --test tests/unit/f1-dev-tools-codex.test.mjs */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { build, check, plan, codexManifest, BASE, OVERLAY, REPLACEABLE, MANUAL_ONLY } from "../../tools/agent/build-f1-dev-tools.mjs";
import "../../plugins/f1-dev-tools/variants/codex/tests/agent-setup.test.mjs";
import "../../plugins/f1-dev-tools/variants/codex/tests/bridge.test.mjs";
import "../../plugins/f1-dev-tools/variants/codex/tests/readiness.test.mjs";

const out = path.join(mkTmpDir("f1-codex-"), "pkg");
const built = build({ out });

test("the Codex package builds with no issue", () => {
  assert.deepEqual(built.issues, []);
  assert.ok(fs.existsSync(path.join(out, ".codex-plugin/plugin.json")));
});

test("shared base files ship byte-identical; the overlay replaces only allowlisted paths", () => {
  for (const { rel, from } of built.files) {
    assert.ok(fs.readFileSync(path.join(out, rel)).equals(fs.readFileSync(path.join(ROOT, from))), rel);
    if (from.startsWith(`${OVERLAY}/`) && fs.existsSync(path.join(ROOT, BASE, rel))) assert.ok(REPLACEABLE.has(rel), `${rel} forks a shared file`);
  }
  for (const rel of ["skills/f1-dev-tools/scripts/browser.js", "skills/f1-dev-tools/references/workflows.md"]) {
    assert.equal(built.files.find((f) => f.rel === rel)?.from, `${BASE}/${rel}`, rel);
  }
});

test("a collision outside the allowlist and a drifted manifest are both caught", () => {
  const fake = mkTmpDir("f1-codex-fake-");
  fs.cpSync(path.join(ROOT, BASE), path.join(fake, BASE), { recursive: true });
  fs.writeFileSync(path.join(fake, OVERLAY, "skills/f1-dev-tools/references/workflows.md"), "# fork\n");
  assert.deepEqual(plan(fake).issues, ["overlay skills/f1-dev-tools/references/workflows.md collides with a shared base file; edit the base instead"]);
  const pkg = path.join(fake, "pkg");
  build({ out: pkg });
  fs.writeFileSync(path.join(pkg, ".codex-plugin/plugin.json"), JSON.stringify({ name: "f1-dev-tools", version: "0.0.0" }));
  fs.writeFileSync(path.join(pkg, "README.md"), "[gone](missing.md)\n");
  const yaml = `skills/${MANUAL_ONLY[0]}/agents/openai.yaml`;
  fs.writeFileSync(path.join(pkg, yaml), "policy:\n  allow_implicit_invocation: true\n");
  assert.deepEqual(check(pkg).sort(), [
    ".codex-plugin/plugin.json drifted from plugin.json",
    "README.md: link missing.md does not resolve",
    `${yaml} must set policy.allow_implicit_invocation: false`,
  ].sort());
});

test("the derived manifest carries the app and interface; no email ships", () => {
  const root = JSON.parse(fs.readFileSync(path.join(out, "plugin.json"), "utf8"));
  const derived = JSON.parse(fs.readFileSync(path.join(out, ".codex-plugin/plugin.json"), "utf8"));
  assert.deepEqual(derived, codexManifest(root));
  assert.equal(derived.apps, "./.app.json");
  assert.equal(derived.skills, "./skills");
  assert.equal(root.author.email, undefined);
  const pkg = mkTmpDir("f1-codex-email-");
  build({ out: pkg });
  fs.writeFileSync(path.join(pkg, "plugin.json"), JSON.stringify({ ...root, author: { ...root.author, email: "someone@example.com" } }));
  assert.deepEqual(check(pkg).filter((i) => i.includes("email")), ["plugin.json carries an email address"]);
});

test("no plugin manifest folder sits above the shared skills", () => {
  for (const d of [BASE, OVERLAY]) {
    for (const m of [".claude-plugin", ".codex-plugin", ".cursor-plugin"]) assert.ok(!fs.existsSync(path.join(ROOT, d, m)), `${d}/${m}`);
  }
});

test("a .claude/skills skill is manual only on Claude Code exactly when it is on Codex", () => {
  const dir = path.join(ROOT, ".claude/skills");
  const mismatched = [];
  for (const s of fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)) {
    const md = path.join(dir, s, "SKILL.md");
    if (!fs.existsSync(md)) continue;
    const head = fs.readFileSync(md, "utf8").split(/^---$/m)[1] || "";
    const claude = /^disable-model-invocation:\s*true\s*$/m.test(head);
    const y = path.join(dir, s, "agents/openai.yaml");
    const codex = fs.existsSync(y) && /^\s+allow_implicit_invocation:\s*false\s*$/m.test(fs.readFileSync(y, "utf8"));
    if (claude !== codex) mismatched.push(`${s}: disable-model-invocation ${claude}, openai.yaml manual ${codex}`);
  }
  assert.deepEqual(mismatched, []);
});
