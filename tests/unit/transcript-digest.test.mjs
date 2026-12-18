// transcript-digest — the redacted digest store for fleet transcript reviews: a hand-built list_events page with a
// secret, an email, a URL and a home path in its commands must come out as numbers and names only; --check finds a
// leak in a file; a misattributed or pageless session is UNREAD, never data. Pure functions + two CLI runs, < 1 s.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { redact, leaks, turnTiming, digestSession, renderSession, renderSlice, parseArgs } from "../../tools/ci/transcript-digest.mjs";
import { attribution } from "../../tools/ci/session-transcript.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { nodeRun } from "../helpers/node-run.mjs";

const TOOL = "tools/ci/transcript-digest.mjs";
const line = (text, prefix) => text.split("\n").find((l) => l.startsWith(prefix));
const hits = (text, words) => words.filter((w) => text.indexOf(w) >= 0);
const ev = (s, k, body) => ({ created_at: `2026-12-10T10:${String(s).padStart(2, "0")}:00Z`, [k]: { uuid: `r${s}`, internal_anthropic_catchall: body } });
const use = (id, name, input) => ({ message: { content: [{ type: "tool_use", id, name, input }] } });
const FAKE_TOKEN = `ghp_${"a1B2".repeat(6)}`;
const events = [
  ev(1, "user", { message: { role: "user", content: "PRIVATE PROMPT mail someone@example.com" } }),
  ev(2, "assistant", use("c1", "Bash", { command: `curl -H "Authorization: Bearer ${FAKE_TOKEN}" https://example.com/x` })),
  ev(3, "user", { message: { content: [{ type: "tool_result", tool_use_id: "c1", content: "PRIVATE TOOL OUTPUT" }] } }),
  ev(4, "assistant", use("c2", "Bash", { command: "node tools/ci/ci-watch.mjs --pr 12 --once" })),
  ev(5, "assistant", use("c3", "Bash", { command: "node tools/ci/ci-watch.mjs --pr 13 --once" })),
  ev(6, "assistant", use("c4", "Bash", { command: "git push --force origin x" })),
  ev(7, "user", { message: { content: [{ type: "tool_result", tool_use_id: "c4", is_error: true, content: "hook error: BLOCKED secret reason text" }] } }),
  ev(8, "assistant", use("c5", "Skill", { skill: "steward" })),
  ev(9, "assistant", { message: { content: [{ type: "text", text: "PRIVATE REPLY" }] } }),
  ev(10, "result", { subtype: "success", num_turns: 6, duration_ms: 120_000, total_cost_usd: 0.4 }),
  ev(30, "result", { subtype: "success", num_turns: 1, duration_ms: 60_000, total_cost_usd: 0.5 }),
];
const page = JSON.stringify({ ccr: { data: events, has_more: false } });
const sess = { id: "session_01Test", title: "ISSUE 1 · see https://example.com/t", role: "worker", model: "opus", status: "completed",
  created_at: "2026-12-10T10:00:00Z", updated_at: "2026-12-10T10:31:00Z", cost_usd: 0.5, pages: [] };

test("redact folds URLs, emails, tokens, bearer values, home paths and long hex; leaks names what is left", () => {
  const dirty = `see https://claude.ai/code/session_01X mail a.b@c.io ${FAKE_TOKEN} password=hunter2hunter2 /home/user/f1-game/x /root/.ccr ${"ab12".repeat(10)}`;
  assert.deepEqual(leaks(dirty).sort(), ["bearer", "email", "home-path", "long-hex", "token", "url"]);
  const clean = redact(dirty);
  assert.deepEqual(leaks(clean), []);
  assert.equal(clean, "see <url> mail <email> <secret> password <secret> <path> <path> <hex>");
  assert.equal(redact("session_01BEw9UJoKDR48ZDmtVML9YY node tools/ci/retro-stats.mjs"), "session_01BEw9UJoKDR48ZDmtVML9YY node tools/ci/retro-stats.mjs", "bare ids and repo paths survive");
});

