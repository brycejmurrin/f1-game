/* f1-dev-tools-codex.test.mjs — the Codex account package of F1 Dev Tools is an overlay on the shared base
 * (plugins/f1-dev-tools/variants/codex/), built by tools/agent/build-f1-dev-tools.mjs. This proves the build
 * cannot drift: shared files ship byte-identical, only the allowlisted paths are replaced, the derived
 * .codex-plugin manifest matches the root one, no email ships, every link resolves, and the manual-only skills
 * stay manual only. --pull takes an edit made in an installed copy (Codex bumps the version per edit) back to
 * its source, three-way against the build stamp. It also proves parity for the repository's own skills: a `.claude/skills` skill with
 * `disable-model-invocation: true` (Claude Code) carries `agents/openai.yaml` with
 * `policy.allow_implicit_invocation: false` (Codex), and the reverse.
 * The package's own tests run here too (imported below): bridge.test.mjs builds its fixture checkout outside the
 * repository on purpose, to prove the bridge resolves the checkout from its env var and never from its cwd.
 * Run: node --test tests/unit/f1-dev-tools-codex.test.mjs */
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "../helpers/root.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import {
  build, check, plan, releaseDrift, pull, hook, resolveInstall, compareVersions, codexManifest, BASE, OVERLAY, REPLACEABLE, MANUAL_ONLY, STAMP,
} from "../../tools/agent/build-f1-dev-tools.mjs";
import "../../plugins/f1-dev-tools/variants/codex/tests/agent-setup.test.mjs";
import "../../plugins/f1-dev-tools/variants/codex/tests/bridge.test.mjs";
import "../../plugins/f1-dev-tools/variants/codex/tests/readiness.test.mjs";

const out = path.join(mkTmpDir("f1-codex-"), "pkg");
const built = build({ out });

test("build refuses an --out it must not delete, before deleting anything", () => {
  const parent = path.dirname(ROOT);
  assert.throws(() => build({ out: parent }), /ancestor/);
  assert.ok(fs.existsSync(parent) && fs.existsSync(path.join(ROOT, "package.json")), "the target still exists");
  assert.throws(() => build({ out: ROOT }), /ancestor/);
  const root = mkTmpDir("f1-codex-guard-");
  assert.throws(() => build({ root, out: root }), /ancestor/);
  assert.ok(fs.existsSync(root));
  assert.throws(() => build({ out: "/var/f1-codex-elsewhere" }), /outside the repository/);
});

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
    const claudeManualOnly = /^disable-model-invocation:\s*true\s*$/m.test(head);
    const y = path.join(dir, s, "agents/openai.yaml");
    const codexManualOnly = fs.existsSync(y) && /^\s+allow_implicit_invocation:\s*false\s*$/m.test(fs.readFileSync(y, "utf8"));
    if (claudeManualOnly !== codexManualOnly) mismatched.push(`${s}: disable-model-invocation ${claudeManualOnly}, openai.yaml manual ${codexManualOnly}`);
  }
  assert.deepEqual(mismatched, []);
});

/** A fake repository holding only the plugin, so --pull can write into it. */
function fakeRepo(tag) {
  const root = mkTmpDir(`f1-codex-${tag}-`);
  fs.cpSync(path.join(ROOT, BASE), path.join(root, BASE), { recursive: true });
  return root;
}
const rd = (...p) => fs.readFileSync(path.join(...p), "utf8");

test("--pull finds the newest version folder Codex wrote, by version not by name", () => {
  const home = mkTmpDir("f1-codex-home-");
  for (const v of ["0.3.9", "0.3.10", "0.2.99"]) fs.mkdirSync(path.join(home, "plugins/cache/f1-local/f1-dev-tools", v), { recursive: true });
  assert.equal(path.basename(resolveInstall(null, { codexHome: home })), "0.3.10");
  assert.equal(path.basename(resolveInstall(path.join(home, "plugins/cache/f1-local/f1-dev-tools"))), "0.3.10");
  assert.equal(resolveInstall(null, { codexHome: mkTmpDir("f1-codex-empty-") }), null);
  assert.deepEqual([compareVersions("0.3.10", "0.3.9") > 0, compareVersions("1.0.0", "1.0.0"), compareVersions("0.3.26", "0.4.0") < 0], [true, 0, true]);
});

