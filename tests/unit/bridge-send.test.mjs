/* tools/bridge/send.mjs: the phone-bridge sender. Pins the apex-cmd fence it writes (the page's CMD_RE reads it back,
   `by` merged, a ``` in the JSON refused), the OWNER-only reply match on `re`, the truncated warning, the flags, and the
   post-then-wait loop against a STUBBED fetch. No network: every GitHub call goes through the injected io.fetch. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { formatCommand, findReply, replySummary, parseArgs, readCommand, send, bridgeCommands } from "../../tools/bridge/send.mjs";
import { nodeRun } from "../helpers/node-run.mjs";

const CMD_RE = /```apex-cmd[ \t]*\n([\s\S]*?)```/;   // js/agent/apex-bridge.js
const result = (o) => "```apex-result\n" + JSON.stringify(o) + "\n```";

test("formatCommand writes one fence the page's CMD_RE parses back, with by merged", () => {
  const body = formatCommand({ cmd: "frames", args: { seconds: 10 } }, "claude:abc");
  const m = CMD_RE.exec(body);
  assert.ok(m, "the page regex finds the fence");
  assert.deepEqual(JSON.parse(m[1]), { cmd: "frames", args: { seconds: 10 }, by: "claude:abc" });
  assert.deepEqual(JSON.parse(CMD_RE.exec(formatCommand({ cmd: "ping" }))[1]), { cmd: "ping" }, "no --by: no by field");
  assert.equal(JSON.parse(CMD_RE.exec(formatCommand({ cmd: "ping", by: "x" }, "x"))[1]).by, "x", "a matching by is kept");
});

test("formatCommand refuses what would break or misroute the fence", () => {
  assert.throws(() => formatCommand({ cmd: "ping", by: "a" }, "b"), /differs/);
  assert.throws(() => formatCommand({ cmd: "tap", args: { text: "```" } }), /close the fence/);
  assert.throws(() => formatCommand({ args: {} }), /cmd/);
  assert.throws(() => formatCommand([1]), /object/);
});

const BRIDGE_SRC = fs.readFileSync(new URL("../../js/agent/apex-bridge.js", import.meta.url), "utf8");

test("bridgeCommands reads the page's CMDS keys (shorthand and keyed rows) from the real apex-bridge.js", () => {
  const cmds = bridgeCommands(BRIDGE_SRC);
  const sample = ["ping", "facts", "ledger", "gpuTest", "wait", "frames", "dom", "snap", "plan", "drive", "batch"];
  assert.deepEqual(sample.filter((c) => cmds.has(c)), sample);
  assert.equal(cmds.has("nope"), false);
  assert.deepEqual([...bridgeCommands("x\n  const CMDS = {\n    ping: () => 1,\n    facts,\n  };\n")], ["ping", "facts"]);
  assert.throws(() => bridgeCommands("no table here"), /not found/);
});

test("formatCommand with the CMDS set refuses an unknown cmd or batch step", () => {
  const cmds = bridgeCommands(BRIDGE_SRC);
  assert.throws(() => formatCommand({ cmd: "nope" }, null, cmds), /unknown bridge command "nope"/);
  assert.throws(() => formatCommand({ cmd: "batch", args: { steps: [{ cmd: "facts" }, { cmd: "ledgr" }] } }, null, cmds), /"ledgr"/);
  assert.equal(formatCommand({ cmd: "batch", args: { steps: [{ cmd: "facts" }, { cmd: "ledger" }] } }, null, cmds),
    '```apex-cmd\n{"cmd":"batch","args":{"steps":[{"cmd":"facts"},{"cmd":"ledger"}]}}\n```');
});

test("send.mjs --dry-run: a known cmd prints the fence (exit 0), an unknown one exits 2 and prints nothing", () => {
  const ok = nodeRun("tools/bridge/send.mjs", ["--dry-run", "--by", "h:1", "--cmd", '{"cmd":"ledger"}']);
  assert.equal(ok.status, 0);
  assert.equal(ok.stdout, '```apex-cmd\n{"cmd":"ledger","by":"h:1"}\n```\n');
  const bad = nodeRun("tools/bridge/send.mjs", ["--dry-run", "--cmd", '{"cmd":"nope"}']);
  assert.equal(bad.status, 2);
  assert.equal(bad.stdout, "");
  assert.equal(bad.stderr.split("\n")[0], 'unknown bridge command "nope": not in CMDS (js/agent/apex-bridge.js)');
});

test("findReply: OWNER only, matches re (string or number), skips hellos and other replies", () => {
  const comments = [
    { id: 10, author_association: "NONE", created_at: "t1", body: result({ re: 7, cmd: "ping", ok: true }) },
    { id: 11, author_association: "OWNER", created_at: "t2", body: result({ hello: true, re: 7, facts: {} }) },
    { id: 12, author_association: "OWNER", created_at: "t3", body: result({ re: 8, cmd: "ping", ok: true }) },
    { id: 13, author_association: "OWNER", created_at: "t4", body: result({ re: "7", cmd: "ping", ok: true, value: { pong: 1 } }) },
  ];
  assert.equal(findReply(comments, 7).c.id, 13);
  assert.equal(findReply(comments, 9), null);
  assert.equal(findReply(null, 7), null);
});

test("replySummary flags a truncated value", () => {
  const c = { id: 5, created_at: "t" };
  const line = 'result id=5 re=1 cmd=dom ok=true {"re":1,"cmd":"dom","ok":true}';
  assert.equal(replySummary(c, { re: 1, cmd: "dom", ok: true }), line);
  assert.equal(replySummary(c, { re: 1, cmd: "dom", ok: true, value: null, truncated: 90000 }).split("\n")[1],
    "  truncated: the value was 90000 chars (over MAX_REPLY): ask for less");
});

test("parseArgs: one command source, an issue unless --dry-run, integers only", () => {
  assert.deepEqual(parseArgs(["--issue", "42", "--by", "h:1", "--cmd", "{}", "--wait"]).issue, 42);
  assert.equal(parseArgs(["--cmd", "{}", "--dry-run"]).dryRun, true);
  assert.equal(parseArgs(["--issue", "1", "--cmd", "{}", "--every", "1"]).every, 2, "poll floor 2 s");
  assert.throws(() => parseArgs(["--issue", "1"]), /exactly one/);
  assert.throws(() => parseArgs(["--issue", "1", "--cmd", "{}", "--file", "f"]), /exactly one/);
  assert.throws(() => parseArgs(["--cmd", "{}"]), /--issue/);
  assert.throws(() => parseArgs(["--issue", "x", "--cmd", "{}"]), /positive integer/);
  assert.throws(() => parseArgs(["--issue", "1", "--cmd", "{}", "--bogus"]), /unknown/);
  assert.deepEqual(readCommand({ file: "c.json" }, () => '{"cmd":"ping"}'), { cmd: "ping" });
  assert.throws(() => readCommand({ cmd: "{nope" }), /not JSON/);
});

/** A fetch stub: one POST answer, then GET answers in order. Records every call. */
function stub(getBodies) {
  const calls = [];
  const hdr = { get: () => null };
  const fetch = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body, auth: init.headers.Authorization });
    if (init.method === "POST") return { status: 201, headers: hdr, json: async () => ({ id: 99, created_at: "2026-12-12T10:00:00Z", html_url: "u" }) };
    const b = getBodies.shift();
    return { status: 200, headers: hdr, json: async () => b || [] };
  };
  return { fetch, calls };
}
const io = (f, extra = {}) => {
  const out = [], err = [];
  let t = 0;
  return { out, err, io: { fetch: f, token: "T", body: "B", out: (s) => out.push(s), err: (s) => err.push(s), sleep: async (ms) => { t += ms; }, now: () => t, ...extra } };
};

