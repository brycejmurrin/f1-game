// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
// Progressive skill disclosure — fat SKILL.md bodies burn tokens when attached.
// mcp-probe is the template: thin index + references/ for traps and recipes.
//
// Caps and frontmatter rules come from the official Agent Skills docs
// (https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices,
// queried 2026-08-17 via Context7): SKILL.md body under 500 lines; name is
// lowercase/hyphens and matches the folder; description is third-person and
// states BOTH what the skill does AND when to use it. Cursor subagent docs
// require name + description + model (inherit | a model id).
import test from "node:test";
import { parseDocument } from "yaml";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { splitFrontmatter } from "../../tools/lib/frontmatter.mjs";
import { ROOT } from "../helpers/root.mjs";

const SKILLS = path.join(ROOT, ".claude/skills");
const AGENTS = path.join(ROOT, ".claude/agents");
const MCP = path.join(SKILLS, "mcp-probe");

const frontmatter = (text) => {
  const split = splitFrontmatter(text);
  assert.ok(split.matched, "missing YAML frontmatter");
  const doc = parseDocument(split.fm);
  assert.deepEqual(doc.errors.map(e => e.message), [], "frontmatter must be valid YAML");
  const out = doc.toJS();
  assert.ok(out && typeof out === "object" && !Array.isArray(out), "frontmatter must be a mapping");
  return out;
};

test("real YAML validation rejects colon-space descriptions and duplicate metadata", () => {
  assert.throws(() => frontmatter("---\nname: demo\ndescription: Use when overrides: this example\n---"), /valid YAML/);
  assert.throws(() => frontmatter("---\nname: demo\nname: other\ndescription: Use when needed\n---"), /valid YAML/);
  assert.equal(frontmatter('---\nname: demo\ndescription: "Use when overrides: this example"\n---').description, "Use when overrides: this example");
});

test("mcp-probe SKILL.md stays a thin index (not the war-story dump)", () => {
  const skill = fs.readFileSync(path.join(MCP, "SKILL.md"), "utf8");
  const lines = skill.split("\n").length;
  assert.ok(lines <= 120,
    `mcp-probe/SKILL.md is ${lines} lines — move traps/recipes to references/ (cap 120)`);
  for (const ref of ["references/traps.md", "references/recipes.md"]) assert.ok(skill.includes(ref), `SKILL.md no longer points at ${ref}`);
});

test("mcp-probe references keep the measured traps and recipes", () => {
  // Index stays thin; war stories live in chrome / camera / scene slices. One
  // table, one assertion site: the phrases each reference must still carry.
  const keeps = {
    "references/traps.md": [/never render in the MCP browser while Playwright/, /snapCam/, /traps-chrome\.md/, /traps-camera\.md/, /traps-scene\.md/],
    "references/traps-chrome.md": [/never render in the MCP browser while Playwright/],
    "references/traps-camera.md": [/snapCam/],
    "references/recipes.md": [/deploy-research/, /Probing a specific renderer|secure context|navigator\.gpu/i],
  };
  for (const [file, res] of Object.entries(keeps)) {
    const text = fs.readFileSync(path.join(MCP, file), "utf8");
    for (const re of res) assert.match(text, re, `${file} lost ${re}`);
  }
  const scene = fs.readFileSync(path.join(MCP, "references/traps-scene.md"), "utf8");
  assert.ok(scene.split("\n").length > 40, "traps-scene.md lost its measured content");
});

test("every skill: name matches folder, description has a trigger, body ≤ 500 lines", () => {
  // Official Agent Skills cap is 500 lines (progressive disclosure). The
  // project template is thinner (mcp-probe ≤ 120); this test holds the
  // published ceiling so a skill cannot silently become a token dump.
  const dirs = fs.readdirSync(SKILLS, { withFileTypes: true }).filter((d) => d.isDirectory());
  const fat = [];
  for (const d of dirs) {
    const file = path.join(SKILLS, d.name, "SKILL.md");
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, "utf8");
    const fm = frontmatter(text);
    assert.equal(fm.name, d.name, `${d.name}: frontmatter name must match the folder`);
    assert.ok(fm.description, `${d.name}: description is required`);
    assert.ok(fm.description.length <= 1024, `${d.name}: description over 1024 chars`);
    assert.match(fm.description, /Use (when|it when|proactively)/,
      `${d.name}: description must say when to load the skill (official: what + when)`);
    const lines = text.split("\n").length;
    if (lines > 500) fat.push(`${d.name} (${lines})`);
  }
  assert.deepEqual(fat, [], "SKILL.md over the official 500-line cap — split into references/");
});

