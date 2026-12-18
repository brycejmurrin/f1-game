#!/usr/bin/env node
// rtc-e2e.mjs — a REAL WebRTC handshake between two pages.
// @doc A REAL WebRTC handshake between two pages (`npm run rtc:e2e`) — the one path the loopback transport cannot cover.
// @skill multiplayer-debug
//
//   node tools/net/rtc-e2e.mjs
//
// This covers the one path nothing else in the repo can: tests/unit/net-*.test.mjs
// run over the loopback transport, which has no SDP at all, and
// tests/specs/multiplayer-lobby.spec.js deliberately swaps in a fake transport
// because a real RTCPeerConnection never finishes ICE gathering in a sandboxed
// CI browser. So the offer/answer exchange, ICE negotiation and the two
// DataChannels actually opening were, until this existed, entirely unverified.
//
// It is NOT part of any npm test group, on purpose: it takes minutes on a
// loaded box (the invite alone can take 60 s here) and it depends on the
// machine's own network stack. CI runs it as the `rtc-e2e` job of ci.yml on
// ready PRs, the train and dispatches whose diff reaches js/net/ (routed by
// tools/ci/pick-tests.mjs STEP_RULES, #13163); a GitHub runner completes ICE on
// host/srflx candidates. By hand: after touching js/net/handshake.js or
// js/net/transport.js.
//
// It drives __apex.lobbyHost/lobbyJoin/lobbyAccept rather than clicking the
// lobby — click actionability fights the ~25 s the handshake genuinely takes,
// which would test the buttons rather than the wire. The buttons have their own
// spec.
//
// Exit 0 = a session came up on BOTH peers.
import { fileURLToPath } from "node:url";
import { launchChromium, shutdown, startStaticServer } from "../lib/harness.mjs";

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log("usage: node tools/net/rtc-e2e.mjs\n  A REAL WebRTC handshake between two headless pages (boots two Chromiums, ~10 s). Takes no flags.");
  process.exit(0);
}
// Refuse BEFORE starting the static server: launchChromium refuses under
// APEX_SUBAGENT too, but only after the server was already up (#5712, #11502).
if (process.env.APEX_SUBAGENT) {
  console.error("a subagent never starts a browser (AGENTS.md rule 10; APEX_SUBAGENT is set): report rtc-e2e as NOT RUN.");
  process.exit(1);
}
const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const PORT = 4467;
const alive = async () => {
  try { return (await fetch(`http://127.0.0.1:${PORT}/version.json`)).ok; } catch (e) { return false; }
};
// A previous run killed with SIGKILL leaves its server behind, and spawning a
// second one on the same port fails silently — the fetch below then succeeds
// against the ORPHAN and the run looks fine until shutdown() kills nothing.
// Adopt an already-listening server instead of racing it.
const adopted = await alive();
if (!adopted) await startStaticServer(ROOT, { port: PORT });
// Poll until it actually answers, rather than hoping a fixed sleep was enough.
let up = adopted;
for (let i = 0; i < 40 && !up; i++) {
  up = await alive();
  if (!up) await new Promise((r) => setTimeout(r, 250));
}
console.log("server up:", up, adopted ? "(adopted an existing one)" : "");
if (!up) { await shutdown(); process.exit(1); }
const log = (...a) => console.log(...a);
const pageErrors = [];