test("--pull takes an install's edits back to their sources, with Codex's version bump", () => {
  const root = fakeRepo("pull");
  const [major, minor, patch] = JSON.parse(rd(root, OVERLAY, "plugin.json")).version.split(".");
  const nextVersion = [major, minor, Number(patch) + 1].join(".");
  const ins = path.join(root, "install", nextVersion);
  build({ root, out: ins });
  const steward = "skills/f1-pr-steward/SKILL.md", shared = "skills/f1-dev-tools/references/workflows.md";
  fs.appendFileSync(path.join(ins, steward), "\nEdited in Codex.\n");
  fs.appendFileSync(path.join(ins, shared), "\nShared edit.\n");
  fs.mkdirSync(path.join(ins, "skills/f1-new"), { recursive: true });
  fs.writeFileSync(path.join(ins, "skills/f1-new/SKILL.md"), "---\nname: f1-new\ndescription: New.\n---\n# New\n");
  const cm = JSON.parse(rd(ins, ".codex-plugin/plugin.json"));
  fs.writeFileSync(path.join(ins, ".codex-plugin/plugin.json"), JSON.stringify({ ...cm, version: nextVersion, author: { name: "X", email: "x@example.com" }, keywords: [] }));
  const dry = pull({ root, from: ins, dryRun: true });
  assert.equal(rd(root, OVERLAY, steward).endsWith("Edited in Codex.\n"), false, "a dry run writes nothing");
  const r = pull({ root, from: ins });
  assert.deepEqual(r.writes.map((w) => `${w.kind} ${w.to}`).sort(), dry.writes.map((w) => `${w.kind} ${w.to}`).sort());
  assert.deepEqual(r.writes.map((w) => `${w.kind} ${w.to}`).sort(), [
    `edit ${OVERLAY}/plugin.json`,
    `edit ${OVERLAY}/${steward}`,
    `new ${OVERLAY}/skills/f1-new/SKILL.md`,
    `shared ${BASE}/${shared}`,
  ]);
  assert.deepEqual([r.conflicts, r.issues], [[], []], "the pulled tree builds clean");
  assert.equal(rd(root, OVERLAY, steward), rd(ins, steward));
  assert.equal(rd(root, BASE, shared), rd(ins, shared));
  const manifest = JSON.parse(rd(root, OVERLAY, "plugin.json"));
  assert.deepEqual([manifest.version, manifest.author.email, manifest.keywords], [nextVersion, undefined, undefined]);
  assert.deepEqual(pull({ root, from: ins }).writes, [], "a second pull finds nothing new");
});

test("--pull deletes what the install deleted, and leaves a two-sided change as a conflict", () => {
  const root = fakeRepo("conflict");
  const ins = path.join(root, "install");
  build({ root, out: ins });
  const both = "skills/f1-automations/SKILL.md", gone = "skills/f1-automations/references/gone.md";
  fs.mkdirSync(path.join(root, OVERLAY, path.dirname(gone)), { recursive: true });
  fs.writeFileSync(path.join(root, OVERLAY, gone), "# gone\n");
  build({ root, out: ins });
  fs.rmSync(path.join(ins, gone));
  fs.appendFileSync(path.join(ins, both), "\ninstall side\n");
  fs.appendFileSync(path.join(root, OVERLAY, both), "\nrepo side\n");
  const before = rd(root, OVERLAY, both);
  const r = pull({ root, from: ins });
  assert.deepEqual(r.writes.map((w) => `${w.kind} ${w.to}`), [`delete ${OVERLAY}/${gone}`]);
  assert.deepEqual(r.conflicts, [`${both}: changed in the install and in ${OVERLAY}/${both} since the build`]);
  assert.equal(rd(root, OVERLAY, both), before);
  assert.equal(fs.existsSync(path.join(root, OVERLAY, gone)), false);
});

test("--pull refuses a copy with no build stamp (an older zip build)", () => {
  const root = fakeRepo("stale");
  const ins = path.join(root, "install");
  build({ root, out: ins });
  const stamped = pull({ root, from: ins });
  assert.deepEqual([stamped.writes, stamped.issues], [[], []]);
  fs.rmSync(path.join(ins, STAMP));
  const r = pull({ root, from: ins });
  assert.deepEqual([r.writes.length, r.issues.length, r.issues[0].startsWith(`${ins} has no ${STAMP}`)], [0, 1, true]);
});