test("previously-fat skills stay split (index + references/)", () => {
  // Measured 2026-08-17 then split. A revert that pastes the catalog back
  // into SKILL.md would pass the 500-line ceiling and still burn tokens.
  const splits = [
    ["survey-ui-matrix", "references/probes.md"],
    ["survey-ui-matrix", "references/setup.md"],
    ["agent-view", "references/surface.md"],
    ["playwright-probe", "references/recipes.md"],
    ["multiplayer-debug", "references/workflow.md"],
    ["career-mode", "references/workflow.md"],
    ["race-incidents-control", "references/workflow.md"],
    ["new-track", "references/workflow.md"],
    ["new-track", "references/schema.md"],
    ["renderer-debug", "references/glx-failures.md"],
    ["renderer-debug", "references/wgx-defects.md"],
    ["garage-parts-livery", "references/workflow.md"],
    ["lighting-tuner", "references/symptoms.md"],
    ["tune-physics", "references/harness.md"],
    ["audio-debug", "references/diagnose.md"],
    ["survey-track", "references/loop.md"],
    ["pwa-cache-service-worker", "references/workflow.md"],
    ["asset-pack", "references/workflow.md"],
    ["ui-menu-a11y", "references/workflow.md"],
    ["check-changes", "references/guards.md"],
    // 2026-09 folds — the absorbed skill's body lives in the target's references/.
    ["check-changes", "references/triage.md"],
    ["check-changes", "references/bump.md"],
    ["check-changes", "references/deploy.md"],
    ["playwright-probe", "references/motion-capture.md"],
    ["playwright-probe", "references/perf-profile.md"],
    ["lighting-tuner", "references/bake.md"],
    ["scenery-dress", "references/instancing.md"],
    ["agent-view", "references/state.md"],
    ["scenery-dress", "references/rules.md"],
    ["css-play", "references/loop.md"],
    ["slim-bloat", "references/do-not.md"],
    ["slim-bloat", "references/carves.md"],
    // 2026-09-03 folds (Phase 5). The absorbed skill body AND its own
    // references/ land in the hub, prefixed with the old skill name so the
    // provenance survives the move. (No apostrophe in this comment: the
    // assertPinsAll walker pairs quotes inside an array literal, and an odd
    // one made it count regex literals up to the end of the file.)
    ["playwright-probe", "references/car-studio.md"],
    ["playwright-probe", "references/car-viewer-presets.md"],
    ["playwright-probe", "references/cameras.md"],
    ["playwright-probe", "references/debug-cameras-framing.md"],
    // 2026-10-18: game-feel split back out of tune-physics; 2026-12-12 folded into f1-animation-cameras (the owner
    // four-fold approval), its references prefixed with the old name.
    ["f1-animation-cameras", "references/game-feel-workflow.md"],
    ["f1-animation-cameras", "references/game-feel-recipes.md"],
    ["css-play", "references/restructure.md"],
    ["css-play", "references/restructure-screens-css-rules.md"],
    ["agent-view", "references/track-geometry.md"],
    ["agent-view", "references/debug-tracks-sweeps.md"],
    // 2026-10-14 folds (skills renewal B1/B2a/B2b/B5).
    ["f1-animation-cameras", "references/replay.md"],
    ["survey-track", "references/campaign.md"],
  ];
  for (const [name, ref] of splits) {
    const skill = fs.readFileSync(path.join(SKILLS, name, "SKILL.md"), "utf8");
    assert.ok(skill.split("\n").length <= 180, `${name} SKILL.md grew back past 180`);
    assert.match(skill, new RegExp(ref.replace(".", "\\.")));
    assert.ok(fs.existsSync(path.join(SKILLS, name, ref)), `${name} lost ${ref}`);
  }
});

test("the 2026-09 skill set: folded and deleted skills stay gone, the pointer stays thin", () => {
  // 44 → 31 → 26. A folded skill coming back as its own directory re-splits a
  // workflow the tests above now index under its target.
  for (const gone of [
    "webgpu-inspector", "webapp-testing", "pixel-perfect", "apex-env-setup",
    "motion-capture", "perf-profile", "bake-lighting", "scene-graph-instancing",
    "debug-state", "test-timeout-triage", "bump-cache", "deploy-merge",
    "cross-backend-parity",
    // 2026-09-03 (Phase 5) — folded because the HUB's description could absorb
    // their trigger words. The five that were NOT folded (ai-racecraft,
    // input-controls, season-mode (folded into career-mode 2026-12-12), data-hub, asset-pack, slim-bloat) are held
    // by the coverage tests below: a merge that leaves the vocabulary behind
    // makes the workflow unreachable, which is worse than one more directory.
    "car-viewer", "debug-cameras", "debug-tracks",
    "restructure-screens-css",
    // 2026-10-05: one renderer-debug hub owns TLX, GLX and WGX (step 0 = diag().env.backend).
    "webgl-debug", "webgpu-debug",
    // 2026-10-14 skills renewal: each folded into its sibling's references/.
    "replay-camera", "pr-owner", "session-comms", "track-realism",
    // 2026-12-12 (owner approval): four folds to free description words for the pr-sentinel / pr-shepherd roles.
    "retro", "phone-browser", "season-mode", "game-feel",
    // 2026-12-12 (Bryce's design B): both role skills folded into skill fleet, one page each under references/.
    "pr-sentinel", "pr-shepherd",
  ]) {
    assert.equal(fs.existsSync(path.join(SKILLS, gone)), false, `${gone} was folded/deleted 2026-09`);
  }
  // 2026-11-03: skill-smoke (recipes + runner + test) deleted; routing is the skill-descriptions unit test.
  // cross-backend-parity was a 15-line pointer at the renderers doc; that doc
  // was absorbed into docs/ARCHITECTURE.md in Phase 5 and the section moved
  // with it (docs/ARCHITECTURE.md is a redirect stub now).
  const renderers = fs.readFileSync(path.join(ROOT, "docs/ARCHITECTURE.md"), "utf8");
  assert.match(renderers, /^### Cross-backend parity/m, "docs/ARCHITECTURE.md lost the Cross-backend parity section");
  assert.match(renderers, /backend-surface-parity\.test\.mjs/);
  assert.match(renderers, /wgx-validate\.mjs --static/);
  assert.match(renderers, /backend-compare\.mjs/);
  assert.match(renderers, /__apex\.diag\(\{download:false\}\)\.env\.backend/);
  const idx = fs.readFileSync(path.join(SKILLS, "README.md"), "utf8");
  assert.doesNotMatch(idx, /^\| \*\*cross-backend-parity\*\*/m, "the skills index still lists the folded skill as a row");
  // The bake scripts moved with their prose and must resolve the repo root
  // from one level deeper.
  for (const f of ["bake.mjs", "merge-proposals.mjs"]) {
    const src = fs.readFileSync(path.join(SKILLS, "lighting-tuner/scripts", f), "utf8");
    assert.match(src, /new URL\("\.\.\/\.\.\/\.\.\/\.\.\/", import\.meta\.url\)/, `${f} must resolve ROOT four levels up`);
  }
  const bake = fs.readFileSync(path.join(SKILLS, "lighting-tuner/references/bake.md"), "utf8");
  assert.match(bake, /FULL REPLACE/);
  assert.match(bake, /lighting-tuner\/scripts\/merge-proposals\.mjs/);
  const state = fs.readFileSync(path.join(SKILLS, "agent-view/references/state.md"), "utf8");
  assert.match(state, /physState\(\)/);
  const inst = fs.readFileSync(path.join(SKILLS, "scenery-dress/references/instancing.md"), "utf8");
  assert.match(inst, /apex_graph_parity/);
  assert.match(inst, /BASE=/);
  const mc = fs.readFileSync(path.join(SKILLS, "playwright-probe/references/motion-capture.md"), "utf8");
  assert.match(mc, /recordVideo/);
  assert.match(mc, /p90/);
  const env = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".md") && e.name !== "README.md"
        && /apex-env-setup|ensure-apex-env\.sh/.test(fs.readFileSync(p, "utf8")))
        env.push(path.relative(ROOT, p));
    }
  };
  walk(SKILLS);
  walk(AGENTS);
  assert.deepEqual(env, [], "env setup is AGENTS.md §Verification 1 + tools/env/cloud-agent-install.sh, not a skill");
});

