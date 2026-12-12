#!/usr/bin/env node
/**
 * @doc VS FRIEND / pad triage: a page expression snapshotting net, lobby, SDP, ICE, TURN, logs; one-layer classifier.
 * @skill multiplayer-debug
 *
 *   node tools/net/triage-snapshot.mjs --page-expr [--pad] [--no-probe]   # print the expression (evaluate_script / apex_eval)
 *   node tools/net/triage-snapshot.mjs --from <snapshot.json> [--json]     # classify what it returned
 *
 * This tool never opens a browser: the state to read lives on the user's own paired pages, so the PARENT session runs
 * the printed expression there (skill mcp-probe) and saves the JSON. The game-page expression reads `__apex.net()`,
 * `lobby()` (status + `wire`), `lobbySdp()` (ice, conn, localTypes, remoteTypes; the raw SDP and `_pc` are dropped),
 * `await lobbyPairs()`, `await turnProbe()` (skip with --no-probe), `logs({ns:"net"})` (last 20) and the four ICE
 * localStorage keys (`apex26.turn` urls only, never its credential). --pad reads `__apexPad.state()` + `#status` on
 * controller.html. The classifier names ONE layer from references/workflow.md step 1 (lobby / signalling / ICE-TURN /
 * game wire) and whether TURN is configured (the four keys plus `TURN_API`, read from js/net/ice.js in this tree).
 */
import fs from "node:fs";
import path from "node:path";
import { exitIfHelp } from "../lib/cli-args.mjs";
import { isMain } from "../lib/is-main.mjs";
import { ROOT } from "../lib/git-run.mjs";

const USAGE = `usage: node tools/net/triage-snapshot.mjs --page-expr [--pad] [--no-probe] | --from <snapshot.json> [--json]
  --page-expr   print the page expression (run it on the live page from the parent session; never here)
  --pad         with --page-expr: the controller.html (phone pad) expression instead of the game page's
  --no-probe    with --page-expr: skip __apex.turnProbe() (it builds one relay-only RTCPeerConnection per server)
  --from <f>    classify a saved snapshot JSON: one line per finding, the layer first
  --json        with --from: the classification as JSON
  exit: 0 classified / printed, 1 unreadable snapshot, 2 bad args`;

/** The game-page expression. Pure. */
export function gameExpr({ probe = true } = {}) {
  return `(async () => { const a = __apex; const ls = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const own = (() => { try { const c = JSON.parse(ls("apex26.turn") || "null"); return c && c.urls ? { urls: c.urls } : null; } catch (e) { return "unparsable"; } })();
  const L = a.lobby(), S = a.lobbySdp();
  return { page: "game", at: new Date().toISOString(), net: a.net(),
    lobby: { available: L.available, role: L.role, statusText: L.statusText, connected: L.connected, guests: L.guests, pending: L.pending, wire: L.wire, shown: L.shown },
    sdp: S && S.ice !== undefined ? { ok: true, ice: S.ice, conn: S.conn, localTypes: S.localTypes, remoteTypes: S.remoteTypes } : S,
    pairs: await a.lobbyPairs(), turn: ${probe ? "await a.turnProbe()" : "null"},
    logs: a.logs({ ns: "net" }).slice(-20).map((r) => ({ level: r.level, msg: String(r.msg).slice(0, 200) })),
    ice: { turn: own, turnApi: ls("apex26.turnApi"), freeTurn: ls("apex26.freeTurn"), rendezvous: ls("apex26.rendezvous") } }; })()`;
}

/** The controller.html expression. Pure. */
export function padExpr() {
  return `({ page: "pad", at: new Date().toISOString(), state: window.__apexPad ? __apexPad.state() : null, status: (document.getElementById("status") || {}).textContent || null })`;
}

/** `TURN_API` as shipped in js/net/ice.js ("" = none); null when the line is gone. Pure over the source text. */
export function turnApiConst(src) {
  const m = /const TURN_API = "([^"]*)";/.exec(String(src || ""));
  return m ? m[1] : null;
}

