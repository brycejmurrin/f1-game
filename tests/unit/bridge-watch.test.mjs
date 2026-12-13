/* tools/bridge/watch.mjs (#6582 unit 10): the session-side phone-bridge watcher. Pins that it prints only NEW
   OWNER apex-result / hello replies, sends only GETs with the ETag, keeps the token out of every line and URL,
   and backs off from the rate-limit headers. Stubbed fetch and clock; no network. */
import test from "node:test";
import assert from "node:assert/strict";
import { parseResult, pickEvents, nextDelay, parseArgs, watch, FLOOR, LOW } from "../../tools/bridge/watch.mjs";

const TOKEN = "github_pat_SECRETSECRETSECRET";
const fence = (o) => "```apex-result\n" + JSON.stringify(o) + "\n```";
const hdrs = (o = {}) => ({ get: (n) => (n in o ? String(o[n]) : null) });
const C = (id, body, at = "2026-11-25T12:00:10Z", who = "OWNER") => ({ id, created_at: at, author_association: who, body });

test("parseResult reads one apex-result fence and refuses junk", () => {
  assert.deepEqual(parseResult(fence({ re: 5, ok: true })), { re: 5, ok: true });
  assert.equal(parseResult("```apex-cmd\n{\"cmd\":\"ping\"}\n```"), null);
  assert.equal(parseResult("```apex-result\nnot json\n```"), null);
  assert.equal(parseResult(null), null);
});

test("pickEvents: OWNER only, after since, each once, oldest first", () => {
  const state = { since: "2026-11-25T12:00:00Z", seen: new Set() };
  const list = [
    C(4, fence({ re: 3, cmd: "ping", ok: true }), "2026-11-25T12:00:20Z"),
    C(2, fence({ hello: true, facts: { sha: "abc1234", render: "tlx-webgpu" } })),
    C(3, fence({ re: 1, ok: true }), "2026-11-25T12:00:15Z", "NONE"), // a stranger's fake
    C(1, fence({ hello: true }), "2026-11-25T11:59:00Z"), // before since
    C(5, "```apex-cmd\n{}\n```"),
  ];
  const ev = pickEvents(list, state);
  assert.deepEqual(ev.map((e) => e.c.id), [2, 4]);
  assert.equal(ev[0].line, "hello id=2 at=2026-11-25T12:00:10Z sha=abc1234 render=tlx-webgpu");
  assert.equal(ev[1].line, 'result id=4 re=3 cmd=ping ok=true {"re":3,"cmd":"ping","ok":true}');
  assert.equal(pickEvents(list, state).length, 0, "seen ids never print twice");
});

test("nextDelay backs off from the rate-limit headers", () => {
  const now = 1_000_000;
  const base = { baseMs: 5000, now, errors: 0 };
  assert.deepEqual(nextDelay({ status: 200, headers: hdrs({ "x-ratelimit-remaining": 4000 }) }, base), { ms: 5000, why: null });
  assert.equal(nextDelay({ status: 200, headers: hdrs({ "x-ratelimit-remaining": LOW - 1 }) }, base).ms, 20000);
  const low = nextDelay({ status: 200, headers: hdrs({ "x-ratelimit-remaining": FLOOR - 1, "x-ratelimit-reset": now / 1000 + 120 }) }, base);
  assert.deepEqual(low, { ms: 121000, why: `rate limit ${FLOOR - 1} left: waiting for the reset` });
  assert.equal(nextDelay({ status: 403, headers: hdrs({ "retry-after": 30 }) }, base).ms, 30000);
  assert.equal(nextDelay({ status: 429, headers: hdrs({ "x-ratelimit-remaining": 0, "x-ratelimit-reset": now / 1000 + 60 }) }, base).ms, 61000);
  assert.ok(nextDelay({ status: 403, headers: hdrs({ "x-ratelimit-remaining": 0, "x-ratelimit-reset": now / 1000 + 7200 }) }, base).ms <= 15 * 60_000, "capped");
  assert.equal(nextDelay(null, { ...base, errors: 3 }).ms, 40000);
  assert.equal(nextDelay(null, { ...base, errors: 9 }).ms, 60000);
});

test("parseArgs requires an issue and a clean repo", () => {
  assert.throws(() => parseArgs([]), /--issue/);
  assert.throws(() => parseArgs(["--issue", "5", "--repo", "a/b?x=1"]), /owner\/name/);
  assert.equal(parseArgs(["--issue", "7", "--every", "1"]).every, 2, "floor of 2 s");
});

