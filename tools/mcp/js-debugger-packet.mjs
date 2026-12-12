#!/usr/bin/env node
// @doc Debugger evidence packet: sha + dirty diff, page identity, trigger, break reply, cleanup, under artifacts/.
// @skill js-debugger
//
// js-debugger SKILL.md §Evidence lists what a hunt saves; agents rebuilt it by hand each time. Save the live parts
// to files first (the `debugger_break` reply, `__apex.info()`, the detach/cleanup reply), then:
//
//   node tools/mcp/js-debugger-packet.mjs --label speed-gate --kind software-browser \
//        --trigger "<expr>" --break break.json [--page info.json] [--cleanup cleanup.json] \
//        [--expected "..."] [--actual "..."] [--out artifacts/debug-evidence] [--json]
//   --kind  source | vm | software-browser | synthetic   (what the evidence is; no device/GPU claim follows from any)
// Prints the packet path (or the packet with --json). Every text field is clipped; the diff to 64 KB.
import fs from "node:fs";
import path from "node:path";
import { gitTry, ROOT } from "../lib/git-run.mjs";
import { assertOutputDir } from "../lib/output-paths.mjs";
import { strictFlags } from "../lib/cli-args.mjs";
import { isMain } from "../lib/is-main.mjs";

export const KINDS = ["source", "vm", "software-browser", "synthetic"];
export const DIFF_LIMIT = 64 * 1024;
const FIELD_LIMIT = 16 * 1024;

export const clip = (s, max = FIELD_LIMIT) => {
  const t = String(s ?? "");
  return t.length > max ? `${t.slice(0, max)}\n…[clipped ${t.length - max} chars]` : t;
};

/** Keep what a reader needs from a debugger_break reply (js-debugger-workflow.mjs pauseDigest: paused, token,
 *  reason, cause, hitBreakpoints, stack as "fn url:line:col" strings, locals [{frame, vars|error}]). The MCP
 *  envelope (`structuredContent`) is unwrapped. */
export function summariseBreak(reply) {
  if (!reply || typeof reply !== "object") return null;
  const r = reply.structuredContent || reply;
  return {
    paused: r.paused ?? false,
    reason: r.reason ?? null,
    cause: r.cause ?? null,
    token: r.token ?? null,
    hitBreakpoints: Array.isArray(r.hitBreakpoints) ? r.hitBreakpoints : [],
    stack: (Array.isArray(r.stack) ? r.stack : []).slice(0, 12).map(String),
    locals: Array.isArray(r.locals) ? r.locals : [],
    ...(r.exception ? { exception: r.exception } : {}),
    ...(r.error ? { error: clip(r.error, 2000) } : {}),
  };
}

/** Identity fields of `__apex.info()`; other keys are dropped. Add `url` yourself when saving the reply. */
export function pageIdentity(info) {
  if (!info || typeof info !== "object") return null;
  const pick = ["url", "state", "track", "session", "flow", "timeTrial", "seasonMode", "career", "practice", "duel", "warming", "liveTicks"];
  const out = {};
  for (const k of pick) if (info[k] !== undefined) out[k] = info[k];
  return out;
}

/** The packet itself: pure, so the test feeds it fixtures. */
export function buildPacket({ label, kind, trigger, breakReply, page, cleanup, expected, actual, git, at }) {
  if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(label || "")) throw new Error("--label: 1-48 chars of a-z 0-9 -");
  if (!KINDS.includes(kind)) throw new Error(`--kind: one of ${KINDS.join(", ")}`);
  const dirty = (git.status || "").split("\n").filter(Boolean);
  return {
    label, kind, at,
    source: { sha: git.sha || null, branch: git.branch || null, dirty: dirty.length, status: dirty.slice(0, 50), diff: clip(git.diff, DIFF_LIMIT) },
    page: pageIdentity(page),
    trigger: clip(trigger),
    break: summariseBreak(breakReply),
    expected: expected ? clip(expected) : null,
    actual: actual ? clip(actual) : null,
    cleanup: cleanup ?? null,
    caveat: "Source/VM/software-browser evidence: no physical-device, GPU-performance or long-session claim follows.",
  };
}

export function packetName(at, label) {
  return `${at.replace(/[:.]/g, "-")}-${label}.json`;
}

const USAGE = `usage: node tools/mcp/js-debugger-packet.mjs --label <slug> --kind <${KINDS.join("|")}> --trigger <expr>
       [--break break.json] [--page info.json] [--cleanup cleanup.json] [--expected text] [--actual text]
       [--out artifacts/debug-evidence] [--json]
  Saves one evidence packet (git sha + dirty diff + the files given) and prints its path.`;

if (isMain(import.meta.url)) {
  const f = strictFlags(process.argv.slice(2), ["--label", "--kind", "--trigger", "--break", "--page", "--cleanup",
    "--expected", "--actual", "--out", "--json"], USAGE);
  const readJson = (flag) => { const p = f.flag(flag); return p ? JSON.parse(fs.readFileSync(p, "utf8")) : null; };
  try {
    const git = {
      sha: gitTry(["rev-parse", "HEAD"], { trim: true }),
      branch: gitTry(["branch", "--show-current"], { trim: true }),
      status: gitTry(["status", "--porcelain"]),
      diff: gitTry(["diff", "HEAD"]),
    };
    const at = new Date().toISOString();
    const packet = buildPacket({ label: f.flag("--label"), kind: f.flag("--kind"), trigger: f.flag("--trigger", ""),
      breakReply: readJson("--break"), page: readJson("--page"), cleanup: readJson("--cleanup"),
      expected: f.flag("--expected"), actual: f.flag("--actual"), git, at });
    const dir = assertOutputDir(path.resolve(f.flag("--out", path.join(ROOT, "artifacts/debug-evidence"))), ROOT);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, packetName(at, packet.label));
    fs.writeFileSync(file, JSON.stringify(packet, null, 2) + "\n");
    console.log(f.has("--json") ? JSON.stringify({ file: path.relative(ROOT, file), packet }, null, 2)
      : `${path.relative(ROOT, file)}  (${packet.kind}; sha ${String(packet.source.sha).slice(0, 9)}; dirty ${packet.source.dirty}; ${packet.break ? `${packet.break.stack.length} stack rows` : "no break reply"})`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