const httpsOk = (u) => {
  try { const x = new URL(u); return x.protocol === "https:" || (x.protocol === "http:" && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(x.hostname)); }
  catch { return false; }
};

/**
 * Which TURN is configured, by configuredTurnApi / turnFromStore / freeTurnOn in js/net/ice.js. Pure.
 * @returns {{mode:"relay"|"stun-only", sources:string[]}}
 */
export function turnConfig(ice, shippedApi = "") {
  const i = ice || {}, sources = [];
  const urls = i.turn && typeof i.turn === "object" ? [].concat(i.turn.urls) : [];
  if (urls.some((u) => /^turns?:/i.test(String(u)))) sources.push(`apex26.turn ${urls.join(",")}`);
  else if (i.turn === "unparsable") sources.push("apex26.turn UNPARSABLE (ignored by the game)");
  const api = i.turnApi || shippedApi;
  if (api && httpsOk(api)) sources.push(`${i.turnApi ? "apex26.turnApi" : "TURN_API"} ${api}`);
  else if (api) sources.push(`turnApi ${api} IGNORED (not https)`);
  if (i.freeTurn === "true") sources.push("apex26.freeTurn (free relays, often dead: check turnProbe)");
  const live = sources.filter((s) => !/IGNORED|UNPARSABLE/.test(s));
  return { mode: live.length ? "relay" : "stun-only", sources };
}

/** Candidate types in an SDP types list ("… typ relay …" lines). Pure. */
export function candTypes(list) {
  const out = new Set();
  for (const l of Array.isArray(list) ? list : []) { const m = /\btyp (\w+)/.exec(String(l)); if (m) out.add(m[1]); }
  return [...out].sort();
}

/**
 * One layer and its findings for a snapshot. Pure.
 * @returns {{layer:"lobby"|"signalling"|"ice-turn"|"game-wire"|"pad"|"ok", findings:string[], turn?:object}}
 */
