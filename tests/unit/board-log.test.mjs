// board-log (#10556): one launch row on the live Board block's models: line, one PATCH, and a second identical call
// writes nothing. No network: `api` is a stub client holding the #1780 comments.
import test from "node:test";
import assert from "node:assert/strict";
import { main, parseArgs, launchRow, appendToBlock, liveBlock, readbackHasRow, setFleetLine, fetchBoard, foreignBlockRefusal, orchestratorSeat } from "../../tools/ci/board-log.mjs";
import { parseOrchestratorBlocks } from "../../tools/ci/lib/roles.mjs";
// Hermetic: the block readers pick an account from APEX_ACCOUNT / APEX_ORCH_ENV (lib/roles.mjs blockScope), which an
// orchestrator container sets; the fixtures are the default account's. Each test file is its own process.
delete process.env.APEX_ACCOUNT;
delete process.env.APEX_ORCH_ENV;

const block = (session, at, extra = "") => [
  "Rotation note.", "", "```orchestrator", `session: ${session}`, "account: brycejmurrin", "env-role: orchestrator",
  "triggers: trig_01AAA, trig_01BBB", "lineage: 1/8", "watch: none", ...(extra ? [extra] : []),
  "predecessor: session_01OLD", `at: ${at}`, "```", "", "trailer",
].join("\n");

const stub = (bodies) => {
  const comments = bodies.map((body, i) => ({ id: 100 + i, body }));
  const calls = [];
  const api = (p, o = {}) => {
    calls.push([o.method || "GET", p]);
    if (p === "issues/1780") return { json: { comments: comments.length } };
    if (p.startsWith("issues/1780/comments")) return { json: comments.map((c) => ({ ...c })) };
    const m = /^issues\/comments\/(\d+)$/.exec(p);
    const c = m && comments.find((x) => x.id === Number(m[1]));
    if (!c) return { error: "HTTP 404" };
    if (o.method === "PATCH") { c.body = o.body.body; return { json: { ...c } }; }
    return { json: { ...c } };
  };
  return { api, calls, comments, patches: () => calls.filter(([m]) => m === "PATCH") };
};
const modelsLine = (body) => body.split("\n").find((l) => l.startsWith("models:"));
const lineAfter = (body, key) => { const ls = body.split("\n"); return ls[ls.findIndex((l) => l.startsWith(key)) + 1]; };
const run = (s, argv, env = {}) => { const out = []; const code = main(argv, { api: s.api, log: (l) => out.push(l), env }); return { code, out }; };
const ARGS = ["--launch", "10556", "--model", "inherited", "--session", "session_01NEW", "--why", "CI tooling"];

test("appends one row to the newest block's models: line and PATCHes only that comment", () => {
  const s = stub([
    block("session_01A", "2026-12-10T06:00:00Z", "models: #1 sonnet — old (session_01X)"),
    block("session_01B", "2026-12-10T18:00:00Z", "models: #10552 inherited — CI tooling (session_01Y)"),
  ]);
  const r = run(s, ARGS);
  assert.equal(r.code, 0, r.out.join("\n"));
  assert.deepEqual(s.patches(), [["PATCH", "issues/comments/101"]]);
  assert.equal(modelsLine(s.comments[1].body), "models: #10552 inherited — CI tooling (session_01Y); #10556 inherited — CI tooling (session_01NEW)");
  assert.equal(s.comments[0].body, block("session_01A", "2026-12-10T06:00:00Z", "models: #1 sonnet — old (session_01X)"));
  assert.equal(s.comments[1].body.split("\n").at(-1), "trailer");
  const { blocks, problems } = parseOrchestratorBlocks([s.comments[1].body]);
  assert.deepEqual(problems, []);
  assert.equal(blocks[0].session, "session_01B");
  assert.equal(r.out.at(-1), "= board-log appended — #10556 inherited — CI tooling (session_01NEW) (comment 101)");
});

test("running twice with the same arguments changes nothing the second time", () => {
  const s = stub([block("session_01B", "2026-12-10T18:00:00Z", "models: #10552 inherited — CI tooling (session_01Y)")]);
  assert.equal(run(s, ARGS).code, 0);
  const after = s.comments[0].body;
  const second = run(s, ARGS);
  assert.equal(second.code, 0);
  assert.equal(s.patches().length, 1);
  assert.equal(s.comments[0].body, after);
  assert.equal(second.out.at(-1).split(" — ")[0], "= board-log unchanged");
  // A different --why for the same launch and session is still the same row.
  assert.equal(run(s, [...ARGS.slice(0, 6), "--why", "other words"]).code, 0);
  assert.equal(s.patches().length, 1);
});

