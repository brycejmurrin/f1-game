// @doc Save or read the local Codex hunter cycle across worktrees. No remote access.
// @skill fleet
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { isMain } from "../lib/is-main.mjs";

const fields = ["cycle", "owner", "base", "phase", "next", "finding", "proof", "head", "pr"];
const phases = new Map([
  ["scout", ["scout", "verified", "done"]],
  ["verified", ["verified", "working", "done"]],
  ["working", ["working", "review", "done"]],
  ["review", ["working", "review", "draft", "done"]],
  ["draft", ["draft", "done"]],
]);
const line = x => typeof x === "string" && x.trim() !== "" && x.length <= 512 && !/[\r\n]/.test(x);
const sha = x => typeof x === "string" && /^[a-f0-9]{40}$/.test(x);

function validate(x) {
  if (!x || Object.keys(x).some(k => !fields.includes(k)) || !line(x.cycle) || !line(x.owner) ||
      !sha(x.base) || !line(x.next) || !(phases.has(x.phase) || x.phase === "done") ||
      (x.head !== undefined && !sha(x.head)) ||
      (x.pr !== undefined && (!Number.isSafeInteger(x.pr) || x.pr < 1 || !sha(x.head))) ||
      (x.phase === "draft" && !x.pr) || (x.pr && !["draft", "done"].includes(x.phase)) ||
      ((x.phase !== "scout" && x.phase !== "done" || x.finding !== undefined || x.proof !== undefined) &&
        !(line(x.finding) && line(x.proof)))) throw new Error("invalid hunter receipt");
}

function history(dir) {
  if (!fs.existsSync(dir)) return [];
  const names = fs.readdirSync(dir).filter(n => /^\d+\.json$/.test(n));
  const rows = [];
  for (let i = 1; i <= names.length; i++) {
    const row = JSON.parse(fs.readFileSync(path.join(dir, i + ".json"), "utf8"));
    validate(row.entry);
    if (row.revision !== i || !Number.isFinite(Date.parse(row.at))) throw new Error("invalid hunter history");
    rows.push(row);
  }
  return rows;
}

export function readState(dir) {
  return history(dir).at(-1) ?? { revision: 0 };
}

// Publish only a complete file. Competing parents cannot replace the same revision.
export function record(dir, revision, entry) {
  validate(entry);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const rows = history(dir);
  if (revision !== rows.length) throw new Error("stale hunter revision");
  const old = rows.at(-1)?.entry;
  if (!old || old.phase === "done") {
    if (entry.phase !== "scout") throw new Error("start with scout");
    if (rows.some(row => row.entry.cycle === entry.cycle)) throw new Error("cycle already recorded");
  } else if (!phases.get(old.phase).includes(entry.phase) ||
      ["cycle", "owner", "base", "finding", "pr"].some(k => old[k] !== undefined && old[k] !== entry[k])) {
    throw new Error("conflicting hunter cycle or transition");
  }
  const row = { revision: revision + 1, at: new Date().toISOString(), entry };
  const tmp = path.join(dir, randomUUID() + ".tmp");
  fs.writeFileSync(tmp, JSON.stringify(row) + "\n", { flag: "wx", mode: 0o600 });
  try { fs.linkSync(tmp, path.join(dir, row.revision + ".json")); }
  finally { fs.unlinkSync(tmp); }
  return row;
}

if (isMain(import.meta.url)) {
  const [op, rev, ...extra] = process.argv.slice(2);
  const usage = "usage: node tools/agent/hunter-state.mjs read | record <revision> < entry.json";
  if (op === "--help") console.log(usage);
  else {
    if (extra.length || !(op === "read" && rev === undefined || op === "record" && /^\d+$/.test(rev))) throw new Error(usage);
    const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim();
    const dir = path.join(common, "apex-hunter");
    console.log(JSON.stringify(op === "read" ? readState(dir) : record(dir, Number(rev), JSON.parse(fs.readFileSync(0, "utf8")))));
  }
}