test("--pull refuses a stamp source outside the base tree, writing and deleting nothing there (#11503)", () => {
  const root = path.join(mkTmpDir("f1-codex-escape-"), "repo"); // its own parent, so ../ is private to this test
  fs.cpSync(path.join(ROOT, BASE), path.join(root, BASE), { recursive: true });
  const ins = path.join(root, "install");
  build({ root, out: ins });
  const escape = path.join(root, "../escape.txt"), gone = path.join(root, "../gone.txt");
  fs.writeFileSync(escape, "outside\n");
  fs.writeFileSync(gone, "outside too\n");
  const stampFile = path.join(ins, STAMP), stamp = JSON.parse(rd(stampFile));
  const rel = "skills/f1-goals/SKILL.md", digest = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
  stamp.files[rel] = { ...stamp.files[rel], from: "../escape.txt", sha256: digest(escape) };
  stamp.files["skills/ghost.md"] = { from: "../gone.txt", sha256: digest(gone) };
  fs.writeFileSync(stampFile, JSON.stringify(stamp));
  fs.appendFileSync(path.join(ins, rel), "\nEdited in Codex.\n");
  const r = pull({ root, from: ins });
  assert.deepEqual([rd(escape), rd(gone)], ["outside\n", "outside too\n"], "nothing outside the root changed");
  assert.deepEqual(r.writes, []);
  assert.deepEqual(r.issues.sort(), [
    `${rel}: stamp source "../escape.txt" is outside ${BASE}; not taken`,
    `skills/ghost.md: stamp source "../gone.txt" is outside ${BASE}; not taken`,
  ]);
});

test("Codex's PostToolUse hook pulls an edit in the plugin cache at once, and stays silent otherwise", () => {
  const root = fakeRepo("hook"), home = mkTmpDir("f1-codex-hookhome-");
  const ins = path.join(home, "plugins/cache/f1-local/f1-dev-tools/0.3.26");
  build({ root, out: ins });
  const rel = "skills/f1-goals/SKILL.md";
  const patch = { tool_name: "apply_patch", tool_input: { command: `*** Begin Patch\n*** Update File: ${path.join(ins, rel)}\n*** End Patch` } };
  assert.equal(hook({ tool_name: "Bash", tool_input: { command: "ls" } }, { root, codexHome: home }), null, "an unrelated call");
  assert.equal(hook(patch, { root, codexHome: home }), null, "the cache matches its build: nothing to say");
  fs.appendFileSync(path.join(ins, rel), "\nEdited in Codex.\n");
  const out = hook(patch, { root, codexHome: home });
  assert.deepEqual(out.hookSpecificOutput.additionalContext.split("\n").slice(0, 2), [
    `F1 Dev Tools --pull from ${ins} (Codex's installed copy):`, `- edit ${OVERLAY}/${rel}`,
  ]);
  assert.equal(out.hookSpecificOutput.hookEventName, "PostToolUse");
  assert.equal(rd(root, OVERLAY, rel), rd(ins, rel));
  const reinstall = { tool_name: "Bash", tool_input: { command: "codex plugin add f1-dev-tools@f1-local" } };
  assert.equal(hook(reinstall, { root, codexHome: home }), null, "already pulled");
});

test(".codex/hooks.json runs the plugin pull after apply_patch and shell calls", () => {
  const post = JSON.parse(rd(ROOT, ".codex/hooks.json")).hooks.PostToolUse;
  const entry = post.find((m) => m.hooks.some((h) => h.command === 'bash "$(git rev-parse --show-toplevel)/.codex/hooks/plugin-pull.sh"'));
  assert.deepEqual([entry?.matcher, new RegExp(entry.matcher).test("apply_patch"), new RegExp(entry.matcher).test("Bash")], ["^(apply_patch|Bash)$", true, true]);
  assert.equal(Boolean(fs.statSync(path.join(ROOT, ".codex/hooks/plugin-pull.sh")).mode & 0o111), true, "the wrapper is executable");
});

