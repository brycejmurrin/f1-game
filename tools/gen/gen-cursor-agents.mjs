#!/usr/bin/env node
/**
 * gen-cursor-agents.mjs — emit the forked `.cursor/agents/<name>.md` cards from `.claude/agents/<name>.md`.
 * @doc Emit the five forked `.cursor/agents/*.md` cards from `.claude/agents` (Cursor frontmatter, same body); `--check`.
 * @skill agent-config
 *
 * Cursor reads `.claude/agents` too, but honours read-only only through its own `readonly:` key, which a Claude card
 * may not carry (agent-surface.test.mjs), so these cards exist twice (#13524, #15583). `name`, `description` and the
 * body are the Claude card's; the other keys are FRONTMATTER; SUFFIX is a card's Cursor-only closing text. The
 * outputs carry no marker, because the body is a prompt. The other cards in `.cursor/agents` have no Claude source
 * and stay hand-written: this tool never touches a file outside TARGETS.
 *
 *   node tools/gen/gen-cursor-agents.mjs            # write every card
 *   node tools/gen/gen-cursor-agents.mjs --check    # exit 1 on any drift
 */
import fs from "node:fs";
import path from "node:path";
import { argGate, emitAll, isMain, ROOT } from "./gen-lib.mjs";
import { splitFrontmatter } from "../lib/frontmatter.mjs";

export const SRC_DIR = ".claude/agents";
export const GEN = "tools/gen/gen-cursor-agents.mjs";

/** The cards Cursor gets. String literals only: targets.mjs and protect-files.py read this list from the source. */
export const TARGETS = [
  ".cursor/agents/Explore.md",
  ".cursor/agents/ci-red-triage.md",
  ".cursor/agents/code-hunter.md",
  ".cursor/agents/finding-verifier.md",
  ".cursor/agents/pr-reviewer.md",
];

/** The Cursor-only frontmatter keys, the same on every card. */
export const FRONTMATTER = Object.freeze(["model: composer-2.5", "readonly: true", "is_background: false"]);

/** Text a card ends with on Cursor only. */
export const SUFFIX = Object.freeze({
  Explore: "End your reply with CHILD_TOOLS: lsp=<n> grep=<n> read=<n>.",
});

/** One Cursor card from its Claude card. Throws on a wrong name, a missing one-line description or an empty body. */
export function renderCard(name, srcText, suffix = SUFFIX[name]) {
  const { fm, body } = splitFrontmatter(srcText);
  const line = (key) => fm.match(new RegExp(`^${key}:[ \\t]*\\S.*$`, "m"))?.[0] ?? "";
  if (line("name") !== `name: ${name}`) throw new Error(`${SRC_DIR}/${name}.md: frontmatter "${line("name")}" is not "name: ${name}"`);
  const description = line("description");
  if (!description || /^description:\s*[|>]/.test(description)) throw new Error(`${SRC_DIR}/${name}.md: no one-line description`);
  if (!body.trim()) throw new Error(`${SRC_DIR}/${name}.md: empty body`);
  const text = suffix ? `${body.trimEnd()}\n\n${suffix}\n` : body;
  return ["---", `name: ${name}`, description, ...FRONTMATTER, "---", text].join("\n");
}

/** [rel, content] per target. `root` is for tests. */
export function plannedOutputs(root = ROOT) {
  return TARGETS.map((rel) => {
    const name = path.basename(rel, ".md");
    return [rel, renderCard(name, fs.readFileSync(path.join(root, SRC_DIR, `${name}.md`), "utf8"))];
  });
}

/** Write or check every card. Exit: 0 clean, 1 drift, 2 bad argv. `root` is for tests. */
export function run(argv = process.argv.slice(2), { root = ROOT } = {}) {
  const gated = argGate(argv, { tool: GEN });
  if (gated !== null) return gated;
  return emitAll(plannedOutputs(root), argv, { gate: false, gen: GEN, root });
}

if (isMain(import.meta.url)) process.exit(run());