// Two pages in one browser means one of them is always the background tab, and
// Chromium throttles a background tab's rAF to a crawl. That is fatal here and
// not obviously so: the game loop is what pumps the transport, so a throttled
// page stops draining its receive inbox, stops answering pings, and the session
// times out 2.5 s later. It reads exactly like a network failure.
const b = await launchChromium({
  args: [
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-features=CalculateNativeWinOcclusion",
  ],
});
const mk = async () => {
  const c = await b.newContext({ viewport: { width: 844, height: 390 } });
  // GRID ON PACE ORDER (#13163). The shipped grid rule is QUALIFYING (#6564), so
  // with the defaults lobbyStart() opens the #quali sheet and the session only
  // starts on TO THE GRID — which nothing here presses: the first CI run sat
  // "connected, active=false" for the whole 90 s. This harness proves the wire
  // and the race it carries, not qualifying, so it pins the rule before boot —
  // the same bypass __apex.race and the soak harness use. Both pages seed it, so
  // the room's published settings agree from the first HELLO.
  await c.addInitScript(() => { try { localStorage.setItem("apex26.raceGrid", JSON.stringify("tier")); } catch (_) {} });
  const p = await c.newPage();
  p.on("pageerror", (e) => { pageErrors.push(String(e)); log("  [pageerror]", String(e).slice(0, 160)); });
  // "load" waits for every asset (5 MB of JS + WebGL init); __apex being
  // present is the real readiness signal, same as the Playwright specs use.
  await p.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: "domcontentloaded", timeout: 90000 });
  await p.waitForFunction(() => window.__apex != null, null, { timeout: 90000 });
  // Two software-rendered (SwiftShader) racing games on one box starve each
  // other's game loop down to well under 1 Hz — and the game loop is what pumps
  // the transport, so the session times out after 2.5 s of not being pumped and
  // it reads as a network failure. headless() skips render() only; physics,
  // netPlay.tick and the countdown all still run. The wire is what is under
  // test here, not the pixels.
  await p.evaluate(() => window.__apex.headless(true));
  return p;
};
const A = await mk(), B = await mk();
log("both pages booted");

const t0 = Date.now();
const el = () => ((Date.now() - t0) / 1000).toFixed(1) + "s";

async function connect(rehost = false) {
  let hostRes;
  if (rehost) {
    // Natural departure returns straight to HOST/JOIN. Do not call lobbyHost:
    // that hook calls open() and would hide a missing reset on this UI route.
    const before = await A.locator("#vs-invite").inputValue();
    await A.evaluate(() => document.getElementById("vs-host").click());
    await A.waitForFunction((before) => {
      const code = document.getElementById("vs-invite").value;
      return code && code !== before;
    }, before, { polling: 100, timeout: 60000 });
    hostRes = { ok: true, code: await A.locator("#vs-invite").inputValue() };
  } else hostRes = await A.evaluate(() => window.__apex.lobbyHost());
  log(el(), "host invite:", hostRes.ok ? `ok len=${hostRes.code.length}` : JSON.stringify(hostRes));
  if (!hostRes.ok) { await shutdown(); process.exit(1); }

  const joinRes = await B.evaluate((c) => window.__apex.lobbyJoin(c), hostRes.code);
  log(el(), "guest answer:", joinRes.ok ? `ok len=${joinRes.code.length}` : JSON.stringify(joinRes));
  if (!joinRes.ok) { await shutdown(); process.exit(1); }

  const accRes = await A.evaluate((c) => window.__apex.lobbyAccept(c), joinRes.code);
  log(el(), "host accepted:", JSON.stringify(accRes).slice(0, 120));

  const inRoom = async () => ((await A.evaluate(() => window.__apex.lobby())).guests || 0) >= 1;
  for (let i = 0; i < 30 && !(await inRoom()); i++) await new Promise((r) => setTimeout(r, 2000));
  if (!(await inRoom())) { log(`\n*** the guest never reached the room ***`); await shutdown(); process.exit(1); }
  for (const p of [A, B]) {
    await p.waitForFunction(() => window.__apex.lobbyRoom()?.open, null, { polling: 100, timeout: 10000 });
  }
  log(el(), "guest is in the room");
}
// Seed non-default readiness on BOTH sides before teardown: otherwise the
// replacement-room check could pass even if it leaked the old false values.
async function readyBoth() {
  await Promise.all([A, B].map((p) => p.evaluate(() => window.__apex.lobbyReady(true, true))));
  for (const p of [A, B]) {
    await p.waitForFunction(() => {
      const r = window.__apex.lobbyRoom();
      return r && r.selfReady && r.peerReady;
    }, null, { polling: 100, timeout: 10000 });
  }
}
async function assertUnready() {
  for (const p of [A, B]) {
    const room = await p.evaluate(() => window.__apex.lobbyRoom());
    if (!room || room.selfReady || room.peerReady) { log("*** fresh room inherited readiness ***", JSON.stringify(room)); await shutdown(); process.exit(1); }
  }
}
await connect();
await readyBoth();
// Exercise actual close events and a fresh room on the SAME pages, so leaked
// transport ownership/readiness cannot hide behind a new browser context.
await B.evaluate(() => document.getElementById("vs-close").click());
await A.waitForFunction(() => window.__apex.lobby().guests === 0, null, { polling: 100, timeout: 10000 });
await connect(true);
await assertUnready();
log(el(), "natural departure and direct rehost passed");
await readyBoth();
await Promise.all([A, B].map((p) => p.evaluate(() => document.getElementById("vs-close").click())));
await connect();
await assertUnready();
log(el(), "disconnect and fresh room re-entry passed");
// A connected room only becomes a race after both READY packets arrive.
await Promise.all([A, B].map((p) => p.evaluate(() => window.__apex.lobbyReady(true, true))));
let readyAll = false;
for (let i = 0; i < 20 && !readyAll; i++) {
  const r = await A.evaluate(() => window.__apex.lobbyRoom());
  readyAll = !!(r && r.selfReady && r.peerReady);
  if (!readyAll) { log(`${el()} READY? A=${JSON.stringify(r)}`); await new Promise((z) => setTimeout(z, 2000)); }
}
if (!readyAll) { log(`\n*** the host never saw the guest READY ***`); await shutdown(); process.exit(1); }
const started = await A.evaluate(() => window.__apex.lobbyStart());
log(el(), "start pressed ->", started);