test("a relaunch under a new session is a new row", () => {
  const s = stub([block("session_01B", "2026-12-10T18:00:00Z", "models: #10556 inherited — CI tooling (session_01OLDW)")]);
  assert.equal(run(s, ARGS).code, 0);
  assert.equal(s.patches().length, 1);
  assert.equal(modelsLine(s.comments[0].body), "models: #10556 inherited — CI tooling (session_01OLDW); #10556 inherited — CI tooling (session_01NEW)");
});

test("a block with no models: line gets one before predecessor:", () => {
  const s = stub([block("session_01B", "2026-12-10T18:00:00Z")]);
  assert.equal(run(s, ["--launch", "plan-10241", "--model", "sonnet", "--session", "session_01NEW"]).code, 0);
  assert.equal(lineAfter(s.comments[0].body, "watch:"), "models: plan-10241 sonnet (session_01NEW)");
  assert.equal(lineAfter(s.comments[0].body, "models:"), "predecessor: session_01OLD");
});

test("--dry-run and a moved comment write nothing", () => {
  const s = stub([block("session_01B", "2026-12-10T18:00:00Z")]);
  assert.equal(run(s, [...ARGS, "--dry-run"]).code, 0);
  assert.equal(s.patches().length, 0);
  const moved = stub([block("session_01B", "2026-12-10T18:00:00Z")]);
  const orig = moved.api;
  let reads = 0;
  moved.api = (p, o = {}) => {
    if (p === "issues/comments/100" && !o.method && reads++ === 0) return { json: { id: 100, body: "edited meanwhile" } };
    return orig(p, o);
  };
  const r = run(moved, ARGS);
  assert.equal(r.code, 3);
  assert.equal(moved.patches().length, 0);
  assert.equal(r.out.at(-1), "board-log: comment 100 changed since the read; nothing written (run again)");
});

test("refusals: missing or malformed arguments, no block", () => {
  assert.equal(parseArgs(["--launch", "1", "--model", "sonnet"]).error, "--session is required");
  assert.equal(parseArgs(["--launch", "1", "--model", "sonnet", "--session", "abc"]).error, '--session "abc" is not a session_… id');
  assert.equal(parseArgs([...ARGS.slice(0, 6), "--why", "a; b"]).error, "--why may not hold ; ( ) ` or a newline (row separators)");
  assert.equal(launchRow({ launch: "#7", model: "haiku", session: "session_01Z" }), "#7 haiku (session_01Z)");
  assert.equal(appendToBlock("models: #7 haiku (session_01Z)", { launch: "7", model: "haiku", session: "session_01Z" }).changed, false);
  assert.equal(liveBlock([{ id: 1, body: "no block" }]).error, "no ```orchestrator block on #1780");
  const s = stub(["plain comment"]);
  assert.equal(run(s, ARGS).code, 1);
  assert.equal(s.patches().length, 0);
  // #15020 R9: a refused --why prints the refusal alone (the USAGE after it buried it), and the usage names the limit.
  const paren = run(stub([block("session_01B", "2026-12-10T18:00:00Z")]), [...ARGS.slice(0, 6), "--why", "retry (2nd)"]);
  assert.equal(paren.code, 1);
  assert.deepEqual(paren.out, ["board-log: --why may not hold ; ( ) ` or a newline (row separators) (--help prints the usage)"]);
  const help = run(stub([]), ["--help"]).out.join("\n").split("\n");
  assert.equal(help[0], 'usage: node tools/ci/board-log.mjs --launch <n|slug> --model <m> --session <session_…> [--why "<text>"] [--account <key>] [--dry-run]');
  assert.equal(help[2], "  --launch and --why take no ; ( ) ` or newline (they separate rows on the models: line; write [ ] for brackets).");
});

