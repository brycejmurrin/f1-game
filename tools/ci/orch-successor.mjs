#!/usr/bin/env node
/**
 * @doc The standard orchestrator successor prompt, built from the live Board block (Bryce's /new-orch and /seat).
 * @section runner
 * @skill dispatcher
 *
 * Why (#13328; Bryce re-explained new-orchestrator set-up 8 times in 6 h: "Give me a copy paste prompt for a new
 * orchestrator on the correct env", "No I already launched it"): the successor prompt was hand-written each seat.
 * This reads the newest ```orchestrator block on the Board issue (#1780) and prints ONE paste block: the hand-off
 * URL, the next lineage depth, the account and env role, the carried lines (anchor, asks, goal, sentinel, shepherd, launch)
 * and Bryce's grants quoted with their times from the hand-off comment. skill dispatcher references/commands.md
 * §/new-orch and §/seat are the one home of what the two commands do with it; rotation.md is the procedure.
 *
 *   node tools/ci/orch-successor.mjs [--handoff <comment url>] [--offline <board comments.json>] [--json]
 *
 * Read-only (`gh api` GETs). Exit: 0 printed, 2 bad args or unreadable input, 3 a GitHub read failed or no block.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { blockScope, nextDepth, parseOrchestratorBlocks, trustedAuthor } from "./lib/roles.mjs";
import { strictFlags } from "../lib/cli-args.mjs";
import { BOARD_ISSUE, issueComments, newestRotation } from "./orch-restore.mjs";

/** The lines a successor carries forward unchanged (rotation.md; `launch:` is #13328's "no new launches unless Bryce
 *  asks" home; `grants:` is orchestrator-brief.md §Durable state "Grants carry forward", #15020 R18;
 *  `goal:` is rotation.md §Orchestrator rotation, a `/goal` moves with the seat, #16121). */