test("Codex project workflows track reviewed upstream skills and resolve from the router", () => {
  const reviewed = {
    "garage-parts-livery": "334364465dafca214485b45488b3bf931896fbaceff3f1eaf426bfd231a91f66",
    "survey-track": "dec90fc2ead715451229ced647724e67f6ea0ae6facc2ce20956d788fbe4db8e",
    "js-debugger": "5f3d35dfa829e88141f5c124c5150343d1a952f5b6de65aa2659e87b7d738e54",
    "run-f1-game": "df678ad6ce9e9d151fdb538697faf228de855373e07a4a44ca6577938e4bb186",
    "code-nav": "e73c01ffc9228a4444caa99fa61c1aa6c82056d05b1438671e4b27e0ae051c96",
    "check-changes": "060408ba4a0a2f7b97cb39b6253cdf8738bf53efe8b372af907a6f6d8d7a2de1",
    "runtime-hunt": "a68bcdd951f9df6bc5ac9f64d628f15415fef0e7451c6bfd7e91bd0d3ade6948",
    "agent-view": "9f144ed8bfdf2cfacf45a43b53a2dc7fb55871447a7b08a299c3fb1bd7fb2e35",
    "survey-ui-matrix": "c97eabf3af887098309f847250b26d880c485ecb2757adea87960d01589492b4",
    "renderer-debug": "a99fa39e3e67c329913004291b4c99f0f4732589335054c00cb7d44ffc588ee8",
    "tune-physics": "c572d967c4c52ec3084d0ca5e4a9216ca4a5ae924d3594c0d5f44f188d4ee54f",
    "ai-racecraft": "06231d2e5fce801072486c502f9574d7fa4079a406cd4f7d76b9eb42099d41e8",
    "race-incidents-control": "f3064466d828bcd38b0047c09b3a4260c73ed8d84531dcee52c272d986f17207",
    "multiplayer-debug": "91f56f70ca444cd241d5d6fb462cbd78f89336a5ba97d1128a8db990c99a54b8",
    "race-weekend": "c0781c76b3beee78c6541688070b3f70ea5babb32715491dae28d3ee3be4c418",
    "new-track": "129a0b7b92ddd5c1a3bf10d4eab4cc87df05c5b4bd5fdc9e9739eac7383ef7e0",
    "scenery-dress": "2b765ed2bbfcba383d798cdf18a8094c452519d2baac4792b8aa2c133ebd9942",
    "lighting-tuner": "38ed9e2ef7e22c50b68e08387847ba02525bff4b06ffd8f63d9ef466c873f0d1",
    "career-mode": "0f3aeba198482e0d89c98e270e2ee8a1962eb03f708305534306df4474318343",
    "input-controls": "e4dae8fe1e7a91dac39011823f1f42e36899a977fa7055a7019c734970618e96",
    "audio-debug": "696236f1e49277de3595cd95a7058084a4a499978a7157d0fc80bd9cc423f676",
    "asset-pack": "a263d16424ba022b7e7a3a7e84c845b5a1ee698470ddbcf2c94fc26e48eded6d",
    "data-hub": "f2ad4626227e09a63a49dfce08a4e996318e81b37328bab1d77d9a4777a78a68",
    "ui-menu-a11y": "9f47c5d5e86c644b322ba3402d02001b06892392f1ca5ce9e2bf385b64a9e609",
    "pwa-cache-service-worker": "9ae0c046b7f9d3fffa9e19c913d1db8f1a2f811ea0b5f60d07be1e66a42f95e3"
  };
  const router = fs.readFileSync(path.join(out, "skills/f1-dev-tools/SKILL.md"), "utf8");
  // Follow the router's actual reference links so an orphaned table cannot pass.
  const index = [...router.matchAll(/\]\((references\/[\w-]+\.md)\)/g)]
    .map(([, ref]) => rd(out, "skills/f1-dev-tools", ref)).join("\n");
  const routes = new Map();
  const tools = new Set();
  for (const row of index.split("\n").filter(line => line.startsWith("| "))) {
    const link = row.match(/\]\((\.\.\/\.\.\/f1-[\w-]+\/SKILL\.md)\)/);
    if (link) {
      const file = path.resolve(out, "skills/f1-dev-tools/references", link[1]);
      const body = fs.readFileSync(file, "utf8");
      const name = body.match(/^name: (.+)$/m)?.[1];
      routes.set(name, { file, source: body.match(/`(\.claude\/skills\/[\w-]+\/SKILL\.md)`/)?.[1] });
    }
    for (const [, tool] of row.matchAll(/`(apex_\w+|f1-animation-cameras)`/g)) tools.add(tool);
  }
  const drift = [];
  for (const [key, digest] of Object.entries(reviewed)) {
    const source = `.claude/skills/${key}/SKILL.md`;
    const actual = crypto.createHash("sha256").update(fs.readFileSync(path.join(ROOT, source))).digest("hex");
    if (digest !== actual) drift.push({ source, actual });
    const name = key === "run-f1-game" ? "f1-run-game" : `f1-${key}`;
    const file = path.join(out, "skills", name, "SKILL.md");
    assert.deepEqual(routes.get(name), { file, source });
    const skill = fs.readFileSync(file, "utf8");
    for (const [, file] of skill.matchAll(/node (tools\/[\w./-]+\.[cm]js)/g)) {
      assert.ok(fs.existsSync(path.join(ROOT, file)), file);
    }
  }
  assert.deepEqual(drift, [], "Review changed project skills against their Codex workflows before refreshing digests");
  const expected = ["apex_verify", "apex_sim_trace", "apex_ui_mission_plan", "apex_ui_fit",
    "apex_graph_parity", "apex_frame_report", "f1-animation-cameras"];
  assert.deepEqual(expected.filter(tool => !tools.has(tool)), [], "Missing workflow routes");
});