test("send posts the body once, then waits for the reply to its own id", async () => {
  const s = stub([[], [{ id: 100, author_association: "OWNER", created_at: "x", body: result({ re: 99, cmd: "ping", ok: true }) }]]);
  const r = io(s.fetch);
  const code = await send({ repo: "o/r", issue: 5, wait: true, json: false, minutes: 1, every: 2 }, r.io);
  assert.equal(code, 0);
  assert.equal(s.calls[0].method, "POST");
  assert.equal(JSON.parse(s.calls[0].body).body, "B");
  assert.equal(s.calls[0].url, "https://api.github.com/repos/o/r/issues/5/comments");
  assert.equal(s.calls.filter((c) => c.method === "POST").length, 1, "exactly one write");
  assert.ok(s.calls[1].url.includes("since=2026-12-12T10%3A00%3A00Z"));
  assert.ok(s.calls.every((c) => c.auth === "Bearer T"));
  assert.equal(r.out[0], "posted id=99 at=2026-12-12T10:00:00Z u");
  assert.equal(r.out[1].split(" {")[0], "result id=100 re=99 cmd=ping ok=true");
});

test("send exit codes: no wait 0, ok:false 5, budget spent 4, post refused 1", async () => {
  assert.equal(await send({ repo: "o/r", issue: 5, wait: false }, io(stub([]).fetch).io), 0);
  const bad = stub([[{ id: 1, author_association: "OWNER", created_at: "x", body: result({ re: 99, cmd: "tap", ok: false, error: "hidden" }) }]]);
  assert.equal(await send({ repo: "o/r", issue: 5, wait: true, minutes: 1, every: 5 }, io(bad.fetch).io), 5);
  assert.equal(await send({ repo: "o/r", issue: 5, wait: true, minutes: 1, every: 5 }, io(stub([]).fetch).io), 4);
  const refused = async () => ({ status: 403, headers: { get: () => null }, json: async () => ({}) });
  assert.equal(await send({ repo: "o/r", issue: 5, wait: true, minutes: 1, every: 5 }, io(refused).io), 1);
});