test("turnTiming: active is the turns' own duration, idle is the gap between one turn's end and the next one's start", () => {
  const t = turnTiming(events);
  assert.deepEqual(t, { turns: 2, errorTurns: 0, shortTurns: 1, activeMin: 3, idleMin: 19, maxGapMin: 19 });
  assert.equal(turnTiming([]).turns, 0);
});

test("digestSession keeps counts, heads, shapes and skill names; no prompt, reply, output, command text or refusal text", () => {
  const d = digestSession(sess, [page]);
  assert.equal(d.calls, 5);
  assert.deepEqual(d.tools, [["Bash", 4], ["Skill", 1]]);
  assert.deepEqual(d.bash, [["node tools/ci/ci-watch.mjs", 2], ["curl", 1], ["git push", 1]]);
  assert.deepEqual(d.skills, [["steward", 1]]);
  assert.deepEqual(d.denials, [["hook · Bash · git push", 1]]);
  assert.deepEqual(d.shapes.map((s) => [s.shape, s.calls]), [["node tools/ci/ci-watch.mjs --once --pr", 2]]);
  assert.equal(d.wall_min, 31);
  assert.equal(d.title, "ISSUE 1 · see <url>");
  const text = renderSlice("worker-code", [d]) + JSON.stringify(d);
  assert.deepEqual(hits(text, ["PRIVATE", "example.com", FAKE_TOKEN, "secret reason", "--force", "someone@"]), [], "none of these may reach a digest");
  assert.deepEqual(leaks(text), []);
  assert.equal(line(renderSession(d), "- turns"), "- turns: 2 (0 errored, 1 of ≤ 3 steps) · active 3 min · idle between turns 19 min · longest gap 19 min");
});

test("#12323 digestSession drops out-of-span talk rows and still digests the in-span page", () => {
  const foreign = { created_at: "2026-12-09T08:00:00Z", user: { message: { role: "user", content: "PRIVATE FOREIGN" } } };
  const mixed = JSON.stringify({ ccr: { data: [foreign, ...events], has_more: false } });
  const d = digestSession(sess, [mixed]);
  assert.equal(d.unread, undefined);
  assert.equal(d.foreign_dropped, 1);
  assert.equal(d.calls, 5);
  assert.deepEqual(leaks(JSON.stringify(d)), []);
});

test("a session with no pages, or whose page belongs to another session, is UNREAD", () => {
  assert.equal(digestSession(sess, []).unread, "no saved pages");
  const wrong = digestSession({ ...sess, created_at: "2026-12-10T12:00:00Z", updated_at: "2026-12-10T13:00:00Z" }, [page]);
  assert.equal(wrong.unread, "MISATTRIBUTED: 11 event(s) before the session was created (2026-12-10T12:00:00Z)");
  assert.equal(wrong.calls, undefined);
  assert.equal(line(renderSession(wrong), "- UNREAD"), `- UNREAD: ${wrong.unread}`);
});

test("attribution: late housekeeping events are not evidence; a cost overage alone warns when one runtime id owns the pages", () => {
  const sid = (id) => (e) => { const k = Object.keys(e).find((x) => x !== "created_at"); e[k].internal_anthropic_catchall.session_id = id; return e; };
  const one = events.map((e) => sid("11111111-2222-3333-4444-555555555555")(structuredClone(e)));
  const archive = { created_at: "2026-12-10T11:30:00Z", control_request: { uuid: "x", internal_anthropic_catchall: { request: { subtype: "end_session" } } } };
  assert.equal(digestSession(sess, [JSON.stringify({ ccr: { data: [...events, archive] } })]).unread, undefined, "an archive event after updated_at");
  const cheap = digestSession({ ...sess, cost_usd: 0.3 }, [JSON.stringify({ ccr: { data: one } })]);
  assert.equal(cheap.unread, undefined);
  assert.deepEqual(cheap.warn, ["the page's cumulative cost $0.50 exceeds the session's $0.30"]);
  assert.equal(line(renderSession(cheap), "- warn"), `- warn: ${cheap.warn[0]}`);
  assert.equal(digestSession({ ...sess, cost_usd: 0.3 }, [page]).unread, `MISATTRIBUTED: ${cheap.warn[0]}`, "no runtime id: the cost check still refuses");
  const two = [...one.slice(0, 5), ...events.slice(5).map((e) => sid("99999999-2222-3333-4444-555555555555")(structuredClone(e)))];
  assert.deepEqual(attribution(two, sess).why, ["2 runtime session ids in the pages"]);
});