const deadline = Date.now() + 90000;
let ok = false;
while (Date.now() < deadline) {
  const [la, lb, na, nb] = await Promise.all([
    A.evaluate(() => window.__apex.lobby()), B.evaluate(() => window.__apex.lobby()),
    A.evaluate(() => window.__apex.net()),   B.evaluate(() => window.__apex.net()),
  ]);
  log(`${el()}  A wire=${JSON.stringify(la.wire)} active=${na.active} | B wire=${JSON.stringify(lb.wire)} active=${nb.active}`);
  if (na.active && nb.active) {
    ok = true;
    log(`\n*** REAL WebRTC SESSION UP at ${el()} ***`);
    log("A:", JSON.stringify(na)); log("B:", JSON.stringify(nb));
    break;
  }
  await new Promise((r) => setTimeout(r, 3000));
}
if (!ok) {
  // Name the usual culprit: a start parked on the qualifying sheet reads exactly
  // like a dead wire (connected, active=false) unless the screen is printed.
  const qualiShown = await Promise.all([A, B].map((p) => p.evaluate(() => {
    const q = document.getElementById("quali");
    return !!(q && !q.hidden);
  }).catch(() => null)));
  log(`\n*** NO SESSION after 90s *** (#quali sheet shown: A=${qualiShown[0]} B=${qualiShown[1]})`);
  await shutdown();
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Connected is not the same as PLAYING. Everything above proves the handshake;
// this proves the thing the handshake is FOR — that both peers are in the same
// race and each one can see the other actually driving.
//
// Both cars are given throttle and left to run on real rAF (no step(), no
// virtual clock — this is the one harness where the real loop is the point).
// Then each peer is asked where it thinks the RIVAL is, and that is compared
// against where the rival says IT is. Agreement to within a few metres is the
// whole replication path working end to end: publish -> wire -> clock sync ->
// interpolation buffer -> poseRemote.
// ---------------------------------------------------------------------------
const raceUp = async (p) => p.evaluate(() => {
  const n = window.__apex.net();
  return { active: n.active, role: n.role, localId: n.localId, remoteId: n.remoteId,
           cars: (window.__apex.cars() || []).length };
});
const ra = await raceUp(A), rb = await raceUp(B);
log(`\n${el()} race: A ${JSON.stringify(ra)}\n${el()} race: B ${JSON.stringify(rb)}`);
if (!ra.cars || !rb.cars) {
  log("*** neither peer got onto a track — the lobby did not start the race ***");
  await shutdown(); process.exit(1);
}

// Lights-out is armed ~2.5 s ahead by hostStart(); give the countdown time to
// run out before expecting either car to move.
log(`${el()} waiting out the countdown, then driving both cars…`);
// THE LIVE-MULTIPLAYER GATE (#10820, js/agent/apex.js netGate) refuses
// setInput() while a VS FRIEND session is active unless window.__TEST_MODE is
// set. Refused, it only logs and returns {ok:false}: the first CI run with a
// session up sat at speed 0 on both peers for 24 s with nothing but a console
// warning to say why (#13163). The flag is read per call, so it opens the gate
// for this harness's input and nothing else; a refusal still fails loudly.
const drive = await Promise.all([A, B].map((p) => p.evaluate(() => {
  window.__TEST_MODE = true;
  return window.__apex.setInput({ throttle: true, steer: 0 }) || { ok: true };
})));
if (drive.some((r) => r && r.ok === false)) {
  log(`*** setInput refused: ${JSON.stringify(drive)} ***`);
  await shutdown(); process.exit(1);
}

// Each peer's own car, and the rival as that peer sees it. Sampled REPEATEDLY,
// because the interesting failures here are transitions — a session that comes
// up and then times out, a countdown that never releases — and a single
// snapshot at the end cannot tell those apart from "never worked".
const readPair = (p) => p.evaluate(() => {
  const n = window.__apex.net();
  const mine = window.__apex.carAt(n.localId) || {};
  const rival = n.remoteId >= 0 ? (window.__apex.carAt(n.remoteId) || {}) : {};
  return {
    role: n.role, active: n.active, reason: n.reason, buffered: n.buffered,
    localId: n.localId, remoteId: n.remoteId, startPending: n.startPending,
    rtt: n.net ? Math.round(n.net.rtt) : null,
    synced: n.net ? n.net.synced : null,
    queued: n.net && window.__apex.lobby().wire ? window.__apex.lobby().wire.queued : null,
    mine: { s: +(mine.s || 0).toFixed(1), speed: +(mine.speed || 0).toFixed(1), lap: mine.lap },
    rival: { s: +(rival.s || 0).toFixed(1), speed: +(rival.speed || 0).toFixed(1), lap: rival.lap },
  };
});
let pa = null, pb = null;
for (let i = 0; i < 8; i++) {
  await new Promise((r) => setTimeout(r, 3000));
  [pa, pb] = await Promise.all([readPair(A), readPair(B)]);
  log(`${el()} A ${JSON.stringify(pa)}`);
  log(`${el()} B ${JSON.stringify(pb)}`);
}

// A rival drawn ~100 ms in the past at racing speed is legitimately ~10 m
// behind where it says it is, and the two browsers' clocks are only agreed to
// within the RTT. 40 m is loose enough not to be flaky and tight enough that a
// car stuck on the grid, posed at the wrong slot, or never replicated at all
// fails it outright.
const TOL_M = 40;
const moving = pa.mine.speed > 5 && pb.mine.speed > 5;
const seesB = Math.abs(pa.rival.s - pb.mine.s) < TOL_M && pa.rival.speed > 5;
const seesA = Math.abs(pb.rival.s - pa.mine.s) < TOL_M && pb.rival.speed > 5;
log(`\nboth cars driving:        ${moving}`);
log(`A sees B where B says:    ${seesB}  (A thinks s=${pa.rival.s}, B says s=${pb.mine.s})`);
log(`B sees A where A says:    ${seesA}  (B thinks s=${pb.rival.s}, A says s=${pa.mine.s})`);

const healthy = pa.active && pb.active && pa.synced && pb.synced && !pa.startPending && !pb.startPending;
const playing = moving && seesB && seesA && healthy && pageErrors.length === 0;
log("both sessions healthy:", healthy, "page errors:", pageErrors.length);
log(playing
  ? `\n*** TWO PEERS RACING EACH OTHER OVER REAL WebRTC at ${el()} ***`
  : `\n*** connected, but not racing correctly ***`);
await shutdown();
process.exit(playing ? 0 : 1);