test("a folded skill's trigger words live in the hub description", () => {
  // The whole correctness condition for a 2026-09-03 fold: a host auto-selects
  // on `description`, so a merge that drops the absorbed skill's vocabulary
  // makes that workflow unreachable from chat. Structural, not prose: each row
  // names the hub and one word only the folded skill used to carry.
  const need = {
    "playwright-probe": [/livery/i, /sponsors/i, /camera modes/i, /cockpit/i],
    "f1-animation-cameras": [/replay/i, /anchor/i, /seek/i, /shake/i, /hit-stop/i, /kerb/i],   // game-feel folded in 2026-12-12
    "css-play": [/restructur/i, /BEM|CUBE|ITCSS/],
    "agent-view": [/geometry/i, /curvature/i, /groundY/i],
    "steward": [/own a PR at any stage/i, /CONTINUE PR/, /land/i],   // 2026-11-03: worker + ship folded in
    "survey-track": [/multi-circuit/i, /campaign/i],
    "fleet": [/sentinel/i, /shepherd/i, /ship green drafts/i, /a missed red PR/i],   // pr-sentinel + pr-shepherd folded in 2026-12-12
  };
  for (const [hub, res] of Object.entries(need)) {
    const fm = frontmatter(fs.readFileSync(path.join(SKILLS, hub, "SKILL.md"), "utf8"));
    for (const re of res)
      assert.match(fm.description, re, `${hub}: description lost a folded skill's trigger word ${re}`);
  }
});

test("skills do not recommend the retired test:career group", () => {
  // career + quali + season + TT live in `test:modes`. `test-bg.mjs career`
  // exits 2 (unknown group). Saying "there is no test:career" is the warning.
  const dirs = fs.readdirSync(SKILLS, { withFileTypes: true }).filter((d) => d.isDirectory());
  const bad = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".md")) {
        const text = fs.readFileSync(p, "utf8");
        if (/test-bg\.mjs career\b/.test(text) || /npm run test:career\b/.test(text))
          bad.push(path.relative(ROOT, p));
      }
    }
  };
  for (const d of dirs) walk(path.join(SKILLS, d.name));
  assert.deepEqual(bad, [], "use `test-bg.mjs modes` — there is no test:career");
});