test("watch: GETs only, ETag 304s, exits on the awaited reply, token never logged", async () => {
  const calls = [], lines = [];
  let t = Date.parse("2026-11-25T12:00:00Z");
  const hello = C(10, fence({ hello: true, facts: { sha: "f00" } }));
  const pages = [
    { status: 200, headers: hdrs({ etag: '"e0"', "x-ratelimit-remaining": 4000 }), json: async () => [hello] },
    { status: 200, headers: hdrs({ etag: '"e1"', "x-ratelimit-remaining": 4000 }), json: async () => [hello] },
    { status: 304, headers: hdrs({ "x-ratelimit-remaining": 4000 }) },
    { status: 200, headers: hdrs({ etag: '"e2"', "x-ratelimit-remaining": 3999 }), json: async () => [hello, C(12, fence({ re: 11, cmd: "frames", ok: true }), "2026-11-25T12:00:30Z")] },
  ];
  const io = {
    token: TOKEN,
    fetch: async (url, opts) => { calls.push({ url, opts }); return pages.shift(); },
    out: (s) => lines.push(s), err: (s) => lines.push(s),
    sleep: async (ms) => { t += ms; }, now: () => t, maxPolls: 10,
  };
  const why = await watch(parseArgs(["--issue", "6600", "--exit-on", "11"]), io);
  assert.equal(why, "exit-on");
  assert.equal(calls.length, 4);
  const base = "https://api.github.com/repos/brycejmurrin/f1-game/issues/6600/comments?per_page=100&since=";
  for (const c of calls) {
    assert.equal(c.opts.method, "GET", "never posts");
    assert.equal(c.opts.headers.Authorization, "Bearer " + TOKEN);
  }
  assert.equal(calls[0].url, base + "2026-11-25T12%3A00%3A00Z");
  assert.equal(calls[1].url, base + "2026-11-25T12%3A00%3A10Z", "since advances to the newest comment seen");
  assert.equal(calls[1].opts.headers["If-None-Match"], undefined, "a new since is a new URL: no stale ETag");
  assert.equal(calls[2].url, calls[1].url);
  assert.equal(calls[2].opts.headers["If-None-Match"], '"e1"');
  assert.equal(lines.filter((l) => /^(hello|result) /.test(l)).length, 2, "hello once, then the result");
  assert.ok(lines.every((l) => !l.includes(TOKEN)));
});

test("watch: 150 comments over two since= pages find the reply on page 2 (#11518)", async () => {
  let t = Date.parse("2026-11-25T12:00:00Z");
  const noise = Array.from({ length: 149 }, (_, i) => C(1000 + i, "chatter", `2026-11-25T12:00:${String(10 + (i % 40)).padStart(2, "0")}Z`, "NONE"));
  const all = [...noise, C(5000, fence({ re: 11, cmd: "frames", ok: true }), "2026-11-25T12:00:55Z")];
  const calls = [], lines = [];
  const fetch = async (url, opts) => {
    calls.push(url);
    const page = Number(new URL(url).searchParams.get("page") || 1);
    return { status: 200, headers: hdrs(), json: async () => all.slice((page - 1) * 100, page * 100) };
  };
  const why = await watch(parseArgs(["--issue", "6600", "--exit-on", "11"]), {
    token: TOKEN, fetch, out: (s) => lines.push(s), err() {}, sleep: async (ms) => { t += ms; }, now: () => t, maxPolls: 3,
  });
  assert.equal(why, "exit-on");
  assert.deepEqual(calls.map((u) => new URL(u).searchParams.get("page")), [null, "2"]);
  assert.equal(lines[0].split(" {")[0], "result id=5000 re=11 cmd=frames ok=true");
});

test("watch stops on 401 and on its time budget", async () => {
  let t = 0;
  const base = { token: TOKEN, out() {}, err() {}, sleep: async (ms) => { t += ms; }, now: () => t };
  assert.equal(await watch(parseArgs(["--issue", "1"]), { ...base, fetch: async () => ({ status: 401, headers: hdrs() }) }), "auth");
  t = 0;
  const ok = async () => ({ status: 304, headers: hdrs({ "x-ratelimit-remaining": 4000 }) });
  assert.equal(await watch(parseArgs(["--issue", "1", "--minutes", "1"]), { ...base, fetch: ok }), "time");
});

test("parseArgs refuses a typo'd number instead of defaulting it or storing NaN (#10976)", () => {
  for (const [k, v] of [["--every", "not-a-number"], ["--every", "0"], ["--every", "-3"], ["--every", "2.5"], ["--minutes", "x"],
    ["--minutes", "0"], ["--exit-on", "x"], ["--exit-on", "1e3"], ["--exit-on", ""]])
    assert.throws(() => parseArgs(["--issue", "1", k, v]), new RegExp(k), `${k} ${v}`);
  assert.throws(() => parseArgs(["--issue", "1", "--exit-on"]), /--exit-on/, "a missing value");
  const o = parseArgs(["--issue", "1", "--every", "10", "--minutes", "30", "--exit-on", "7628455127"]);
  assert.deepEqual([o.every, o.minutes, o.exitOn], [10, 30, 7628455127]);
  assert.deepEqual([parseArgs(["--issue", "1"]).every, parseArgs(["--issue", "1"]).minutes, parseArgs(["--issue", "1"]).exitOn], [5, 60, null]);
});

test("watch: a 200 whose body will not parse is one error, and the loop keeps going (#10976)", async () => {
  let t = 0;
  const errs = [], lines = [];
  const pages = [
    { status: 200, headers: hdrs({ etag: '"e1"' }), json: async () => { throw new SyntaxError("Unexpected token < in JSON"); } },
    { status: 200, headers: hdrs({ etag: '"e2"' }), json: async () => [C(12, fence({ re: 11, cmd: "frames", ok: true }), "2026-11-25T12:00:30Z")] },
  ];
  const calls = [];
  const why = await watch(parseArgs(["--issue", "1", "--since", "2026-11-25T12:00:00Z", "--exit-on", "11"]), {
    token: TOKEN, fetch: async (url, opts) => { calls.push(opts); return pages.shift(); },
    out: (s) => lines.push(s), err: (s) => errs.push(s), sleep: async (ms) => { t += ms; }, now: () => t, maxPolls: 5,
  });
  assert.equal(why, "exit-on", "the bad body did not reject watch()");
  assert.equal(errs.filter((l) => /^bad response body: /.test(l)).length, 1, "one error recorded");
  assert.equal(calls[1].headers["If-None-Match"], undefined, "the bad body's ETag is not kept");
  assert.equal(lines.length, 1);
});