test("release comparison accepts host defaults but reports edits, losses and additions", () => {
  const installed = path.join(mkTmpDir("f1-saved-"), "package");
  fs.cpSync(out, installed, { recursive: true });
  const derived = path.join(installed, ".codex-plugin/plugin.json");
  const manifest = JSON.parse(fs.readFileSync(derived, "utf8"));
  fs.writeFileSync(derived, JSON.stringify({ ...manifest, keywords: [] }));
  assert.deepEqual(releaseDrift(out, installed), []);
  const hosted = { ...manifest, keywords: [], interface: { ...manifest.interface, defaultPrompt: manifest.interface.defaultPrompt[0] } };
  fs.writeFileSync(derived, JSON.stringify(hosted));
  assert.deepEqual(releaseDrift(out, installed), []);
  hosted.interface.defaultPrompt += " changed";
  fs.writeFileSync(derived, JSON.stringify(hosted));
  assert.deepEqual(releaseDrift(out, installed), ["changed .codex-plugin/plugin.json"]);
  fs.writeFileSync(derived, JSON.stringify({ ...manifest, keywords: ["changed"] }));
  fs.unlinkSync(path.join(installed, ".app.json"));
  fs.appendFileSync(path.join(installed, "skills/f1-data-hub/SKILL.md"), "extra");
  fs.writeFileSync(path.join(installed, "untracked"), "");
  assert.deepEqual(releaseDrift(out, installed).sort(), [
    "changed .codex-plugin/plugin.json", "changed skills/f1-data-hub/SKILL.md",
    "missing .app.json", "unexpected untracked",
  ]);
});

test("Codex prompt arrays round-trip without changing the portable format", () => {
  const root = fakeRepo("prompts");
  const ins = path.join(root, "installed");
  build({ root, out: ins });
  const file = path.join(ins, ".codex-plugin/plugin.json");
  const codex = JSON.parse(rd(file));
  const original = JSON.parse(rd(ins, "plugin.json")).extensions["com.openai"].interface.defaultPrompt;
  assert.equal(typeof original, "string");
  assert.deepEqual(codex.interface.defaultPrompt, [original]);
  assert.deepEqual(pull({ root, from: ins }).writes, []);
  const edit = defaultPrompt => {
    codex.interface.defaultPrompt = defaultPrompt;
    fs.writeFileSync(file, JSON.stringify(codex));
    return pull({ root, from: ins });
  };
  assert.deepEqual(edit(original).writes, []);
  const multi = edit(["One", "Two"]);
  assert.equal(multi.conflicts.length, 1);
  assert.deepEqual(multi.writes, []);
  assert.equal(edit(["Investigate tyre wear"]).writes.length, 1);
  const source = JSON.parse(rd(root, OVERLAY, "plugin.json"));
  assert.equal(source.extensions["com.openai"].interface.defaultPrompt, "Investigate tyre wear");
  assert.deepEqual(pull({ root, from: ins }).writes, []);
});