// #15020 R21: an APEX_ACCOUNT that is no fleet-roles key gave a null scope, and a null scope reads EVERY account's
// blocks, so the row landed on whichever account's block was newest. Now an unresolvable account writes nothing, and
// --account names the account outright.
test("--account scopes the write; an unresolvable account (flag or APEX_ACCOUNT) is refused before any read", async () => {
  const j = JSON.parse((await import("node:fs")).readFileSync(new URL("../data/fleet-roles.json", import.meta.url), "utf8"));
  const other = Object.keys(j.accounts).find((k) => k !== j.default);
  const blk = (session, account, at) => `\`\`\`orchestrator\nsession: ${session}\naccount: ${account}\nenv-role: orchestrator\ntriggers: none\nat: ${at}\n\`\`\``;
  const bodies = () => [blk("session_mine", other, "2026-12-12T01:00:00Z"), blk("session_theirs", j.default, "2026-12-12T02:00:00Z")];
  const go = (s, argv, env = {}) => { const out = []; const code = main(argv, { api: s.api, log: (l) => out.push(l), env }); return { code, out }; };
  assert.equal(parseArgs([...ARGS, "--account", other]).account, other);
  const bad = stub(bodies());
  const r = go(bad, ARGS, { APEX_ACCOUNT: "no-such-account" });
  assert.equal(r.code, 1, r.out.join("\n"));
  assert.equal(bad.calls.length, 0, "refused before the Board is read");
  assert.deepEqual(r.out, [`board-log: account "no-such-account" (APEX_ACCOUNT) is not in tests/data/fleet-roles.json (${Object.keys(j.accounts).join(" | ")}); nothing written (pass --account <key> or fix APEX_ACCOUNT)`]);
  const flag = stub(bodies());
  assert.equal(go(flag, [...ARGS, "--account=nope"]).code, 1);
  assert.equal(flag.calls.length, 0);
  const mine = stub(bodies());
  assert.equal(go(mine, [...ARGS, "--account", other]).code, 0);
  assert.deepEqual(mine.patches(), [["PATCH", "issues/comments/100"]], "the named account's block, though the other is newer");
  const dflt = stub(bodies());
  assert.equal(go(dflt, ARGS).code, 0);
  assert.deepEqual(dflt.patches(), [["PATCH", "issues/comments/101"]]);
});

test("parallel orchestrators: the live block is this account's newest, never another account's (2026-12-12)", async () => {
  const j = JSON.parse((await import("node:fs")).readFileSync(new URL("../data/fleet-roles.json", import.meta.url), "utf8"));
  const other = Object.keys(j.accounts).find((k) => k !== j.default);
  const blk = (session, account, at) => `\`\`\`orchestrator\nsession: ${session}\naccount: ${account}\nenv-role: orchestrator\ntriggers: none\nat: ${at}\n\`\`\``;
  const comments = [{ id: 1, body: blk("session_mine", other, "2026-12-12T01:00:00Z") }, { id: 2, body: blk("session_theirs", "brycejmurrin", "2026-12-12T02:00:00Z") }];
  assert.equal(liveBlock(comments).block.session, "session_theirs", "no scope: the newest of all");
  assert.equal(liveBlock(comments, { key: other, json: j }).block.session, "session_mine");
  assert.equal(liveBlock(comments, { key: j.default, json: j }).block.session, "session_theirs");
});

// #12833 T5: the readback checks the row, not the byte-exact body it PATCHed.
test("readbackHasRow: the row on the live block's models: line, whatever GitHub did to the rest of the body", () => {
  const args = { launch: "10556", model: "inherited", session: "session_01NEW", why: "CI tooling" };
  const written = appendToBlock(block("session_01B", "2026-12-10T18:00:00Z", "models: #1 sonnet — old (session_01X)"), args).text;
  assert.equal(readbackHasRow(written, args), true);
  assert.equal(readbackHasRow(written.replace(/\n/g, "\r\n") + "  \n", args), true, "CRLF and trailing whitespace");
  const raced = written.replace(/(models: .*)/, "$1; #12000 sonnet — later (session_01Z)");
  assert.equal(readbackHasRow(raced, args), true, "another row landed after ours");
  assert.equal(readbackHasRow(block("session_01B", "2026-12-10T18:00:00Z", "models: #1 sonnet — old (session_01X)"), args), false);
  assert.equal(readbackHasRow(written, { ...args, session: "session_01OTHER" }), false);
  assert.equal(readbackHasRow("", args), false);
  assert.equal(readbackHasRow(undefined, args), false);
});