test("CLI: manifests → one <slice>.md each + index.json; --check exits 3 on a leak; usage errors exit 2", () => {
  const dir = mkTmpDir("transcript-digest-");
  const pagePath = path.join(dir, "page.txt");
  fs.writeFileSync(pagePath, page);
  fs.writeFileSync(path.join(dir, "m.json"), JSON.stringify({ slice: "worker-code", sessions: [{ ...sess, pages: [pagePath] }, { ...sess, id: "session_01None", pages: [] }] }));
  const out = path.join(dir, "out");
  const run = nodeRun(TOOL, [path.join(dir, "m.json"), "--out", out]);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), `= transcript-digest 2 session(s) in 1 slice(s) → ${out} · unread 1`);
  assert.deepEqual(fs.readdirSync(out).sort(), ["index.json", "worker-code.md"]);
  const md = fs.readFileSync(path.join(out, "worker-code.md"), "utf8");
  assert.deepEqual(hits(md, ["## session_01Test", "- UNREAD: no saved pages", dir]), ["## session_01Test", "- UNREAD: no saved pages"], "both sessions, and no page path in a digest");
  assert.equal(nodeRun(TOOL, ["--check", path.join(out, "worker-code.md")]).status, 0);
  const bad = nodeRun(TOOL, ["--check", pagePath]);
  assert.equal(bad.status, 3);
  assert.equal(bad.stdout.trim(), `= leak ${pagePath}: url, email, token, bearer\n= transcript-digest check 1 file(s), 1 with a leak`);
  assert.equal(nodeRun(TOOL).status, 2);
  assert.equal(nodeRun(TOOL, [path.join(dir, "m.json")]).status, 2, "a manifest needs --out or --json");
  assert.throws(() => parseArgs(["--nope"]));
  assert.deepEqual(parseArgs(["a.json", "--out=x"]), { files: ["a.json"], out: "x", json: false, check: false, help: false });
});

// #13551 K12: transcript-digest and session-transcript read one parser (tools/ci/lib/transcript-parse.mjs). The shared
// fixture is the saved page session-transcript's and retro-stats' tests already read; both tools must agree on it.
test("the shared fixture parses through the shared parser, and the digest agrees with session-transcript's rows", async () => {
  const lib = await import("../../tools/ci/lib/transcript-parse.mjs");
  const st = await import("../../tools/ci/session-transcript.mjs");
  const shared = fs.readFileSync(new URL("../fixtures/session-transcript/waits-wake-page.json", import.meta.url), "utf8");
  assert.equal(st.extractPage, lib.extractPage, "session-transcript re-exports the lib's parser, not a copy");
  const evs = lib.extractPage(shared).events;
  assert.equal(evs.length, 10);
  const d = digestSession({ id: "session_01Wake", created_at: "2026-12-17T19:00:00Z", updated_at: "2026-12-17T19:30:00Z" }, [shared]);
  const calls = st.normalize(evs).filter((r) => r.kind === "call");
  assert.equal(d.unread, undefined);
  assert.equal(d.calls, calls.length);
  assert.deepEqual(d.tools, [["Bash", 1]]);
  assert.deepEqual(d.bash, [["node tools/ci/tooling-fast.mjs", 1]]);
  assert.equal(lib.bodyOf(evs[0], lib.kindOf(evs[0])).message?.role, "user", "bodyOf unwraps internal_anthropic_catchall");
});