test("conflicting installed manifest edits leave the source intact", () => {
  const root = fakeRepo("disagreement");
  const ins = path.join(root, "installed");
  build({ root, out: ins });
  const before = rd(root, OVERLAY, "plugin.json");
  for (const rel of ["plugin.json", ".codex-plugin/plugin.json"]) {
    const manifest = JSON.parse(rd(ins, rel));
    manifest.description = rel;
    fs.writeFileSync(path.join(ins, rel), JSON.stringify(manifest));
  }
  const result = pull({ root, from: ins });
  assert.equal(result.conflicts.length, 1);
  assert.deepEqual(result.writes, []);
  assert.equal(rd(root, OVERLAY, "plugin.json"), before);
});

test("the shipped local play example uses real driver flags and reaches the grid through menus", async () => {
  const { parseFlags, expandRecipe, COMMANDS } = await import("../../.claude/skills/run-f1-game/driver-lib.mjs");
  const skill = rd(out, "skills/f1-run-game/SKILL.md");
  const [, driver, flags, script] = skill.match(/node (\.claude\/skills\/run-f1-game\/driver\.mjs) (.+) <<'EOF_RUN'\n([\s\S]*?)\nEOF_RUN/);
  const options = parseFlags(flags.split(" "));
  assert.equal(options.json, true);
  assert.equal(options.keepGoing, false);
  const commands = script.split("\n").flatMap(line => {
    if (!line.startsWith("run ")) return [line];
    const [, recipe, ...args] = line.split(" ");
    return expandRecipe(rd(ROOT, path.dirname(driver), "recipes", recipe + ".txt"), args);
  });
  const verbs = commands.map(line => line.split(" ")[0]);
  assert.deepEqual(verbs.filter(verb => !COMMANDS.includes(verb)), []);
  assert.equal(verbs[0], "open");
  assert.deepEqual(verbs.slice(-4), ["settle", "ss", "errors", "quit"]);
  assert.equal(verbs.filter(v => v === "race").length, 0, "direct grid entry skips menu coverage");
  const milestones = commands.filter((line, i) =>
    line === "press MONZA" || line === "press TO THE GRID" || verbs[i] === "until" || verbs[i] === "sim");
  assert.deepEqual(milestones.map(line => line.startsWith("press ") ? line : line.split(" ")[0]),
    ["press MONZA", "press TO THE GRID", "until", "sim"]);
});

test("the shipped telemetry example explicitly selects the VM", () => {
  const skill = rd(out, "skills/f1-agent-view/SKILL.md");
  const request = JSON.parse(skill.split("```json\n")[1].split("```")[0]);
  assert.equal(request.vm, true);
  assert.equal(request.command, "world");
});

test("blind routing cases cover every shipped skill, explicit-only invocations and unrelated tasks", () => {
  const cases = JSON.parse(rd(ROOT, "tests/fixtures/f1-dev-tools/routes.json"));
  const shipped = fs.readdirSync(path.join(out, "skills")).sort();
  const positive = cases.filter(c => c.expected !== null);
  assert.deepEqual([...new Set(positive.map(c => c.expected))].sort(), shipped);
  assert.ok(cases.length > positive.length);
  assert.equal(new Set(cases.map(c => c.query.trim())).size, cases.length);
  for (const { query, expected } of positive) {
    if (MANUAL_ONLY.includes(expected)) assert.equal(query.split(" ")[0], "$" + expected);
  }
});

test("host adapters export only game workflows and preserve local links", async () => {
  const { stage, hosts } = await import(pathToFileURL(path.join(out, "scripts/host-skills.mjs")).href);
  const parent = mkTmpDir("host-skills-");
  const excluded = new Set(["f1-agent-coordination", "f1-automations", "f1-goals", "f1-orchestrator", "f1-pr-review", "f1-pr-steward"]);
  const game = fs.readdirSync(path.join(out, "skills")).filter(x => !excluded.has(x)).sort();
  assert.equal(game.length, 26);
  assert.deepEqual(hosts, ["claude", "copilot", "gemini", "opencode"]);
  assert.throws(() => stage("unsupported", path.join(parent, "bad")));
  for (const host of hosts) {
    const target = path.join(parent, host);
    const result = stage(host, target);
    assert.throws(() => stage(host, target), { code: "EEXIST" });
    assert.deepEqual(fs.readdirSync(result.directory).sort(), game);
    const meta = host === "claude" ? ".claude-plugin/plugin.json" : "plugin.json";
    const root = fs.readdirSync(target).sort();
    if (host === "claude" || host === "copilot") {
      assert.deepEqual(root, [meta.split("/")[0], "skills"]);
      assert.equal(JSON.parse(rd(target, meta)).version, JSON.parse(rd(out, "plugin.json")).version);
    } else assert.deepEqual(root, ["skills"]);
    for (const name of game) assert.ok(fs.statSync(path.join(result.directory, name, "SKILL.md")).isFile());
    for (const rel of fs.readdirSync(result.directory, { recursive: true }).filter(n => n.endsWith(".md"))) {
      const file = path.join(result.directory, rel);
      for (const [, link] of rd(file).matchAll(/\]\(([^)\s]+)\)/g)) {
        if (/^[a-z]+:|^#/i.test(link)) continue;
        const dest = path.resolve(path.dirname(file), link.split("#")[0]);
        const resolved = fs.realpathSync(dest);
        const parts = path.relative(fs.realpathSync(result.directory), resolved).split(path.sep);
        assert.notEqual(parts[0], "..", rel + " -> " + link);
      }
    }
  }
});