test("a PATCH whose readback body GitHub normalised still reports appended (#12833 T5)", () => {
  const s = stub([block("session_01B", "2026-12-10T18:00:00Z", "models: #10552 inherited — CI tooling (session_01Y)")]);
  const api = (p, o = {}) => {
    const r = s.api(p, o);
    // GitHub strips the trailing newline/space of a body and another orchestrator row lands right after our PATCH.
    if (!o.method && /^issues\/comments\//.test(p) && s.patches().length) {
      return { json: { ...r.json, body: r.json.body.replace(/(models: .*)/, "$1; #9 sonnet — race (session_01R)").trimEnd() + "\r\n" } };
    }
    return r;
  };
  const out = [];
  const code = main(ARGS, { api, log: (l) => out.push(l) });
  assert.equal(code, 0, out.join("\n"));
  assert.equal(out.at(-1), "= board-log appended — #10556 inherited — CI tooling (session_01NEW) (comment 100)");
});

// Retro R10 B1 (#13426): the block named shepherd 4 while shepherd 6 ran; `--fleet` rewrites that line in one PATCH.
test("--fleet shepherd rewrites the live block's shepherd: line; a repeat writes nothing", () => {
  const s = stub([block("session_01A", "2026-12-10T06:00:00Z", "shepherd: session_01OLD4"), block("session_01B", "2026-12-10T18:00:00Z", "shepherd: session_01SHEP4 (shepherd 4)")]);
  const r = run(s, ["--fleet", "shepherd", "session_01SHEP6"]);
  assert.equal(r.code, 0, r.out.join("\n"));
  assert.deepEqual(s.patches(), [["PATCH", "issues/comments/101"]]);
  assert.equal(r.out.at(-1), "= board-log set — shepherd: session_01SHEP6 (comment 101)");
  assert.equal(parseOrchestratorBlocks([s.comments[1].body]).blocks[0].shepherd, "session_01SHEP6");
  assert.equal(parseOrchestratorBlocks([s.comments[0].body]).blocks[0].shepherd, "session_01OLD4");
  const again = run(s, ["--fleet", "shepherd", "--session", "session_01SHEP6"]);
  assert.equal(again.out.at(-1).split(" — ")[0], "= board-log unchanged");
  assert.equal(s.patches().length, 1);
});

test("--fleet sentinel adds a missing line before predecessor:; a legacy reviewer: line becomes shepherd:", () => {
  const added = setFleetLine(["session: session_01B", "predecessor: session_01OLD", "at: 2026-12-10T18:00:00Z"].join("\n"), { fleet: "sentinel", session: "session_01S" });
  assert.deepEqual(added.text.split("\n"), ["session: session_01B", "sentinel: session_01S", "predecessor: session_01OLD", "at: 2026-12-10T18:00:00Z"]);
  const legacy = setFleetLine("reviewer: session_01R\nat: x", { fleet: "shepherd", session: "session_01R" });
  assert.deepEqual([legacy.changed, legacy.text], [true, "shepherd: session_01R\nat: x"]);
  assert.equal(setFleetLine("sentinel: session_01S (sentinel 3)\nat: x", { fleet: "sentinel", session: "session_01S" }).changed, false);
  const bad = [["--fleet", "watcher", "session_01S"], ["--fleet", "sentinel"], ["--fleet", "sentinel", "session_01S", "--model", "x"]];
  assert.deepEqual(bad.map((a) => typeof parseArgs(a).error), ["string", "string", "string"]);
  const s = stub([block("session_01B", "2026-12-10T18:00:00Z")]);
  assert.equal(run(s, ["--fleet", "sentinel", "session_01S", "--dry-run"]).out.at(-1), "= board-log dry-run — would set on comment 100: sentinel: session_01S");
  assert.equal(s.patches().length, 0);
});

// #13084: a paginated stub that honours per_page/page like GitHub; `onPage(p)` runs before a page is served.
const paged = (bodies, onPage = () => {}) => {
  const comments = bodies.map((body, i) => ({ id: 100 + i, body }));
  const calls = [];
  const api = (p, o = {}) => {
    calls.push([o.method || "GET", p]);
    if (p === "issues/1780") return { json: { comments: comments.length } };
    const pm = /^issues\/1780\/comments\?per_page=(\d+)&page=(\d+)$/.exec(p);
    if (pm) {
      const [per, page] = [Number(pm[1]), Number(pm[2])];
      onPage(page, comments);
      return { json: comments.slice((page - 1) * per, page * per).map((c) => ({ ...c })) };
    }
    const m = /^issues\/comments\/(\d+)$/.exec(p);
    const c = m && comments.find((x) => x.id === Number(m[1]));
    if (!c) return { error: "HTTP 404" };
    if (o.method === "PATCH") { c.body = o.body.body; return { json: { ...c } }; }
    return { json: { ...c } };
  };
  return { api, calls, comments, patches: () => calls.filter(([m]) => m === "PATCH"), pageReads: () => calls.filter(([, p]) => p.includes("comments?")).map(([, p]) => Number(p.split("page=").pop())) };
};
const filler = (n) => Array.from({ length: n }, (_, i) => `chatter ${i}`);