test("skills only name real test-bg groups", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const groups = new Set(
    Object.keys(pkg.scripts).filter((k) => k.startsWith("test:")).map((k) => k.slice(5)),
  );
  const flags = new Set(["--status", "--stop", "--wait", "--timeout", "--force", "--foreground", "--json", "--sweep"]);
  const bad = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".md")) {
        const text = fs.readFileSync(p, "utf8");
        // `--spec <path>` takes a spec file, not a group: drop the pair before reading group names.
        for (const m of text.replace(/test-bg\.mjs[ \t]+--spec\b(?:[ \t]+[^\s`]+)?/g, "test-bg.mjs").matchAll(/test-bg\.mjs((?:[ \t]+(?:--[a-z]+|[a-z][a-z0-9-]*))+)/g)) {
          for (const tok of m[1].trim().split(/[ \t]+/)) {
            if (flags.has(tok) || groups.has(tok)) continue;
            bad.push(`${path.relative(ROOT, p)}: ${tok}`);
          }
        }
      }
    }
  };
  walk(SKILLS);
  walk(AGENTS);
  assert.deepEqual(bad, [], "unknown test-bg group (barriers, career, …) — use a package.json test:* name");
});

test("wgx-validate Usage lists --static as the no-browser gate", () => {
  const text = fs.readFileSync(path.join(ROOT, "tools/gfx/wgx-validate.mjs"), "utf8");
  const usage = text.match(/Usage:[\s\S]*?\n\/\/\n\/\/ PASS/);
  assert.ok(usage, "could not find the Usage block in tools/gfx/wgx-validate.mjs");
  assert.match(usage[0], /wgx-validate\.mjs --static/);
  assert.match(usage[0], /parent session only/);
});

test("verify-agent stays --fast, never starts Playwright, and carries the --base worktree mode", () => {
  const text = fs.readFileSync(path.join(AGENTS, "verify-agent.md"), "utf8");
  assert.match(text, /verify-change\.mjs --fast/);
  assert.match(text, /wgx-validate\.mjs --static/);
  assert.doesNotMatch(text, /test-solo\.mjs/);
  assert.doesNotMatch(text, /verify-change\.mjs --wait/);
  // worktree-regression-check folded in here 2026-09.
  assert.match(text, /--base <ref>/);
  assert.match(text, /git worktree add/);
  assert.match(text, /same-red/);
  assert.match(text, /already-red-on-ref/);
  assert.doesNotMatch(text, /--force-push|--force\b(?!\s+scratch)/);
});

test("every custom subagent declares name, description, and model", () => {
  // Cursor subagent docs (https://cursor.com/docs/subagents, Context7 2026-08-17):
  // name + description required; model: inherit (or a model id) so a subagent
  // does not silently pick a different model; readonly / is_background optional.
  const files = fs.readdirSync(AGENTS).filter((f) => f.endsWith(".md") && f !== "README.md");
  assert.deepEqual(files.sort(), [
    "Explore.md",
    "ci-red-triage.md", "code-hunter.md", "conflict-resolver.md", "deploy-research.md", "finding-verifier.md", "gardener.md",
    "physics-contract-auditor.md", "pr-reviewer.md", "prior-art-scout.md", "sentinel-pass.md", "session-reader.md", "shepherd-pass.md", "surface-reviewer.md", "track-surveyor.md", "verify-agent.md", "worker.md",
  ], "sixteen agents since 2026-12-12 (sentinel-pass and shepherd-pass: the one-shot twins of the PR sentinel and PR shepherd, skill fleet references/sentinel.md and shepherd.md); fourteen since 2026-11-25 (gardener: Bryce's Gardener role, PR #6451; session-reader: docs/archive/notes/AGENT-ROLES-2026-11-25.md); twelve since 2026-11-24 (pr-reviewer: Bryce's decision A1 on PR #6377); eleven since 2026-11-03 (plan §4.6: bloat-auditor folded into code-hunter, agent-surface-reviewer re-specced as the cross-file surface-reviewer; Explore overrides the built-in; ci-watcher and merge-desk deleted 2026-10-26; release-auditor → deploy-research; worker 2026-10-15; code-hunter, finding-verifier, prior-art-scout 2026-10-14; ci-red-triage 2026-09-22; worktree-regression-check → verify-agent --base; doc-drift-auditor → total-audit)");
  // Model tiering (2026-09-22; table in plan §4.6, 2026-11-03): a scan-and-report agent runs on a cheaper
  // tier; judgement stays on the session's model. Anything else is a typo.
  const TIER = {
    "deploy-research.md": "haiku", "verify-agent.md": "haiku",
    "ci-red-triage.md": "sonnet", "physics-contract-auditor.md": "sonnet", "track-surveyor.md": "inherit",
    // 2026-10-14: hunt agents; 2026-11-03: code-hunter is tiered at spawn time (sonnet card), verify on sonnet, recall on haiku.
    "code-hunter.md": "sonnet", "finding-verifier.md": "sonnet", "prior-art-scout.md": "haiku",
    // 2026-11-24: the advisory pre-ready PR review (PR #6377 decision A1) runs on sonnet.
    "pr-reviewer.md": "sonnet",
    // 2026-11-25 (docs/archive/notes/AGENT-ROLES-2026-11-25.md): the transcript reader is a scout.
    "session-reader.md": "haiku",
    // 2026-12-12: the one-shot role twins. A reconcile routes (sonnet, like the sentinel session); a ship verdict judges
    // other sessions PRs, so it inherits (like the shepherd session).
    "sentinel-pass.md": "sonnet", "shepherd-pass.md": "inherit",
    // 2026-11-25: the Gardener's per-slice structure surveyor (skill gardener SURVEY) runs on sonnet, like code-hunter.
    "gardener.md": "sonnet",
    // Writes only its scratch/**.md report, so it is not in the readonly list below — like track-surveyor.
    "surface-reviewer.md": "sonnet",
    // 2026-10-15: the all-tools implementation worker runs on the session's
    // model, like track-surveyor — it writes code, so no cheaper tier.
    "worker.md": "inherit",
    // 2026-12-18 (Retro J1, #13548): the sync worker's conflict-resolver edits a merge in its worktree on sonnet.
    "conflict-resolver.md": "sonnet",
    // 2026-10-28: a project agent named Explore overrides Claude Code's built-in,
    // which runs on the session's model (Opus in an Opus session); this one is
    // pinned to the cheap tier (https://code.claude.com/docs/en/sub-agents).
    "Explore.md": "haiku",
  };
  const ONE_LINE = "Flat prohibitions: AGENTS.md §Verification 10, 5 and 4 (no Playwright/test-bg/chrome-start, no --wait); what a card may write is its `tools:` list, not a hook.";
  for (const f of files) {
    const text = fs.readFileSync(path.join(AGENTS, f), "utf8");
    const fm = frontmatter(text);
    const id = f.replace(/\.md$/, "");
    assert.equal(fm.name, id, `${f}: name must match the filename`);
    assert.ok(fm.description, `${f}: description is required`);
    assert.equal(fm.model, TIER[f], `${f}: model must be the documented tier (${TIER[f]})`);
    assert.match(String(fm.maxturns || fm.maxTurns || ""), /^[0-9]+$/, `${f}: maxTurns bounds a runaway agent`);
    // 2026-11-03: the Cursor-only keys (readonly, is_background) are gone from every card (plan §4.6).
    assert.equal(fm.is_background, undefined, `${f}: is_background is Cursor's key; Claude Code reads background:`);
    // One prohibition line replaces the five verbatim blocks (2026-09).
    assert.ok(text.includes(ONE_LINE), `${f}: must carry the single flat-prohibitions line verbatim`);
    assert.doesNotMatch(text, /^## Flat prohibitions/m, `${f}: the verbatim prohibition block is gone`);
    assert.doesNotMatch(text, /NEVER bump `\?v=N`/, `${f}: bump rule lives in the one line`);
  }
});

test("review-pass contracts: no stale commands or steal phrases", () => {
  // 2026-08-17 review: these phrases sent agents down the wrong tool.
  const triage = fs.readFileSync(path.join(SKILLS, "check-changes/references/triage.md"), "utf8");
  assert.doesNotMatch(triage, /ONE browser group per batch \(`tools\/test-bg\.mjs`/);
  assert.doesNotMatch(triage, /test-bg\.mjs[\s\S]{0,40}enforces the cap/);
  assert.match(triage, /verify-change/);
  assert.match(triage, /test-bg\.mjs --spec \S+ --foreground/);

  const walkMd = (dir, fn) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walkMd(p, fn);
      else if (e.name.endsWith(".md")) fn(p, fs.readFileSync(p, "utf8"));
    }
  };
  const apexGfx = [];
  walkMd(SKILLS, (p, text) => {
    if (/apex-eval\.mjs[^\n]*APEX_GFX=/.test(text)) apexGfx.push(path.relative(ROOT, p));
  });
  assert.deepEqual(apexGfx, [], "apex-eval.mjs only parses <track> <expr> --raw; APEX_GFX= as argv is ignored");

  const pw = fs.readFileSync(path.join(SKILLS, "playwright-probe/SKILL.md"), "utf8");
  assert.doesNotMatch(pw, /exercise __apex hooks/);

  const nt = frontmatter(fs.readFileSync(path.join(SKILLS, "new-track/SKILL.md"), "utf8"));
  assert.doesNotMatch(nt.description, /troubleshoot an Apex 26 track build/);
  assert.doesNotMatch(nt.description, /fix corners/);

  const dm = fs.readFileSync(path.join(SKILLS, "check-changes/references/deploy.md"), "utf8");
  assert.doesNotMatch(dm, /verifying a live GitHub Pages deploy/);
  assert.match(dm, /deploy-research/);

  const av = frontmatter(fs.readFileSync(path.join(SKILLS, "agent-view/SKILL.md"), "utf8"));
  assert.doesNotMatch(av.description, /debug understeer/);
  assert.match(av.description, /telemetry/);

  const gl = frontmatter(fs.readFileSync(path.join(SKILLS, "renderer-debug/SKILL.md"), "utf8"));
  assert.match(gl.description, /black|blank|dark/i);

  const cc = frontmatter(fs.readFileSync(path.join(SKILLS, "check-changes/SKILL.md"), "utf8"));
  assert.match(cc.description, /test-timeout-triage|timeout/);

  const career = fs.readFileSync(path.join(SKILLS, "career-mode/SKILL.md"), "utf8");
  assert.match(career, /upgradeBudget\(\).*career\.js/);
  assert.doesNotMatch(career, /upgradeBudget\(\) in `js\/game\/career-ui\.js`/);
});

test("coverage skills exist for input, season, data-hub, and AI", () => {
  for (const name of ["input-controls", "career-mode", "data-hub", "ai-racecraft"]) {
    const file = path.join(SKILLS, name, "SKILL.md");
    assert.ok(fs.existsSync(file), `missing .claude/skills/${name}/SKILL.md`);
    const text = fs.readFileSync(file, "utf8");
    const fm = frontmatter(text);
    assert.equal(fm.name, name);
    assert.match(fm.description, /Use (when|it when|proactively)/);
    assert.ok(text.split("\n").length <= 180, `${name} SKILL.md must stay a thin index`);
  }
  // A whole group is `remote-group.mjs <group>` on the pushed branch (Bryce's opt-in since #5524), never `test-bg.mjs <group>` locally.
  const input = fs.readFileSync(path.join(SKILLS, "input-controls/SKILL.md"), "utf8");
  assert.match(input, /remote-group\.mjs input/);
  assert.match(input, /tune-physics/);
  const season = fs.readFileSync(path.join(SKILLS, "career-mode/SKILL.md"), "utf8");   // season-mode folded in 2026-12-12
  assert.match(season, /Tracks\.SEASON/);
  assert.match(season, /remote-group\.mjs modes/);
  const data = fs.readFileSync(path.join(SKILLS, "data-hub/SKILL.md"), "utf8");
  assert.match(data, /innerHTML/);
  assert.match(data, /remote-group\.mjs hooks/);
  const ai = fs.readFileSync(path.join(SKILLS, "ai-racecraft/SKILL.md"), "utf8");
  assert.match(ai, /ai-drive\.js/);
  assert.match(ai, /tune-physics/);
});

test("readonly review agents stay --fast and never start Playwright", () => {
  for (const id of ["physics-contract-auditor", "verify-agent", "deploy-research", "ci-red-triage",
    "code-hunter", "finding-verifier", "prior-art-scout", "pr-reviewer", "gardener", "Explore", "session-reader"]) {
    const file = path.join(AGENTS, `${id}.md`);
    assert.ok(fs.existsSync(file), `missing .claude/agents/${id}.md`);
    const text = fs.readFileSync(file, "utf8");
    const fm = frontmatter(text);
    assert.equal(fm.name, id);
    assert.doesNotMatch(fm.tools || "", /\b(Write|Edit|MultiEdit|NotebookEdit)\b/,
      `${id}: Claude Code enforces read-only through tools: (readonly: was Cursor's field, dropped 2026-11-03)`);
    assert.match(fm.model, /^(inherit|haiku|sonnet)$/, `${id}: a read-only agent runs on a cheaper tier`);
    assert.doesNotMatch(text, /verify-change\.mjs --wait/);
    assert.doesNotMatch(text, /test-solo\.mjs/);
    assert.doesNotMatch(text, /npx playwright test/);
  }
  // Explore keeps the built-in's start (no CLAUDE.md) and pins medium effort on haiku.
  const explore = frontmatter(fs.readFileSync(path.join(AGENTS, "Explore.md"), "utf8"));
  assert.equal(explore.effort, "medium", "Explore: effort: medium");
  assert.equal(explore.omitClaudeMd, true, "Explore: the built-in starts without CLAUDE.md, so the override does too");
  // Every read-only reporter starts without CLAUDE.md/AGENTS.md (~2.3k tokens a spawn; docs/notes/HARNESS-SETTINGS-2026-10-26.md):
  // its card restates what it relies on. The two cards that edit code keep the rules.
  for (const file of fs.readdirSync(AGENTS).filter((f) => f.endsWith(".md") && f !== "README.md")) {
    const fm = frontmatter(fs.readFileSync(path.join(AGENTS, file), "utf8"));
    const writer = file === "worker.md" || file === "track-surveyor.md" || file === "conflict-resolver.md";
    assert.equal(fm.omitClaudeMd === true, !writer, `${file}: omitClaudeMd ${writer ? "must stay off a card that edits code" : "belongs on a read-only reporter"}`);
  }
  const phys = fs.readFileSync(path.join(AGENTS, "physics-contract-auditor.md"), "utf8");
  assert.match(phys, /vstd-lint/);
  assert.match(phys, /AI-only/);
  // deploy-research: host fetch, never the egress-blocked in-repo wrapper.
  const deploy = fs.readFileSync(path.join(AGENTS, "deploy-research.md"), "utf8");
  assert.match(deploy, /WebFetch/);
  // The tip anchor stays pinned; the COMMAND carrying it changed (2026-09-22).
  // `git show <tip>:version.json` was the old liveness compare, and since
  // pages.yml stamps the build instead of committing it, that committed number
  // is a placeholder "never current" — comparing it to the live build called a
  // correctly-published tip an ANOMALY. The verdict is the published apex-sha.
  assert.match(deploy, /origin\/claude\/f1-game-project-26h3ng/, "must compare against the deploy TIP, not the working tree");
  assert.match(deploy, /pages-live-sha\.sh/, "liveness reads the published <meta name=\"apex-sha\">");
  assert.doesNotMatch(deploy, /tinyfish-mcp\.sh (ensure|deploy-check|deploy-js|fetch|search)/,
    "deploy-research must not run the in-repo tinyfish wrapper");
  assert.doesNotMatch(deploy, /probe-mcp\.py call tinyfish_/);
  assert.match(frontmatter(deploy).tools, /WebFetch/);
});

// 2026-11-25 audit (docs/archive/notes/AGENT-ROLES-2026-11-25.md): 5 apex-lsp calls in 390 subagent calls. Bryce: "it can use
// grep but should use the lsp". A card that lists apex-lsp lists it first and reports its own method split.
test("an apex-lsp card lists the lsp tools first and reports tools used", () => {
  for (const f of fs.readdirSync(AGENTS).filter((x) => x.endsWith(".md") && x !== "README.md")) {
    const text = fs.readFileSync(path.join(AGENTS, f), "utf8");
    const tools = String(frontmatter(text).tools || "").split(/[,\s]+/).filter(Boolean);
    const lsp = tools.filter((t) => t.startsWith("mcp__apex-lsp__"));
    if (!lsp.length || tools.includes("mcp__apex-lsp__*")) continue;
    assert.deepEqual(tools.slice(0, lsp.length), lsp, `${f}: list the apex-lsp tools before Grep/Bash`);
    assert.match(text, /tools used: lsp <n> · grep <m> · read <k>/, `${f}: the report ends with the tools-used line`);
  }
  const reader = frontmatter(fs.readFileSync(path.join(AGENTS, "session-reader.md"), "utf8"));
  assert.doesNotMatch(String(reader.tools), /send_message|create_session|archive_session|interrupt_session|set_session|__\*/, "session-reader reads sessions, never steers one");
});

// A `tools:` allowlist hides every tool it omits, so a body that tells the agent
// to call an MCP tool its list lacks sends it to a fallback (ci-red-triage fell
// back to unauthenticated curl; survey 2026-10-14). Calls written for the PARENT
// sit in a block opened by "calls for the PARENT" and are exempt.
test("every mcp__ tool an agent body names is in its tools: list", () => {
  for (const f of fs.readdirSync(AGENTS).filter((x) => x.endsWith(".md") && x !== "README.md")) {
    const text = fs.readFileSync(path.join(AGENTS, f), "utf8");
    const fm = frontmatter(text);
    const tools = new Set(String(fm.tools || "").split(/[,\s]+/).filter(Boolean));
    const body = text.replace(/^---\n[\s\S]*?\n---\n/, "").split(/\n\s*\n/)
      .filter((para) => !/calls for the PARENT/i.test(para)).join("\n\n");
    const named = new Set(body.match(/\bmcp__[A-Za-z0-9_-]+__[A-Za-z0-9_]+/g) || []);
    // `mcp__<server>` or `mcp__<server>__*` in tools: grants every tool of that
    // server (https://code.claude.com/docs/en/sub-agents §Available tools,
    // read 2026-10-15) — the worker agent lists whole servers.
    const grants = (t) => tools.has(t) || [...tools].some((g) => {
      const server = /^(mcp__[A-Za-z0-9_-]+?)(?:__\*)?$/.exec(g)?.[1];
      return server && t.startsWith(`${server}__`);
    });
    for (const t of named) assert.ok(!fm.tools || grants(t), `${f}: the body names ${t}, but tools: omits it`);
  }
});

test("do not grow a parallel Cursor skills or agents tree", () => {
  // Cursor loads .claude/skills and .claude/agents. A second tree under
  // .cursor/ is the drift this repo already paid for with CLAUDE.md vs AGENTS.md.
  // Allowlist: steward fast path (#13524) and Cursor-only subagents.
  const cursorSkills = path.join(ROOT, ".cursor/skills");
  if (fs.existsSync(cursorSkills)) {
    const skillAllow = new Set(["steward"]);
    const extraSkills = fs.readdirSync(cursorSkills, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !skillAllow.has(e.name)).map((e) => e.name);
    assert.deepEqual(extraSkills, [],
      `.cursor/skills allows only: ${[...skillAllow].join(", ")}`);
    for (const name of skillAllow) {
      const p = path.join(cursorSkills, name, "SKILL.md");
      assert.ok(fs.existsSync(p), `${p} missing`);
      const lines = fs.readFileSync(p, "utf8").split("\n").length;
      assert.ok(lines <= 80, `${p} is ${lines} lines (cap 80)`);
    }
  }
  const cursorAgents = path.join(ROOT, ".cursor/agents");
  if (fs.existsSync(cursorAgents)) {
    const allow = new Set([
      "pre-push-checker.md",
      "test-triage.md",
      "pr-reviewer.md",
      "code-hunter.md",
      "finding-verifier.md",
      "ci-red-triage.md",
      "Explore.md",
      "plan-architect.md",
      "test-hardener.md",
    ]);
    const extra = fs.readdirSync(cursorAgents).filter((f) => f.endsWith(".md") && !allow.has(f));
    assert.deepEqual(extra, [],
      `.cursor/agents allows only Cursor-only cards: ${[...allow].join(", ")}`);
  }
});

test("apex-shared.mdc stays a pointer, not a second AGENTS.md", () => {
  const file = path.join(ROOT, ".cursor/rules/apex-shared.mdc");
  const text = fs.readFileSync(file, "utf8");
  const lines = text.split("\n").length;
  assert.ok(lines <= 40,
    `.cursor/rules/apex-shared.mdc is ${lines} lines — keep it a pointer (cap 40)`);
  assert.match(text, /AGENTS\.md/);
  assert.match(text, /deploy-research/);
  assert.match(text, /verify-agent/);
  assert.match(text, /mcp-probe/);
  assert.match(text, /tinyfish-mcp\.sh|probe-mcp\.py/);
  assert.match(text, /apex-tools-mcp\.sh/);
  assert.match(text, /does \*\*not\*\* auto-load|does not auto-load/i);
});

test("file-family skills keep their file anchors in the body", () => {
  // Skills carry no `paths:` gate (skill-descriptions.test.mjs); the body anchors are what a chat-only ask
  // reads, so they stay.
  for (const [name, re] of Object.entries({
    "renderer-debug": /js\/render\/glx/,
    "new-track": /js\/circuits/,
    "scenery-dress": /js\/circuits|scenery\(api\)/,
  })) {
    assert.match(fs.readFileSync(path.join(SKILLS, name, "SKILL.md"), "utf8"), re, `${name} lost its file-family anchor`);
  }
});

test("check-changes names the apex-tools MCP wrap", () => {
  const text = fs.readFileSync(path.join(SKILLS, "check-changes/SKILL.md"), "utf8");
  assert.match(text, /apex-tools-mcp\.sh/);
  assert.match(text, /apex_verify_change_fast/);
  assert.match(text, /AGENT-SURFACE\.md/);
});

test("skills README and AGENTS.md point at the wrap map", () => {
  const skills = fs.readFileSync(path.join(SKILLS, "README.md"), "utf8");
  const agents = fs.readFileSync(path.join(ROOT, "AGENTS.md"), "utf8");
  assert.match(skills, /AGENT-SURFACE\.md/);
  assert.match(agents, /AGENT-SURFACE\.md/);
  assert.match(skills, /A skill is when\/how/);
});

test("AGENTS.md points at mcp-probe recipes for renderer probes", () => {
  const text = fs.readFileSync(path.join(ROOT, "AGENTS.md"), "utf8");
  assert.match(text, /mcp-probe\/references\/recipes\.md/);
  assert.doesNotMatch(text, /mcp-probe\/SKILL\.md[^\n]*Probing a specific renderer/);
});

test("css-play names the css-play CLI and Playwright DOM commands", () => {
  const text = fs.readFileSync(path.join(SKILLS, "css-play/SKILL.md"), "utf8");
  assert.match(text, /css-play\.mjs/);
  assert.match(text, /playwright-mcp\.sh/);
  assert.match(text, /#game/);
  assert.match(text, /bump-cache/);
  assert.match(text, /hot-swap|hot.swap/i);
});

test("survey-ui-matrix names the layout-audit CLI recipes", () => {
  const text = fs.readFileSync(path.join(SKILLS, "survey-ui-matrix/SKILL.md"), "utf8");
  assert.match(text, /layout-audit\.mjs/);
  assert.match(text, /--gallery|--survey/);
  assert.match(text, /npm run ui:survey/);
});

// The fact's one home is check-changes references/bump.md; the skills index only routes "a cache bump" to
// check-changes (skill audit 2026-12-14 dropped the README's restated paragraph).
test("the cache-bump reference says the committed shell reads ?v=dev and the deploy stamps hashes", () => {
  const text = fs.readFileSync(path.join(SKILLS, "check-changes/references/bump.md"), "utf8");
  assert.match(text, /\?v=dev/);
  assert.match(text, /gen-shell\.mjs/);
  assert.doesNotMatch(text, /\?v=N\b/);
  assert.doesNotMatch(text, /\?v=<sha256>/);
});

test("slim-bloat is the Claude-simplify analog and stays a thin index", () => {
  const skill = fs.readFileSync(path.join(SKILLS, "slim-bloat/SKILL.md"), "utf8");
  const fm = frontmatter(skill);
  assert.equal(fm.name, "slim-bloat");
  assert.match(fm.description, /Use when/i);
  assert.match(fm.description, /bloat|dead|extract|split/i);
  assert.ok(skill.split("\n").length <= 180, "slim-bloat SKILL.md must stay a thin index");
  assert.match(skill, /code-hunter/);
  assert.doesNotMatch(skill, /bloat-auditor/);
  assert.match(skill, /bloat-scan\.mjs/);
  assert.match(skill, /extract-module\.mjs/);
  assert.match(skill, /mcp-probe|Context7|context7/i);
  assert.doesNotMatch(skill, /npx playwright test/);
  const doNot = fs.readFileSync(path.join(SKILLS, "slim-bloat/references/do-not.md"), "utf8");
  assert.match(doNot, /PACE|vTop|vStd|aStd/);
  assert.match(doNot, /IIFE|ES module/i);
  assert.match(doNot, /updateCar|render\(\)/);
  assert.match(doNot, /bug-explaining/);
  const carves = fs.readFileSync(path.join(SKILLS, "slim-bloat/references/carves.md"), "utf8");
  assert.match(carves, /manifest\.cjs/);
  assert.match(carves, /bump-cache/);
  assert.match(carves, /Module\.create/);
});

test("bloat-scan reports ratchet slack and skill sizes as JSON", () => {
  const r = spawnSync(process.execPath, ["tools/check/bloat-scan.mjs", "--json"], {
    cwd: ROOT, encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const j = JSON.parse(r.stdout);
  assert.equal(j.ok, true);
  const game = j.files.find((f) => f.path === "js/game.js");
  assert.ok(game, "scan missed js/game.js");
  assert.equal(game.kind, "ratchet");
  assert.ok(Number.isInteger(game.lines) && game.lines > 0, "game.lines is not a line count: " + JSON.stringify(game));
  // SHAPE, NOT HEALTH. This asserted `ceiling >= lines` — which is not a
  // property of the REPORTER but of the repo, and js/game.js normally sits
  // exactly at its ceiling. So every edit that grew it by one line failed this
  // test too, with no message ("the expression evaluated to a falsy value") and
  // under a name about JSON, which reads as a flake and cost a session's
  // misdiagnosis. tests/unit/ratchets.test.mjs owns that verdict and explains
  // the remedy; a scan whose whole job is to REPORT slack must be able to
  // report negative slack without failing.
  assert.ok(Number.isInteger(game.ceiling) && game.ceiling > 0, "game.ceiling is not a ceiling: " + JSON.stringify(game));
  const skill = j.files.find((f) => f.path === ".claude/skills/slim-bloat/SKILL.md");
  assert.ok(skill, "scan missed slim-bloat SKILL.md");
  assert.equal(skill.kind, "skill");
});

test("long skill files open with a table of contents", () => {
  // Claude may preview a long file with `head` and miss what is below the fold, so the skill best practices ask
  // reference files over 100 lines to start with a table of contents
  // (https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices, read 2026-10-28).
  // Bryce (2026-10-28): SKILL.md and each reference start with one when longer than ~200 lines.
  const missing = [];
  for (const d of fs.readdirSync(SKILLS, { withFileTypes: true }).filter((e) => e.isDirectory())) {
    const files = [["SKILL.md", 200]];
    const refs = path.join(SKILLS, d.name, "references");
    if (fs.existsSync(refs)) for (const f of fs.readdirSync(refs)) if (f.endsWith(".md")) files.push([`references/${f}`, 100]);
    for (const [rel, max] of files) {
      const p = path.join(SKILLS, d.name, rel);
      if (!fs.existsSync(p)) continue;
      const lines = fs.readFileSync(p, "utf8").split("\n");
      if (lines.length > max && !lines.slice(0, 20).some((l) => /^##\s+(Contents|Table of contents)\b/i.test(l)))
        missing.push(`${d.name}/${rel} (${lines.length} lines)`);
    }
  }
  assert.deepEqual(missing, [], "add a `## Contents` list of the file's `##` headings in its first 20 lines");
});

// ── lighting-tuner scripts/merge-proposals.mjs (the one skill script with behaviour) ──
// A per-track edit back to the slider default must survive when the shared "*|tod|wx" stamp sets that knob
// (dropping it would resolve to the stamp, not the default). --check only: js/lighting/presets.js is never written.
{
const { execFileSync } = await import("node:child_process");
const { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } = fs;
const { join } = path;
const vm = (await import("node:vm")).default;
const SCRIPT = join(ROOT, ".claude/skills/lighting-tuner/scripts/merge-proposals.mjs");

function load(file, expr) {
  const ctx = vm.createContext({ window: {} });
  return vm.runInContext(readFileSync(join(ROOT, file), "utf8") + ";\n" + expr, ctx, { filename: join(ROOT, file) });
}
const presets = load("js/lighting/presets.js", "window.LightPresets");
const defs = new Map(load("js/lighting/knobs.js", "LightKnobs.TUNE_DEFS").map((d) => [d.id, d]));
const circuits = readdirSync(join(ROOT, "js/circuits")).filter((f) => f.endsWith(".js")).map((f) => f.slice(0, -3));

// A shared-stamp knob that differs from its slider default (no "*|tod" cond pin), and a circuit whose row for
// that condition does (pinned) or does not (unpinned) set it.
function pick(pinned) {
  for (const [key, vals] of Object.entries(presets)) {
    const parts = key.split("|");
    if (parts[0] !== "*" || parts.length !== 3) continue;
    const cond = presets["*|" + parts[1]];
    for (const [id, v] of Object.entries(vals)) {
      const d = defs.get(id);
      if (!d || id === "wetness" || v === d.def || (cond && id in cond)) continue;
      for (const track of circuits) {
        const row = presets[`${track}|${parts[1]}|${parts[2]}`];
        const pins = !!row && id in row && row[id] !== v;
        if (pins === pinned) return { key: `${track}|${parts[1]}|${parts[2]}`, existed: !!row, id, d, stamp: v };
      }
    }
  }
  throw new Error(`no circuit/stamp knob pair with pinned=${pinned}`);
}

function runCheck(edits) {
  const dir = join(ROOT, "artifacts/tmp");
  mkdirSync(dir, { recursive: true });
  const tmp = mkdtempSync(join(dir, "merge-proposals-"));
  try {
    const file = join(tmp, "edits.js");
    writeFileSync(file, "window.LightEdits = " + JSON.stringify(edits) + ";\n");
    return JSON.parse(execFileSync(process.execPath, [SCRIPT, file, "--check"], { cwd: ROOT, encoding: "utf8" }));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

test("a per-track knob reset to default is kept when the *|tod|wx stamp sets it", () => {
  const { key, existed, id, d, stamp } = pick(false);
  const out = runCheck({ [key]: { [id]: d.def } });
  assert.equal(out.ok, true);
  assert.deepEqual(existed ? out.changes.changed : out.changes.added, [key],
    `${key}.${id}=${d.def} must be written (the stamp sets ${stamp})`);
});

test("a per-track knob equal to the stamp value is dropped as redundant", () => {
  const { key, id, stamp } = pick(false);
  const out = runCheck({ [key]: { [id]: stamp } });
  assert.deepEqual(out.changes, { added: [], deleted: [], changed: [] });
});

test("a delta setting a pinned knob back to the stamp value unpins it", () => {
  const { key, id, stamp } = pick(true);
  const out = runCheck({ [key]: { [id]: stamp } });
  assert.equal(out.changes.changed.length + out.changes.deleted.length, 1, `${key}.${id} pin must be removed`);
});
}
