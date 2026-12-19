/* lane-contract — the worker lane's commands are real (retro R10 A6, D2; #13426). Every `node tools/…` command in
 * skill steward §Forms and in the brief's ADOPT, WRITES and SHIP lines names a script on disk, every flag it passes
 * is one that script reads, and the script takes `--dry-run` (a named exception may not, and may only shrink). Every
 * tools/ci `@skill X` tag's script is named somewhere in skill X (a frozen known-miss list that may only shrink).
 * Static: reads source text, runs nothing, < 0.5 s. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { adoptCommand, syncAdoptCommand, WRITE_PROBE_LINE, SHIP_LINE } from "../../tools/ci/brief.mjs";

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const SKILLS = ".claude/skills";

/** A `node <script> --a <v> --b` command → {script, flags}. */
function parseCommands(text) {
  const out = [];
  for (const m of text.matchAll(/node\s+(tools\/[\w./-]+\.m?js)([^`\n#]*)/g)) {
    out.push({ script: m[1], flags: [...m[2].matchAll(/(?:^|\s)(--[a-z][\w-]*)/g)].map((x) => x[1]) });
  }
  return out;
}

// Scripts that take no --dry-run yet. Shrink only: a script that gains it leaves this list (the test says so).
const NO_DRY_RUN = new Set(["tools/ci/sync-step.mjs"]);

function formsBlock() {
  const s = read(`${SKILLS}/steward/SKILL.md`);
  const at = s.indexOf("## Forms");
  const end = s.indexOf("\n## ", at + 1);
  assert.ok(at > 0 && end > at, "steward SKILL.md has a §Forms section");
  return s.slice(at, end);
}

test("A6: every steward §Forms and brief ADOPT/WRITES/SHIP command exists, reads its flags and takes --dry-run", () => {
  const cmds = [
    ...parseCommands(formsBlock()),
    ...parseCommands(`node ${adoptCommand(1)}`.replace(/^node node /, "node ")),
    ...parseCommands(`node ${syncAdoptCommand(1)}`.replace(/^node node /, "node ")),
  ];
  assert.ok(cmds.length >= 8, `parsed the commands (${cmds.length})`);
  // WRITES and SHIP name tools by short name: each must resolve to a tools/ci script.
  for (const name of ["ship-pr"]) {
    assert.ok(SHIP_LINE.includes(name), `SHIP line names ${name}`);
    cmds.push({ script: `tools/ci/${name}.mjs`, flags: [] });
  }
  assert.equal(WRITE_PROBE_LINE, "WRITES: probe ONE sanctioned write first (your claim, label or draft PR); report a classifier or hook denial to the orchestrator at once, never re-word and retry.", "WRITES names the sanctioned writes (claim.mjs, a label, open-pr)");
  cmds.push({ script: "tools/ci/claim.mjs", flags: [] }, { script: "tools/ci/open-pr.mjs", flags: [] });
  const problems = [];
  for (const { script, flags } of cmds) {
    if (!fs.existsSync(path.join(ROOT, script))) { problems.push(`${script}: missing`); continue; }
    const src = read(script);
    for (const f of flags) if (!src.includes(`"${f}"`) && !src.includes(`'${f}'`) && !src.includes(f)) problems.push(`${script}: does not read ${f}`);
    const dry = src.includes("--dry-run");
    if (!dry && !NO_DRY_RUN.has(script)) problems.push(`${script}: takes no --dry-run`);
    if (dry && NO_DRY_RUN.has(script)) problems.push(`${script}: now takes --dry-run, drop it from NO_DRY_RUN`);
  }
  assert.deepEqual(problems, []);
});

// Retro R10 D2: 35 of 73 tags missed on 2026-12-18; push.mjs (steward push.md) and ship-pr.mjs (retagged steward)
// were fixed with this test. Shrink only: fix a miss by naming the tool in its skill or retagging it, then delete it here.
const KNOWN_MISS = new Set([
  "behind-ship.mjs -> check-changes", "bless-artifacts.mjs -> check-changes", "branch-audit.mjs -> check-changes",
  "closing-refs.mjs -> ship", "config-paths.mjs -> steward", "cursor-agents.mjs -> steward",
  "debug-unit.mjs -> check-changes", "dropped-group-runs.mjs -> steward", "flake-tally.mjs -> check-changes",
  "github-api.mjs -> steward", "github-token.mjs -> check-changes", "grok-bot.mjs -> steward",
  "guards-verdict.mjs -> check-changes", "issue-labels.mjs -> dispatcher", "land-stall.mjs -> steward",
  "leg-early-exit.mjs -> steward", "live-run-check.mjs -> check-changes", "path-overlap.mjs -> steward",
  "playwright-occupancy.mjs -> check-changes", "pool-share.mjs -> steward", "pr-ci-relay.mjs -> steward",
  "pr-wait.mjs -> steward", "prepush-live-run.mjs -> steward", "process-dashboard.mjs -> check-changes",
  "prune-branches.mjs -> check-changes", "queue-depth.mjs -> steward", "rate-limit.mjs -> dispatcher",
  "reuse-draft-selected.mjs -> steward", "session-transcript.mjs -> steward", "tooling-timings.mjs -> check-changes",
  "train-status.mjs -> steward", "transcript-digest.mjs -> dispatcher", "unowned-check.mjs -> dispatcher",
]);

test("D2: every tools/ci `@skill X` tag's script is named in skill X (known misses may only shrink)", () => {
  const skillText = new Map();
  const textOf = (sk) => {
    if (!skillText.has(sk)) {
      const walk = (d) => fs.readdirSync(d, { withFileTypes: true })
        .flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith(".md") ? [fs.readFileSync(path.join(d, e.name), "utf8")] : []);
      const dir = path.join(ROOT, SKILLS, sk);
      skillText.set(sk, fs.existsSync(dir) ? walk(dir).join("\n") : null);
    }
    return skillText.get(sk);
  };
  const misses = [];
  const dir = path.join(ROOT, "tools/ci");
  for (const f of fs.readdirSync(dir).filter((x) => /\.(m?js|cjs)$/.test(x)).sort()) {
    for (const m of fs.readFileSync(path.join(dir, f), "utf8").matchAll(/@skill\s+([a-z0-9-]+)/g)) {
      const t = textOf(m[1]);
      assert.notEqual(t, null, `${f}: @skill ${m[1]} names no skill under ${SKILLS}`);
      if (!t.includes(f)) misses.push(`${f} -> ${m[1]}`);
    }
  }
  const fresh = misses.filter((x) => !KNOWN_MISS.has(x));
  const fixed = [...KNOWN_MISS].filter((x) => !misses.includes(x));
  assert.deepEqual(fresh, [], "a new @skill tag whose skill never names the script: name it there or retag it");
  assert.deepEqual(fixed, [], "a known miss is fixed: delete it from KNOWN_MISS");
  assert.deepEqual(misses.filter((x) => x === "push.mjs -> steward" || x === "ship-pr.mjs -> steward"), [], "the ship and push scripts are named");
});