test("m1: a comment posted mid-read on a page boundary is read, not skipped or fatal (#13084)", () => {
  // 200 comments: the count names 2 pages; one more lands before page 2 is served, so page 2 is full and page 3 holds it.
  const late = block("session_01LATE", "2026-12-17T20:00:00Z");
  let grown = false;
  const s = paged([...filler(150), block("session_01B", "2026-12-10T18:00:00Z"), ...filler(49)], (page, cs) => {
    if (page === 2 && !grown) { grown = true; cs.push({ id: 100 + cs.length, body: late }); }
  });
  const r = fetchBoard({ api: s.api });
  assert.equal(r.error, undefined, r.error);
  assert.equal(r.comments.at(-1).body, late, "the mid-read comment is in the read");
  assert.equal(liveBlock(r.comments).block.session, "session_01LATE");
  const run2 = paged([...filler(199), block("session_01B", "2026-12-10T18:00:00Z")]);
  const g = run2.api;
  let added = false;
  run2.api = (p, o) => { if (!added && p.includes("page=2")) { added = true; run2.comments.push({ id: 999, body: "posted mid-read" }); } return g(p, o); };
  const out = [];
  assert.equal(main(ARGS, { api: run2.api, log: (l) => out.push(l) }), 0, out.join("\n"));
  assert.equal(run2.patches().length, 1);
});