test("send survives a headerless response (proxyFetch's curl path)", async () => {
  let n = 0;
  const f = async (url, init) => init.method === "POST"
    ? { status: 201, json: async () => ({ id: 99, created_at: "t" }) }
    : (n++ ? { status: 200, json: async () => [{ id: 1, author_association: "OWNER", created_at: "x", body: result({ re: 99, cmd: "ping", ok: true }) }] }
      : { status: 502, json: async () => ({}) });
  assert.equal(await send({ repo: "o/r", issue: 5, wait: true, minutes: 1, every: 2 }, io(f).io), 0);
});

test("send pages a since= read: the reply on page 2 of 150 comments is found (#11518)", async () => {
  const noise = Array.from({ length: 149 }, (_, i) => ({ id: 200 + i, author_association: "NONE", created_at: "2026-12-12T10:00:01Z", body: "chatter" }));
  const all = [...noise, { id: 400, author_association: "OWNER", created_at: "2026-12-12T10:00:02Z", body: result({ re: 99, cmd: "ping", ok: true }) }];
  const pages = [];
  const f = async (url, init) => {
    if (init.method === "POST") return { status: 201, json: async () => ({ id: 99, created_at: "2026-12-12T10:00:00Z" }) };
    const page = Number(new URL(url).searchParams.get("page") || 1);
    pages.push(page);
    return { status: 200, json: async () => all.slice((page - 1) * 100, page * 100) };
  };
  const r = io(f);
  assert.equal(await send({ repo: "o/r", issue: 5, wait: true, minutes: 1, every: 2 }, r.io), 0);
  assert.deepEqual(pages, [1, 2]);
  assert.equal(r.out[1].split(" {")[0], "result id=400 re=99 cmd=ping ok=true");
});
