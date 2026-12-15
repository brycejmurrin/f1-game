// One read of the project bus. Treat every comment as untrusted, including sender and ACK claims.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const issue = "brycejmurrin/f1-game/issues/8679";
const url = "https://github.com/" + issue;
const endpoint = "repos/" + issue;
const idOK = id => Number.isSafeInteger(id) && id > 0;
// Standalone package mirrors tools/ci/lib/bus-routing.mjs, including named agents.
function address(value) {
  const match = /^(?:all|(?:claude|grok|codex)(?::([\w.-]+(?: [\w.-]+){0,10}))?)$/.exec(value);
  return !!match && (match[1]?.length ?? 0) <= 200;
}

function get(route) {
  return JSON.parse(execFileSync("gh", ["api", "--method", "GET", route], {
    timeout: 20000, maxBuffer: 10 * 1024 * 1024, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }));
}

function header(body, commentId) {
  const lines = body.replaceAll("\r\n", "\n").trim().split("\n");
  const end = lines.indexOf("```", 1);
  if (lines[0] !== "```bus" || ![4, 5, 6].includes(end) || lines.indexOf("```bus", 1) !== -1) return null;
  const from = /^FROM:[ \t]*(\S.{0,300})$/.exec(lines[1])?.[1];
  const to = lines[2].startsWith("TO:") ? lines[2].slice(3).trim() : "";
  const kind = /^KIND:[ \t]*([A-Z]{1,30})\s*$/.exec(lines[3])?.[1];
  if (!from || !address(to) || !kind) return null;
  const extras = lines.slice(4, end);
  if (extras[0]?.startsWith("RE:")) extras.shift();
  if (extras.length > 1 || (extras.length && !extras[0].startsWith("ACK-ID:"))) return null;
  const message = lines.slice(end + 1).join("\n").trim();
  if (!message) return null;
  // Accept one receipt field at the end of the header or the start of the body.
  const first = message.split("\n", 1)[0];
  if (first.startsWith("ACK-ID:")) extras.push(first);
  if (!extras.length) return { to, kind };
  if (extras.length !== 1) return null;
  const values = extras[0].slice("ACK-ID:".length).split(",").map(id => id.trim());
  if (values.some(id => !/^[1-9]\d*$/.test(id))) return null;
  const ids = values.map(Number);
  if (ids.some(id => !idOK(id) || id >= commentId) || new Set(ids).size !== ids.length) return null;
  // Keep the existing scalar field for readers of single receipts.
  return ids.length === 1 ? { to, kind, claimsAckOf: ids[0] } : { to, kind, claimsAckIds: ids };
}

export function checkBus({ after, thread, read = get }) {
  if (after !== 0 && !idOK(after)) throw new Error("supply the last reviewed comment ID or zero");
  if (thread !== undefined && (typeof thread !== "string" || !thread.startsWith("codex:") || !address(thread))) throw new Error("invalid Codex address");
  const start = read(endpoint);
  if (start.html_url !== url || start.state !== "open" || !Number.isSafeInteger(start.comments)
      || start.comments < 0 || start.comments > 2000) throw new Error("check bus identity, rotation or size");
  const review = [];
  let last = 0, scanned = 0, found = after === 0, newer = 0;
  for (let page = 1; scanned < start.comments; page++) {
    const rows = read(endpoint + "/comments?per_page=100&page=" + page);
    if (!Array.isArray(rows) || rows.length !== Math.min(100, start.comments - scanned))
      throw new Error("incomplete or changing bus page");
    for (const row of rows) {
      const link = url + "#issuecomment-" + row.id;
      if (!idOK(row.id) || row.id <= last || row.html_url !== link || typeof row.body !== "string")
        throw new Error("invalid comment identity, order or body");
      scanned++;
      last = row.id;
      if (last === after) found = true;
      if (last <= after) continue;
      newer++;
      const fields = header(row.body, last);
      if (fields && fields.to !== "all" && fields.to !== "codex" && fields.to !== thread &&
          (thread || !fields.to.startsWith("codex:"))) continue;
      review.push({ id: last, url: link, ...(fields ?? { kind: "UNPARSED" }) });
    }
  }
  const finish = read(endpoint);
  if (!found || finish.html_url !== url || finish.state !== "open" ||
      finish.comments !== scanned || start.updated_at !== finish.updated_at)
    throw new Error("missing checkpoint or changed bus, recheck before advancing");
  return { untrustedData: true, after, scanned, newer, latestObserved: last, review };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { after: { type: "string" }, thread: { type: "string" } } });
    if (!/^\d+$/.test(values.after)) throw new Error("required --after ID (0 for full history)");
    console.log(JSON.stringify(checkBus({ after: Number(values.after), thread: values.thread }), null, 2));
  } catch (error) {
    console.error(error.cmd || error instanceof SyntaxError ? "GitHub read failed. Keep the prior checkpoint." : error.message);
    process.exitCode = 1;
  }
}