test("finds the live block on a Board with 25+ pages; no 20-page cap (#13461)", () => {
  const n = 2501;
  const s = paged([...filler(2500), block("session_01NOW", "2026-12-17T18:00:00Z")]);
  assert.equal(s.comments.length, n);
  assert.equal(Math.ceil(n / 100), 26, "fixture is 26 pages");
  const r = fetchBoard({ api: s.api });
  assert.equal(r.error, undefined, r.error);
  assert.equal(liveBlock(r.comments).block.session, "session_01NOW");
  const out = [];
  assert.equal(main(ARGS, { api: s.api, log: (l) => out.push(l) }), 0, out.join("\n"));
  assert.match(modelsLine(s.comments[2500].body), /#10556 inherited — CI tooling \(session_01NEW\)$/);
  assert.ok(s.pageReads().length <= 3, `tail read, not all pages: ${s.pageReads()}`);
});

test("m2: a Board past 2000 comments still finds the newest block, reading only its tail (#13084)", () => {
  const s = paged([block("session_01OLD", "2026-12-01T00:00:00Z"), ...filler(2098), block("session_01NOW", "2026-12-17T18:00:00Z"), "trailing chatter"]);
  assert.equal(s.comments.length, 2101);
  const out = [];
  assert.equal(main(ARGS, { api: s.api, log: (l) => out.push(l) }), 0, out.join("\n"));
  assert.deepEqual(s.patches(), [["PATCH", `issues/comments/${100 + 2099}`]]);
  assert.match(modelsLine(s.comments[2099].body), /#10556 inherited — CI tooling \(session_01NEW\)$/);
  assert.deepEqual(s.pageReads(), [22, 21], "two pages read, not 22");
  // The block two pages back: the read walks back until it holds one.
  const back = paged([...filler(1900), block("session_01BACK", "2026-12-17T18:00:00Z"), ...filler(200)]);
  const r = fetchBoard({ api: back.api });
  assert.equal(r.partial, true);
  assert.equal(liveBlock(r.comments).block.session, "session_01BACK");
  assert.deepEqual(back.pageReads(), [22, 21, 20]);
  // No block at all: the whole Board is read (no page cap) and the count must be met.
  const none = paged(filler(2101));
  const all = fetchBoard({ api: none.api });
  assert.equal(all.comments.length, 2101);
  assert.equal(all.partial, false);
});

test("fetchBoard refusals: a short full read, an unordered page, endless growth (#13084)", () => {
  const short = paged(filler(150));
  const sa = short.api;
  short.api = (p, o) => (p === "issues/1780" ? { json: { comments: 160 } } : sa(p, o));
  assert.equal(fetchBoard({ api: short.api }).error, "incomplete Board read (150 of 160)");
  const dup = paged(filler(150));
  const da = dup.api;
  dup.api = (p, o) => { const r = da(p, o); if (p.endsWith("page=1")) r.json.push({ ...r.json[0] }); return r; };
  assert.match(fetchBoard({ api: dup.api }).error, /unordered Board comment/);
  const full = (p) => (p === "issues/1780" ? { json: { comments: 100 } } : { json: Array.from({ length: 100 }, (_, i) => ({ id: Number(p.split("page=").pop()) * 1000 + i, body: "x" })) });
  assert.match(fetchBoard({ api: full }).error, /grew past 5 pages/);
});

test("m3: a CRLF Board comment round-trips with only the models: line changed (#13084)", () => {
  const crlf = block("session_01B", "2026-12-10T18:00:00Z", "models: #10552 inherited — CI tooling (session_01Y)").replace(/\n/g, "\r\n");
  const s = paged([crlf]);
  const out = [];
  assert.equal(main(ARGS, { api: s.api, log: (l) => out.push(l) }), 0, out.join("\n"));
  const after = s.comments[0].body;
  const want = crlf.replace("(session_01Y)", "(session_01Y); #10556 inherited — CI tooling (session_01NEW)");
  assert.equal(after, want, "CRLF kept everywhere, one line changed");
  assert.equal(after.split("\r\n").length, crlf.split("\r\n").length);
  // A second run sees the row and writes nothing.
  assert.equal(main(ARGS, { api: s.api, log: (l) => out.push(l) }), 0);
  assert.equal(s.patches().length, 1);
  assert.equal(out.at(-1).split(" — ")[0], "= board-log unchanged");
});

// #15015 m2: a seat with no block of its own appended its launches to the previous seat's block.
test("--launch refuses another session's block from an orchestrator seat", () => {
  const bodies = () => [block("session_01B", "2026-12-19T18:00:00Z", "models: #1 sonnet — old (session_01X)")];
  const seat = (id, o = {}) => ({ APEX_ROLE: "orchestrator", CLAUDE_CODE_REMOTE_SESSION_ID: id, ...o });
  const s = stub(bodies());
  for (const argv of [ARGS, [...ARGS, "--dry-run"]]) {
    const r = run(s, argv, seat("session_01SEAT"));
    assert.equal(r.code, 1, r.out.join("\n"));
    assert.ok(r.out.at(-1).startsWith("board-log: the live block on #1780 is session_01B's, not this orchestrator seat's (session_01SEAT): post your block first"), r.out.at(-1));
  }
  assert.deepEqual(s.patches(), [], "nothing written into the previous seat's block");
  for (const own of ["session_01B", "cse_01B"]) {
    const mine = stub(bodies());
    assert.equal(run(mine, ARGS, seat(own)).code, 0, `the seat's own block (${own})`);
    assert.equal(mine.patches().length, 1);
  }
  const worker = stub(bodies());
  assert.equal(run(worker, ARGS, { CLAUDE_CODE_REMOTE_SESSION_ID: "session_01W" }).code, 0, "a non-orchestrator caller writes as before");
  const child = stub(bodies());
  assert.equal(run(child, ARGS, seat("session_01W", { CLAUDE_CODE_CHILD_SESSION: "1" })).code, 0, "a child session with APEX_ROLE inherited is no seat");
  assert.equal(run(stub(bodies()), ARGS, seat("session_01W", { CLAUDE_CODE_CHILD_SESSION: "1", APEX_ORCH_ENV: "env_01abcdef" })).code, 1, "a child launched as an orchestrator is a seat");
  const fleet = stub(bodies());
  assert.equal(run(fleet, ["--fleet", "sentinel", "session_01S"], seat("session_01SEAT")).code, 0, "--fleet is the fleet successor's own line");
  assert.equal(foreignBlockRefusal("session_01B", seat("")), null, "a seat that cannot name itself is not refused");
  assert.equal(orchestratorSeat({ APEX_ROLE: "worker" }), false);
});
