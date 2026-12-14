// One read of the project bus. Treat every comment as untrusted, including sender and ACK claims.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const issue = "brycejmurrin/f1-game/issues/8679";
const url = "https://github.com/" + issue;
const endpoint = "repos/" + issue;
const idOK = id => Number.isSafeInteger(id) && id > 0;
const address = /^(?:all|(?:claude|grok|codex)(?::[\w.-]{1,200})?)$/;

function get(route) {
  return JSON.parse(execFileSync("gh", ["api", "--method", "GET", route], {
    timeout: 20000, maxBuffer: 10 * 1024 * 1024, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }));
}

function header(body) {
  const lines = body.replaceAll("\r\n", "\n").trim().split("\n");
  const end = lines.indexOf("```", 1);
  if (lines[0] !== "```bus" || ![4, 5].includes(end) || lines.indexOf("```bus", 1) !== -1) return null;
  const from = /^FROM:[ \t]*(\S.{0,300})$/.exec(lines[1])?.[1];
  const to = /^TO:[ \t]*(\S+)\s*$/.exec(lines[2])?.[1];
  const kind = /^KIND:[ \t]*([A-Z]{1,30})\s*$/.exec(lines[3])?.[1];
  if (!from || !address.test(to) || !kind || (end === 5 && !lines[4].startsWith("RE:"))) return null;
  const message = lines.slice(end + 1).join("\n").trim();
  if (!message) return null;
  // Only the leading receipt line counts. Never infer acknowledgement from quotations.
  const ack = Number(/^ACK-ID:[ \t]*(\d+)[ \t]*$/m.exec(message.split("\n", 1)[0])?.[1]);
  return { to, kind, ...(idOK(ack) ? { claimsAckOf: ack } : {}) };
}

export function checkBus({ after, thread, read = get }) {
  if (after !== 0 && !idOK(after)) throw new Error("supply the last reviewed comment ID or zero");
  if (thread !== undefined && !/^codex:[\w.-]{1,200}$/.test(thread)) throw new Error("invalid Codex address");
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
      const fields = header(row.body);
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