export function classify(snap, shippedApi = "") {
  const s = snap || {};
  if (s.page === "pad") {
    const st = s.state || {};
    if (!s.state) return { layer: "pad", findings: ["no __apexPad on this page: is it controller.html?"] };
    if (!st.linked) return { layer: "signalling", findings: [`pad not linked; #status: ${s.status || "(empty)"}`, "the room code / QR never reached the game: check the game page's lobby next"] };
    return { layer: "ok", findings: [`pad linked (mode ${st.steeringMode ?? "?"}, sensor ${st.sensorOn ? "on" : "off"}): steering once paired is input-controls`] };
  }
  const f = [], net = s.net || {}, lobby = s.lobby || {}, sdp = s.sdp || {};
  const turn = turnConfig(s.ice, shippedApi);
  const turnLine = `TURN: ${turn.mode}${turn.sources.length ? " (" + turn.sources.join("; ") + ")" : ""}` +
    (s.turn && s.turn.summary ? ` · probe: ${s.turn.summary}` : "");
  const errs = (s.logs || []).filter((r) => r && (r.level === "error" || r.level === "warn")).slice(-3).map((r) => `net log ${r.level}: ${r.msg}`);
  const done = (layer, ...why) => ({ layer, findings: [...why, turnLine, ...errs], turn });
  if (net.active) {
    const remotes = Array.isArray(net.remotes) ? net.remotes : [];
    if (net.digestMismatch > 0) return done("game-wire", `desync: digestMismatch ${net.digestMismatch} (${(net.digestMismatchWires || []).join(",")})`);
    if (!remotes.length) return done("game-wire", "net active but no remote car: rival never appears (workflow.md §Rival never appears)");
    if ((net.stale || []).length || !net.buffered) return done("game-wire", `remote car frozen: stale ${JSON.stringify(net.stale || [])}, buffered ${net.buffered} (§Rival never moves)`);
    if (net.startPending) return done("game-wire", "countdown pending: start consumption in js/game.js, not ICE");
    return done("ok", `net active as ${net.role}: ${remotes.length} remote(s), buffered ${net.buffered}`);
  }
  if (lobby.available === false) return done("lobby", "no lobby on this page: open VS FRIEND (the net bundle loads with it)");
  if (lobby.connected) return done("lobby", `connected (${lobby.guests} guest(s)) but no race running: ready / start / seats (${lobby.statusText || "-"})`);
  if (!sdp.ok) {
    return done("signalling", lobby.pending
      ? "a handshake is pending but no RTCPeerConnection yet: the invite / answer or room code has not crossed"
      : `no connection (${sdp.error || "no sdp"}): nothing crossed yet; status "${lobby.statusText || "-"}"`);
  }
  const local = candTypes(sdp.localTypes), remote = candTypes(sdp.remoteTypes);
  if (!remote.length) return done("signalling", `local offer has ${local.join("/") || "no"} candidates but the peer's SDP carried none: the answer never arrived`);
  const pairs = (s.pairs && s.pairs.pairs) || [];
  const succeeded = pairs.filter((p) => p.state === "succeeded");
  const wire = lobby.wire || {};
  const why = [`ice ${sdp.ice} / conn ${sdp.conn}; local ${local.join("/")} remote ${remote.join("/")}; pairs ${pairs.length} (${succeeded.length} succeeded)`];
  if (local.includes("relay") && !remote.includes("relay")) why.push("a relay was gathered here but is missing from what the peer sent: check SDP packing (sdp.js)");
  if (turn.mode === "stun-only") why.push("STUN-only is the shipped default: no relay anywhere is NORMAL; configure TURN before blaming ICE");
  if (succeeded.length && sdp.conn === "connected") return done("lobby", ...why, "ICE is up: the DataChannel or lobby events are next");
  if (wire.gathering && wire.gathering !== "complete") why.push(`gathering ${wire.gathering}: probe the STUCK peer (usually the guest)`);
  return done("ice-turn", ...why);
}

export function formatClass(c) {
  return [`layer: ${c.layer}`, ...c.findings.map((l) => "  " + l)].join("\n");
}

export function parseArgs(argv) {
  const o = { pageExpr: false, pad: false, probe: true, from: null, json: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--page-expr") o.pageExpr = true;
    else if (k === "--pad") o.pad = true;
    else if (k === "--no-probe") o.probe = false;
    else if (k === "--json") o.json = true;
    else if (k === "--from") { o.from = argv[++i]; if (!o.from || o.from.startsWith("--")) throw new Error("--from needs a file"); }
    else throw new Error(`unknown argument ${k}`);
  }
  if (o.pageExpr === !!o.from) throw new Error("give --page-expr or --from <snapshot.json>");
  if ((o.pad || !o.probe) && !o.pageExpr) throw new Error("--pad / --no-probe go with --page-expr");
  return o;
}

export function main(argv, { log = console.log, error = console.error, iceSrc = null } = {}) {
  let o;
  try { o = parseArgs(argv); } catch (e) { error(`${e.message}\n${USAGE}`); return 2; }
  if (o.pageExpr) { log(o.pad ? padExpr() : gameExpr({ probe: o.probe })); return 0; }
  let snap;
  try { snap = JSON.parse(fs.readFileSync(o.from, "utf8")); } catch (e) { error(`cannot read --from: ${e.message}`); return 1; }
  if (snap && snap.result && !snap.page) snap = snap.result;   // an evaluate_script envelope
  let src = iceSrc;
  if (src == null) { try { src = fs.readFileSync(path.join(ROOT, "js/net/ice.js"), "utf8"); } catch { src = ""; } }
  const c = classify(snap, turnApiConst(src) || "");
  log(o.json ? JSON.stringify(c) : formatClass(c));
  return 0;
}

if (isMain(import.meta.url)) {
  exitIfHelp(process.argv.slice(2), USAGE);
  process.exitCode = main(process.argv.slice(2));
}
