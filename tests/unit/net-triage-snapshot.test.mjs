/* tools/net/triage-snapshot.mjs: the VS FRIEND / phone-pad triage. Pins the TURN-config read (the four localStorage
   keys + TURN_API, as js/net/ice.js reads them), the candidate-type parse, the one-layer classifier over saved
   snapshots, that the page expressions parse and never carry the TURN credential, and the flags. No browser. */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { ROOT } from "../helpers/root.mjs";
const SRC = "tools/net/triage-snapshot.mjs";   // the expressions are built there
import { gameExpr, padExpr, turnApiConst, turnConfig, candTypes, classify, parseArgs, main } from "../../tools/net/triage-snapshot.mjs";

test("turnApiConst reads the shipped TURN_API from the real js/net/ice.js", () => {
  assert.equal(turnApiConst(fs.readFileSync(path.join(ROOT, "js/net/ice.js"), "utf8")), "");
  assert.equal(turnApiConst('const TURN_API = "https://x/creds";'), "https://x/creds");
  assert.equal(turnApiConst("nothing"), null);
});

test("turnConfig: stun-only by default; each source the game honours makes it relay", () => {
  assert.deepEqual(turnConfig({}, ""), { mode: "stun-only", sources: [] });
  assert.equal(turnConfig({ turn: { urls: "turn:h:3478" } }).mode, "relay");
  assert.equal(turnConfig({ turn: { urls: ["stun:h:3478"] } }).mode, "stun-only", "a STUN url is not a relay");
  assert.equal(turnConfig({ turnApi: "https://api/creds" }).mode, "relay");
  assert.equal(turnConfig({ turnApi: "http://evil/creds" }).mode, "stun-only", "a non-https API is ignored, as configuredTurnApi does");
  assert.equal(turnConfig({ turnApi: "http://localhost:8080/c" }).mode, "relay", "loopback http is allowed");
  assert.equal(turnConfig({}, "https://shipped").sources[0], "TURN_API https://shipped");
  assert.equal(turnConfig({ freeTurn: "true" }).mode, "relay");
  assert.equal(turnConfig({ freeTurn: "1" }).mode, "stun-only", "only the string true opts in");
  assert.equal(turnConfig({ turn: "unparsable" }).mode, "stun-only");
});

test("candTypes reads the typ of each lobbySdp types entry", () => {
  assert.deepEqual(candTypes(["192.168.1.2 5000 typ host", "1.2.3.4 6000 typ srflx", "9.9.9.9 3478 typ relay", "x 1 typ host"]), ["host", "relay", "srflx"]);
  assert.deepEqual(candTypes(null), []);
});

const base = { page: "game", net: { active: false }, lobby: { available: true, connected: false, pending: false, statusText: "Waiting" }, sdp: { ok: false, error: "no_connection" }, ice: {}, logs: [] };
const at = (o) => ({ ...base, ...o });

test("classify names one layer per workflow step 1", () => {
  assert.equal(classify(at({ lobby: { available: false } })).layer, "lobby");
  assert.equal(classify(at({})).layer, "signalling", "nothing crossed");
  assert.equal(classify(at({ lobby: { ...base.lobby, pending: true } })).layer, "signalling");
  assert.equal(classify(at({ sdp: { ok: true, ice: "new", conn: "new", localTypes: ["a 1 typ host"], remoteTypes: [] } })).layer, "signalling", "the answer never arrived");
  const stuck = classify(at({ sdp: { ok: true, ice: "checking", conn: "connecting", localTypes: ["a 1 typ host"], remoteTypes: ["b 2 typ srflx"] }, pairs: { pairs: [{ state: "in-progress" }] } }));
  assert.equal(stuck.layer, "ice-turn");
  assert.ok(stuck.findings.some((f) => /STUN-only is the shipped default/.test(f)));
  const packed = classify(at({ ice: { turn: { urls: "turn:h" } }, sdp: { ok: true, ice: "failed", conn: "failed", localTypes: ["r 1 typ relay"], remoteTypes: ["b 2 typ host"] } }));
  assert.ok(packed.findings.some((f) => /missing from what the peer sent/.test(f)));
  assert.equal(classify(at({ lobby: { ...base.lobby, connected: true, guests: 1 } })).layer, "lobby");
  assert.equal(classify(at({ net: { active: true, remotes: [] } })).layer, "game-wire");
  assert.equal(classify(at({ net: { active: true, remotes: [{}], digestMismatch: 2, digestMismatchWires: ["w1"] } })).findings[0], "desync: digestMismatch 2 (w1)");
  assert.equal(classify(at({ net: { active: true, remotes: [{}], stale: ["w1"], buffered: 3 } })).findings[0], 'remote car frozen: stale ["w1"], buffered 3 (§Rival never moves)');
  assert.equal(classify(at({ net: { active: true, role: "host", remotes: [{}], stale: [], buffered: 4 } })).layer, "ok");
});