export const CARRY_KEYS = Object.freeze(["anchor", "asks", "grants", "goal", "sentinel", "shepherd", "launch", "watch"]);
/** A grant line in a hand-off: `grant: …`, `- grant …`, or a line quoting Bryce with a time (`Bryce, 2026-12-17 …`). */
const GRANT_RE = /^\s*[-*]?\s*(?:\*\*)?(?:grants?\b\s*[:—-]?|Bryce(?:'s)?\b[^\n]*\b20\d\d-\d\d-\d\d)/i;

/** `key: value` lines of the last ```orchestrator fence in a body. Pure. */
export function blockFields(body) {
  const text = [...String(body || "").replace(/\r\n?/g, "\n").matchAll(/```orchestrator[ \t]*\n([\s\S]*?)```/g)].pop()?.[1] || "";
  const kv = {};
  for (const line of text.split("\n")) {
    const m = /^\s*([a-z-]+)\s*:\s*(.*?)\s*$/.exec(line);
    if (m) kv[m[1]] = m[2];
  }
  return kv;
}

/** Bryce's grants quoted in a hand-off body, outside any fence, at most 8. Pure. */
export function grantLines(body) {
  const out = [];
  let fence = false;
  for (const line of String(body || "").split("\n")) {
    if (/^\s*```/.test(line)) { fence = !fence; continue; }
    if (!fence && GRANT_RE.test(line)) out.push(line.trim().replace(/^[-*]\s*/, ""));
  }
  return out.slice(0, 8);
}

/** The successor's `lineage:` from the parsed block (lib/roles.mjs nextDepth, the one rule; D-081). Pure. */
export const nextLineage = (block) => { const d = nextDepth(block); return d ? `${d.depth}/${d.cap}` : "?/8"; };

/**
 * The paste block. `kv`: blockFields() of the newest block; `block`: its parsed form (newestRotation); `handoffUrl`: the hand-off comment (default: the block's
 * comment); `grants`: grantLines(). Returns the prompt's lines. Pure.
 */
export function successorPrompt({ kv = {}, block = null, handoffUrl = "", grants = [] } = {}) {
  const carry = CARRY_KEYS.filter((k) => kv[k]).map((k) => `${k}: ${kv[k]}`);
  return [
    "ROLE: orchestrator (successor). Load skill `dispatcher` (Skill tool), then type /seat: it runs the whole set-up in order.",
    `HAND-OFF: ${handoffUrl || "(none found: read the newest ```orchestrator block on #" + BOARD_ISSUE + ")"}`,
    `LINEAGE: ${nextLineage(block)} · ACCOUNT: ${kv.account || "?"} · ENV-ROLE: ${kv["env-role"] || "orchestrator"} · PREDECESSOR: ${kv.session || "?"}`,
    ...(carry.length ? ["CARRY (write these into your block unchanged):", ...carry.map((l) => `  ${l}`)] : ["CARRY: none"]),
    ...(grants.length ? ["GRANTS (Bryce's, with their times):", ...grants.map((g) => `  ${g}`)]
      : [kv.grants ? "GRANTS: the carried `grants:` line above (none quoted in the hand-off's prose)" : "GRANTS: none quoted in the hand-off"]),
    "NEVER: add or lift hold, merge or arm, add config-ok on a PROTECTED path, force-push, push an empty commit, retry after a hook denial, post decision:.",
  ];
}

const HANDOFF_RE = /^\s*#{1,3}\s*(?:Orchestrator\s+)?hand-?off\b/i; // orch-restore.mjs findHandoff's heading
const stamp = (c) => Date.parse(c?.updated_at || c?.created_at || 0) || 0;

/**
 * The hand-off comment a successor prompt links (#15020 R19). A rotation is ONE Board comment: the hand-off, with the
 * successor's block PATCHed in after it is seated. So the comment holding the newest block is the PREVIOUS rotation's
 * hand-off; the one written for THIS rotation is newer and holds no block yet. Returns the newest trusted hand-off
 * comment with no ```orchestrator block that is newer than `blockComment` (its `updated_at` is the last rotation), else
 * `blockComment`. Pure.
 */
export function pickHandoff(comments, blockComment) {
  let best = blockComment || null;
  for (const c of comments || []) {
    if (c === blockComment || !trustedAuthor(c?.user?.login) || !HANDOFF_RE.test(String(c?.body || ""))) continue;
    if (parseOrchestratorBlocks([String(c.body)]).blocks.length) continue;
    if (stamp(c) > stamp(blockComment) && (best === blockComment || stamp(c) >= stamp(best))) best = c;
  }
  return best;
}

const USAGE = "usage: node tools/ci/orch-successor.mjs [--handoff <comment url>] [--offline <board comments.json>] [--json]\n" +
  "  prints the standard successor prompt from the newest ```orchestrator block on #" + BOARD_ISSUE + ". Exit 0, 2 usage, 3 read failed or no block.\n" +
  "  --json keys: { kv, handoffUrl, prompt }";

export function main(argv, { log = console.log, warn = console.error, get, env = process.env, now = Date.now() } = {}) {
  let code = 0;
  const f = strictFlags(argv, ["--handoff", "--offline", "--json"], USAGE, { exit: (c) => { code = c; } });
  if (!f) return code;
  const opt = { handoff: f.flag("--handoff", ""), offline: f.flag("--offline", ""), json: f.has("--json") };
  for (const k of ["handoff", "offline"]) if (f.has(`--${k}`) && !opt[k]) { warn(USAGE); return 2; }
  const stray = argv.find((a, i) => !a.startsWith("-") && !["--handoff", "--offline"].includes(argv[i - 1]));
  if (stray) { warn(`orch-successor: unexpected argument ${stray}\n${USAGE}`); return 2; }
  let comments;
  try { comments = opt.offline ? JSON.parse(fs.readFileSync(opt.offline, "utf8")) : issueComments(BOARD_ISSUE, { ...(get ? { get } : {}), now }); }
  catch (e) { warn(`orch-successor: ${String(e.message).split("\n")[0]}`); return opt.offline ? 2 : 3; }
  const r = newestRotation(comments, blockScope({ env }));
  if (!r) { warn(`orch-successor: no \`\`\`orchestrator block on #${BOARD_ISSUE} in the comments read`); return 3; }
  const kv = blockFields(r.comment.body);
  const handoff = opt.handoff ? (comments || []).find((c) => c.html_url === opt.handoff) : pickHandoff(comments, r.comment);
  const handoffUrl = opt.handoff || handoff?.html_url || r.comment.html_url || "";
  const prompt = successorPrompt({ kv, block: r.block, handoffUrl, grants: grantLines((handoff || r.comment).body) });
  log(opt.json ? JSON.stringify({ kv, handoffUrl, prompt }, null, 1) : ["```text", ...prompt, "```"].join("\n"));
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