test("built helper scores every comparison case including reordered metadata", async () => {
  const { evaluate } = await import(pathToFileURL(path.join(out, "tests", "behavior.mjs")).href);
  const report = evaluate(path.join(out, "skills"), mkTmpDir("comparison-score-"));
  assert.equal(report.total, 6);
  assert.deepEqual(report.results.filter(row => !row.passed), []);
  assert.equal(report.score, report.total);
});

test("release gate rejects partial coverage, manual exposure, hidden descriptions and stale scores", async () => {
  const { assess } = await import(pathToFileURL(path.join(out, "tests", "release.mjs")).href);
  const automatic = fs.readdirSync(path.join(out, "skills")).filter(n => !MANUAL_ONLY.includes(n));
  const results = Object.entries({ movement: 0, reordered: 0, track: 2, renderer: 2, stalled: 1, invalid: 1 })
    .map(([name, exit]) => ({ name, exit, expected: exit, passed: true }));
  const rows = ["codex", "claude", "copilot", "gemini", "opencode"].map((host, index) => ({
    host, passed: true, discovered: index ? 26 : 32, missing: [], extra: [], duplicates: [],
    prompt: index ? null : { visible: [...automatic], described: [...automatic] },
    behavior: { results: structuredClone(results), score: 6, total: 6 },
  }));
  assert.deepEqual(assess(rows).failures, []);
  for (const corrupt of [
    data => data.pop(),
    data => { data[4].host = data[3].host; },
    data => data[0].prompt.visible.push("f1-orchestrator"),
    data => data[0].prompt.described.pop(),
    data => data[1].duplicates.push("f1-code-nav"),
    data => { data[2].behavior.results[0].exit = 1; },
    data => { data[3].behavior.results[2].name = "movement"; },
    data => { data[4].behavior.results[0].passed = false; },
  ]) {
    const altered = structuredClone(rows);
    corrupt(altered);
    assert.equal(assess(altered).passed, false);
  }
  const copy = path.join(mkTmpDir("budget-"), "package");
  fs.cpSync(out, copy, { recursive: true });
  const ref = path.join(copy, "skills", "f1-dev-tools", "references", "extra.md");
  fs.writeFileSync(ref, "x".repeat(assess(rows, copy).referenceLimit + 1));
  assert.deepEqual(assess(rows, copy).failures, ["reference budget"]);
  fs.unlinkSync(ref);
  fs.appendFileSync(path.join(copy, "skills", "f1-code-nav", "SKILL.md"), "x".repeat(assess(rows, copy).limit + 1));
  assert.deepEqual(assess(rows, copy).failures, ["skill budget"]);
});