test("classify adds the TURN line, the probe summary and recent net warnings", () => {
  const c = classify(at({ turn: { summary: "No TURN relay is configured — only STUN." }, logs: [{ level: "info", msg: "x" }, { level: "warn", msg: "ice restart" }] }));
  assert.ok(c.findings.some((f) => /^TURN: stun-only · probe: No TURN relay/.test(f)));
  assert.equal(c.findings.filter((f) => f === "net log warn: ice restart").length, 1);
  assert.ok(!c.findings.some((f) => /net log info/.test(f)));
});

test("classify reads a pad snapshot", () => {
  assert.equal(classify({ page: "pad", state: null }).layer, "pad");
  assert.equal(classify({ page: "pad", state: { linked: false }, status: "Room not found" }).layer, "signalling");
  assert.equal(classify({ page: "pad", state: { linked: true, sensorOn: true } }).layer, "ok");
});

/** Runs the game-page expression in a VM against a stub __apex and localStorage. */
async function runGame(expr, store) {
  let probed = 0;
  const pc = { secret: "pc" };
  const __apex = {
    net: () => ({ active: false }),
    lobby: () => ({ available: true, role: "host", statusText: "Waiting", connected: false, guests: 0, pending: true, wire: null, shown: true }),
    lobbySdp: () => ({ ice: "checking", conn: "connecting", localTypes: ["a 1 typ host"], remoteTypes: [], local: "v=0 SDP", remote: null, _pc: pc }),
    lobbyPairs: async () => ({ ice: "checking", pairs: [] }),
    turnProbe: async () => { probed++; return { ok: false, summary: "No TURN relay is configured — only STUN." }; },
    logs: () => Array.from({ length: 25 }, (_, i) => ({ level: "warn", msg: "m" + i })),
  };
  const localStorage = { getItem: (k) => (k in store ? store[k] : null) };
  // JSON round trip: what evaluate_script hands back (and no cross-realm prototypes for deepEqual).
  const r = JSON.parse(JSON.stringify(await vm.runInContext(expr, vm.createContext({ __apex, localStorage }), { filename: path.join(ROOT, SRC) })));
  return { r, probed };
}

test("the game-page expression snapshots without the SDP, the RTCPeerConnection or the TURN credential", async () => {
  const store = { "apex26.turn": JSON.stringify({ urls: "turn:h:3478", username: "u", credential: "SECRET" }), "apex26.freeTurn": "true" };
  const { r, probed } = await runGame(gameExpr(), store);
  assert.equal(probed, 1);
  assert.equal(r.page, "game");
  assert.deepEqual(r.ice.turn, { urls: "turn:h:3478" }, "apex26.turn reduced to its urls");
  assert.equal(JSON.stringify(r).indexOf("SECRET"), -1);
  assert.deepEqual(Object.keys(r.sdp).sort(), ["conn", "ice", "localTypes", "ok", "remoteTypes"], "no raw SDP, no _pc");
  assert.equal(r.logs.length, 20);
  assert.equal(classify(r).layer, "signalling", "the snapshot feeds the classifier");
  assert.equal((await runGame(gameExpr({ probe: false }), {})).probed, 0, "--no-probe skips turnProbe");
  assert.equal((await runGame(gameExpr(), { "apex26.turn": "{bad" })).r.ice.turn, "unparsable");
});

test("the pad expression reads __apexPad.state() and #status", () => {
  const ctx = vm.createContext({ window: { __apexPad: 1 }, __apexPad: { state: () => ({ linked: true }) }, document: { getElementById: () => ({ textContent: "Linked" }) } });
  const r = JSON.parse(JSON.stringify(vm.runInContext(padExpr(), ctx, { filename: path.join(ROOT, SRC) })));
  assert.deepEqual([r.page, r.state.linked, r.status], ["pad", true, "Linked"]);
});

test("parseArgs and main --from (an evaluate_script envelope too)", () => {
  assert.throws(() => parseArgs([]), /--page-expr or --from/);
  assert.throws(() => parseArgs(["--pad", "--from", "f"]), /go with --page-expr/);
  assert.throws(() => parseArgs(["--x"]), /unknown/);
  const dir = mkTmpDir("net-triage-");
  const f = path.join(dir, "snap.json");
  fs.writeFileSync(f, JSON.stringify({ result: at({ lobby: { available: false } }) }));
  const out = [];
  assert.equal(main(["--from", f, "--json"], { log: (s) => out.push(s), error: () => {}, iceSrc: 'const TURN_API = "";' }), 0);
  assert.equal(JSON.parse(out[0]).layer, "lobby");
  assert.equal(main(["--from", path.join(dir, "none.json")], { log: () => {}, error: () => {} }), 1);
  const ex = [];
  assert.equal(main(["--page-expr", "--pad"], { log: (s) => ex.push(s), error: () => {} }), 0);
  assert.equal(ex[0], padExpr());
});