test("bus review preserves notices, reports, uncertain headers and exact thread routing across pages", async () => {
  const { checkBus } = await import(pathToFileURL(path.join(out, "scripts", "bus-check.mjs")).href);
  const url = "https://github.com/brycejmurrin/f1-game/issues/8679";
  const issue = { html_url: url, state: "open", comments: 106, updated_at: "2026-12-14T20:22:32Z" };
  const message = (to, kind, body) => ["```bus", "FROM: claude (orchestrator)", "TO:   " + to,
    "KIND: " + kind, "RE: survey", "```", body].join("\r\n");
  const rows = Array.from({ length: issue.comments }, (_, i) => ({
    id: 1001 + i, html_url: url + "#issuecomment-" + (1001 + i), body: message("claude", "ACK", "ok"),
  }));
  rows[99].body = message("all", "NOTICE", "private text\n".repeat(600));
  rows[100].body = message("codex", "REPORT", "ACK-ID: 1100\nmessage");
  rows[101].body = message("codex:one", "ASK", "quoted\nACK-ID: 1100");
  rows[102].body = message("codex:two", "HANDOFF", "other thread");
  rows[103].body = "unknown message";
  rows[104].body = message("all", "NOTICE", message("grok", "ACK", "nested"));
  const read = route => {
    const n = Number(new URL(route, "https://api.github.com").searchParams.get("page"));
    return n ? rows.slice((n - 1) * 100, n * 100) : issue;
  };
  const options = { after: 1099, thread: "codex:one", read };
  const result = checkBus(options);
  assert.deepEqual(result.review.map(x => [x.id, x.kind, x.claimsAckOf]), [
    [1100, "NOTICE", undefined], [1101, "REPORT", 1100], [1102, "ASK", undefined],
    [1104, "UNPARSED", undefined], [1105, "UNPARSED", undefined],
  ]);
  assert.deepEqual(Object.keys(result.review[0]).sort(), ["id", "kind", "to", "url"]);
  assert.equal(result.latestObserved, 1106);
  assert.equal(checkBus({ read, after: 1106 }).newer, 0);
  assert.equal(checkBus({ read, after: 1102 }).review[0].id, 1103);
  assert.throws(() => checkBus({ ...options, after: 900 }));
  assert.throws(() => checkBus({ ...options, thread: "grok:DAD" }));
  let calls = 0;
  assert.throws(() => checkBus({ ...options, read(route) {
    const value = read(route);
    return value === issue && ++calls > 1 ? { ...issue, updated_at: "changed" } : value;
  } }));
  const named = { ...options, thread: "codex:Review Agent" };
  const namedReview = checkBus(named).review;
  for (const to of ["grok:Apex PR Sentinel", "codex:Other Agent", "grok:" + "x".repeat(200)]) {
    rows[102].body = message(to, "ACK", "ACK-ID: 1100");
    assert.deepEqual(checkBus(named).review, namedReview);
  }
  rows[102].body = message(named.thread, "ACK", "ACK-ID: 1100");
  assert.equal(checkBus(named).review[2].claimsAckOf, 1100);
  for (const suffix of ["Apex  PR", "Apex\tPR", "x".repeat(201), Array(12).fill("x").join(" ")]) {
    rows[102].body = message("grok:" + suffix, "ACK", "ok");
    assert.equal(checkBus(named).review[2].kind, "UNPARSED");
    assert.throws(() => checkBus({ ...named, thread: "codex:" + suffix }));
  }
  rows[100].id = rows[99].id;
  assert.throws(() => checkBus(options));
  rows.pop();
  assert.throws(() => checkBus(options));
});

test("bus receipts accept grouped IDs without silently settling ambiguous claims", async () => {
  const { checkBus } = await import(pathToFileURL(path.join(out, "scripts", "bus-check.mjs")).href);
  const url = "https://github.com/brycejmurrin/f1-game/issues/8679";
  function readClaim(header, body = "Reviewed") {
    const lines = ["```bus", "FROM: claude (orchestrator)", "TO: all", "KIND: ACK", "RE: reports",
      ...header, "```", body];
    const comment = { id: 500, html_url: url + "#issuecomment-500", body: lines.join("\r\n") };
    const issue = { html_url: url, comments: 1, state: "open", updated_at: "today" };
    return checkBus({ after: 0, read: route => route.endsWith("8679") ? issue : [comment] }).review[0];
  }
  assert.deepEqual(readClaim(["ACK-ID: 123, 234, 345"]).claimsAckIds, [123, 234, 345]);
  assert.deepEqual(readClaim([], "ACK-ID: 123,234").claimsAckIds, [123, 234]);
  assert.equal(readClaim(["ACK-ID: 234"]).claimsAckOf, 234);
  assert.equal(readClaim([], "Quoted\nACK-ID: 234").claimsAckOf, undefined);
  for (const value of ["0", "500", "501", "123,123", "1e2", "123,", "123, 0x10", "9007199254740992"])
    assert.equal(readClaim(["ACK-ID: " + value]).kind, "UNPARSED");
  assert.equal(readClaim(["ACK-ID: 123"], "ACK-ID: 234").kind, "UNPARSED");
});
