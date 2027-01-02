import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedClipboard } from "../helpers/seed-clipboard.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { ensureGameModes } from "../helpers/game-modes-vm.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { gameSource, GAME_REL } from "../helpers/game-source.mjs";

const SOURCE = await readFile(new URL("../../js/net/lobby.js", import.meta.url), "utf8");
const LOBBY_CODES = await readFile(new URL("../../js/net/lobby-codes.js", import.meta.url), "utf8");
const LOBBY_ROSTER = await readFile(new URL("../../js/net/lobby-roster.js", import.meta.url), "utf8");
const LOBBY_SETTINGS = await readFile(new URL("../../js/net/lobby-settings.js", import.meta.url), "utf8");
// The REAL NetPlay: the lobby registers its QUALI/QLIVE receivers and senders
// through NetPlay.bindQuali / qualiReporters (one validation site for both
// phases), and a stub of those would only pin the stub.
const NETPLAY = await readFile(new URL("../../js/net/netplay.js", import.meta.url), "utf8");
const BYTES = await readFile(new URL("../../js/net/bytes.js", import.meta.url), "utf8");   // NetBytes.ERR: lobby/netplay typed failures (#7929 m4)
const WIRE_SCHEMA = await readFile(new URL("../../js/net/wire-schema.js", import.meta.url), "utf8");
const SPECTATE = await readFile(new URL("../../js/net/spectate.js", import.meta.url), "utf8");   // NetPlay reads the spectator policy
const QUALI_WIRE = await readFile(new URL("../../js/net/quali-wire.js", import.meta.url), "utf8");
const STRATEGY_WIRE = await readFile(new URL("../../js/net/strategy-wire.js", import.meta.url), "utf8");
const CAR_FIELDS = await readFile(new URL("../../js/race/car-fields.js", import.meta.url), "utf8");   // hand-back goes through CarFields (#7930 m8b)
const TRANSPORT = await readFile(new URL("../../js/net/transport.js", import.meta.url), "utf8");
const LOOPBACK = await readFile(new URL("../../js/net/transport-loopback.js", import.meta.url), "utf8");

function deferred() {
  let resolve, reject;
  const promise = new Promise((r, j) => { resolve = r; reject = j; });
  return { promise, resolve, reject };
}

function harness({ wakeLock, prefetchIce, scanFactory, teams, netSession, transportStatus, handshake, parts,
                   rendezvous, net = { raceSettings: {}, qualiNet: {}, driveTune: {} }, gProps, href = "https://x.test/play?renderer=glx#keep=1&vs=invite" } = {}) {
  const elements = new Map();
  const element = (id) => {
    const kids = [];
    const el = { id, hidden: true, value: "", textContent: "", focus() {},
      setAttribute(k, v) { this[k] = v; }, removeAttribute(k) { delete this[k]; },
      appendChild(n) {
        if (n && !n.tagName && n.firstChild != null) {
          while (n.firstChild) { const c = n.firstChild; n.removeChild(c); kids.push(c); }
          return n;
        }
        kids.push(n); return n;
      },
      removeChild(n) { const i = kids.indexOf(n); if (i >= 0) kids.splice(i, 1); return n; },
    };
    Object.defineProperty(el, "firstChild", { get: () => kids[0] || null });
    elements.set(id, el);
    return el;
  };
  element("vsfriend");
  element("vs-pick");
  element("vs-roster");
  element("vs-player-count");
  element("vs-race-summary");
  element("vs-race-note");
  const room = element("vs-room");
  const status = element("vs-status");
  status.classList = { toggle() {} };
  for (const id of ["vs-close", "vs-invite-more", "vs-host", "vs-join", "vs-make-answer", "vs-accept",
                    "vs-scan-invite", "vs-scan-answer", "vs-scan-cancel", "vs-code-host", "vs-code-join", "vs-code-in", "vs-code-head", "vs-code-hint", "vs-code-value",
                    "vs-code-share", "vs-code-copy", "vs-edit-car", "vs-edit-race", "vs-ready"]) element(id);
  // The sheet foot: lobby.js builds its BACK beside CLOSE at wire() time.
  elements.get("vs-close").parentNode = { insertBefore(n) { if (n && n.id) elements.set(n.id, n); return n; } };
  const scan = element("vs-scan");
  const video = element("vs-scan-video");
  const listeners = new Map();
  const document = {
    hidden: false,
    visibilityState: "visible",
    getElementById: (id) => elements.get(id) || null,
    querySelector: () => null,
    // Same shape as data-hub-picker's VM doc — blockingTitleSheet uses one
    // static #id,#id selector (no dynamic $(id) reads).
    querySelectorAll(sel) {
      const out = [];
      String(sel).split(",").forEach((part) => {
        const id = part.replace(/^#/, "").trim();
        if (id && elements.has(id)) out.push(elements.get(id));
      });
      return out;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    createElement(tag) {
      const kids = [];
      const el = { tagName: tag, className: "", textContent: "", title: "", hidden: false,
        style: {}, dataset: {},
        appendChild(n) { kids.push(n); return n; },
        removeChild(n) { const i = kids.indexOf(n); if (i >= 0) kids.splice(i, 1); return n; },
        setAttribute(k, v) { this[k] = v; if (k === "class") this.className = v; },
        addEventListener() {},
      };
      Object.defineProperty(el, "firstChild", { get: () => kids[0] || null });
      return el;
    },
    createDocumentFragment() {
      const kids = [];
      return {
        appendChild(n) { kids.push(n); return n; },
        removeChild(n) { const i = kids.indexOf(n); if (i >= 0) kids.splice(i, 1); return n; },
        get firstChild() { return kids[0] || null; },
      };
    },
  };
  const transports = [];
  const replacements = [];
  const location = { href, hash: href.includes("#") ? href.slice(href.indexOf("#")) : "" };
  const history = {
    state: { route: "menu" },
    replaceState(state, _title, next) {
      replacements.push({ state, next: String(next) });
      location.href = String(next);
      location.hash = location.href.includes("#") ? location.href.slice(location.href.indexOf("#")) : "";
    },
  };
  const winListeners = new Map();
  const window = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
  };
  const context = vm.createContext({
    console,
    window,
    document,
    history,
    location,
    URL,
    navigator: { wakeLock, clipboard: {} },
    performance,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    NetTransport: {
      prefetchIce: prefetchIce || (() => null),
      supported: () => true,
      // The real table (js/net/transport.js). The harness does not load that
      // module; lobby.js compares transport status against these names.
      STATUS: Object.freeze({ CONNECTING: "connecting", OPEN: "open", CLOSING: "closing", CLOSED: "closed" }),
    },
    NetHandshake: Object.assign({
      createInvite: async () => ({ ok: true, code: "invite" }),
      inviteFromUrl: () => null,
      inviteUrl: (code) => "https://x.test/#vs=" + code,
      consumeInviteUrl: () => false,
    }, handshake || null),
    NetQr: { draw: () => false },
    Parts: parts || { BUDGET: 780, getFactorySetup: () => "factory", getCost: () => 0, freeBudget: () => 780 },
    NetScan: {
      supported: () => true,
      create: () => scanFactory(),
    },
    NetRendezvous: rendezvous || { usingPrivateRelay: () => false },
    NetSession: { create: netSession || (() => { throw new Error("no NetSession in this harness"); }) },
    NetPlay: null,
    // isReal mirrors js/data/teams.js (pinned by the Legends test below).
    Teams: { ink: (t) => t && t.color, LIST: teams || [{ id: "alpha", short: "ALP", name: "Alpha", color: [1, 0, 0], drivers: [] }],
             isReal: (t) => !!t && !t.custom && !t.legends },
    Tracks: { LIST: [{ id: "track" }] },
  });
  seedLog(context);
  seedClipboard(context);
  vm.runInContext(BYTES + ";globalThis.NetBytes = NetBytes;", context, { filename: absSrc("js/net/bytes.js") });
  vm.runInContext(LOBBY_CODES.replace(/^const\b/gm, "var"), context, { filename: absSrc("js/net/lobby-codes.js") });
  vm.runInContext(LOBBY_ROSTER.replace(/^const\b/gm, "var"), context, { filename: absSrc("js/net/lobby-roster.js") });
  vm.runInContext(LOBBY_SETTINGS.replace(/^const\b/gm, "var"), context, { filename: absSrc("js/net/lobby-settings.js") });
  ensureM4(context);
  vm.runInContext(WIRE_SCHEMA + ";globalThis.NetWire = NetWire;", context, { filename: absSrc("js/net/wire-schema.js") });
  vm.runInContext(SPECTATE + ";globalThis.NetSpectate = NetSpectate;", context, { filename: absSrc("js/net/spectate.js") });
  vm.runInContext(QUALI_WIRE, context, { filename: absSrc("js/net/quali-wire.js") });
  vm.runInContext(STRATEGY_WIRE, context, { filename: absSrc("js/net/strategy-wire.js") });
  vm.runInContext(CAR_FIELDS + ";globalThis.CarFields = CarFields;", context, { filename: absSrc("js/race/car-fields.js") });
  context.NetPlay = vm.runInContext(NETPLAY + ";NetPlay", context, { filename: absSrc("js/net/netplay.js") });
  ensureGameModes(context);
  loadDom(context);   // Dom.paintPressed (#9652): dom.js loads long before this module
  const NetLobby = vm.runInContext(SOURCE + ";NetLobby", context, { filename: absSrc("js/net/lobby.js") });
  const G = {
    teamIdx: 0, driverIdx: 0, trackIdx: 0, raceLaps: 3,
    raceWeather: "dry", raceTimeOfDay: "day", raceQuali: false, difficulty: "normal",
    store: { get: (_k, dflt) => dflt, set() {} },
  };
  if (gProps) Object.assign(G, gProps);
  const lobby = NetLobby.create(G, net);
  lobby.setTransportFactory(({ role }) => {
    transports.push(role);
    return { status: transportStatus || "new", onClose() {}, close() {} };
  });
  return {
    lobby, elements, scan, video, transports, replacements, location, G, net, room, status, context,
    click(id) { const el = elements.get(id); return el && el.onclick ? el.onclick() : undefined; },
    emit(type) { for (const fn of listeners.get(type) || []) fn(); },
    emitWindow(type) { for (const fn of winListeners.get(type) || []) fn(); },
    winListeners, docListeners: listeners,
  };
}

test("peer leave refreshes the friend-quali gate so a dropped rival unlocks the sheet", () => {
  assert.match(SOURCE, /renderRoom\(\); if \(qn\(\)\.refreshQualiGate\) qn\(\)\.refreshQualiGate\(\);/);
  assert.match(SOURCE, /if \(!sessions\.size\) \{\s*friendQualifying = false; clearInterval\(pumpTimer\); pumpTimer = null;[^}]*close\(\); return;\s*\}/);
  assert.match(SOURCE, /if \(G\.quitToMenu\) G\.quitToMenu\(\)/);
  assert.match(SOURCE, /cancel\(\);\s*\n\s*if \(G\.quitToMenu\) G\.quitToMenu\(\)/);
});

test("a consumed or cancelled URL invite is removed without losing unrelated URL state", async () => {
  let consumed = 0;
  const handshake = {
    inviteFromUrl: () => "invite",
    consumeInviteUrl: () => { consumed++; return true; },
    acceptInvite: async () => ({ ok: true, code: "answer", peer: null }),
  };
  const accepted = harness({ handshake, scanFactory: () => ({ stop() {}, start() {} }) });
  try {
    await accepted.lobby.join();
    assert.equal((await accepted.lobby.makeAnswer("invite")).ok, true);
    assert.equal(consumed, 1, "successful acceptance consumes the invite");
  } finally { accepted.lobby.cancel(); }

  consumed = 0;
  const cancelled = harness({ handshake, scanFactory: () => ({ stop() {}, start() {} }) });
  cancelled.lobby.wire();
  await new Promise((resolve) => setImmediate(resolve));
  cancelled.click("vs-close");
  assert.ok(consumed >= 1, "cancelling the URL-opened lobby consumes the invite");
});

test("an invite link opened in a RUNNING tab opens the lobby on hashchange, once", async () => {
  // #vs= was read only at boot (wire()), and a link opened into a live tab
  // changes only the fragment — no reload — so it did nothing at all.
  let hash = null;
  let consumed = 0;
  const handshake = {
    inviteFromUrl: () => hash,
    consumeInviteUrl: () => { if (!hash) return false; consumed++; hash = null; return true; },
  };
  const h = harness({ handshake, scanFactory: () => ({ stop() {}, start() {} }), href: "https://x.test/play" });
  try {
    const inviteIn = { paste: [] }; inviteIn.addEventListener = (ev, fn) => { if (ev === "paste") inviteIn.paste.push(fn); };
    const answerIn = { paste: [] }; answerIn.addEventListener = (ev, fn) => { if (ev === "paste") answerIn.paste.push(fn); };
    h.elements.set("vs-invite-in", inviteIn);
    h.elements.set("vs-answer-in", answerIn);
    h.lobby.wire();
    h.lobby.wire();                                   // a second wire must not stack listeners
    assert.equal((h.winListeners.get("hashchange") || []).length, 1, "one hashchange listener");
    assert.equal((h.docListeners.get("visibilitychange") || []).length, 2, "wake and scan-stop visibility listeners, once each");
    assert.equal(inviteIn.paste.length, 1, "one paste listener on the invite box");
    assert.equal(answerIn.paste.length, 1, "one paste listener on the answer box");
    assert.equal(h.elements.get("vsfriend").hidden, true, "no fragment at boot: nothing opens");

    hash = "abc";
    h.emitWindow("hashchange");
    await new Promise((r) => setImmediate(r));
    assert.equal(h.elements.get("vsfriend").hidden, false, "the lobby opened from the link");
    assert.deepEqual(h.transports, ["guest"], "…on the JOIN path, as at boot");

    h.emitWindow("hashchange");                       // same code, lobby already up
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(h.transports, ["guest"], "idempotent: the same invite is not re-run");

    h.click("vs-close");
    assert.equal(consumed, 1, "closing removes the fragment, as the boot path does");
    assert.equal(h.elements.get("vsfriend").hidden, true);
  } finally { h.lobby.cancel(); }
});

test("a link tapped while the host has an offer out is deferred, and close() keeps an unhandled invite", async () => {
  // Android link capture routes the host's own tapped link into the running
  // app, or the host pastes their copied link to check it: openFromUrl used to
  // join() through it and newTransport dropped the pending offer, so the
  // friend's answer failed as "too late". And close() consumed WHATEVER
  // fragment was there — a link deferred while the lobby was busy included.
  let hash = null;
  let consumed = 0;
  const handshake = {
    inviteFromUrl: () => hash,
    consumeInviteUrl: () => { if (!hash) return false; consumed++; hash = null; return true; },
  };
  const h = harness({ handshake, scanFactory: () => ({ stop() {}, start() {} }), href: "https://x.test/play" });
  try {
    h.lobby.wire();
    assert.equal((await h.lobby.host()).ok, true);
    assert.deepEqual(h.transports, ["host"], "an offer is out");
    hash = "friend";
    h.emitWindow("hashchange");
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(h.transports, ["host"], "the pending offer is not torn down by a link");
    h.click("vs-close");
    assert.equal(consumed, 0, "a link this lobby never handled survives close()");
    assert.equal(hash, "friend");
    // Opened from that link now — handled, so THIS close consumes it.
    h.emitWindow("hashchange");
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(h.transports, ["host", "guest"], "the deferred link opens the JOIN path once the host is done");
    h.click("vs-close");
    assert.equal(consumed, 1);
  } finally { h.lobby.cancel(); }
});

test("#5739 row 2: a link that arrives while hosting says so on screen, and CLOSE opens it instead of leaving it in the URL", async () => {
  let hash = null;
  let consumed = 0;
  const handshake = {
    inviteFromUrl: () => hash,
    consumeInviteUrl: () => { if (!hash) return false; consumed++; hash = null; return true; },
  };
  const h = harness({ handshake, scanFactory: () => ({ stop() {}, start() {} }), href: "https://x.test/play" });
  try {
    h.lobby.wire();
    assert.equal(h.lobby.open(), true);
    assert.equal((await h.lobby.host()).ok, true);
    assert.deepEqual(h.transports, ["host"]);
    hash = "friend";
    h.emitWindow("hashchange");
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(h.transports, ["host"], "the pending offer is not torn down by the link");
    assert.equal(h.status.textContent, "A friend's invite link arrived — CLOSE this room to join it.");
    h.click("vs-close");
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(h.transports, ["host", "guest"], "CLOSE ends the room and opens the deferred invite on JOIN");
    assert.equal(h.elements.get("vsfriend").hidden, false);
    assert.equal(h.elements.get("vs-invite-in")?.value ?? "friend", "friend");
    assert.equal(consumed, 0, "still in the URL while the JOIN it opened is on screen");
    h.click("vs-close");
    assert.equal(consumed, 1, "the second CLOSE (handled now) consumes the fragment: no stale prefill on reload");
    assert.equal(hash, null);
    assert.equal(h.elements.get("vsfriend").hidden, true);
  } finally { h.lobby.cancel(); }
});

test("#12526 R1: a link refused under How to Play is not handled, so a later CLOSE keeps it", async () => {
  let hash = null;
  let consumed = 0;
  const handshake = {
    inviteFromUrl: () => hash,
    consumeInviteUrl: () => { if (!hash) return false; consumed++; hash = null; return true; },
  };
  const h = harness({ handshake, scanFactory: () => ({ stop() {}, start() {} }), href: "https://x.test/play" });
  try {
    h.lobby.wire();
    const howto = { id: "howtoplay", hidden: false };
    h.elements.set("howtoplay", howto);
    hash = "friend";
    h.emitWindow("hashchange");
    await new Promise((r) => setImmediate(r));
    assert.equal(h.elements.get("vsfriend").hidden, true, "open() refused under How to Play");
    assert.deepEqual(h.transports, [], "no JOIN into a hidden lobby");
    howto.hidden = true;
    assert.equal(h.lobby.open(), true, "the player opens the lobby by hand");
    h.click("vs-close");
    assert.equal(consumed, 0, "the never-shown invite survives CLOSE");
    assert.equal(hash, "friend");
  } finally { h.lobby.cancel(); }
});

test("#12526 R2: BACK from a guestless host step opens a deferred link instead of leaving LEAVE ROOM up on PICK", async () => {
  let hash = null;
  let consumed = 0;
  const handshake = {
    inviteFromUrl: () => hash,
    consumeInviteUrl: () => { if (!hash) return false; consumed++; hash = null; return true; },
  };
  const h = harness({ handshake, scanFactory: () => ({ stop() {}, start() {} }), href: "https://x.test/play" });
  try {
    h.lobby.wire();
    assert.equal(h.lobby.open(), true);
    assert.equal((await h.lobby.host()).ok, true);
    hash = "friend";
    h.emitWindow("hashchange");
    await new Promise((r) => setImmediate(r));
    const incoming = h.elements.get("vs-open-incoming");
    assert.equal(incoming.hidden, false, "the deferred-invite button is up while hosting");
    h.click("vs-back");
    await new Promise((r) => setImmediate(r));
    assert.equal(incoming.hidden, true, "no LEAVE ROOM button once the room is gone");
    assert.deepEqual(h.transports, ["host", "guest"], "BACK left the room, so the deferred link opens on JOIN");
    assert.equal(h.elements.get("vsfriend").hidden, false);
    assert.equal(consumed, 0, "the link stays in the URL while its JOIN is on screen");
  } finally { h.lobby.cancel(); }
});

test("#12526 R2: BACK does not open a deferred link the URL no longer holds", async () => {
  let hash = null;
  const handshake = { inviteFromUrl: () => hash, consumeInviteUrl: () => false };
  const h = harness({ handshake, scanFactory: () => ({ stop() {}, start() {} }), href: "https://x.test/play" });
  try {
    h.lobby.wire();
    assert.equal(h.lobby.open(), true);
    assert.equal((await h.lobby.host()).ok, true);
    hash = "friend";
    h.emitWindow("hashchange");
    await new Promise((r) => setImmediate(r));
    hash = null;                                      // the fragment went away without a hashchange
    h.click("vs-back");
    await new Promise((r) => setImmediate(r));
    assert.equal(h.elements.get("vs-open-incoming").hidden, true, "the stale button is gone on PICK");
    assert.deepEqual(h.transports, ["host"], "no JOIN for a link that is no longer in the URL");
  } finally { h.lobby.cancel(); }
});

test("a newer join operation prevents a late host continuation", async () => {
  const ice = deferred();
  const h = harness({ prefetchIce: () => ice.promise, scanFactory: () => ({ stop() {}, start() {} }) });
  const hosting = h.lobby.host();
  const joining = h.lobby.join();
  ice.resolve();

  assert.equal((await hosting).error, "cancelled");
  assert.equal((await joining).ok, true);
  assert.deepEqual(h.transports, ["guest"], "the stale host must not create or replace a transport");
  h.lobby.cancel();
});

test("cancel then reopen prevents the prior lobby generation from attaching", async () => {
  const ice = deferred();
  const h = harness({ prefetchIce: () => ice.promise, scanFactory: () => ({ stop() {}, start() {} }) });
  const staleHost = h.lobby.host();
  h.lobby.cancel();
  h.lobby.open();
  const currentJoin = h.lobby.join();
  ice.resolve();

  assert.equal((await staleHost).error, "cancelled");
  assert.equal((await currentJoin).ok, true);
  assert.deepEqual(h.transports, ["guest"], "only the reopened generation may create a transport");
  h.lobby.cancel();
});

// ensureNet().then(open) races How to Play the same way DataHub.open does:
// both are dialog.screen, last showModal wins. Refuse while a title sheet is up.
test("open() is a no-op while How to Play is visible", () => {
  const h = harness({ scanFactory: () => ({ stop() {}, start() {} }) });
  const howto = { id: "howtoplay", hidden: false };
  h.elements.set("howtoplay", howto);
  assert.equal(h.lobby.open(), false, "must refuse under How to Play");
  assert.equal(h.elements.get("vsfriend").hidden, true, "lobby stays closed");
  howto.hidden = true;
  assert.equal(h.lobby.open(), true, "title-only: lobby opens as before");
  assert.equal(h.elements.get("vsfriend").hidden, false);
  h.lobby.cancel();
});

test("MAKE ANSWER during a join still fetching relay credentials waits for the transport", async () => {
  // rtc-e2e / rtc-e2e-3p 2026-09-27: __apex.lobbyJoin fires join() and
  // makeAnswer() back to back, and a guest who opened an invite link taps MAKE
  // ANSWER on a pre-filled code just as fast. join() builds its transport only
  // after readyIce() (up to ICE_WAIT_MS); makeAnswer read `transport` at once
  // and answered {error:"no_transport"} — "That attempt has ended" on the
  // first tap, with nothing wrong. It waits for the join in flight instead.
  const ice = deferred();
  const h = harness({
    prefetchIce: () => ice.promise,
    scanFactory: () => ({ stop() {}, start() {} }),
    handshake: { acceptInvite: async () => ({ ok: true, code: "answer", peer: null }) },
  });
  try {
    h.lobby.open();
    const joining = h.lobby.join();
    const answering = h.lobby.makeAnswer("invite");
    let settled = false;
    answering.then(() => { settled = true; });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(settled, false, "the answer must wait for the join, not fail at once");
    assert.deepEqual(h.transports, [], "no transport yet: the relay fetch is still pending");
    ice.resolve();
    assert.equal((await joining).ok, true);
    const res = await answering;
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.code, "answer");
    assert.deepEqual(h.transports, ["guest"], "one guest transport, built by the join");
    // Junk is still refused by SHAPE before anything waits on a connection.
    const junk = harness({ prefetchIce: () => new Promise(() => {}), scanFactory: () => ({ stop() {}, start() {} }),
      handshake: { peekCode: () => ({ ok: false, error: "corrupt", message: "junk" }) } });
    try {
      junk.lobby.join();
      assert.equal((await junk.lobby.makeAnswer("not-a-code")).error, "corrupt");
    } finally { junk.lobby.cancel(); }
  } finally { h.lobby.cancel(); }
});

// An answer waiting for JOIN owns that attempt, not whichever transport a
// later JOIN/HOST happens to create before the old relay promise settles.
for (const route of ["close", "reopen", "join", "host"]) {
  test(`MAKE ANSWER waiting on ICE cannot cross ${route}`, async () => {
    const ice = deferred(), calls = [];
    const h = harness({ prefetchIce: () => ice.promise,
      handshake: { acceptInvite: async (transport, code) => {
        calls.push({ transport, code }); return { ok: true, code: "answer" };
      } },
    });
    try {
      h.lobby.open();
      const joining = h.lobby.join();
      const answering = h.lobby.makeAnswer("obsolete-invite");
      let replacement;
      if (route === "close" || route === "reopen") h.lobby.cancel();
      if (route === "reopen") { h.lobby.open(); replacement = h.lobby.join(); }
      if (route === "join" || route === "host") replacement = h.lobby[route]();
      ice.resolve();
      await Promise.all([joining, replacement]);
      const status = h.status.textContent;
      assert.equal((await answering).error, "cancelled");
      assert.equal(calls.length, 0, "the abandoned invite never reaches a transport");
      assert.equal(h.status.textContent, status, "no obsolete prompt replaces the new route");
      await h.lobby.join();
      assert.equal((await h.lobby.makeAnswer("fresh-invite")).ok, true, "a fresh retry works");
      assert.equal(calls.length, 1);
      assert.equal(calls[0].code, "fresh-invite");
    } finally { h.lobby.cancel(); }
  });
}

for (const kind of ["invite", "answer"]) {
  for (const outcome of ["code", "empty", "denied"]) {
    test(`pending ${kind} clipboard ${outcome} cannot enter a replacement lobby attempt`, async () => {
      const read = deferred(), calls = [];
      const h = harness({ handshake: {
        acceptInvite: async (_transport, code) => { calls.push(code); return { ok: true, code: "answer" }; },
        acceptAnswer: async (_transport, code) => { calls.push(code); return { ok: true }; },
      } });
      const button = "vs-paste-" + kind;
      const input = "vs-" + kind + "-in";
      h.elements.set(button, {});
      h.elements.set(input, { value: "", addEventListener() {} });
      h.context.navigator.clipboard.readText = async () => {
        await read.promise;
        if (outcome === "denied") throw new Error("clipboard permission denied");
        return outcome === "code" ? "obsolete-code" : "";
      };
      h.lobby.wire();
      try {
        h.lobby.open();
        await h.lobby[kind === "invite" ? "join" : "host"]();
        const pasting = h.click(button);
        h.lobby.cancel();
        h.lobby.open();
        await h.lobby[kind === "invite" ? "join" : "host"]();
        h.elements.get(input).value = "new input";
        const status = h.status.textContent;
        read.resolve();
        assert.equal((await pasting).error, "cancelled");
        assert.deepEqual(calls, []);
        assert.equal(h.elements.get(input).value, "new input");
        assert.equal(h.status.textContent, status, "late errors are silent too");
        h.context.navigator.clipboard.readText = async () => "fresh-code";
        assert.equal((await h.click(button)).ok, true);
        assert.deepEqual(calls, ["fresh-code"]);
      } finally { h.lobby.cancel(); }
    });
  }
}

for (const route of ["join", "host", "code-picker"]) {
  test(`changing directly to ${route} invalidates an outstanding clipboard read`, async () => {
    const read = deferred(), calls = [];
    const h = harness({ handshake: { acceptInvite: async (_t, code) => {
      calls.push(code); return { ok: true, code: "answer" };
    } } });
    h.elements.set("vs-paste-invite", {});
    h.context.navigator.clipboard.readText = () => read.promise;
    h.lobby.wire();
    try {
      h.lobby.open();
      await h.lobby.join();
      const pasting = h.click("vs-paste-invite");
      if (route === "code-picker") h.click("vs-code-join");
      else await h.lobby[route]();
      const status = h.status.textContent;
      read.resolve("obsolete-invite");
      assert.equal((await pasting).error, "cancelled");
      assert.deepEqual(calls, []);
      assert.equal(h.status.textContent, status);
    } finally { h.lobby.cancel(); }
  });
}

test("a newer clipboard request wins when reads finish out of order", async () => {
  const old = deferred(), calls = [];
  const h = harness({ handshake: { acceptInvite: async (_t, code) => {
    calls.push(code); return { ok: true, code: "answer" };
  } } });
  h.elements.set("vs-paste-invite", {});
  h.context.navigator.clipboard.readText = () => old.promise;
  h.lobby.wire();
  try {
    await h.lobby.join();
    const pasting = h.click("vs-paste-invite");
    // The second read is empty, so it does not start a handshake generation.
    h.context.navigator.clipboard.readText = async () => "";
    assert.equal((await h.click("vs-paste-invite")).error, "empty");
    const status = h.status.textContent;
    old.resolve("obsolete-invite");
    assert.equal((await pasting).error, "cancelled");
    assert.deepEqual(calls, []);
    assert.equal(h.status.textContent, status);
  } finally { h.lobby.cancel(); }
});

test("scanner completion is guarded by scanner identity and generation", async () => {
  const starts = [deferred(), deferred()];
  const scanners = starts.map((start) => ({
    stops: 0,
    stop() { this.stops++; },
    start() { return start.promise; },
  }));
  let next = 0;
  const h = harness({ scanFactory: () => scanners[next++] });

  const first = h.lobby.scan("invite");
  const second = h.lobby.scan("answer");
  starts[1].resolve({ ok: true });
  assert.equal((await second).ok, true);
  assert.equal(h.scan.hidden, false);

  starts[0].resolve({ ok: false, error: "denied" });
  assert.equal((await first).error, "cancelled");
  assert.ok(scanners[0].stops >= 2, "the late scanner is stopped again after start() settles");
  assert.equal(h.scan.hidden, false, "a stale failure must not hide the current scanner");

  h.lobby.stopScan();
  assert.equal(h.scan.hidden, true);
  assert.equal(scanners[1].stops, 1);
  h.lobby.cancel();
});

test("wake-lock requests coalesce and a lock granted after close is released", async () => {
  const granted = deferred();
  let requests = 0;
  const sentinel = { releases: 0, addEventListener() {}, release() { this.releases++; } };
  const h = harness({
    wakeLock: { request: () => { requests++; return granted.promise; } },
    scanFactory: () => ({ stop() {}, start() {} }),
  });

  h.lobby.open();
  h.lobby.open();
  assert.equal(requests, 1, "repeated opens while permission is pending share one request");
  h.lobby.cancel();
  granted.resolve(sentinel);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sentinel.releases, 1, "the late sentinel must not survive the closed lobby");
});

test("an old wake sentinel's release event cannot clear the current sentinel", async () => {
  const sentinels = [];
  let requests = 0;
  const makeSentinel = () => {
    let releaseListener = null;
    const s = {
      releases: 0,
      addEventListener(type, fn) { if (type === "release") releaseListener = fn; },
      release() { this.releases++; },
      emitRelease() { if (releaseListener) releaseListener(); },
    };
    sentinels.push(s);
    return s;
  };
  const h = harness({
    wakeLock: { request: () => { requests++; return Promise.resolve(makeSentinel()); } },
    scanFactory: () => ({ stop() {}, start() {} }),
  });

  h.lobby.open();
  await new Promise((resolve) => setImmediate(resolve));
  sentinels[0].emitRelease();
  h.emit("visibilitychange");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests, 2);

  sentinels[0].emitRelease();                 // stale duplicate platform event
  h.lobby.open();                             // must observe sentinel #2 as held
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests, 2);
  h.lobby.cancel();
});

// ── round 8: every timer has an owner; the lobby writes no storage ───────────
test("the reopen, watch and clash timers are all owned and cancellable", () => {
  // The 250 ms codeReopen timer's handle used to be discarded — and the late
  // codeHost() begins its OWN generation, so invalidateOperations() could not
  // stale it: 250 ms after leaving the lobby it minted a fresh
  // RTCPeerConnection and six relay sockets. Now: stored handle, cleared on
  // sealRoom/cancel/teardown, generation captured OUTSIDE the callback.
  assert.match(SOURCE, /codeReopenTimer = setTimeout\(/);
  assert.match(SOURCE, /const gen = operationGeneration;\s*\n\s*clearTimeout\(codeReopenTimer\);/);
  assert.ok(SOURCE.split("clearTimeout(codeReopenTimer)").length >= 5,
    "sealRoom, cancel, teardown and the connect-fail path must all clear the reopen timer");
  // teardown() and the ICE/timeout fail path must null codeReopen itself —
  // clearing only the timer left the string set, so the next unrelated
  // onConnected quietly reopened a dead room code (W4-AUDIT / live tip).
  const teardownAt = SOURCE.indexOf("function teardown()");
  assert.ok(teardownAt > 0, "teardown() present");
  const teardownBody = SOURCE.slice(teardownAt, SOURCE.indexOf("function failureMsg", teardownAt));
  assert.match(teardownBody, /codeReopen = null/,
    "teardown() must clear codeReopen, not only codeReopenTimer");
  // The fail path settles it through reopenRoom(), which nulls it first
  // (and re-arms the reopen only for a room still holding guests).
  assert.match(SOURCE,
    /connect fail[\s\S]{0,900}?reopenRoom\([^)]*\);\s*\n\s*dropPending\(\)/,
    "a failed ICE/timeout must settle codeReopen before dropPending/teardown");
  assert.match(SOURCE, /function reopenRoom\(ok\) \{\s*\n\s*const again = codeReopen \|\| codeParked;\s*\n\s*codeReopen = null; codeParked = null;/,
    "reopenRoom() consumes codeReopen whether or not it reopens");
  // waitForOpen: the deadline applies even while the transport is still being
  // built — the old early return skipped the timeout check and the poll spun
  // at 4 Hz forever with no message.
  assert.match(SOURCE,
    /if \(!watched\) \{\s*\n[\s\S]{0,700}?CONNECT_TIMEOUT_MS\) \{\s*\n\s*stopPoll\(\);\s*\n\s*sayConnectFail\(null,/,
    "the never-materialised branch must hit the deadline");
  // grace(): the re-render timer rides the clashSince record and every
  // teardown path goes through clashDrop/clashClear.
  assert.match(SOURCE, /clashSince\.set\(id, \{ at: now, timer, seat \}\)/);
  assert.match(SOURCE, /function clashClear\(\) \{\s*\n\s*for \(const rec of clashSince\.values\(\)\) if \(rec\.timer\) clearTimeout\(rec\.timer\);/);
  assert.ok(!/clashSince\.clear\(\);/.test(SOURCE.replace(/function clashClear[\s\S]{0,200}?\n    \}/, "")),
    "no caller bypasses clashClear()");
});

test("a seat-clash move is in-memory only — the lobby never writes the saved team", async () => {
  // resolveSeatClash() used to persist the imposed move (G.store.set("team"…/
  // "driver"…)), silently rewriting the saved solo/career team for every
  // session after the friend race. The move the race needs is G.teamIdx/
  // driverIdx; the store is the player's, not the room's.
  const { h, s } = await connectedGuest();
  try {
    const sets = [];
    h.G.store = { get: (_k, d) => d, set: (k, v) => { sets.push([k, v]); } };
    s.deliver("hello", { team: "beta", driver: 0, rank: 2 });     // we are guest #2
    s.deliver("hello", { from: "g1", rank: 1, team: "alpha", driver: 0 });   // an EARLIER guest holds our car
    assert.equal(h.G.driverIdx, 1, "the clash moved us to the team's other seat");
    assert.deepEqual(sets.filter(([k]) => k === "team" || k === "driver"), [], "…without touching the saved team");
  } finally { h.lobby.cancel(); }
});

test("a MY TEAM (custom) car is moved off in the room, whatever the player's rank", async () => {
  // makeCars() builds the custom car only for the local player who picked it,
  // so a peer's grid holds no slot (and no wireId) for it: every snapshot from
  // a custom-team player was dropped and the rival sat frozen on the grid.
  const MINE = { id: "mine", custom: true, short: "MY", name: "My Team", color: [1, 1, 1],
    drivers: [{ name: "M1" }, { name: "M2" }] };
  const { h, s, hellos } = await connectedGuest({ teams: [...TWO_TEAMS, MINE], teamIdx: 2 });
  try {
    s.deliver("hello", { team: "beta", driver: 0, rank: 1 });     // the host, on another car
    assert.notEqual(h.G.teamIdx, 2, "moved off the custom car");
    assert.equal(h.G.teamIdx, 0, "…onto the first free REAL seat, never the custom team itself");
    assert.equal(hellos().at(-1).d.team, "alpha", "…and announced it");
    assert.equal(h.status.textContent, "MY TEAM cars only exist on your own screen — you're driving A1 (ALP) for this race.");
  } finally { h.lobby.cancel(); }
});

// Every "vs-car" title in the roster, in row order (the stub DOM exposes only
// firstChild, so this drains the tree; renderRoom() rebuilds it next time).
function rosterCars(h) {
  const out = [];
  const walk = (n) => {
    if (n.className === "vs-car") out.push(n.title);
    while (n.firstChild) { const c = n.firstChild; n.removeChild(c); walk(c); }
  };
  walk(h.elements.get("vs-roster"));
  return out;
}

test("a peer still outranked on a NEW seat gets the full clash grace again (#11623)", async () => {
  const { h, s } = await connectedGuest({ teamIdx: 1 });            // we sit on beta:0
  let at = 10000;
  h.context.performance = { now: () => at };
  try {
    s.deliver("hello", { team: "beta", driver: 1, rank: 1 });        // the host on beta:1: we are guest #1
    s.deliver("hello", { from: "g2", rank: 2, team: "alpha", driver: 0 });
    s.deliver("hello", { from: "g3", rank: 3, team: "alpha", driver: 0 });   // g3 clashes with g2 on alpha:0
    const g3Row = () => { h.lobby.setReady(false); return rosterCars(h).at(-1); };   // setReady re-renders the room
    assert.equal(g3Row(), "Still choosing a car", "the outranked peer is hidden during the grace");
    at += 1500;
    s.deliver("hello", { from: "g3", rank: 3, team: "beta", driver: 0 });    // …and moves onto OUR seat: still outranked
    assert.equal(g3Row(), "Still choosing a car", "the new clash starts its own grace");
    at += 1900;                                                      // 3.4 s after the first clash, 1.9 s into the second
    assert.equal(g3Row(), "Still choosing a car", "…the full 2 s, not what was left of the first");
    at += 200;
    assert.notEqual(g3Row(), "Still choosing a car", "…and shows once the second grace runs out");
  } finally { h.lobby.cancel(); }
});

// ── round 2 (bug hunt 2026-09-02): two guests on one seat must SETTLE ───────
// blockingSeats() for a guest was every peer seat regardless of rank, so two
// guests who picked the same car both yielded, both took the next seat, both
// yielded again — HELLO ping-pong for ever (scratch/seat-clash.mjs). Now a
// guest yields only to the host and to guests the host's relay tags with a
// LOWER join rank; the host tells each guest its own rank in its HELLO.
function fakeNetSession(made) {
  return () => {
    const handlers = new Map();
    const s = {
      sent: [],
      onEvent(t, fn) { handlers.set(t, fn); return s; },
      onSnapshot() { return s; }, onClose() { return s; },
      sendEvent(t, d) { s.sent.push({ t, d }); return true; },
      deliver(t, d) { const fn = handlers.get(t); if (fn) fn(d); },
      pump() {}, close() {}, clearHandlers() {},
    };
    made.push(s);
    return s;
  };
}
function initialGuestSettings(extra = {}) {
  return Object.assign({ track: 0, laps: 3, weather: "dry", tod: "day", quali: false, difficulty: "normal", revision: 0 }, extra);
}
const TWO_TEAMS = [
  { id: "alpha", short: "ALP", name: "Alpha", color: [1, 0, 0], drivers: [{ name: "A1" }, { name: "A2" }] },
  { id: "beta", short: "BET", name: "Beta", color: [0, 0, 1], drivers: [{ name: "B1" }, { name: "B2" }] },
];
async function connectedGuest({ teams = TWO_TEAMS, teamIdx = 0, receiveSettings = true } = {}) {
  const made = [];
  const h = harness({ scanFactory: () => ({ stop() {}, start() {} }), teams,
    netSession: fakeNetSession(made), transportStatus: "open" });
  h.G.teamIdx = teamIdx;
  await h.lobby.join();
  h.lobby.watchForOpen();                     // the 250 ms poll sees "open" and binds the session
  for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(made.length, 1, "the guest's session was bound");
  if (receiveSettings) made[0].deliver("settings", initialGuestSettings());
  return { h, s: made[0], hellos: () => made[0].sent.filter((m) => m.t === "hello") };
}

// #12887: els() built a fresh map with one getElementById per node (35) on
// every call, and renderRoom() runs on every HELLO, READY, SETTINGS and verify
// tick. The nodes are static shell DOM: looked up once per lobby open.
test("renderRoom looks each lobby node up once per open, then none (#12887)", async () => {
  // The id table, before (#12887: `els = () => ({ … $("id") … })`) or after (`EL_IDS = { … }`).
  const m = SOURCE.match(/const (?:EL_IDS = \{|els = \(\) => \(\{)([\s\S]*?)\n {4}\}/);
  assert.ok(m, "lobby.js still has its node id table");
  const table = m[1];
  const keys = [...table.matchAll(/"([^"]+)"/g)].map((m) => m[1]), ids = [...new Set(keys)];
  assert.ok(ids.length >= 30, `the lobby node table parsed (${ids.length} ids)`);
  // say() reads #vs-status and focus code #vsfriend directly, outside els(): not counted.
  const cached = ids.filter((id) => id !== "vs-status" && id !== "vsfriend");
  const made = [];
  const h = harness({ scanFactory: () => ({ stop() {}, start() {} }), teams: TWO_TEAMS,
    netSession: fakeNetSession(made), transportStatus: "open" });
  for (const id of ids) if (!h.elements.has(id)) h.elements.set(id, { id, hidden: true, value: "", textContent: "",
    focus() {}, setAttribute() {}, removeAttribute() {}, appendChild(n) { return n; }, removeChild(n) { return n; },
    classList: { toggle() {}, add() {}, remove() {} }, get firstChild() { return null; } });
  const doc = h.context.document, get = doc.getElementById, seen = new Map();
  doc.getElementById = (id) => { seen.set(id, (seen.get(id) || 0) + 1); return get(id); };
  const lookups = (list) => list.reduce((n, id) => n + (seen.get(id) || 0), 0);
  try {
    await h.lobby.join();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(made.length, 1, "the guest's session was bound");
    made[0].deliver("settings", initialGuestSettings());
    made[0].deliver("hello", { team: "beta", driver: 0, rank: 1 });
    assert.equal(h.lobby.roomState().open, true, "the room is on screen");
    const max = keys.filter((id) => cached.includes(id)).length, first = lookups(cached);
    assert.ok(first > 0 && first <= max, `open + connect + every render: each node looked up once (${first} ≤ ${max})`);
    seen.clear();
    for (let i = 0; i < 5; i++) h.lobby.roomChanged("car");
    assert.equal(lookups(ids), 0, "later renders query no lobby node: " + JSON.stringify([...seen]));
  } finally { h.lobby.cancel(); doc.getElementById = get; }
});

// try/finally: a failed assertion must still cancel(), or the lobby's 25 ms
// pump interval keeps the process alive and a red run reads as a hang.
test("a guest keeps its seat against a LATER guest relayed onto it", async () => {
  const { h, s, hellos } = await connectedGuest();
  try {
    s.deliver("hello", { team: "beta", driver: 0, rank: 1 });   // the host, seated elsewhere: we are guest #1
    const before = hellos().length;
    s.deliver("hello", { from: "g2", rank: 2, team: "alpha", driver: 0 });   // guest #2 picked OUR car
    assert.equal(h.G.driverIdx, 0, "rank 1 does not yield to rank 2");
    assert.equal(h.G.teamIdx, 0);
    assert.equal(hellos().length, before, "no re-announce, so no ping-pong");
  } finally { h.lobby.cancel(); }
});

test("a guest drops another guest the host says has LEFT the lobby", async () => {
  // Bug hunt 2026-09-22: only the host saw a guest's connection close, and it
  // told nobody — the others kept the leaver in their roster, so their quali
  // gate waited forever and the start seated a car no packet would move.
  const { h, s } = await connectedGuest();
  try {
    s.deliver("hello", { team: "beta", driver: 0, rank: 1 });
    s.deliver("hello", { from: "g2", rank: 2, team: "beta", driver: 1 });
    assert.ok(h.lobby.roomState().peers.some((p) => p.from === "g2"), "the relayed guest is in the roster");
    s.deliver("left", { from: "g2" });
    assert.equal(h.lobby.roomState().peers.some((p) => p.from === "g2"), false, "…and gone once the host says so");
  } finally { h.lobby.cancel(); }
});

test("a guest yields its seat to the host and to an EARLIER guest", async () => {
  const { h, s, hellos } = await connectedGuest();
  try {
    s.deliver("hello", { team: "beta", driver: 0, rank: 2 });   // we are guest #2
    s.deliver("hello", { from: "g1", rank: 1, team: "alpha", driver: 0 });   // guest #1 holds our car
    assert.equal(h.G.driverIdx, 1, "moved to the team's other seat");
    assert.equal(hellos().at(-1).d.driver, 1, "…and said so");
    // The host always wins the seat, whatever we were told.
    h.G.driverIdx = 0;
    s.deliver("hello", { team: "alpha", driver: 0 });
    assert.equal(h.G.driverIdx, 1, "the host outranks every guest");
  } finally { h.lobby.cancel(); }
});

test("a LEGENDS car is moved off in the room like MY TEAM (legends: true, no custom)", async () => {
  // The Legends entry exists only on the grid of the player who picked it, the
  // same as MY TEAM — but it carries `legends: true` and no `custom`, so the
  // old `mineTeam.custom` test let a Legends player keep a seat no peer holds.
  const teamsSrc = await readFile(new URL("../../js/data/teams.js", import.meta.url), "utf8");
  assert.match(teamsSrc, /const isReal = \(t\) => !!t && !t\.custom && !t\.legends;/,
    "the harness's isReal stub mirrors js/data/teams.js");
  const LEGENDS = { id: "legends", legends: true, short: "LEG", name: "Legends", color: [1, 1, 1],
    drivers: [{ name: "L1" }, { name: "L2" }] };
  const { h, s, hellos } = await connectedGuest({ teams: [...TWO_TEAMS, LEGENDS], teamIdx: 2 });
  try {
    s.deliver("hello", { team: "beta", driver: 0, rank: 1 });     // the host, on another car
    assert.notEqual(h.G.teamIdx, 2, "moved off the Legends car");
    assert.equal(h.G.teamIdx, 0, "…onto the first free REAL seat");
    assert.equal(hellos().at(-1).d.team, "alpha", "…and announced it");
    assert.equal(h.status.textContent, "LEGENDS cars only exist on your own screen — you're driving A1 (ALP) for this race.");
  } finally { h.lobby.cancel(); }
});

test("CHANGE CAR withdraws READY before the garage opens; returning re-announces but does not re-ready (#1919)", async () => {
  // A READY guest could open the Garage, switch driver and sit there while the
  // host still saw the OLD profile as READY and started the race with it.
  const { h, s, hellos } = await connectedGuest();
  h.lobby.wire();
  const readies = () => s.sent.filter((m) => m.t === "ready");
  const opened = [];
  h.G.openGarageFrom = (from) => {
    opened.push({ from, selfReady: h.lobby.roomState().selfReady, wire: readies().at(-1) && readies().at(-1).d.ready });
  };
  try {
    s.deliver("hello", { team: "beta", driver: 0, rank: 1 });   // the host, seated elsewhere
    h.click("vs-ready");
    assert.equal(h.lobby.roomState().selfReady, true, "READY before the garage");
    h.click("vs-edit-car");
    assert.equal(opened.length, 1, "the garage opened");
    assert.equal(opened[0].selfReady, false, "READY is withdrawn BEFORE any edit can happen");
    assert.equal(opened[0].wire, false, "…and the host was told, so its START gate closes");
    h.G.driverIdx = 1;                                          // the edit
    const before = hellos().length;
    h.lobby.roomChanged("car");                                // Garage exit (game.js)
    assert.equal(hellos().length, before + 1, "returning publishes the current profile");
    assert.equal(hellos().at(-1).d.driver, 1, "…with the new driver");
    assert.equal(h.lobby.roomState().selfReady, false, "…but does not silently re-ready");
    h.click("vs-ready");
    assert.equal(readies().at(-1).d.ready, true, "an explicit READY re-arms the start");
  } finally { h.lobby.cancel(); }
});

test("CHANGE CAR when not READY sends no READY traffic", async () => {
  const { h, s } = await connectedGuest();
  h.lobby.wire();
  h.G.openGarageFrom = () => {};
  try {
    const before = s.sent.length;
    h.click("vs-edit-car");
    assert.equal(s.sent.filter((m) => m.t === "ready").length, 0);
    assert.equal(s.sent.length, before, "nothing on the wire");
  } finally { h.lobby.cancel(); }
});

test("the host tags relayed HELLOs and its own with the join rank", () => {
  assert.match(SOURCE, /Object\.assign\(\{\}, p, \{ from: id, rank: joinRank\(id\) \}\)/);
  assert.match(SOURCE, /Object\.assign\(\{\}, prof, \{ from: k, rank: joinRank\(k\) \}\)/);
  assert.match(SOURCE, /role === "host" \? \{ rank: joinRank\(id\) \} : null/);
});

// ── a peer's parts must fit the budget the garage enforces ──────────────────
// Ids-not-multipliers stops {cornering: 9}; it did not stop every top-tier id
// at once, which is a legal set of ids no garage would let a player afford.
test("modsFromProfile falls back to the factory setup when the declared parts exceed the budget", () => {
  const h = harness({
    scanFactory: () => ({ stop() {}, start() {} }),
    // The cap is Parts.freeBudget(team) = works cost + BUDGET (#6572): here a works
    // cost of 700, so 1480; "rich" is one credit over it, "fair" exactly on it.
    parts: { BUDGET: 780, getFactorySetup: (team) => "factory:" + team.id,
             freeBudget: () => 700 + 780,
             getCost: (setup) => (setup === "rich" ? 1481 : setup === "fair" ? 1480 : 700) },
  });
  h.G.modsFor = (team, parts) => ({ team: team.id, parts });
  assert.deepEqual(h.lobby.modsFromProfile({ team: "alpha", parts: "rich" }), { team: "alpha", parts: "factory:alpha" });
  assert.deepEqual(h.lobby.modsFromProfile({ team: "alpha", parts: "fair" }), { team: "alpha", parts: "fair" });
  assert.deepEqual(h.lobby.modsFromProfile({ team: "alpha" }), { team: "alpha", parts: "factory:alpha" });
  assert.equal(h.lobby.modsFromProfile({ team: "nope", parts: "fair" }), null);
  h.lobby.cancel();
});

// ── the camera never outlives the step that opened it ───────────────────────
// X on a sub-step while in a room kept the room (right) but never called
// stopScan() (wrong); INVITE ANOTHER had the same hole.
async function connectedHost({ prepare, ...extra } = {}) {
  const made = [];
  const scanners = [];
  const h = harness(Object.assign({
    scanFactory: () => { const s = { stops: 0, stop() { this.stops++; }, start: async () => ({ ok: true }) }; scanners.push(s); return s; },
    teams: TWO_TEAMS, netSession: fakeNetSession(made), transportStatus: "open",
  }, extra));
  h.lobby.setTransportFactory(() => {
    const closers = [];
    const t = {
      status: "open",
      onClose(fn) { closers.push(fn); },
      close() { for (const fn of closers) fn("local"); },
    };
    return t;
  });
  if (prepare) prepare(h);
  h.lobby.wire();
  await h.lobby.host();
  h.lobby.watchForOpen();
  for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(made.length, 1, "the host's session was bound");
  return { h, scanners, made };
}

test("an incoming invite action survives returning from Invite Another", async () => {
  let hash = null;
  const { h, made } = await connectedHost({
    handshake: {
      inviteFromUrl: () => hash,
      consumeInviteUrl: () => { hash = null; return true; },
    },
  });
  h.elements.get("vsfriend").hidden = false;
  h.elements.set("vs-invite-in", { value: "" });
  try {
    made[0].deliver("hello", { team: "beta", driver: 0 });
    await h.lobby.inviteAnother();
    hash = "friend";
    h.emitWindow("hashchange");
    const incoming = h.elements.get("vs-open-incoming");
    assert.equal(incoming.hidden, false);
    h.click("vs-close");
    assert.equal(h.elements.get("vs-room").hidden, false);
    assert.equal(h.lobby.roomState().peers.length, 1);
    assert.equal(incoming.hidden, false);

    h.click("vs-open-incoming");
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(incoming.hidden, true);
    assert.equal(h.elements.get("vs-invite-in").value, "friend");
  } finally { h.lobby.cancel(); }
});

test("a host relays only validated guest qualifying laps to the other guest", async () => {
  const { h, made } = await connectedHost();
  try {
    await h.lobby.inviteAnother();
    await h.lobby.host();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && made.length < 2; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(made.length, 2);
    made[0].deliver("hello", { team: "beta", driver: 0 });
    made[1].deliver("hello", { team: "beta", driver: 1 });
    const before = made[1].sent.length;
    made[0].deliver("quali", { driverId: "alpha:0", t: 70 });
    made[0].deliver("quali", { driverId: "beta:0", t: "71.5" });
    made[0].deliver("qlive", { driverId: "beta:0", t: 8, frac: 0.3 });
    const relay = made[1].sent.slice(before).filter((m) => m.t === "quali" || m.t === "qlive");
    assert.equal(relay.length, 2, "the spoof is dropped and both valid event types reach the other guest");
    assert.deepEqual(relay.map((m) => [m.t, m.d.driverId, m.d.t]),
      [["quali", "beta:0", 71.5], ["qlive", "beta:0", 8]]);
    assert.equal(made[0].sent.filter((m) => m.t === "quali").length, 0, "never echo to the owner");
  } finally { h.lobby.cancel(); }
});

test("two guests claiming one seat: only the EARLIER may post its qualifying time", async () => {
  // The clash resolves by join rank after the fact (the later guest moves), and
  // until then both HELLOs sit in the host's roster. Keyed on the seat alone,
  // the later claimant's QUALI overwrote the holder's time (last write wins).
  const { h, made } = await connectedHost();
  const heard = [];
  h.net.qualiNet.onPeerQuali = (q) => heard.push([q.driverId, q.t]);
  try {
    await h.lobby.inviteAnother();
    await h.lobby.host();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && made.length < 2; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(made.length, 2);
    made[0].deliver("hello", { team: "beta", driver: 0 });
    made[1].deliver("hello", { team: "beta", driver: 0 });       // the later guest picks the same car
    const before = made[0].sent.length;
    made[1].deliver("quali", { driverId: "beta:0", t: 99.9 });   // the later claimant: refused
    made[0].deliver("quali", { driverId: "beta:0", t: 71.5 });   // the holder: accepted
    assert.deepEqual(heard, [["beta:0", 71.5]], "only the seat holder's time is taken");
    assert.equal(made[0].sent.slice(before).filter((m) => m.t === "quali").length, 0,
      "the refused time is not relayed to the holder either");
    // Once the later guest moves, its own seat is its own.
    made[1].deliver("hello", { team: "beta", driver: 1 });
    made[1].deliver("quali", { driverId: "beta:1", t: 72.25 });
    assert.deepEqual(heard.at(-1), ["beta:1", 72.25]);
  } finally { h.lobby.cancel(); }
});

test("a profile carried inside an answer code is cleaned like a HELLO before it is stored", async () => {
  const peer = { team: "beta", driver: 1, from: "g9", rank: 0, junk: "x".repeat(4096),
    parts: { wing: "w2", fn() {}, deep: { a: 1 } } };
  const h = harness({ scanFactory: () => ({ stop() {}, start() {} }), teams: TWO_TEAMS,
    handshake: { acceptAnswer: async () => ({ ok: true, peer }) } });
  try {
    await h.lobby.host();
    assert.equal((await h.lobby.acceptAnswer("APEX1.p.X")).ok, true);
    const stored = h.lobby.roomState().peers;
    assert.equal(stored.length, 1);
    assert.equal(JSON.stringify(stored[0]), JSON.stringify({ team: "beta", driver: 1, parts: { wing: "w2" } }),
      "only localProfile() fields survive, and a code never carries a relay tag");
  } finally { h.lobby.cancel(); }
});

test("X on a sub-step while in a room stops the scanner as well as keeping the room", async () => {
  const { h, scanners } = await connectedHost();
  try {
    await h.lobby.inviteAnother();                 // leaves the room step for the pick step
    assert.equal((await h.lobby.scan("answer")).ok, true);
    assert.equal(h.scan.hidden, false);
    h.room.hidden = true;                           // on a sub-step
    h.click("vs-close");
    assert.equal(scanners[0].stops, 1, "the camera is stopped");
    assert.equal(h.scan.hidden, true);
    assert.equal(h.room.hidden, false, "…and the room is still there");
    assert.equal(h.lobby.status().connected, true);
  } finally { h.lobby.cancel(); }
});

test("INVITE ANOTHER stops a scanner left running from the previous sub-step", async () => {
  const { h, scanners } = await connectedHost();
  try {
    assert.equal((await h.lobby.scan("answer")).ok, true);
    await h.lobby.inviteAnother();
    assert.equal(scanners[0].stops, 1);
    assert.equal(h.scan.hidden, true);
  } finally { h.lobby.cancel(); }
});

// ── one answer per invite ───────────────────────────────────────────────────
// The paste event and MAKE ANSWER both route to makeAnswer(); a paste then a
// click ran acceptInvite twice on one RTCPeerConnection and the second
// setRemoteDescription threw out of an async click handler with nothing on
// screen.
test("makeAnswer refuses a second run for the same invite and reports a thrown handshake", async () => {
  let accepts = 0;
  const gate = deferred();
  const h = harness({
    scanFactory: () => ({ stop() {}, start() {} }),
    handshake: { acceptInvite: async () => { accepts++; await gate.promise; return { ok: true, code: "answer", peer: null }; } },
  });
  try {
    await h.lobby.join();
    const first = h.lobby.makeAnswer("APEX1.s.X");
    const second = await h.lobby.makeAnswer("APEX1.s.X");
    assert.equal(second.error, "already_answered", "the re-entry is refused while the first is in flight");
    assert.equal(h.status.textContent, "That invite was already answered — send them the answer code below.");
    gate.resolve();
    assert.equal((await first).ok, true);
    assert.equal(accepts, 1, "acceptInvite ran once");
  } finally { h.lobby.cancel(); }

  const boom = harness({
    scanFactory: () => ({ stop() {}, start() {} }),
    handshake: { acceptInvite: async () => { throw new Error("setRemoteDescription: bad SDP"); } },
  });
  try {
    await boom.lobby.join();
    const res = await boom.lobby.makeAnswer("APEX1.s.X");
    assert.equal(res.error, "answer_failed", "a throw is a typed failure, not an unhandled rejection");
    assert.equal(boom.status.textContent, "Could not build an answer (setRemoteDescription: bad SDP). Tap JOIN A FRIEND and try again.");
    assert.equal((await boom.lobby.makeAnswer("APEX1.s.X")).error, "answer_failed", "…and the guard is released for a retry");
  } finally { boom.lobby.cancel(); }
});

test("acceptAnswer refuses a re-entry inside the decode window and releases the guard after", async () => {
  let accepts = 0;
  let gate = deferred();
  const h = harness({
    scanFactory: () => ({ stop() {}, start() {} }), teams: TWO_TEAMS,
    handshake: { acceptAnswer: async () => { accepts++; await gate.promise; return { ok: true, peer: null }; } },
  });
  try {
    await h.lobby.host();
    const first = h.lobby.acceptAnswer("APEX1.p.X");
    // Paste + ACCEPT: the second call used to begin a new generation, cancelling the first (the
    // only caller that reaches waitForOpen) and failing on a pc already past have-local-offer.
    const second = await h.lobby.acceptAnswer("APEX1.p.X");
    assert.equal(second.error, "already_accepting");
    gate.resolve();
    assert.equal((await first).ok, true, "the first read was not cancelled by the re-entry");
    assert.equal(accepts, 1, "the handshake ran once");
    gate = deferred(); gate.resolve();
    assert.equal((await h.lobby.acceptAnswer("APEX1.p.X")).ok, true, "the guard is released once the read settles");
  } finally { h.lobby.cancel(); }
});

test("a pc that already took an offer is not answered again", async () => {
  const h = harness({ scanFactory: () => ({ stop() {}, start() {} }),
    handshake: { acceptInvite: async () => ({ ok: true, code: "answer", peer: null }) } });
  h.lobby.setTransportFactory(() => ({ status: "new", onClose() {}, close() {},
    pc: { signalingState: "stable", remoteDescription: { type: "offer" } } }));
  try {
    await h.lobby.join();
    assert.equal((await h.lobby.makeAnswer("APEX1.s.X")).error, "already_answered");
  } finally { h.lobby.cancel(); }
});

/* ── READY survives a later guest (source guard) ──────────────────────────────
 *
 * Found by survey 2026-09-18. openRoom() is onConnected()'s last line, so it
 * runs on EVERY connection, and it began `selfReady = false; _ready.clear()`.
 * In a 3-4 player room that threw away the READY of everyone already in when
 * the next guest arrived. Nothing asks a peer to re-announce, and peersReady()
 * needs every id in peerIds() truthy, so START could never enable again unless
 * each earlier guest happened to toggle READY a second time. Two players never
 * saw it — there is nobody "already in the room" there — which is why it shipped.
 *
 * A SOURCE GUARD, AND THAT IS A LIMITATION, not a preference. Everything else in
 * this file drives ONE guest joining; proving this behaviourally needs a host
 * harness holding two sequential guest connections plus an observable for the
 * ready set, and status() exposes neither. Building that is a bigger change than
 * the fix, so this pins the invariant rather than the behaviour, and says so.
 */
test("openRoom resets READY only for a FRESH room, not on every connection", () => {
  const open = SOURCE.slice(SOURCE.indexOf("function openRoom()"));
  const body = open.slice(0, open.indexOf("\n    }"));
  assert.match(body, /if \(sessions\.size <= 1\) \{ selfReady = false; _ready\.clear\(\); \}/,
    "openRoom must clear the ready set only when it is opening a fresh room — an unconditional clear discards " +
    "the READY of every guest already in a 3-4 player room each time another one connects");
  assert.doesNotMatch(body, /^\s*_ready\.clear\(\);\s*$/m,
    "no unconditional _ready.clear() may remain in openRoom");
});

test("READY is host-relayed with from, and guests key _ready by from||id", () => {
  // BUGS.md B3: without a host relay, guests never learn each other's READY
  // (their only peer connection is the host). Mirror the HELLO pattern.
  assert.match(SOURCE, /sess\.sendEvent\(NetPlay\.EV\.READY,\s*tagged\)/,
    "host must relay READY to every other guest");
  assert.match(SOURCE, /ready:\s*!!_ready\.get\(who\),\s*from:\s*id/,
    "relayed READY carries from like HELLO");
  assert.match(SOURCE, /const who = role === "host" \? id : \(\(d && d\.from != null\) \? d\.from : id\);/,
    "guests key _ready by from when present, else the connection id");
});

test("cancel and fresh open clear READY before the first replacement peer receives catch-up", async () => {
  const { h, made } = await connectedHost();
  try {
    made[0].deliver("hello", { team: "beta", driver: 0 });
    made[0].deliver("ready", { ready: true });
    h.lobby.setReady(true);
    assert.equal(h.lobby.roomState().selfReady, true, "the old room really was READY");
    assert.equal(h.lobby.roomState().peerReady, true, "the old peer really was READY");

    h.lobby.cancel();
    const afterCancel = h.lobby.roomState().selfReady;
    assert.equal(h.lobby.open(), true);
    const afterOpen = h.lobby.roomState().selfReady;
    await h.lobby.host();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && made.length < 2; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(made.length, 2, "a fresh peer connected on the same lobby instance");
    // Inspect everything sent during onConnected, including catch-up BEFORE
    // openRoom resets the local flag: checking only the final flag misses it.
    const readies = made[1].sent.filter((m) => m.t === "ready" && m.d && m.d.ready);
    assert.deepEqual(readies, [], "a new room must never announce the previous room's READY");
    assert.equal(afterCancel, false, "cancel clears local readiness immediately");
    assert.equal(afterOpen, false, "fresh open starts unready before any connection");
    assert.equal(h.lobby.roomState().selfReady, false);
    assert.equal(h.lobby.roomState().peerReady, false);
  } finally { h.lobby.cancel(); }
});

test("last guest leaving clears READY before the host invites a replacement directly", async () => {
  const made = [], wires = [];
  const h = harness({ teams: TWO_TEAMS, netSession: fakeNetSession(made),
    scanFactory: () => ({ stop() {}, start() {} }) });
  h.lobby.setTransportFactory(() => {
    const closers = [];
    const wire = {
      status: "open",
      onClose(fn) { closers.push(fn); },
      close() {
        if (wire.status === "closed") return;
        wire.status = "closed";
        for (const fn of closers) fn("peer");
      },
    };
    wires.push(wire);
    return wire;
  });
  const connect = async () => {
    const want = made.length + 1;
    assert.equal((await h.lobby.host()).ok, true);
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && made.length < want; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(made.length, want, "the next peer connected");
  };
  try {
    h.lobby.wire();
    await connect();
    made[0].deliver("hello", { team: "beta", driver: 0 });
    made[0].deliver("ready", { ready: true });
    h.lobby.setReady(true);
    assert.equal(h.lobby.roomState().selfReady, true);
    assert.equal(h.lobby.roomState().peerReady, true);

    wires[0].close(); // Natural departure returns to pick, without cancel/open.
    assert.equal(h.lobby.status().guests, 0);
    const afterDeparture = h.lobby.roomState().selfReady;
    await connect();
    const stale = made[1].sent.filter((m) => m.t === "ready" && m.d && m.d.ready);
    assert.deepEqual(stale, [], "replacement peer must not inherit the departed room's READY");
    assert.equal(afterDeparture, false, "empty room clears local readiness immediately");
    assert.equal(h.lobby.roomState().selfReady, false);
    assert.equal(h.lobby.roomState().peerReady, false);
  } finally { h.lobby.cancel(); }
});

test("host catch-ups READY to a late joiner (same as HELLO catch-up)", async () => {
  // Live repro 2026-10-05 on github.io (apex-sha 5cc9497d): host + guest1
  // READY, invite guest2 — guest2's #vs-them showed both as "choosing".
  // HELLO was caught up; READY was only relayed on toggle.
  const { h, made } = await connectedHost();
  try {
    made[0].deliver("hello", { team: "beta", driver: 0 });
    made[0].deliver("ready", { ready: true });
    h.lobby.setReady(true);
    assert.equal((await h.lobby.inviteAnother()).ok, true);
    await h.lobby.host();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && made.length < 2; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(made.length, 2, "second guest session bound");
    // onConnected catch-up (before the late joiner's own HELLO)
    const fromConnect = made[1].sent.filter((m) => m.t === "ready");
    assert.ok(fromConnect.some((m) => m.d && m.d.ready && m.d.from == null),
      "must catch-up host selfReady on connect: " + JSON.stringify(fromConnect));
    assert.ok(fromConnect.some((m) => m.d && m.d.ready && m.d.from != null),
      "must catch-up guest1 READY on connect: " + JSON.stringify(fromConnect));
    // HELLO path catch-up is idempotent when the late joiner announces
    const before = made[1].sent.length;
    made[1].deliver("hello", { team: "beta", driver: 1 });
    assert.ok(made[1].sent.slice(before).some((m) => m.t === "hello" && m.d && m.d.from),
      "HELLO catch-up control");
    assert.ok(made[1].sent.slice(before).some((m) => m.t === "ready" && m.d && m.d.ready),
      "HELLO path also catch-ups READY");
  } finally { h.lobby.cancel(); }
});

// ── the sim seed and race round travel with the host's settings ─────────────
// Every reproducible draw — reliability DNFs, the weather arc, the AI
// restart/skill rolls, the AI qualifying times that set the grid — hashes on
// (seed, round). Until 2026-09-22 neither was published, so a tab that had run
// a Daily Challenge or a few solo races saw different cars retire on different
// laps, and a different grid, from its rival's; only the human rival's car was
// actually kept in sync. The lobby's own comment admitted "peers do not share a
// sim seed" and fixed one consumer (the weather arc) by shipping the plan.
test("the host publishes seed and round with its settings", () => {
  assert.match(SOURCE, /seed: G\.seed, round: G\.raceRound,/);
});

test("a guest applies the host's seed and round, and keeps its own on a payload without them", async () => {
  const { h, s } = await connectedGuest();
  try {
    h.G.seed = 1; h.G.raceRound = 0;
    s.deliver("settings", { laps: 5, seed: 4242, round: 3 });
    assert.equal(h.G.seed, 4242, "seed applied");
    assert.equal(h.G.raceRound, 3, "round applied");
    assert.equal(h.G.raceLaps, 5, "the rest of the payload still applies");
    s.deliver("settings", { laps: 7 });
    assert.equal(h.G.seed, 4242, "a payload without the fields leaves the guest's values alone");
    assert.equal(h.G.raceRound, 3);
    assert.equal(h.G.raceLaps, 7);
  } finally { h.lobby.cancel(); }
});

test("a READY cleared by a round-only change explains itself (#11623)", async () => {
  // seed and round are in the fingerprint but not raceRuleRows(), so a
  // next-round payload cleared READY while the note fell back to the default.
  const { h, s } = await connectedGuest({ receiveSettings: false });
  try {
    const note = () => h.elements.get("vs-race-note").textContent;
    s.deliver("settings", initialGuestSettings({ round: 1 }));
    const first = note();
    assert.doesNotMatch(first, /Host changed/, "the first payload is not a change");
    h.lobby.setReady(true);
    s.deliver("settings", initialGuestSettings({ round: 2 }));
    assert.equal(h.G.raceRound, 2);
    assert.equal(h.lobby.roomState().selfReady, false, "the change cleared READY");
    assert.notEqual(note(), first, "…and the note is not the default");
    assert.ok(note().startsWith("Host changed race settings. "), note());
    h.lobby.setReady(true);
    s.deliver("settings", initialGuestSettings({ round: 3, laps: 5 }));
    assert.ok(note().startsWith("Host changed Laps. "), "a named row wins over the generic line: " + note());
  } finally { h.lobby.cancel(); }
});

test("an invalid seed or round rejects the whole payload, as every other field does", async () => {
  const { h, s } = await connectedGuest();
  try {
    h.G.seed = 9; h.G.raceRound = 2; h.G.raceLaps = 3;
    for (const bad of [{ seed: 0 }, { seed: 1.5 }, { seed: "7" }, { seed: 2 ** 32 }, { round: -1 }, { round: 0.5 }, { round: null }]) {
      s.deliver("settings", Object.assign({ laps: 9 }, bad));
      assert.equal(h.G.seed, 9, `${JSON.stringify(bad)} must not change the seed`);
      assert.equal(h.G.raceRound, 2, `${JSON.stringify(bad)} must not change the round`);
      assert.equal(h.G.raceLaps, 3, `${JSON.stringify(bad)} must reject the payload whole`);
    }
  } finally { h.lobby.cancel(); }
});

test("a guest accepts STORM in settings and in a MIXED plan, and still rejects unknown weather", async () => {
  const { h, s } = await connectedGuest();
  try {
    h.G.raceWeather = "dry";
    s.deliver("settings", { laps: 5, weather: "sleet" });
    assert.equal(h.G.raceWeather, "dry", "an unknown name still rejects the payload whole");
    s.deliver("settings", initialGuestSettings({ laps: 5, weather: "storm", revision: 1 }));
    assert.equal(h.G.raceWeather, "storm", "storm is accepted");
    h.G.raceLaps = 3;
    s.deliver("settings", initialGuestSettings({ laps: 9, weather: "rain", wxArc: { to: "storm", dur: 200 }, revision: 2 }));
    assert.equal(h.G.raceLaps, 9, "a MIXED plan drawn toward storm is accepted");
  } finally { h.lobby.cancel(); }
});

test("a guest sees the rule that cleared ready and keeps their solo Duel choice after a failed qualifying start", async () => {
  const { h, s } = await connectedGuest();
  try {
    h.G.duel = true;
    s.deliver("settings", initialGuestSettings({ difficulty: "hard", quali: true, revision: 1 }));
    assert.match(h.elements.get("vs-race-note").textContent, /Difficulty/);
    h.lobby.setReady(true);
    assert.doesNotMatch(h.elements.get("vs-race-note").textContent, /Host changed/);
    let duelDuringQualifying;
    h.net.qualiNet.openQualiForNet = async () => {
      duelDuringQualifying = h.G.duel;
      throw new Error("qualifying scene failed");
    };
    s.deliver("go", { revision: 1 });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(duelDuringQualifying, false);
    assert.equal(h.lobby.qualifying(), false);
    assert.equal(h.G.duel, true);
  } finally { h.lobby.cancel(); }
});

test("the room summary labels STORM (and a MIXED arc to storm), not Mixed", async () => {
  // LobbySettings.WEATHER accepts storm; race-settings offers it; the summary
  // map used to omit it so Storm painted as Mixed and → Storm never appeared.
  const { h } = await connectedHost();
  const rowsOf = (summary) => {
    const out = [];
    while (summary.firstChild) {
      const row = summary.firstChild;
      const parts = [];
      while (row.firstChild) { parts.push(row.firstChild.textContent); row.removeChild(row.firstChild); }
      out.push(parts);
      summary.removeChild(row);
    }
    return out;
  };
  try {
    h.elements.get("vs-room").hidden = false;
    const summary = h.elements.get("vs-race-summary");
    h.G.raceWeather = "storm";
    h.G.raceChangeable = false;
    h.G.wxArcPlan = null;
    assert.equal(h.lobby.roomChanged("settings"), true);
    const stormRows = rowsOf(summary);
    assert.ok(stormRows.some((p) => p[0] === "Weather" && p[1] === "Storm"),
      "storm must paint as Storm, not Mixed: " + JSON.stringify(stormRows));
    h.G.raceWeather = "rain";
    h.G.raceChangeable = true;
    h.G.wxArcPlan = { to: "storm", dur: 600 };
    h.lobby.roomChanged("settings");
    const arcRows = rowsOf(summary);
    assert.ok(arcRows.some((p) => p[0] === "Weather" && p[1] === "Rain → Storm"),
      "mixed arc to storm must show → Storm: " + JSON.stringify(arcRows));
  } finally { h.lobby.cancel(); }
});

// ── dirty air and AI pace are race rules; a guest's own rules come back ───────
// Both change every AI car's grip / vmax, and each peer simulated its own saved
// choice. And applySettings overwrote the guest's laps/difficulty/tyres/… in
// memory with nothing to put them back after the room or the race.
test("the host publishes dirty air and AI pace with its settings", () => {
  assert.match(SOURCE, /dirtyAir: G\.raceDirtyAir, aiPace: G\.aiPace,/);
});

function ruleGuestStubs(h) {
  const stored = new Map([["dirtyAir", "classic"]]);
  const sets = [];
  h.G.store = {
    get: (k, d) => (stored.has(k) ? stored.get(k) : d),
    set: (k, v) => { sets.push([k, v]); stored.set(k, v); },
    rawDel: (k) => stored.delete(k),
  };
  h.context.PhysicsConsts = { DirtyAir: { isLevel: (v) => ["off", "classic", "cfd"].includes(v) } };
  h.context.AiBand = { isMode: (v) => v === "scripted" || v === "catchup" };
  let dirty = "classic", pace = "scripted";
  Object.defineProperty(h.G, "raceDirtyAir", { get: () => dirty, set: (v) => { dirty = v; h.G.store.set("dirtyAir", v); }, configurable: true });
  Object.defineProperty(h.G, "aiPace", { get: () => pace, set: (v) => { pace = v; h.G.store.set("aiPace", v); }, configurable: true });
  return stored;
}

test("a guest applies dirty air and AI pace in memory, and rejects bad values", async () => {
  const { h, s } = await connectedGuest();
  try {
    const stored = ruleGuestStubs(h);
    s.deliver("settings", { laps: 5, dirtyAir: "cfd", aiPace: "catchup" });
    assert.equal(h.G.raceDirtyAir, "cfd");
    assert.equal(h.G.aiPace, "catchup");
    assert.equal(stored.get("dirtyAir"), "classic", "the guest's saved choice is put back");
    assert.equal(stored.has("aiPace"), false, "unset stays unset");
    for (const bad of [{ dirtyAir: "max" }, { dirtyAir: 1 }, { aiPace: "rubber" }, { aiPace: true }]) {
      s.deliver("settings", Object.assign({ laps: 9 }, bad));
      assert.equal(h.G.raceLaps, 5, `${JSON.stringify(bad)} must reject the payload whole`);
    }
    assert.equal(h.G.raceDirtyAir, "cfd");
    assert.equal(h.G.aiPace, "catchup");
  } finally { h.lobby.cancel(); }
});

test("leaving the room gives the guest back its own rules", async () => {
  const { h, s } = await connectedGuest({ receiveSettings: false });
  ruleGuestStubs(h);
  h.G.raceLaps = 3; h.G.difficulty = "normal"; h.G.seed = 77; h.G.raceRound = 1;
  try {
    s.deliver("settings", initialGuestSettings({ laps: 12, difficulty: "hard", seed: 4242, round: 9, dirtyAir: "off", aiPace: "catchup" }));
    s.deliver("settings", { laps: 15 });   // a second payload must not re-snapshot the host's values
    assert.equal(h.G.raceLaps, 15);
  } finally { h.lobby.cancel(); }
  assert.equal(h.G.raceLaps, 3);
  assert.equal(h.G.difficulty, "normal");
  assert.equal(h.G.seed, 77);
  assert.equal(h.G.raceRound, 1);
  assert.equal(h.G.raceDirtyAir, "classic");
  assert.equal(h.G.aiPace, "scripted");
  assert.equal(h.G.store.get("aiPace", undefined), undefined, "restoring did not persist the guest's in-memory value");
});

test("the race end (a LOCAL NetPlay stop) restores the guest's rules, a mid-race drop does not", () => {
  assert.match(SOURCE, /onStop: restoreOwnRules,/);
  assert.match(NETPLAY, /if \(!active\) \{ lastReason = null; runOnStop\(reason\); return false; \}/);
  assert.match(NETPLAY, /if \(reason != null && reason !== "local"\) return;/);
});

// ── a typo is refused as a typo, even before the transport exists ─────────────
// join() awaits the ICE prefetch (up to ICE_WAIT_MS) before it creates the
// transport, and the player can paste in that window. makeAnswer checked
// `!transport` FIRST, so junk pasted early was answered with "That attempt has
// ended" — the multiplayer-lobby spec's junk-code test raced the TURN fetch on
// every slow network. The code's shape is now checked before the connection.
test("makeAnswer and acceptAnswer refuse a malformed code before they need a transport", async () => {
  const peekCode = (c) => (String(c).startsWith("APEX1.") ? { ok: true }
    : { ok: false, error: "bad_code", message: "That does not look like an Apex invite code." });
  const h = harness({ scanFactory: () => ({ stop() {}, start() {} }), handshake: { peekCode } });
  try {
    const a = await h.lobby.makeAnswer("not-a-real-code");
    assert.equal(a.error, "bad_code", "no transport yet, but the shape is wrong: say so");
    assert.equal(a.message, "That does not look like an Apex invite code.");
    const b = await h.lobby.acceptAnswer("not-a-real-code");
    assert.equal(b.error, "bad_code");
    const c = await h.lobby.makeAnswer("APEX1.p.e30");
    assert.equal(c.error, "no_transport", "a well-shaped code with no connection is the transport's problem");
  } finally { h.lobby.cancel(); }
});

// ── 2026-09-27 audit: the room flag, the room's close message, a pending close, a throwing invite ──
function closableHarness(extra = {}) {
  const made = [], closers = [], flags = [];
  const h = harness(Object.assign({
    scanFactory: () => ({ stop() {}, start() {} }), teams: TWO_TEAMS,
    netSession: fakeNetSession(made), transportStatus: "open",
  }, extra));
  h.lobby.setTransportFactory(() => {
    const t = { status: "open", onClose(fn) { closers.push(fn); }, close() { t.status = "closed"; } };
    return t;
  });
  h.net.raceSettings.setNetRoom = (v) => flags.push(!!v);
  return { h, made, closers, flags };
}

test("CLOSE from the waiting room clears the race-settings room flag", async () => {
  // openRoom() set netRoom; only a race start cleared it. CLOSE left it set, so
  // the next solo RACE → START re-showed the hidden lobby ("CONFIRM FOR LOBBY").
  const { h, made, flags } = closableHarness();
  try {
    await h.lobby.join();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(made.length, 1);
    assert.equal(flags[flags.length - 1], true, "the room set the flag");
  } finally { h.lobby.cancel(); }
  assert.equal(flags[flags.length - 1], false, "cancel() cleared it");
});

test("the host leaving the ROOM says so, drops the room flag and shows the pick — not 'rivals are now AI'", async () => {
  const { h, made, closers, flags } = closableHarness();
  try {
    await h.lobby.join();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(closers.length, 1, "the connected transport registered its close handler");
    closers[0]("transport");
    assert.equal(h.status.textContent, "The host left the room.", "there is no race to keep racing");
    assert.equal(flags[flags.length - 1], false, "the room is over: the flag is dropped");
    assert.equal(h.elements.get("vs-pick").hidden, false, "back to HOST / JOIN");
  } finally { h.lobby.cancel(); }
});

test("#10158 m2: the host leaving drops its changed-rules note, so a rejoin with the same settings shows none", async () => {
  const { h, made, closers } = closableHarness();
  const note = () => h.elements.get("vs-race-note").textContent;
  const bind = async (n) => {
    await h.lobby.join();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && made.length < n; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(made.length, n, "session " + n + " bound");
  };
  try {
    await bind(1);
    made[0].deliver("settings", initialGuestSettings());
    made[0].deliver("settings", initialGuestSettings({ difficulty: "hard", revision: 1 }));
    assert.ok(note().startsWith("Host changed"), "the first room shows the change");
    closers[0]("transport");
    assert.equal(h.status.textContent, "The host left the room.");
    await bind(2);
    made[1].deliver("settings", initialGuestSettings({ difficulty: "hard", revision: 1 }));
    assert.equal(note().startsWith("Host changed"), false, "the rejoined room starts clean");
  } finally { h.lobby.cancel(); }
});

test("the host leaving the ROOM forgets every guest it relayed, not just the host", async () => {
  // onClose deleted only this transport's id; the relayed "g2" profile lived
  // on until open()/cancel(), so the next room's roster and seat clashes saw a
  // guest from a room that no longer exists.
  const { h, made, closers } = closableHarness();
  try {
    await h.lobby.join();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
    made[0].deliver("hello", { team: "beta", driver: 0, rank: 1 });
    made[0].deliver("hello", { from: "g2", rank: 2, team: "beta", driver: 1 });
    assert.ok(h.lobby.roomState().peers.some((p) => p.from === "g2"), "the relayed guest is in the roster");
    closers[0]("transport");
    assert.equal(h.lobby.roomState().peers.length, 0, "the room is over: no profile survives it");
  } finally { h.lobby.cancel(); }
});

test("host leave during 3p friend quali forgets relayed rivals (QualiNet unlock)", async () => {
  // The waiting-room leave path cleared relayed "g2" profiles; the
  // friendQualifying branch only said "Keep racing" and left them in place.
  // QualiNet.waiting() falls back to roomState().peers while NetPlay is not
  // yet active, so TO THE GRID waited forever for a lap no host can relay.
  // 2p never saw it: there is no relayed roster there.
  const { h, made, closers } = closableHarness();
  h.G.raceQuali = true;
  h.net.qualiNet.openQualiForNet = (done) => { h.G._qualiDone = done; };
  try {
    await h.lobby.join();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(made.length, 1);
    made[0].deliver("hello", { team: "beta", driver: 0, rank: 1 });
    made[0].deliver("hello", { from: "g2", rank: 2, team: "beta", driver: 1 });
    assert.ok(h.lobby.roomState().peers.some((p) => p.from === "g2"), "the relayed guest is in the roster");
    made[0].deliver("settings", initialGuestSettings({ quali: true })); h.lobby.setReady(true);
    made[0].deliver("go", {});
    assert.equal(h.lobby.qualifying(), true, "friend quali is armed");
    assert.equal(closers.length, 1);
    closers[0]("transport");
    assert.equal(h.lobby.qualifying(), true, "still in the quali phase");
    assert.equal(h.status.textContent, "Host left — rivals are now AI. Keep racing.", "host-leave copy is honest about the AI takeover");
    assert.equal(h.lobby.roomState().peers.length, 0,
      "relayed guest must die with the host — otherwise QualiNet.waiting() stays locked");
  } finally { h.lobby.cancel(); }
});

test("mid-race one guest leaving of two keeps the other — occupancy is transports, not lobby sessions", async () => {
  // finishStart() hands sessions to NetPlay and clears the lobby sessions map,
  // but leaves transports populated. onClose used to gate "anyone left?" on
  // !sessions.size — always true after the handoff — so one guest dropping in
  // a 3p race took the empty-room path: "Connection closed." / "Your friend
  // left the room.", _peers cleared, and the multi-peer "A player left…"
  // branch (plus lobby LEFT relay) was unreachable. NetPlay still kept the
  // race; the lobby lied. 2p hides it (the only guest leaving DOES empty the
  // room). Live smoke covered 2p disconnect + 3p lobby READY, not 3p mid-race.
  const made = [], closers = [];
  const h = harness({
    scanFactory: () => ({ stop() {}, start() {} }), teams: TWO_TEAMS,
    netSession: fakeNetSession(made), transportStatus: "open",
  });
  h.lobby.setTransportFactory(() => {
    const t = { status: "open", onClose(fn) { closers.push(fn); }, close() { t.status = "closed"; } };
    return t;
  });
  h.G.startRace = async () => ({ ok: true });
  h.G.netPlay = { start: () => ({ ok: true }), hostStart() {} };
  try {
    h.lobby.wire();
    await h.lobby.host();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(made.length, 1, "guest 1 bound");
    made[0].deliver("hello", { team: "beta", driver: 0 });
    made[0].deliver("ready", { ready: true });
    assert.equal((await h.lobby.inviteAnother()).ok, true);
    await h.lobby.host();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && made.length < 2; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(made.length, 2, "guest 2 bound");
    assert.equal(closers.length, 2, "two close handlers");
    made[1].deliver("hello", { team: "beta", driver: 1 });
    made[1].deliver("ready", { ready: true });
    h.lobby.setReady(true);
    assert.equal(h.lobby.startFromRoom(), true, "host starts the race");
    // finishStart is async (awaits startRace); wait for the handoff.
    for (let i = 0; i < 40 && /Starting race/.test(h.status.textContent); i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    // After finishStart, lobby sessions are empty but both transports remain.
    assert.equal(h.lobby.status().guests, 2, "transports still hold both guests");
    closers[0]("peer_closed");                       // guest 1 drops mid-race
    assert.equal(h.status.textContent, "A player left. The rest of you are still in.", "remaining guest is still in — not the empty-room copy");
    assert.equal(h.lobby.status().guests, 1, "one transport remains");
    assert.equal(h.lobby.roomState().peers.length, 1,
      "the surviving guest's profile must stay — finishStart keeps _peers on purpose");
  } finally { h.lobby.cancel(); }
});

test("a local NetPlay stop after the race does not claim the friend left", async () => {
  // finishStart leaves transports up for the race. quitToMenu → netPlay.stop("local")
  // closes them once results are done; without raceHeld that looked like an empty
  // room ("Your friend left the room.") even though WE ended the session.
  const made = [], closers = [];
  const h = harness({
    scanFactory: () => ({ stop() {}, start() {} }), teams: TWO_TEAMS,
    netSession: fakeNetSession(made), transportStatus: "open",
  });
  h.lobby.setTransportFactory(() => {
    const t = { status: "open", onClose(fn) { closers.push(fn); }, close() { t.status = "closed"; } };
    return t;
  });
  h.G.startRace = async () => ({ ok: true });
  h.G.netPlay = { start: () => ({ ok: true }), hostStart() {} };
  try {
    h.lobby.wire();
    await h.lobby.host();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(made.length, 1);
    made[0].deliver("hello", { team: "beta", driver: 0 });
    made[0].deliver("ready", { ready: true });
    h.lobby.setReady(true);
    assert.equal(h.lobby.startFromRoom(), true);
    for (let i = 0; i < 40 && /Starting race/.test(h.status.textContent); i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(h.lobby.status().guests, 1, "race still holds the transport");
    h.status.textContent = "Starting race…";
    closers[0]("local");                         // NetPlay.stop("local") → transport.close
    assert.notEqual(h.status.textContent, "Your friend left the room.",
      "a race we ended is not a peer leave");
    assert.equal(h.lobby.status().guests, 0);
    assert.equal(h.elements.get("vs-pick").hidden, true,
      "local race-end cleanup does not show the pick step under a hidden lobby");
  } finally { h.lobby.cancel(); }
});

test("a mid-race local quit does not claim Connection closed while still inRace", async () => {
  // quitToMenu → stop("local") can close the transport while UiLayers.inRace()
  // is still true for a frame; that used to take the racing peer-leave copy.
  const made = [], closers = [];
  const h = harness({
    scanFactory: () => ({ stop() {}, start() {} }), teams: TWO_TEAMS,
    netSession: fakeNetSession(made), transportStatus: "open",
  });
  h.lobby.setTransportFactory(() => {
    const t = { status: "open", onClose(fn) { closers.push(fn); }, close() { t.status = "closed"; } };
    return t;
  });
  h.G.startRace = async () => ({ ok: true });
  h.G.netPlay = { start: () => ({ ok: true }), hostStart() {} };
  h.context.UiLayers = { inRace: () => true };
  try {
    h.lobby.wire();
    await h.lobby.host();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(made.length, 1);
    made[0].deliver("hello", { team: "beta", driver: 0 });
    made[0].deliver("ready", { ready: true });
    h.lobby.setReady(true);
    assert.equal(h.lobby.startFromRoom(), true);
    for (let i = 0; i < 40 && /Starting race/.test(h.status.textContent); i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    h.status.textContent = "Racing…";
    closers[0]("local");
    assert.notEqual(h.status.textContent, "Connection closed.",
      "our mid-race quit is not a peer disconnect");
    assert.equal(h.status.textContent, "Racing…", "status left for quitToMenu / onStop");
  } finally { h.lobby.cancel(); }
});

test("a transport that never connected closes silently: the watcher's diagnosis is not overwritten", async () => {
  // waitForOpen() said WHICH failure it was, then dropPending() closed the
  // transport, whose close event ran the peer-leave handler synchronously and
  // replaced that line with "Connection closed." before a frame showed it.
  const { h, closers } = closableHarness();
  try {
    await h.lobby.join();                          // a pending guest transport, never connected
    assert.equal(closers.length, 1);
    h.status.textContent = "Could not connect after 60s. The invite probably went stale.";
    closers[0]("local");
    assert.equal(h.status.textContent, "Could not connect after 60s. The invite probably went stale.", "the diagnosis stands");
  } finally { h.lobby.cancel(); }
});

test("createInvite throwing becomes a typed result, not an unhandled rejection", async () => {
  const h = harness({
    scanFactory: () => ({ stop() {}, start() {} }),
    handshake: { createInvite: async () => { throw new Error("InvalidStateError: closed"); } },
  });
  try {
    const res = await h.lobby.host();
    assert.equal(res.ok, false);
    assert.equal(res.error, "invite_failed");
    assert.equal(h.status.textContent, "Could not create an invite (InvalidStateError: closed). Tap HOST A RACE to try again.");
  } finally { h.lobby.cancel(); }
});

test("host() drops its half-built transport when createInvite fails (#12500)", async () => {
  // No invite was handed out, so nothing can answer it: the transport must
  // close and status().pending clear, as codeHost already does.
  for (const createInvite of [
    async () => ({ ok: false, error: "no_transport", message: "No connection." }),
    async () => { throw new Error("InvalidStateError: closed"); },
  ]) {
    const h = harness({ scanFactory: () => ({ stop() {}, start() {} }), handshake: { createInvite } });
    const ts = [];
    h.lobby.setTransportFactory(() => {
      const t = { status: "new", pc: {}, closed: 0, onClose() {}, close() { t.closed++; t.status = "closed"; } };
      ts.push(t);
      return t;
    });
    try {
      assert.equal((await h.lobby.host()).ok, false);
      assert.equal(ts.length, 1);
      assert.equal(ts[0].closed, 1, "the half-built host transport is closed");
      assert.equal(h.lobby.status().pending, false, "no pending entry left behind");
    } finally { h.lobby.cancel(); }
  }
});

test("host() keeps a pc-less (loopback) transport when createInvite fails no_transport (#12500)", async () => {
  // __apex.lobbyFake and the net-authority / friend-quali harnesses host over a
  // loopback: no RTCPeerConnection, so createInvite fails no_transport, and
  // watchForOpen then connects THROUGH that transport (multiplayer-room.spec
  // enterRoom). Dropping it broke train #12562; only a WebRTC one is dropped.
  const createInvite = async (t) => (t && t.pc ? { ok: true, code: "invite" } : { ok: false, error: "no_transport", message: "No connection." });
  const h = harness({ scanFactory: () => ({ stop() {}, start() {} }), handshake: { createInvite } });
  const ts = [];
  h.lobby.setTransportFactory(() => {
    const t = { status: "new", closed: 0, onClose() {}, close() { t.closed++; t.status = "closed"; } };
    ts.push(t);
    return t;
  });
  try {
    const res = await h.lobby.host();
    assert.equal(res.ok, false);
    assert.equal(res.error, "no_transport");
    assert.equal(ts.length, 1);
    assert.equal(ts[0].closed, 0, "the loopback transport stays open for watchForOpen");
    assert.equal(h.lobby.status().pending, true, "pending kept so watchForOpen can connect it");
  } finally { h.lobby.cancel(); }
});

test("join()'s late prompt does not wipe an error said during its ICE wait", async () => {
  // multiplayer-lobby.spec "an empty box asks for the code": JOIN, then MAKE
  // ANSWER on an empty box said "Paste their invite code first." (error) —
  // and join(), finishing its relay-credentials wait ~0.5 s later, replaced it
  // with "Paste the invite code they sent you." (no error).
  const ice = deferred();
  const h = harness({ prefetchIce: () => ice.promise, scanFactory: () => ({ stop() {}, start() {} }) });
  try {
    const joining = h.lobby.join();
    const empty = await h.lobby.makeAnswer("");
    assert.equal(empty.error, "empty");
    assert.equal(h.status.textContent, "Paste their invite code first.");
    ice.resolve();
    assert.equal((await joining).ok, true);
    assert.equal(h.status.textContent, "Paste their invite code first.", "the error stands; the prompt stayed quiet");
    // With nothing said meanwhile the prompt still lands.
    h.lobby.cancel();
    const ice2 = deferred();
    const q = harness({ prefetchIce: () => ice2.promise, scanFactory: () => ({ stop() {}, start() {} }) });
    try {
      const j2 = q.lobby.join();
      ice2.resolve();
      assert.equal((await j2).ok, true);
      assert.equal(q.status.textContent, "Paste the invite code they sent you.");
    } finally { q.lobby.cancel(); }
  } finally { h.lobby.cancel(); }
});

// ── L8-a: the verification code on both screens, and the host's REMOVE ──────
// The room code's PBKDF2 table is precomputable once for every room, so a
// middleman can answer a sealed offer. The 4-letter code from both DTLS
// fingerprints is what the two players compare; the host removes a guest whose
// screen shows a different one.
test("a connection shows its verification code, and only the HOST can remove that guest", async () => {
  const pcs = [];
  const rendezvous = { usingPrivateRelay: () => false, verifyFor: async (pc) => (pc && pc.remoteDescription ? "K7QZ" : null) };
  const made = [], closers = [];
  const h = harness({ scanFactory: () => ({ stop() {}, start() {} }), teams: TWO_TEAMS,
    netSession: fakeNetSession(made), transportStatus: "open", rendezvous });
  let closed = 0;
  h.lobby.setTransportFactory(() => {
    const pc = { localDescription: { sdp: "l" }, remoteDescription: { sdp: "r" } };
    pcs.push(pc);
    const mine = [];
    const t = { status: "open", pc, onClose(fn) { mine.push(fn); closers.push(fn); },
      close() {   // idempotent and self-emitting, as transport.js shutdown()
        if (t.status === "closed") return;
        closed++; t.status = "closed"; for (const fn of mine) fn("local");
      } };
    return t;
  });
  try {
    h.lobby.wire();
    await h.lobby.host();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(made.length, 1, "the host's session was bound");
    for (let i = 0; i < 20 && !Object.keys(h.lobby.verifyCodes()).length; i++) await new Promise((r) => setTimeout(r, 10));
    const codes = h.lobby.verifyCodes();
    assert.deepEqual(Object.values(codes), ["K7QZ"], "one code per direct connection");
    assert.equal(h.status.textContent, "Connected. Check both screens show code K7QZ, then tap CODES MATCH.", "and the status line names it");
    const [id] = Object.keys(codes);
    assert.equal(h.lobby.removeGuest("nobody"), false, "an unknown id is a no-op");
    assert.equal(h.lobby.removeGuest(id), true, "the host removes the guest whose code differs");
    assert.equal(closed, 0, "LEFT { evicted } goes out first: the close waits for the guest's ack");
    assert.equal(h.lobby.removeGuest(id), true, "a second tap while waiting is a no-op");
    await new Promise((r) => setTimeout(r, 1700));
    assert.equal(closed, 1, "a silent guest is closed after the grace window");
    assert.equal(Object.keys(h.lobby.verifyCodes()).length, 0, "and its code goes with it");
  } finally { h.lobby.cancel(); }
});

// #5313: the code was advisory — READY ignored it. Now READY waits until this
// player has ticked CODES MATCH for every code shown, and a transport with no
// code (loopback) is not gated at all.
test("READY waits for CODES MATCH on every connection that shows a verification code", async () => {
  const rendezvous = { usingPrivateRelay: () => false, verifyFor: async (pc) => (pc && pc.remoteDescription ? "K7QZ" : null) };
  const made = [];
  const h = harness({ scanFactory: () => ({ stop() {}, start() {} }), teams: TWO_TEAMS,
    netSession: fakeNetSession(made), transportStatus: "open", rendezvous });
  h.lobby.setTransportFactory(() => ({ status: "open", pc: { localDescription: { sdp: "l" }, remoteDescription: { sdp: "r" } },
    onClose() {}, close() {} }));
  try {
    h.lobby.wire();
    await h.lobby.host();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
    for (let i = 0; i < 20 && !Object.keys(h.lobby.verifyCodes()).length; i++) await new Promise((r) => setTimeout(r, 10));
    const [id] = Object.keys(h.lobby.verifyCodes());
    assert.ok(id, "the connection has a code");
    assert.equal(h.lobby.unverifiedCodes(), 1);
    h.lobby.setReady(true);
    assert.equal(h.lobby.roomState().selfReady, false, "READY is refused while the code is unticked");
    assert.equal(h.status.textContent, "Check that both screens show code K7QZ, then tap CODES MATCH before READY.");
    assert.equal(h.lobby.confirmCode("nobody"), false, "an unknown connection cannot be ticked");
    assert.equal(h.lobby.confirmCode(id), true);
    assert.equal(h.lobby.unverifiedCodes(), 0);
    h.lobby.setReady(true);
    assert.equal(h.lobby.roomState().selfReady, true, "READY once the codes match");
  } finally { h.lobby.cancel(); }
});

// #10228 m1: a REAL link (remote description) whose fingerprints gave no code
// used to stay silent; it now says so. A link with no description (loopback)
// still says nothing, and READY stays open either way (fail-open).
test("a real link whose code check yields nothing says so; a description-less link stays quiet", async () => {
  const NOTE = "Connected. Code check unavailable on this link.";
  const run = async (verifyFor, pc) => {
    const made = [];
    const h = harness({ scanFactory: () => ({ stop() {}, start() {} }), teams: TWO_TEAMS,
      netSession: fakeNetSession(made), transportStatus: "open", rendezvous: { usingPrivateRelay: () => false, verifyFor } });
    h.lobby.setTransportFactory(() => ({ status: "open", pc, onClose() {}, close() {} }));
    try {
      h.lobby.wire();
      await h.lobby.host();
      h.lobby.watchForOpen();
      for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
      assert.equal(made.length, 1, "the host's session was bound");
      for (let i = 0; i < 20 && h.status.textContent !== NOTE; i++) await new Promise((r) => setTimeout(r, 10));
      const text = h.status.textContent;
      assert.equal(h.lobby.unverifiedCodes(), 0, "no code, so nothing to tick");
      h.lobby.setReady(true);
      assert.equal(h.lobby.roomState().selfReady, true, "READY is not gated (fail-open)");
      return text;
    } finally { h.lobby.cancel(); }
  };
  const real = { localDescription: { sdp: "l" }, remoteDescription: { sdp: "r" } };
  assert.equal(await run(async () => null, real), NOTE, "null verify on a real link: the note");
  assert.equal(await run(async () => { throw new Error("no fingerprint"); }, real), NOTE, "a rejected verify: the note");
  assert.notEqual(await run(async () => null, { localDescription: { sdp: "l" } }), NOTE, "no remote description: no note");
});

test("a direct link blocked with no relay says plainly that this network cannot connect (#5313)", () => {
  const h = harness({ scanFactory: () => ({ stop() {}, start() {} }), teams: TWO_TEAMS });
  const msg = h.lobby.failureMsg({ ice: "failed", connection: "failed", turn: false, candidates: { host: 1, srflx: 1 } }, 20);
  assert.equal(msg, "Could not connect after 20s (failed/failed). Both sides found an address but the direct link was blocked,"
    + " which means one of these networks needs a relay to get through. This network cannot connect you directly, and there is"
    + " no relay server to go around it. Put both phones on the same Wi-Fi, or switch one to mobile data, then start a new invite.",
    "the whole message: plain words, no console instructions for a player");
});

test("a guest the host evicts sees a dedicated message, not 'host left'", async () => {
  let guestTransport = null, closedByGuest = false;
  const made = [];
  const h = harness({
    scanFactory: () => ({ stop() {}, start() {} }), teams: TWO_TEAMS,
    netSession: fakeNetSession(made), transportStatus: "open",
  });
  h.lobby.setTransportFactory(() => {
    const closers = [];
    const t = {
      status: "open",
      onClose(fn) { closers.push(fn); },
      close() { closedByGuest = true; for (const fn of closers) fn(); },
    };
    guestTransport = t;
    return t;
  });
  await h.lobby.join();
  h.lobby.watchForOpen();
  for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => setTimeout(r, 300));
  try {
    assert.equal(made.length, 1);
    const EV = h.context.NetPlay.EV;
    made[0].deliver(EV.LEFT, { evicted: true });
    // No manual close: the guest closes its own end on LEFT { evicted } (the
    // host's ack), and that close handler reads the eviction tag.
    assert.equal(closedByGuest, true, "the guest closed its own end");
    assert.equal(h.status.textContent, "The host removed you from the room.");
  } finally { h.lobby.cancel(); }
});

test("host remove: evicting the last guest keeps the host in the waiting room", async () => {
  const { h } = await connectedHost();
  try {
    assert.equal(h.lobby.removeGuest("g1"), true);
    await new Promise((r) => setTimeout(r, 1700));   // no ack from the fake guest: the grace close
    assert.equal(h.lobby.status().guests, 0);
    assert.equal(h.status.textContent, "Player removed — invite someone new when you are ready.");
    assert.equal(h.elements.get("vs-room").hidden, false, "not sent back to the pick screen");
    assert.equal((await h.lobby.inviteAnother()).ok, true, "the seat is free to invite again");
  } finally { h.lobby.cancel(); }
});

test("a guest cannot remove anybody, and a transport with no pc shows no code", async () => {
  const { h } = await connectedGuest();
  try {
    assert.equal(Object.keys(h.lobby.verifyCodes()).length, 0, "the loopback-style fake has no descriptions: no code");
    assert.equal(h.lobby.removeGuest("peer"), false, "REMOVE is the host's");
  } finally { h.lobby.cancel(); }
});

test("HOST A RACE (link) closes a room code left open by a code join", () => {
  // INVITE ANOTHER -> HOST A RACE after a guest joined by code: the reopened
  // room kept advertising a dead offer for up to JOIN_TIMEOUT_MS, and a friend
  // told the code waited on Connecting… for a NAT error. host() must stop it,
  // exactly as codeHost() does before its own generation.
  const at = SOURCE.indexOf("async function host()");
  assert.ok(at > 0, "host() present");
  const body = SOURCE.slice(at, SOURCE.indexOf("await readyIce()", at));
  assert.match(body, /stopCodeWait\(\)/);
  assert.match(body, /codeReopen = null/);
  assert.match(body, /clearTimeout\(codeReopenTimer\)/);
});

test("private room entry accepts a full shared token and public entry asks for eight characters", () => {
  for (const privateRelay of [true, false]) {
    const h = harness({ rendezvous: { usingPrivateRelay: () => privateRelay } });
    h.lobby.wire();
    try {
      h.click("vs-code-join");
      const input = h.elements.get("vs-code-in");
      assert.equal(input.maxLength, privateRelay ? 64 : 12);
      assert.equal(input["aria-label"], privateRelay ? "Private room token" : "Room code");
      assert.match(h.elements.get("vs-code-hint").textContent, privateRelay ? /32 characters/ : /Eight letters/);
      assert.match(input.placeholder, privateRelay ? /32-character token/ : /ABCD2345/);
    } finally { h.lobby.cancel(); }
  }
});

// ── code room: a failed joiner and the last guest leaving (2026-10-05) ──────
// A host with a code room and a controllable transport per offer: each
// transport's status and close handler are the test's to drive.
function codeRoomHarness({ acceptAnswer } = {}) {
  const made = [], rooms = [], ts = [], flags = [];
  const codes = { next: "ABC234" };
  const h = harness({
    scanFactory: () => ({ stop() {}, start() {} }), teams: TWO_TEAMS,
    netSession: fakeNetSession(made),
    handshake: { acceptAnswer: acceptAnswer || (async () => ({ ok: true, peer: null })) },
    rendezvous: {
      usingPrivateRelay: () => false, makeCode: () => codes.next,
      hostRoom: async (o) => {
        const room = { code: o.code, onJoiner: o.onJoiner, onFail: o.onFail, stopped: 0, stop() { room.stopped++; }, rotate() {} };
        rooms.push(room);
        if (codes.hold) await codes.hold;             // the room is still opening
        return { ok: true, stop: () => room.stop(), rotate: () => {} };
      },
    },
  });
  h.lobby.setTransportFactory(() => {
    const t = { status: "new", closers: [], onClose(fn) { t.closers.push(fn); }, close() { t.status = "closed"; } };
    ts.push(t);
    return t;
  });
  h.net.raceSettings.setNetRoom = (v) => flags.push(!!v);
  const until = async (fn, what) => {
    for (let i = 0; i < 60 && !fn(); i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(fn(), what);
  };
  // codeHost, then guest 1 answers, connects, and the room is reopened quietly.
  async function withGuest() {
    assert.equal((await h.lobby.codeHost()).ok, true);
    assert.equal(rooms.length, 1);
    await rooms[0].onJoiner("g", "answer-1");
    assert.equal(rooms[0].stopped, 1, "the room closes while guest 1 negotiates");
    ts[0].status = "open";
    await until(() => made.length === 1, "guest 1's session was bound");
    await until(() => rooms.length === 2, "onConnected reopened the code for the next guest");
    assert.equal(rooms[1].code, "ABC234");
  }
  return { h, made, rooms, ts, flags, until, withGuest, codes };
}

test("a joiner whose ICE fails while a guest is in the room reopens the SAME code", async () => {
  // onJoiner closes the code while the joiner's ICE runs; only onConnected
  // reopened it. When that ICE failed with a guest already in, the fail path
  // dropped codeReopen and returned to the room — nothing ever reopened the
  // code, so guest 2's retries went unanswered and the host had to mint a new one.
  const { h, rooms, ts, until, withGuest } = codeRoomHarness();
  try {
    await withGuest();
    await rooms[1].onJoiner("g2", "answer-2");
    assert.equal(rooms[1].stopped, 1, "the room closes while guest 2 negotiates");
    ts[ts.length - 1].status = "closed";            // guest 2's ICE fails (NAT)
    await until(() => rooms.length === 3, "the failed attempt reopened the room");
    assert.equal(rooms[2].code, "ABC234", "…under the same code, so guest 2 can retry");
    assert.equal(rooms[2].stopped, 0);
    assert.equal(h.lobby.status().guests, 1, "guest 1 is still in");
    assert.equal(h.elements.get("vs-room").hidden, false, "the host stays in the waiting room");
  } finally { h.lobby.cancel(); }
});

// #13170 m1: two different answers must not both enter acceptAnswer. The
// handshake awaits decode before it checks have-local-offer, so the lobby's
// answerInFlight lock has to be taken synchronously. Two joiners race through
// the REAL onJoiner while the first acceptAnswer is still pending; commenting
// out `if (answerInFlight) return;` lets the second in and turns this red.
test("a second joiner's answer while acceptAnswer is in flight never starts another negotiation", async () => {
  const gate = deferred();
  const accepted = [];
  const { h, rooms, ts, until } = codeRoomHarness({
    acceptAnswer: async (_t, answer) => { accepted.push(answer); await gate.promise; return { ok: true, peer: null }; },
  });
  try {
    assert.equal((await h.lobby.codeHost()).ok, true);
    const first = rooms[0].onJoiner("g1", "answer-1");
    const second = rooms[0].onJoiner("g2", "answer-2");
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(accepted, ["answer-1"], "only the first answer reached acceptAnswer");
    gate.resolve();
    await Promise.all([first, second]);
    assert.deepEqual(accepted, ["answer-1"], "the refused joiner never negotiated afterwards either");
    assert.equal(rooms[0].stopped, 1, "the room closed once, for the first joiner");
    assert.equal(ts.length, 1, "no second transport was minted under the first joiner's ICE");
    ts[0].status = "open";
    await until(() => rooms.length === 2, "the first joiner connected and the room reopened");
  } finally { h.lobby.cancel(); }
});

// #13170 m3: the REAL loopback wire (js/net/transport.js + transport-loopback.js)
// under the lobby, with its opt-in connect timing. The default loopback opens
// before create() returns, so no lobby test ever saw "Connecting…" or an ICE
// failure come from the transport itself.
function realNetTransport() {
  // NetIce is the rtc() path's server list; loopback never reads it.
  const ctx = vm.createContext({ console, setTimeout, clearTimeout, NetIce: { create: () => ({}) } });
  seedLog(ctx);
  vm.runInContext(TRANSPORT + ";globalThis.NetTransport = NetTransport;", ctx, { filename: absSrc("js/net/transport.js") });
  vm.runInContext(LOOPBACK + ";globalThis.NetLoopback = NetLoopback;", ctx, { filename: absSrc("js/net/transport-loopback.js") });
  return ctx.NetTransport;
}
function loopbackCodeRoom(optsFor) {
  const NT = realNetTransport();
  const room = codeRoomHarness();
  let n = 0;
  room.h.lobby.setTransportFactory(() => { const t = NT.loopback(Object.assign({ latencyMs: 0 }, optsFor(n++)))[0]; room.ts.push(t); return t; });
  return room;
}

test("a joiner on a slow loopback shows Connecting… with the ICE state until the wire opens (#13170 m3)", async () => {
  const { h, rooms, made, until } = loopbackCodeRoom((i) => (i === 0 ? { connectDelayMs: 900 } : {}));
  try {
    assert.equal((await h.lobby.codeHost()).ok, true);
    await rooms[0].onJoiner("g", "answer-1");
    await until(() => /^Connecting… \d+s \(checking\/connecting\)/.test(h.status.textContent), "the lobby reports the wire still connecting");
    assert.equal(made.length, 0, "no session before the wire opens");
    assert.equal(h.lobby.status().connected, false);
    await until(() => made.length === 1, "the opened wire bound guest 1's session");
    assert.equal(h.lobby.status().guests, 1);
    assert.equal(h.elements.get("vs-room").hidden, false, "the host is in the room");
  } finally { h.lobby.cancel(); }
});

test("a second joiner whose loopback ICE fails is told so and the host stays in the room (#13170 m3)", async () => {
  const { h, rooms, made, until } = loopbackCodeRoom((i) => (i === 1 ? { failConnect: true, connectDelayMs: 800 } : {}));
  // Transport 0 is guest 1's; transport 1 is the one onConnected's reopen mints for the next joiner.
  try {
    assert.equal((await h.lobby.codeHost()).ok, true);
    await rooms[0].onJoiner("g", "answer-1");
    await until(() => made.length === 1 && rooms.length === 2, "guest 1 connected and the room reopened");
    await rooms[1].onJoiner("g2", "answer-2");
    assert.equal(rooms[1].stopped, 1, "the room closed while guest 2 negotiates");
    await until(() => /^Could not connect after \d+s \(failed\/failed\)/.test(h.status.textContent), "the ICE failure is said, with its state");
    assert.equal(made.length, 1, "the failed joiner never got a session");
    assert.equal(h.lobby.status().guests, 1, "guest 1 is still in");
    assert.equal(h.elements.get("vs-room").hidden, false, "back on the room screen, not the pick");
    await until(() => rooms.length === 3 && rooms[2].code === "ABC234", "the same code reopened for a retry");
  } finally { h.lobby.cancel(); }
});

test("a failed joiner with NOBODY in the room does not reopen it later", async () => {
  // The other half of the same branch: teardown() owns the empty room, and a
  // stale codeReopen must not reopen it on some later, unrelated connect.
  const { h, rooms, ts } = codeRoomHarness();
  try {
    assert.equal((await h.lobby.codeHost()).ok, true);
    await rooms[0].onJoiner("g", "answer-1");
    ts[0].status = "closed";
    await new Promise((r) => setTimeout(r, 900));
    assert.equal(rooms.length, 1, "no reopen for an empty room");
    assert.equal(h.elements.get("vs-pick").hidden, false, "back to the pick");
  } finally { h.lobby.cancel(); }
});

test("the last guest leaving the ROOM seals the reopened code and restores every route", async () => {
  // The !racing branch sent the host to the pick with its peers cleared, but
  // the code onConnected reopened (and its pending transport) stayed live:
  // anyone entering the old code was answered and pulled the host back into a
  // room. And INVITE ANOTHER's hidden JOIN routes stayed hidden.
  const { h, rooms, ts, flags, withGuest } = codeRoomHarness();
  try {
    await withGuest();
    const pending = ts[ts.length - 1];
    assert.notEqual(pending, ts[0], "the reopened room minted its own pending transport");
    assert.equal((await h.lobby.inviteAnother()).ok, true);
    assert.equal(h.elements.get("vs-join").hidden, true, "INVITE ANOTHER hid JOIN");
    assert.equal(h.elements.get("vs-code-join").hidden, true);
    ts[0].closers[0]("remote");                       // guest 1 leaves
    assert.equal(h.status.textContent, "Your friend left the room.");
    assert.equal(rooms[1].stopped, 1, "the reopened code stopped advertising");
    assert.equal(pending.status, "closed", "…and its half-built transport was dropped");
    assert.equal(h.lobby.status().pending, false);
    assert.equal(flags[flags.length - 1], false, "the room flag is dropped");
    assert.equal(h.elements.get("vs-pick").hidden, false, "back to HOST / JOIN");
    assert.equal(h.elements.get("vs-join").hidden, false, "JOIN A FRIEND is offered again");
    assert.equal(h.elements.get("vs-code-join").hidden, false, "ENTER A CODE is offered again");
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(rooms.length, 2, "nothing reopens the room afterwards");
  } finally { h.lobby.cancel(); }
});

test("INVITE ANOTHER stops the reopened code room, and CLOSE brings the same code back (#2197)", async () => {
  // inviteAnother() invalidated the reopened room's generation without stopping
  // it: the room kept reposting its offer while mintOffer/onJoiner returned
  // early, so a friend typing the code the host was told was "still open" got
  // nothing — and CLOSE then killed it for good.
  const { h, rooms, ts, until, withGuest } = codeRoomHarness();
  h.lobby.wire();
  try {
    await withGuest();
    const pending = ts[ts.length - 1];
    assert.equal((await h.lobby.inviteAnother()).ok, true);
    assert.equal(rooms[1].stopped, 1, "INVITE ANOTHER must stop the room it would otherwise orphan");
    assert.equal(pending.status, "closed", "…and drop its half-built transport");
    h.click("vs-close");                               // back to the room, nothing new minted
    await until(() => rooms.length === 3, "CLOSE reopened the room");
    assert.equal(rooms[2].code, "ABC234", "…under the code the host was told is still open");
    assert.equal(rooms[2].stopped, 0);
    await rooms[2].onJoiner("g2", "answer-2");
    assert.equal(rooms[2].stopped, 1, "a joiner's answer on the reopened room is acted on");
  } finally { h.lobby.cancel(); }
});

// #14497 A: only CLOSE restored the code INVITE ANOTHER parked; a link guest settling left it dead.
for (const outcome of ["connects", "fails"]) {
  test(`a link invite that ${outcome} after INVITE ANOTHER reopens the same room code (#14497)`, async () => {
    const { h, made, rooms, ts, until, withGuest } = codeRoomHarness();
    try {
      await withGuest();
      assert.equal((await h.lobby.inviteAnother()).ok, true);
      assert.equal((await h.lobby.host()).ok, true);
      assert.equal(rooms.length, 2, "the code stays closed while the link invite is out");
      h.lobby.watchForOpen();
      ts[ts.length - 1].status = outcome === "connects" ? "open" : "closed";
      await until(() => rooms.length === 3, "the parked code reopened");
      assert.equal(rooms[2].code, "ABC234");
      assert.equal(rooms[2].stopped, 0);
      assert.equal(made.length, outcome === "connects" ? 2 : 1);
      assert.equal(h.elements.get("vs-room").hidden, false, "the host is in the waiting room");
    } finally { h.lobby.cancel(); }
  });
}

test("INVITE ANOTHER while a joiner negotiates still parks the code for CLOSE (#14497)", async () => {
  const { h, rooms, until, withGuest } = codeRoomHarness();
  h.lobby.wire();
  try {
    await withGuest();
    await rooms[1].onJoiner("g2", "answer-2");         // the room closes for the handshake
    assert.equal((await h.lobby.inviteAnother()).ok, true);
    h.click("vs-close");
    await until(() => rooms.length === 3, "CLOSE reopened the room");
    assert.equal(rooms[2].code, "ABC234");
  } finally { h.lobby.cancel(); }
});

test("CLOSE while a joiner of a NEW code negotiates reopens that new code (#14497)", async () => {
  const { h, rooms, until, withGuest, codes } = codeRoomHarness();
  h.lobby.wire();
  try {
    await withGuest();
    await h.lobby.inviteAnother();
    codes.next = "NEW567";
    assert.equal((await h.lobby.codeHost()).ok, true);
    await rooms[2].onJoiner("g2", "answer-2");         // the new code closes for the handshake
    h.click("vs-close");                               // …which going back to the room drops
    await until(() => rooms.length === 4, "going back reopened the room");
    assert.equal(rooms[3].code, "NEW567");
  } finally { h.lobby.cancel(); }
});

// #14497 B (re-lands #4850): the third guest consumed the reopen, so a freed seat had no code.
async function fillRoom({ h, made, rooms, ts, until, withGuest }) {
  await withGuest();
  for (const n of [2, 3]) {
    const t = ts[ts.length - 1];
    await rooms[rooms.length - 1].onJoiner("g" + n, "answer-" + n);
    t.status = "open";
    await until(() => made.length === n, "guest " + n + "'s session was bound");
    if (n === 2) await until(() => rooms.length === 3, "the code reopened for guest 3");
  }
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(h.lobby.status().guests, 3);
  assert.equal(rooms.length, 3, "a full room does not advertise its code");
}

test("a FULL code room reopens the same code when a guest leaves (#4820)", async () => {
  const room = codeRoomHarness(), { h, rooms, ts, until } = room;
  try {
    await fillRoom(room);
    ts[1].closers[0]("remote");                        // guest 2 drops
    await until(() => rooms.length === 4, "the freed seat reopened the code");
    assert.equal(rooms[3].code, "ABC234");
    assert.equal(rooms[3].stopped, 0);
  } finally { h.lobby.cancel(); }
});

test("a guest leaving under INVITE ANOTHER's link keeps that invite, and CLOSE reopens the code (#14497)", async () => {
  const room = codeRoomHarness(), { h, rooms, ts, until, withGuest, made } = room;
  h.lobby.wire();
  try {
    await withGuest();
    await rooms[1].onJoiner("g2", "answer-2");
    ts[1].status = "open";
    await until(() => made.length === 2 && rooms.length === 3, "guest 2 in, code reopened");
    await h.lobby.inviteAnother();
    await h.lobby.host();
    const link = ts[ts.length - 1];
    ts[1].closers[0]("remote");
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(rooms.length, 3, "the parked code does not reopen over the link invite");
    assert.notEqual(link.status, "closed", "the link invite is still live");
    h.click("vs-close");
    await until(() => rooms.length === 4, "CLOSE reopened the code");
    assert.equal(rooms[3].code, "ABC234");
  } finally { h.lobby.cancel(); }
});

for (const then of ["another guest leaves", "INVITE ANOTHER and CLOSE"]) {
  test(`removing a guest from a FULL room rotates the code, also when ${then} at once (#4937)`, async () => {
    const room = codeRoomHarness(), { h, rooms, ts, until, codes } = room;
    h.lobby.wire();
    try {
      await fillRoom(room);
      codes.next = "NEW567";
      assert.equal(h.lobby.removeGuest("g1"), true);
      for (const fn of ts[0].closers) fn();
      if (then === "another guest leaves") ts[1].closers[0]("remote");
      else { await h.lobby.inviteAnother(); h.click("vs-close"); }
      await until(() => rooms.length > 3, "the freed seat opened a room");
      await new Promise((r) => setTimeout(r, 400));
      assert.ok(rooms.slice(3).every((r) => r.code === "NEW567"), "the removed player's code is never reopened");
      assert.equal(rooms[rooms.length - 1].stopped, 0);
    } finally { h.lobby.cancel(); }
  });
}

test("removing a guest while a freed seat's code is still opening rotates it (#4937)", async () => {
  const room = codeRoomHarness(), { h, rooms, ts, until, codes } = room;
  const gate = deferred();
  try {
    await fillRoom(room);
    codes.hold = gate.promise;
    ts[1].closers[0]("remote");
    await until(() => rooms.length === 4, "the freed seat is opening the code");
    codes.next = "NEW567";
    assert.equal(h.lobby.removeGuest("g1"), true);
    for (const fn of ts[0].closers) fn();
    gate.resolve();
    await until(() => rooms.length === 5 && rooms[3].stopped > 0, "the old code was stopped and a room opened");
    await new Promise((r) => setTimeout(r, 400));
    assert.deepEqual(rooms.slice(4).map((r) => [r.code, r.stopped]), [["NEW567", 0]], "only the fresh code is live");
  } finally { gate.resolve(); h.lobby.cancel(); }
});

test("INVITE ANOTHER while the code is still opening parks it for CLOSE (#14497)", async () => {
  const room = codeRoomHarness(), { h, rooms, ts, until, codes } = room;
  const gate = deferred();
  h.lobby.wire();
  try {
    await fillRoom(room);
    codes.hold = gate.promise;
    ts[1].closers[0]("remote");
    await until(() => rooms.length === 4, "the freed seat is opening the code");
    assert.equal((await h.lobby.inviteAnother()).ok, true);
    gate.resolve();
    await until(() => rooms[3].stopped > 0, "the room that was opening is stopped");
    h.click("vs-close");
    await until(() => rooms.length === 5, "CLOSE reopened the code");
    assert.equal(rooms[4].code, "ABC234");
    assert.equal(rooms[4].stopped, 0);
  } finally { gate.resolve(); h.lobby.cancel(); }
});

// #14538: friend qualifying sealed the room, and BACK from the sheet reopened nothing.
async function intoQuali({ h, ts, made, withGuest }) {
  h.G.raceQuali = true;
  h.net.qualiNet.openQualiForNet = () => Promise.resolve();
  h.elements.set("quali", { id: "quali", hidden: false, classList: { contains() { return false; }, remove() {} }, removeAttribute() {} });
  await withGuest();
  made[0].deliver("hello", { team: "beta", driver: 0, rank: 1 });
  h.lobby.setReady(true);
  made[0].deliver("ready", { ready: true, revision: h.lobby.roomState().settingsRevision || 0 });
  assert.equal(h.lobby.startFromRoom(), true, "the host starts");
  assert.equal(h.lobby.qualifying(), true);
}

async function joinLatest({ rooms, ts, made, until }, answer) {
  const t = ts[ts.length - 1], n = made.length;
  await rooms[rooms.length - 1].onJoiner(answer, answer);
  t.status = "open";
  await until(() => made.length === n + 1, answer + " is in by code");
  return t;
}

test("a guest who drops during friend qualifying can rejoin by the same code after the cancel (#14538)", async () => {
  const room = codeRoomHarness(), { h, rooms, ts, until } = room;
  try {
    await intoQuali(room);
    assert.equal(rooms[1].stopped, 1, "qualifying stops the code");
    ts[0].closers[0]("remote");
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(rooms.length, 2, "no code is advertised during qualifying");
    h.lobby.abortQuali();
    await until(() => rooms.length === 3, "BACK from the sheet reopened the code");
    assert.deepEqual([rooms[2].code, rooms[2].stopped], ["ABC234", 0]);
    await joinLatest(room, "answer-again");
  } finally { h.lobby.cancel(); }
});

test("a guest who drops after a cancelled friend qualifying can rejoin by the same code (#14538)", async () => {
  const room = codeRoomHarness(), { h, rooms, until } = room;
  try {
    await intoQuali(room);
    h.lobby.abortQuali();
    await until(() => rooms.length === 3, "BACK from the sheet reopened the code");
    const t = await joinLatest(room, "answer-2");       // guest 1 stays, guest 2 comes and goes
    await until(() => rooms.length === 4, "the code reopened behind guest 2");
    t.closers[0]("remote");
    assert.equal(h.lobby.status().guests, 1);
    assert.deepEqual([rooms[3].code, rooms[3].stopped], ["ABC234", 0], "the code outlives the drop");
    await joinLatest(room, "answer-2-again");
    assert.equal(h.lobby.status().guests, 2);
  } finally { h.lobby.cancel(); }
});

test("a guest removed as qualifying starts never gets the old code back from the cancel (#14538)", async () => {
  const room = codeRoomHarness(), { h, rooms, ts, until, codes } = room;
  try {
    await intoQuali(room);
    assert.equal(h.lobby.removeGuest("g1"), true);
    for (const fn of ts[0].closers) fn();
    codes.next = "NEW567";
    h.lobby.abortQuali();
    await until(() => rooms.length === 3, "a room opened after the cancel");
    assert.equal(rooms[2].code, "NEW567");
  } finally { h.lobby.cancel(); }
});

test("a guest who drops on INVITE ANOTHER's pick step opens no room behind it (#14538)", async () => {
  const room = codeRoomHarness(), { h, rooms, ts, until, withGuest, made } = room;
  try {
    await withGuest();
    await rooms[1].onJoiner("g2", "answer-2");
    ts[1].status = "open";
    await until(() => made.length === 2 && rooms.length === 3, "guest 2 in, code reopened");
    await h.lobby.inviteAnother();
    const before = rooms.length;
    ts[1].closers[0]("remote");
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(rooms.length, before);
    assert.equal(h.elements.get("vs-pick").hidden, false, "the host is still choosing");
  } finally { h.lobby.cancel(); }
});

// guest 1 connects, and the quiet reopen that follows is held inside hostRoom.
async function withOpeningCode({ h, rooms, ts, until, codes }) {
  const gate = deferred();
  assert.equal((await h.lobby.codeHost()).ok, true);
  await rooms[0].onJoiner("g", "answer-1");
  codes.hold = gate.promise;
  ts[0].status = "open";
  await until(() => rooms.length === 2, "the reopen is in flight");
  return gate;
}

test("the last guest leaving while the code is still opening leaves no live code (#14538)", async () => {
  const room = codeRoomHarness(), { h, rooms, ts } = room;
  const gate = await withOpeningCode(room);
  try {
    ts[0].closers[0]("remote");
    assert.equal(h.elements.get("vs-pick").hidden, false);
    gate.resolve();
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(rooms[1].stopped, 1, "the room that was opening is stopped");
    assert.equal(rooms.length, 2);
  } finally { gate.resolve(); h.lobby.cancel(); }
});

test("removing the last guest while the code is still opening rotates it (#14538)", async () => {
  const room = codeRoomHarness(), { h, rooms, ts, until, codes } = room;
  const gate = await withOpeningCode(room);
  try {
    codes.next = "NEW567";
    await evictOnly(h, ts);
    gate.resolve();
    await until(() => rooms.length === 3 && rooms[1].stopped > 0, "the old code stopped and a room opened");
    await new Promise((r) => setTimeout(r, 400));
    assert.deepEqual(rooms.slice(2).map((r) => [r.code, r.stopped]), [["NEW567", 0]]);
  } finally { gate.resolve(); h.lobby.cancel(); }
});

for (const btn of ["vs-back", "vs-close"]) {
  test(`${btn} from a NEW CODE nobody has answered reopens that code in the room (#14538)`, async () => {
    const { h, rooms, until, withGuest, codes } = codeRoomHarness();
    h.lobby.wire();
    try {
      await withGuest();
      await h.lobby.inviteAnother();
      codes.next = "NEW567";
      assert.equal((await h.lobby.codeHost()).ok, true);
      h.click(btn);
      assert.equal(rooms[2].stopped, 1);
      await until(() => rooms.length === 4, "going back reopened the room");
      assert.deepEqual([rooms[3].code, rooms[3].stopped], ["NEW567", 0]);
    } finally { h.lobby.cancel(); }
  });
}

test("a room code that expires with nobody in it is taken down, with host copy (#2200)", async () => {
  // onFail said nostr's GUEST line ("Check the six characters…") and left the
  // dead code painted with SHARE/COPY live, so the host could hand it out.
  const { h, rooms } = codeRoomHarness();
  try {
    assert.equal((await h.lobby.codeHost()).ok, true);
    assert.equal(h.elements.get("vs-code-share").disabled, false, "a live code is shareable");
    rooms[0].onFail({ ok: false, error: "expired", message: "Nobody answered that code. Check the six characters, or ask your friend for a fresh one." });
    assert.equal(h.elements.get("vs-code-share").disabled, true, "SHARE is off for a dead code");
    assert.equal(h.elements.get("vs-code-copy").disabled, true, "…and COPY");
    assert.equal(h.elements.get("vs-code-value").textContent, "", "the dead code is no longer shown");
    assert.equal(h.status.textContent, "The room code expired — tap NEW CODE for another.", "not the guest's copy");
  } finally { h.lobby.cancel(); }
});

test("the only guest leaving while INVITE ANOTHER's scanner runs stops the camera (#2200)", async () => {
  const scanners = [];
  const { h, made, closers } = closableHarness({
    scanFactory: () => { const sc = { stops: 0, stop() { this.stops++; }, start: async () => ({ ok: true }) }; scanners.push(sc); return sc; },
  });
  try {
    await h.lobby.host();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(closers.length, 1, "the guest is connected");
    await h.lobby.inviteAnother();
    assert.equal((await h.lobby.scan("answer")).ok, true);
    assert.equal(h.scan.hidden, false);
    closers[0]("remote");                           // the only guest leaves → back to the pick
    assert.equal(scanners[0].stops, 1, "the camera never outlives the step that opened it");
    assert.equal(h.scan.hidden, true);
  } finally { h.lobby.cancel(); }
});

// Room-code / phone-pad acceptInvite used to pass gatherTimeoutMs: 2500 as a
// workaround for courier peer loss during a long gather. readyIce already races
// the credentials prefetch at ICE_WAIT_MS=2500; the short gather cap is leftover
// and must stay gone (handshake waitForIce honors null-candidate / re-check).
test("codeJoin and phone-pad acceptInvite do not pass gatherTimeoutMs: 2500", async () => {
  assert.match(SOURCE, /const ICE_WAIT_MS = 2500/, "readyIce prefetch race stays at 2500 ms");
  assert.ok(!/gatherTimeoutMs:\s*2500/.test(SOURCE),
    "lobby room-code acceptInvite must not force gatherTimeoutMs: 2500");
  const phone = (await Promise.all(["phone-pad.js", "phone-pad-page.js"].map((f) => readFile(new URL("../../js/input/" + f, import.meta.url), "utf8")))).join("\n");
  assert.ok(!/gatherTimeoutMs:\s*2500/.test(phone),
    "phone-pad acceptInvite must not force gatherTimeoutMs: 2500");
});

// Live build 14296 / tip after #1237: guest ICE opened and onConnected said
// "Connected.", but codeJoin's onTick (and a racing expired swap) still painted
// "Looking for that room…" / "Nobody answered…" over it during the answer
// re-post window. Once connected, status must never regress and no expiry
// error may be emitted.
test("once guest connected, status never regresses and no expiry error", async () => {
  const made = [];
  let transport = null;
  const h = harness({
    scanFactory: () => ({ stop() {}, start() {} }),
    teams: TWO_TEAMS,
    netSession: fakeNetSession(made),
    handshake: {
      acceptInvite: async () => ({ ok: true, code: "answer", peer: null }),
    },
    rendezvous: {
      usingPrivateRelay: () => false,
      normalise: (c) => String(c || "").toUpperCase().replace(/[^0-9A-Z]/g, ""),
      valid: (c) => /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/.test(String(c || "").toUpperCase()),
      swap: async (o) => {
        const out = await o.reply("host-invite");
        assert.ok(out, "guest posted an answer");
        // Open ICE while the exchange is still live (nostr ~5.2 s re-post).
        transport.status = "open";
        for (let i = 0; i < 40 && !h.lobby.status().connected; i++) {
          await new Promise((r) => setTimeout(r, 50));
        }
        assert.equal(h.lobby.status().connected, true,
          "guest reached Connected before swap settles");
        // openRoom advances past "Connected." to the waiting-room line — that
        // is forward progress. onTick/expiry must not go backwards to looking
        // or "Nobody answered…".
        const afterConnected = h.status.textContent;
        assert.equal(afterConnected, "The host is picking the race. Choose your car.");
        if (typeof o.onTick === "function") o.onTick();
        assert.equal(h.status.textContent, afterConnected,
          "onTick must not overwrite Connected/room status with Looking for that room");
        assert.equal(h.status.textContent, "The host is picking the race. Choose your car.");
        // Expiry racing clearExpire while the transport is adopted.
        return {
          ok: false,
          error: "expired",
          message: "Nobody answered that code. Check the six characters, or ask "
            + "your friend for a fresh one — if it keeps happening, both "
            + "reload the game and try a new code.",
        };
      },
    },
  });
  h.lobby.setTransportFactory(() => {
    transport = {
      status: "new",
      onClose() {},
      close() { transport.status = "closed"; },
      stats: () => ({ ice: "connected", connection: "connected" }),
    };
    return transport;
  });
  try {
    const result = await h.lobby.codeJoin("ABC234");
    assert.equal(result.ok, true, "expired + adopted transport still counts as joined");
    assert.equal(h.lobby.status().connected, true);
    assert.equal(h.status.textContent, "The host is picking the race. Choose your car.", "no looking/joining/expiry line after Connected");
  } finally {
    h.lobby.cancel();
  }
});

// A relay replayed an offer the host had already used; the guest answered it
// and the host dropped the answer (wrong_offer). With reanswer the exchange
// hands the guest the host's NEWER offer: it needs a fresh pc to answer it.
test("an invite link during a code join cancels the wait and opens JOIN (#14660)", async () => {
  let hash = null;
  let swapToken = null;
  const handshake = {
    inviteFromUrl: () => hash,
    consumeInviteUrl: () => { if (!hash) return false; hash = null; return true; },
  };
  const swapGate = deferred();
  const h = harness({
    handshake,
    scanFactory: () => ({ stop() {}, start() {} }),
    teams: TWO_TEAMS,
    netSession: fakeNetSession([]),
    rendezvous: {
      usingPrivateRelay: () => false,
      normalise: (c) => String(c || "").toUpperCase(),
      valid: () => true,
      swap: async (o) => {
        swapToken = o.token;
        await swapGate.promise;
        return { ok: false, error: "cancelled", message: "cancelled" };
      },
    },
  });
  try {
    h.lobby.wire();
    const inviteIn = { paste: [] };
    inviteIn.addEventListener = (ev, fn) => { if (ev === "paste") inviteIn.paste.push(fn); };
    h.elements.set("vs-invite-in", inviteIn);
    const joinPromise = h.lobby.codeJoin("ABC234");
    await new Promise((r) => setImmediate(r));
    assert.ok(swapToken && !swapToken.cancelled, "code join should be polling");
    hash = "friend-invite";
    h.emitWindow("hashchange");
    await new Promise((r) => setImmediate(r));
    assert.ok(swapToken.cancelled, "the code wait is cancelled for the newer invite");
    const inviteOpensJoin = () => h.transports.at(-1) === "guest" && !h.elements.get("vsfriend").hidden
      && (h.elements.get("vs-invite-in") || {}).value === "friend-invite";
    if (!inviteOpensJoin()) throw new Error("the invite should open the JOIN path");
    swapGate.resolve();
    const result = await joinPromise;
    if (!result || result.ok || result.error !== "cancelled") throw new Error("code join should cancel");
    h.click("vs-close");
  } finally { h.lobby.cancel(); }
});

test("an invite link still defers while connected in a room (#14660)", async () => {
  let hash = null;
  const handshake = {
    inviteFromUrl: () => hash,
    consumeInviteUrl: () => { if (!hash) return false; hash = null; return true; },
  };
  const h = harness({ handshake, scanFactory: () => ({ stop() {}, start() {} }) });
  try {
    h.lobby.wire();
    assert.ok(h.lobby.open() && (await h.lobby.host()).ok);
    assert.deepEqual(h.transports, ["host"], "precondition: host is in a live room");
    hash = "other-friend";
    h.emitWindow("hashchange");
    await new Promise((r) => setImmediate(r));
    if (h.transports.length !== 1 || h.transports[0] !== "host") throw new Error("a live room still refuses the link");
    if (!/invite link arrived/i.test(h.status.textContent)) throw new Error("status should mention the deferred invite");
  } finally { h.lobby.cancel(); }
});

test("a code join answers a newer offer on a FRESH transport, and stops listening once connected", async () => {
  const made = [], ts = [], accepted = [];
  let token = null, reanswerAsked = null, second = null;
  const h = harness({
    scanFactory: () => ({ stop() {}, start() {} }), teams: TWO_TEAMS, netSession: fakeNetSession(made),
    handshake: { acceptInvite: async (t, invite) => { accepted.push([ts.indexOf(t), invite]); return { ok: true, code: "answer-" + invite, peer: null }; } },
    rendezvous: {
      usingPrivateRelay: () => false,
      normalise: (c) => String(c || "").toUpperCase(),
      valid: () => true,
      swap: async (o) => {
        token = o.token; reanswerAsked = o.reanswer;
        assert.equal(await o.reply("stale-invite"), "answer-stale-invite");
        second = await o.reply("current-invite");
        return { ok: true, payload: "current-invite" };
      },
    },
  });
  h.lobby.setTransportFactory(() => {
    const t = { status: "new", onClose() {}, close() { t.status = "closed"; },
      stats: () => ({ ice: "checking", connection: "connecting" }) };
    ts.push(t);
    return t;
  });
  try {
    const result = await h.lobby.codeJoin("ABC234");
    assert.equal(result.ok, true);
    assert.equal(reanswerAsked, true, "the lobby asks the exchange for re-answers");
    assert.equal(second, "answer-current-invite", "the newer offer is answered");
    assert.deepEqual(accepted, [[0, "stale-invite"], [1, "current-invite"]], "each offer on its own pc");
    assert.equal(ts[0].status, "closed", "the stale answer's pc is released");
    ts[1].status = "open";
    for (let i = 0; i < 40 && !h.lobby.status().connected; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(h.lobby.status().connected, true, "the fresh transport is the one watched");
    assert.equal(token.cancelled, true, "connected: the exchange stops listening for offers");
  } finally { h.lobby.cancel(); }
});

for (const outcome of ["failed", "opened", "threw", "replaced", "both failed", "cancelled", "deadline"]) {
  test(`code join handles a second invite while the original link is watched (${outcome})`, async () => {
    const ts = [];
    let tick, threw = false, now = 0;
    const stopped = outcome === "cancelled" || outcome === "deadline";
    const h = harness({
      teams: TWO_TEAMS, netSession: fakeNetSession([]),
      handshake: { acceptInvite: async (_, invite) => {
        if (invite === "second") {
          if (outcome === "threw") throw new Error("gather failed");
          if (outcome === "cancelled") h.lobby.cancel();
          if (outcome === "opened") ts[0].status = "open";
          if (outcome === "replaced" || outcome === "both failed") ts[0].status = "closed";
          if (outcome === "deadline") now = 60001;
          if (tick) tick(); // the 250 ms watcher fires during ICE gathering
          if (outcome === "failed" || outcome === "both failed") return { ok: false };
        }
        return { ok: true, code: "answer" };
      } },
      rendezvous: {
        usingPrivateRelay: () => false, normalise: String, valid: () => true,
        swap: async (o) => {
          assert.equal(await o.reply("first"), "answer");
          const answer = await o.reply("second").catch(e => {
            assert.equal(e.message, "gather failed");
            threw = true;
            return null; // the relay leaves the first answer in place
          });
          assert.equal(threw, outcome === "threw");
          assert.equal(answer, outcome === "replaced" ? "answer" : null);
          return { ok: true };
        },
      },
    });
    h.context.Date = class extends Date { static now() { return now; } };
    h.context.setInterval = (fn, ms) => {
      if (ms === 250) tick = fn;
      return fn;
    };
    h.context.clearInterval = id => { if (id === tick) tick = null; };
    h.lobby.setTransportFactory(() => {
      const t = { status: "new", onClose() {}, close() { this.status = "closed"; } };
      ts.push(t);
      return t;
    });
    try {
      const result = await h.lobby.codeJoin("ABC234");
      assert.equal(result.ok, !stopped);
      if (outcome === "both failed" || stopped) {
        if (outcome === "both failed") tick();
        assert.equal(h.lobby.status().pending, false);
        assert.deepEqual(ts.map(t => t.status), ["closed", "closed"]);
        return;
      }
      const live = outcome === "replaced" ? 1 : 0;
      assert.equal(ts[1 - live].status, "closed");
      assert.equal(ts[live].status, outcome === "opened" ? "open" : "new");
      if (outcome !== "opened") { ts[live].status = "open"; tick(); }
      assert.equal(h.lobby.status().connected, true);
    } finally { h.lobby.cancel(); }
  });
}

test("a code join never re-answers once its first answer connected", async () => {
  const made = [];
  let t0 = null, again;
  const h = harness({
    scanFactory: () => ({ stop() {}, start() {} }), teams: TWO_TEAMS, netSession: fakeNetSession(made),
    handshake: { acceptInvite: async () => ({ ok: true, code: "answer", peer: null }) },
    rendezvous: {
      usingPrivateRelay: () => false, normalise: (c) => String(c || "").toUpperCase(), valid: () => true,
      swap: async (o) => {
        await o.reply("first");
        t0.status = "open";
        again = await o.reply("next-guests-offer");
        return { ok: true, payload: "first" };
      },
    },
  });
  let built = 0;
  h.lobby.setTransportFactory(() => { built++; t0 = { status: "new", onClose() {}, close() { t0.status = "closed"; } }; return t0; });
  try {
    await h.lobby.codeJoin("ABC234");
    assert.equal(again, null, "the live connection keeps its answer");
    assert.equal(built, 1, "no second transport");
  } finally { h.lobby.cancel(); }
});

// Host room-code expiry / courier fail (onFail) must close the half-built
// pending RTCPeerConnection + transport. Leaving it leaked blocked a retry
// from the same guest (stale pending offer / PC) after #1237's longer host
// timeout window.
test("host onFail during a half-built join closes that peer PC and clears pending", async () => {
  const made = [], rooms = [], ts = [];
  const h = harness({
    scanFactory: () => ({ stop() {}, start() {} }), teams: TWO_TEAMS,
    netSession: fakeNetSession(made),
    handshake: { acceptAnswer: async () => ({ ok: true, peer: null }) },
    rendezvous: {
      usingPrivateRelay: () => false, makeCode: () => "ABC234",
      hostRoom: async (o) => {
        const room = {
          code: o.code, onJoiner: o.onJoiner, onFail: o.onFail,
          stopped: 0, stop() { room.stopped++; }, rotate() {},
        };
        rooms.push(room);
        return { ok: true, stop: () => room.stop(), rotate: () => {} };
      },
    },
  });
  h.lobby.setTransportFactory(() => {
    const pc = {
      signalingState: "have-local-offer",
      connectionState: "new",
      closed: 0,
      close() { pc.closed++; pc.connectionState = "closed"; pc.signalingState = "closed"; },
    };
    const t = {
      status: "new", pc, closers: [],
      onClose(fn) { t.closers.push(fn); },
      close() {
        if (t.status === "closed") return;
        t.status = "closed";
        try { pc.close(); } catch (e) { /* already gone */ }
        for (const fn of t.closers) fn("local");
      },
    };
    ts.push(t);
    return t;
  });
  try {
    assert.equal((await h.lobby.codeHost()).ok, true);
    assert.equal(rooms.length, 1);
    assert.equal(typeof rooms[0].onFail, "function", "hostRoom received onFail");
    const pending = ts[0];
    assert.equal(pending.status, "new", "half-built transport is waiting for an answer");
    assert.equal(h.lobby.status().pending, true);
    assert.equal(pending.pc.closed, 0);

    // Courier expiry with nobody connected — the primary leak path.
    rooms[0].onFail({
      ok: false, error: "expired",
      message: "Nobody answered that code. Check the six characters, or ask "
        + "your friend for a fresh one.",
    });

    assert.equal(pending.status, "closed", "onFail must close the half-built transport");
    assert.equal(pending.pc.closed, 1, "…and its RTCPeerConnection");
    assert.equal(h.lobby.status().pending, false, "no pending entry left behind");
    assert.equal(h.lobby.status().guests, 0);

    // Same guest can retry: a fresh codeHost must mint a new transport/PC.
    assert.equal((await h.lobby.codeHost()).ok, true);
    assert.equal(ts.length, 2, "retry minted a fresh host transport");
    assert.notEqual(ts[1], pending);
    assert.equal(ts[1].status, "new");
    assert.equal(ts[1].pc.closed, 0);
    assert.equal(h.lobby.status().pending, true);
  } finally {
    h.lobby.cancel();
  }
});

// ACCEPTANCE: room-code expiry (or courier death) during connect must not leave
// the lobby on failureMsg's TURN/network copy. waitForOpen used to overwrite
// the expiry line after dropPending closed the pending PC. Pure ICE failures
// still use the unchanged failureMsg / __apex.lobbyFailure text.
test("room-code expiry while watching keeps expiry copy, not TURN; pure ICE still uses failureMsg", async () => {
  const EXPIRE_MSG = "Nobody answered that code. Check the six characters, or ask "
    + "your friend for a fresh one — if it keeps happening, both "
    + "reload the game and try a new code.";
  const TURN_STATS = {
    ice: "failed", connection: "failed", turn: true,
    candidates: { host: 1, srflx: 1, relay: 1 },
  };
  let transport = null;
  const h = harness({
    scanFactory: () => ({ stop() {}, start() {} }),
    teams: TWO_TEAMS,
    handshake: {
      acceptInvite: async () => ({ ok: true, code: "answer", peer: null }),
    },
    rendezvous: {
      usingPrivateRelay: () => false,
      normalise: (c) => String(c || "").toUpperCase().replace(/[^0-9A-Z]/g, ""),
      valid: (c) => /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/.test(String(c || "").toUpperCase()),
      swap: async (o) => {
        const out = await o.reply("host-invite");
        assert.ok(out, "guest answered before courier expiry");
        return { ok: false, error: "expired", message: EXPIRE_MSG };
      },
    },
  });
  h.lobby.setTransportFactory(() => {
    transport = {
      status: "connecting",
      onClose() {},
      close() { transport.status = "closed"; },
      // Stats that make failureMsg paint the TURN/network diagnosis.
      stats: () => TURN_STATS,
    };
    return transport;
  });
  try {
    const result = await h.lobby.codeJoin("ABC234");
    assert.equal(result.ok, false);
    assert.equal(result.error, "expired");
    assert.equal(h.status.textContent, "Nobody answered that code. Check the six characters, or ask your friend for a fresh one — if it keeps happening, both reload the game and try a new code.", "expiry copy lands when the courier dies");

    // dropPending while waitForOpen is still armed: close the pending PC the
    // way onFail/teardown does. On tip, the next poll tick overwrites with TURN.
    // #2200: the failed join drops its own pending transport (and its PC).
    assert.equal(h.lobby.status().pending, false, "a failed code join leaves no pending transport");
    assert.equal(transport.status, "closed");
    transport.close();
    // Poll is 250 ms — wait past at least two ticks so waitForOpen can fire.
    await new Promise((r) => setTimeout(r, 700));

    assert.equal(h.status.textContent, "Nobody answered that code. Check the six characters, or ask your friend for a fresh one — if it keeps happening, both reload the game and try a new code.", "expiry copy must survive dropPending + waitForOpen");

    // Pure ICE failure diagnosis is unchanged (same surface as __apex.lobbyFailure).
    const iceCopy = h.lobby.failureMsg(TURN_STATS, 30);
    assert.equal(iceCopy, "Could not connect after 30s (failed/failed). Both sides found an address but the direct link was blocked, which means one of these networks needs a relay to get through. A relay was offered and did not carry it. Run __apex.turnProbe() in the console to see which relay answered — if none did, set apex26.turnApi to a credentials URL of your own. Racing over the same Wi-Fi works meanwhile.", "pure ICE still uses today's TURN copy via failureMsg / lobbyFailure");
  } finally {
    h.lobby.cancel();
  }
});

test("host onFail expiry with watcher armed and empty room uses INVITE ANOTHER copy", async () => {
  const made = [], rooms = [], ts = [];
  const h = harness({
    scanFactory: () => ({ stop() {}, start() {} }), teams: TWO_TEAMS,
    netSession: fakeNetSession(made),
    handshake: { acceptAnswer: async () => ({ ok: true, peer: null }) },
    rendezvous: {
      usingPrivateRelay: () => false, makeCode: () => "ABC234",
      hostRoom: async (o) => {
        const room = {
          code: o.code, onJoiner: o.onJoiner, onFail: o.onFail,
          stopped: 0, stop() { room.stopped++; }, rotate() {},
        };
        rooms.push(room);
        return { ok: true, stop: () => room.stop(), rotate: () => {} };
      },
    },
  });
  h.lobby.setTransportFactory(() => {
    const t = {
      status: "connecting",
      onClose() {},
      close() { t.status = "closed"; },
      stats: () => ({
        ice: "failed", connection: "failed", turn: true,
        candidates: { host: 1, srflx: 1, relay: 1 },
      }),
    };
    ts.push(t);
    return t;
  });
  try {
    assert.equal((await h.lobby.codeHost()).ok, true);
    // Arm the connect watcher as onJoiner does after acceptAnswer.
    h.lobby.watchForOpen();
    assert.equal(typeof rooms[0].onFail, "function");
    rooms[0].onFail({
      ok: false, error: "expired",
      message: "Nobody answered that code. Check the six characters.",
    });
    assert.equal(h.status.textContent, "The room code has expired — INVITE ANOTHER makes a new one.", "empty room + armed watcher must use the INVITE ANOTHER expiry copy");
  } finally {
    h.lobby.cancel();
  }
});

// One connected, ready guest and a ready host: the state startFromRoom() needs.
async function readyHostRoom() {
  const made = [];
  const h = harness({
    scanFactory: () => ({ stop() {}, start() {} }), teams: TWO_TEAMS,
    netSession: fakeNetSession(made), transportStatus: "open",
  });
  h.lobby.setTransportFactory(() => ({ status: "open", onClose() {}, close() {} }));
  h.lobby.wire();
  await h.lobby.host();
  h.lobby.watchForOpen();
  for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(made.length, 1, "guest bound");
  made[0].deliver("hello", { team: "beta", driver: 0 });
  made[0].deliver("ready", { ready: true });
  h.lobby.setReady(true);
  h.fixtureSession = made[0];
  return h;
}
const settle = async (h) => {
  for (let i = 0; i < 40 && /Starting race/.test(h.status.textContent); i++) await new Promise((r) => setTimeout(r, 50));
};

test("a startRace that resolves false closes the room instead of starting NetPlay over the menu", async () => {
  // startRaceBody resolves false on a save conflict, a failed build, a lost
  // context or a changed state; only { kind: "canceled" } used to be a failure,
  // so netPlay.start()/hostStart() ran over the menu and stranded a netStart.
  const h = await readyHostRoom();
  const calls = [];
  h.G.startRace = async () => false;
  h.G.netPlay = { start: () => { calls.push("start"); return { ok: true }; }, hostStart() { calls.push("hostStart"); } };
  try {
    h.elements.get("vsfriend").hidden = false;   // the room dialog is on screen
    assert.equal(h.lobby.startFromRoom(), true);
    await settle(h);
    assert.deepEqual(calls, [], "NetPlay never started");
    assert.equal(h.elements.get("vsfriend").hidden, true, "the lobby closed");
  } finally { h.lobby.cancel(); }
});

test("a canceled startRace still closes the room (the branch the false case shares)", async () => {
  const h = await readyHostRoom();
  const calls = [];
  h.G.startRace = async () => ({ kind: "canceled", reason: "superseded" });
  h.G.netPlay = { start: () => { calls.push("start"); return { ok: true }; }, hostStart() { calls.push("hostStart"); } };
  try {
    h.elements.get("vsfriend").hidden = false;
    h.lobby.startFromRoom();
    await settle(h);
    assert.deepEqual(calls, []);
    assert.equal(h.elements.get("vsfriend").hidden, true);
  } finally { h.lobby.cancel(); }
});

test("#10158 m1: a double START tap sends one GO and disables the button while the start is in flight", async () => {
  const h = await readyHostRoom();
  let release;
  h.G.startRace = () => new Promise((r) => { release = r; });
  h.G.netPlay = { start: () => ({ ok: true }), hostStart() {} };
  h.elements.set("vs-start", { id: "vs-start", hidden: false, setAttribute(k, v) { this[k] = v; } });
  try {
    h.elements.get("vsfriend").hidden = false;
    assert.equal(h.lobby.startFromRoom(), true);
    assert.equal(h.lobby.startFromRoom(), false, "the second tap is swallowed");
    assert.equal(h.fixtureSession.sent.filter((m) => m.t === "go").length, 1, "one GO on the wire");
    assert.equal(h.elements.get("vs-start")["aria-disabled"], "true", "START is disabled while starting");
    release({ ok: true });
    await settle(h);
  } finally { h.lobby.cancel(); }
});

test("#10158 m1: a start whose build throws in an open room clears the latch, so START works again", async () => {
  const h = await readyHostRoom();
  h.G.startRace = async () => { throw new Error("build failed"); };
  h.G.netPlay = { start: () => ({ ok: true }), hostStart() {} };
  try {
    h.elements.get("vsfriend").hidden = false;   // the room stays up: the catch keeps it and its message
    assert.equal(h.lobby.startFromRoom(), true);
    await settle(h);
    assert.equal(h.lobby.startFromRoom(), true, "the latch cleared");
    assert.equal(h.fixtureSession.sent.filter((m) => m.t === "go").length, 2);
  } finally { h.lobby.cancel(); }
});

test("the host rewinds its sim stream before the race builds, as the guest's applySettings does", async () => {
  // Re-assigning the seed resets the LCG state and nothing else (simSeed). The
  // host used to keep wherever earlier races left the stream, so its AI skills,
  // lanes and grid differed from the rewound guest's.
  const h = await readyHostRoom();
  const writes = [];
  let seed = 1234;
  Object.defineProperty(h.G, "seed", { get: () => seed, set: (v) => { writes.push(v); seed = v; }, configurable: true });
  h.G.startRace = async () => { writes.push("startRace"); return { ok: true }; };
  h.G.netPlay = { start: () => ({ ok: true }), hostStart() {} };
  try {
    h.lobby.roomChanged("rules");
    const revision = h.fixtureSession.sent.filter((m) => m.t === "settings").at(-1).d.revision;
    h.fixtureSession.deliver("ready", { ready: true, revision }); h.lobby.setReady(true);
    h.lobby.startFromRoom();
    await settle(h);
    const rewind = writes.indexOf(1234), build = writes.indexOf("startRace");
    assert.ok(rewind >= 0 && rewind < build, "G.seed re-set to its own value before startRace: " + JSON.stringify(writes));
  } finally { h.lobby.cancel(); }
});

// bug-hunt 2 H5 / H6: the step widgets belong to ONE attempt, and a validation miss is not a new attempt.
function stepWidgets(h) {
  const add = (id, hidden = true) => { const el = { id, hidden, value: "", textContent: "", focus() {}, setAttribute() {}, removeAttribute() {} }; h.elements.set(id, el); return el; };
  return {
    invite: add("vs-invite"), qrWrap: add("vs-qr-wrap", false), hosting: add("vs-hosting"),
    answer: add("vs-answer"), answerQrWrap: add("vs-answer-qr-wrap", false),
    answerHint: add("vs-answer-hint", false), answerActions: add("vs-answer-actions", false),
    answerRaw: add("vs-answer-raw", false), answerWait: add("vs-answer-wait", true),
    inviteIn: add("vs-invite-in"), answerIn: add("vs-answer-in"),
  };
}

test("a retry after a failed connect starts from empty invite, QR and answer widgets (bug-hunt H6)", async () => {
  let mode = "ok";
  const handshake = {
    createInvite: async () => (mode === "ok" ? { ok: true, code: "invite-1" } : { ok: false, error: "invite_failed", message: "nope" }),
    acceptInvite: async () => ({ ok: true, code: "answer-1", peer: null }),
  };
  const h = harness({ handshake, scanFactory: () => ({ stop() {}, start() {} }) });
  const w = stepWidgets(h);
  try {
    assert.equal((await h.lobby.host()).ok, true);
    assert.equal(w.invite.value, "invite-1");
    w.qrWrap.hidden = false;                     // the first attempt drew its QR
    mode = "fail";
    assert.equal((await h.lobby.host()).ok, false);
    assert.equal(w.invite.value, "", "HOST A RACE retry must not show the previous attempt's invite");
    assert.equal(w.qrWrap.hidden, true, "…or its QR");

    // JOIN: a previous answer, its QR and its buttons are gone.
    w.answer.value = "stale-answer"; w.answerQrWrap.hidden = false; w.answerActions.hidden = false; w.answerHint.hidden = false;
    w.answerRaw.hidden = false; w.answerWait.hidden = true; w.inviteIn.value = "stale-invite";
    assert.equal((await h.lobby.join()).ok, true);
    assert.equal(w.answer.value, "");
    assert.equal(w.inviteIn.value, "");
    assert.equal(w.answerQrWrap.hidden, true);
    assert.equal(w.answerActions.hidden, true);
    assert.equal(w.answerHint.hidden, true);
    assert.equal(w.answerRaw.hidden, true);
    assert.equal(w.answerWait.hidden, false, "step 2's placeholder prose is back");

    // INVITE ANOTHER must not show the consumed invite.
    mode = "ok";
    await h.lobby.host();
    w.qrWrap.hidden = false;
    assert.equal(w.invite.value, "invite-1");
    await h.lobby.inviteAnother();
    assert.equal(w.invite.value, "", "INVITE ANOTHER shows no consumed invite");
    assert.equal(w.qrWrap.hidden, true);
  } finally { h.lobby.cancel(); }
});

test("HOST A RACE shows the hosting step at once, not after the ICE wait (bug-hunt H6)", async () => {
  const ice = deferred();
  const h = harness({ prefetchIce: () => ice.promise, scanFactory: () => ({ stop() {}, start() {} }) });
  const w = stepWidgets(h);
  try {
    const hosting = h.lobby.host();
    assert.equal(w.hosting.hidden, false, "the tap answers immediately while the relay credentials load");
    ice.resolve();
    assert.equal((await hosting).ok, true);
  } finally { h.lobby.cancel(); }
});

test("an empty CONNECT tap during invite preparation does not cancel the host's invite (bug-hunt H5)", async () => {
  const gate = deferred();
  const handshake = { createInvite: async () => { await gate.promise; return { ok: true, code: "invite-1" }; } };
  const h = harness({ handshake, scanFactory: () => ({ stop() {}, start() {} }) });
  const w = stepWidgets(h);
  try {
    const hosting = h.lobby.host();
    await new Promise((r) => setImmediate(r));          // past readyIce, inside createInvite
    const tap = await h.lobby.acceptAnswer();           // nothing pasted
    assert.equal(tap.error, "empty");
    gate.resolve();
    const res = await hosting;
    assert.equal(res.ok, true, "the pending invite survives a validation miss");
    assert.equal(w.invite.value, "invite-1");
  } finally { h.lobby.cancel(); }
});

// bug-hunt 2 H30: the lobby is hidden while the quali sheet is the screen.
async function guestInQuali(extra = {}, sheetUp) {
  const ctx = closableHarness(extra);
  const { h, made } = ctx;
  h.G.raceQuali = true;
  h.net.qualiNet.openQualiForNet = (done) => { h.G._qualiDone = done; };
  if (sheetUp !== undefined) {
    // game.js openQuali: resolves once the sheet is up OR once its onFail has run quitToMenu (sheet closed).
    h.elements.set("quali", { id: "quali", hidden: !sheetUp, focus() {}, setAttribute() {}, removeAttribute() {} });
    h.net.qualiNet.openQualiForNet = (done) => { h.G._qualiDone = done; return Promise.resolve(); };
  }
  h.lobby.open();
  await h.lobby.join();
  h.lobby.watchForOpen();
  for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(made.length, 1);
  made[0].deliver("hello", { team: "beta", driver: 0, rank: 1 });
  made[0].deliver("settings", initialGuestSettings({ quali: true })); h.lobby.setReady(true);
  made[0].deliver("go", {});
  assert.equal(h.lobby.qualifying(), true, "friend quali is armed");
  return ctx;
}

test("#11832 A3: BACK from a room emptied mid-quali resets the quali and READY state like cancel()", async () => {
  const { h, closers } = await guestInQuali();
  try {
    assert.equal(h.lobby.roomState().selfReady, true, "precondition: READY before quali");
    closers[0]("transport");                       // the racing room drops to zero transports: no reset there
    h.lobby.abortQuali();                          // BACK from the sheet: qualiAborted is set
    assert.equal(h.lobby.roomState().qualiAborted, true, "precondition: the guest backed out of quali");
    h.lobby.wire();                                // builds BACK beside CLOSE
    h.click("vs-back");                            // empty room: BACK is a fresh start
    assert.equal(h.lobby.open(), true);
    const st = h.lobby.roomState();
    assert.equal(st.qualiAborted, false, "qualiAborted does not leak into the next host or join");
    assert.equal(h.lobby.qualifying(), false, "friendQualifying is at its default");
    assert.equal(st.selfReady, false, "selfReady is at its default");
  } finally { h.lobby.cancel(); }
});

for (const outcome of ["success", "false", "canceled", "rejection"]) {
  test(`a stale ${outcome} race build cannot consume or close a replacement room`, async () => {
    const { h, made } = await guestInQuali();
    const build = deferred(), calls = [];
    h.G.startRace = () => build.promise;
    h.G.quitToMenu = () => calls.push("quit");
    h.G.netPlay = { start: () => { calls.push("start"); return { ok: true }; }, hostStart: () => calls.push("hostStart") };
    made[0].deliver("qgo", {});   // the host is on its way: a guest waits for that (#16372 n1)
    const oldStart = h.G._qualiDone();
    try {
      h.lobby.cancel();
      assert.equal(h.lobby.open(), true);
      assert.equal((await h.lobby.host()).ok, true);
      h.lobby.watchForOpen();
      for (let i = 0; i < 40 && made.length < 2; i++) await new Promise((r) => setTimeout(r, 50));
      assert.equal(made.length, 2, "a new transport owns a new room session");
      made[1].deliver("hello", { team: "beta", driver: 0 });
      const before = JSON.parse(JSON.stringify(h.lobby.status()));
      const text = h.status.textContent;
      if (outcome === "rejection") build.reject(new Error("old scenery failed"));
      else build.resolve(outcome === "success" ? { ok: true } : outcome === "false" ? false : { kind: "canceled" });
      await oldStart;
      assert.deepEqual(calls, [], "stale work must not start networking or quit the player's new screen");
      assert.equal(h.elements.get("vsfriend").hidden, false, "replacement room remains visible");
      assert.deepEqual(JSON.parse(JSON.stringify(h.lobby.status())), before, "replacement role, sessions and status survive");
      assert.equal(h.status.textContent, text, "old rejection must not replace the new room's message");
      assert.equal(made[1].sent.some((m) => m.t === "qgo"), false, "replacement peers never receive the old start");
    } finally { build.resolve(false); await oldStart; h.lobby.cancel(); }
  });
}

test("a peer leaving during the same race build still releases the empty room and qualifying gate", async () => {
  const { h, closers, made: [link] } = await guestInQuali();
  const build = deferred();
  h.G.startRace = () => build.promise;
  h.G.netPlay = { start() { assert.fail("no networking without a peer"); } };
  link.deliver("qgo", {});   // the host is on its way: a guest waits for that (#16372 n1)
  const starting = h.G._qualiDone();
  try {
    closers[0]();
    build.resolve({ ok: true });
    await starting;
    assert.equal(h.lobby.qualifying(), false, "a real departure still releases qualifying persistence");
    assert.equal(h.lobby.status().guests, 0);
    assert.equal(h.elements.get("vsfriend").hidden, true);
  } finally { build.resolve(false); await starting; h.lobby.cancel(); }
});

test("a start that throws after the quali sheet cancels and quits instead of failing silently (bug-hunt H30)", async () => {
  const { h, made: [link] } = await guestInQuali();
  let quits = 0;
  h.G.startRace = async () => { throw new Error("scenery failed"); };
  h.G.quitToMenu = () => { quits++; };
  try {
    assert.equal(h.elements.get("vsfriend").hidden, true, "the sheet, not the lobby, is on screen");
    link.deliver("qgo", {});   // the host is on its way: a guest waits for that (#16372 n1)
    await h.G._qualiDone();
    assert.equal(quits, 1, "nobody can see the lobby's message, so the race is quit");
    assert.equal(h.lobby.status().guests, 0, "…and the half-started room is torn down");
    assert.equal(h.lobby.qualifying(), false);
  } finally { h.lobby.cancel(); }
});

test("a start that throws with the lobby on screen keeps the room and its message (bug-hunt H30)", async () => {
  const { h } = await guestInQuali();
  let quits = 0;
  h.G.startRace = async () => { throw new Error("scenery failed"); };
  h.G.quitToMenu = () => { quits++; };
  try {
    h.lobby.abortQuali();                          // BACK from the sheet: the room is on screen again
    assert.equal(h.elements.get("vsfriend").hidden, false);
    await h.G._qualiDone();
    assert.equal(quits, 0, "a visible lobby shows the error itself");
    assert.equal(h.status.textContent, "Could not start the race: scenery failed");
    assert.equal(h.lobby.status().guests, 1, "the room stays up for a retry");
  } finally { h.lobby.cancel(); }
});

test("the screen wake lock survives the lobby closing for friend quali and drops when the race starts (bug-hunt H30)", async () => {
  const sentinels = [];
  const wakeLock = { request: () => {
    const s = { releases: 0, addEventListener() {}, release() { this.releases++; } };
    sentinels.push(s);
    return Promise.resolve(s);
  } };
  const { h, made: [link] } = await guestInQuali({ wakeLock });
  try {
    await new Promise((r) => setImmediate(r));
    assert.equal(sentinels.length, 1, "open() holds the wake lock");
    assert.equal(sentinels[0].releases, 0, "close() for the quali sheet must not release it (a guest idling through quali sleeps the screen)");
    h.G.startRace = async () => ({ ok: true });
    h.G.netPlay = { start: () => ({ ok: true }), hostStart() {} };
    link.deliver("qgo", {});   // the host is on its way: a guest waits for that (#16372 n1)
    await h.G._qualiDone();
    assert.equal(sentinels[0].releases, 1, "the race start's close() releases it");
  } finally { h.lobby.cancel(); }
});

test("a guest's BACK from the quali sheet tells the host", async () => {
  const { h, made } = await guestInQuali();
  try {
    h.lobby.abortQuali();
    assert.ok(made[0].sent.some((m) => m.t === "qabort"), "the host is told this guest left the sheet");
    assert.equal(h.lobby.qualifying(), false);
  } finally { h.lobby.cancel(); }
});

test("a guest that backed out of quali joins the race when the host sends qgo (additive; old clients ignore it)", async () => {
  const { h, made } = await guestInQuali();
  let started = 0, netStarts = 0, grid;
  h.G.startRace = async (entry) => { started++; grid = entry; return { ok: true }; };
  h.G.netPlay = { start: () => { netStarts++; return { ok: true }; }, hostStart() {} };
  try {
    made[0].deliver("qgo", { revision: 0, grid: ["alpha:0", "beta:0"] });
    await new Promise((r) => setImmediate(r));
    assert.equal(started, 0, "still on the sheet: qgo is not a start for a guest that did not back out");
    h.lobby.abortQuali();
    made[0].deliver("qgo", { revision: 1, grid: ["alpha:0", "beta:0"] });
    assert.equal(started, 0, "a different room revision cannot hand off a grid");
    made[0].deliver("qgo", { revision: 0, grid: ["beta:0", "alpha:0"] });
    await new Promise((r) => setImmediate(r));
    assert.equal(started, 1, "the guest that left the sheet builds the race with the host");
    assert.equal(netStarts, 1);
    assert.equal(grid.friend, true, "the lobby owns the race build before NetPlay starts");
    assert.deepEqual(Array.from(grid.grid), ["beta:0", "alpha:0"], "the race builds from the host order");
    made[0].deliver("qgo", {});
    await new Promise((r) => setImmediate(r));
    assert.equal(started, 1, "a repeated qgo does not start twice");
  } finally { h.lobby.cancel(); }
});

test("#16372 n1: a guest off the qualifying sheet first waits in the room for the host's grid", async () => {
  for (const [how, first] of [["guest first", 0], ["host first", 1], ["backed out", 1]]) {
    const { h, made } = await guestInQuali();
    const grids = [], order = { revision: 0, grid: ["beta:0", "alpha:0"] };
    h.G.startRace = async (o) => { grids.push(Array.from(o.grid || [])); return { ok: true }; };
    h.G.netPlay = { start: () => ({ ok: true }), hostStart() {} };
    try {
      if (how === "backed out") h.lobby.abortQuali();
      if (how !== "guest first") made[0].deliver("qgo", order);
      if (how !== "backed out") await h.G._qualiDone();   // TO THE GRID
      await new Promise((r) => setImmediate(r));
      assert.equal(grids.length, first, how);
      if (!first) {
        assert.equal(h.elements.get("vsfriend").hidden, false, "the room is on screen, not a race");
        made[0].deliver("qgo", order);
        await new Promise((r) => setImmediate(r));
      }
      assert.deepEqual(grids, [order.grid], how + ": one race, on the host's grid");
    } finally { h.lobby.cancel(); }
  }
});

test("TO THE GRID after the host started builds the host's grid, not this guest's own sheet (#14496 B)", async () => {
  const { h, made } = await guestInQuali();
  const entries = [], said = [];
  h.G.announce = (msg) => said.push(msg);
  h.G.startRace = async (entry) => { entries.push(entry); return { ok: true }; };
  h.G.netPlay = { start: () => ({ ok: true }), hostStart() {} };
  try {
    made[0].deliver("qgo", { revision: 1, grid: ["alpha:0", "beta:0"] });
    assert.deepEqual(said, [], "a grid from another room revision is not this race's");
    made[0].deliver("qgo", { revision: 0, grid: ["beta:0", "alpha:0"] });
    await new Promise((r) => setImmediate(r));
    assert.equal(entries.length, 0, "the message alone does not start the race");
    assert.deepEqual(said, ["THE HOST HAS STARTED — FINISH QUALIFYING TO JOIN"], "the player is told");
    const node = (id, hidden) => ({ id, hidden, textContent: "", focus() {}, setAttribute() {}, removeAttribute() {} });
    const title = node("q-title", false);
    h.elements.set("quali", node("quali", false)); h.elements.set("q-title", title);
    made[0].deliver("qgo", { revision: 0, grid: ["beta:0", "alpha:0"] });
    assert.equal(title.textContent, said[0], "the open sheet covers the banner, so its heading says it");
    assert.equal(said.length, 1);
    await h.G._qualiDone();                        // TO THE GRID
    assert.equal(entries.length, 1);
    assert.equal(entries[0].friend, true);
    assert.deepEqual(Array.from(entries[0].grid), ["beta:0", "alpha:0"], "the host's order");
    assert.equal(entries[0].held, true, "startRace may fall back to the sheet if the fields differ");
  } finally { h.lobby.cancel(); }
});

test("a held host grid dies with its room revision and with BACK (#14496 B)", async () => {
  for (const how of ["revision", "back"]) {
    const { h, made } = await guestInQuali();
    const entries = [];
    h.G.startRace = async (entry) => { entries.push(entry); return { ok: true }; };
    h.G.netPlay = { start: () => ({ ok: true }), hostStart() {} };
    try {
      made[0].deliver("qgo", { revision: 0, grid: ["beta:0", "alpha:0"] });
      if (how === "revision") made[0].deliver("settings", initialGuestSettings({ quali: true, laps: 5, revision: 1 }));
      else h.lobby.abortQuali();
      await h.G._qualiDone();
      assert.equal(entries.length, 1);
      assert.equal(entries[0].grid, undefined, how + ": no stale grid");
    } finally { h.lobby.cancel(); }
  }
});

for (const changed of [false, true]) {
  test(`qualifying exit orders QGO after ${changed ? "changed" : "unchanged"} queued settings`, async () => {
    const { h, made: [session] } = await guestInQuali();
    let starts = 0, at = performance.now() + 2000, flush;
    h.G.startRace = async () => { starts++; return false; };
    h.context.performance = { now: () => at };
    try {
      h.lobby.abortQuali();
      h.context.setTimeout = (fn) => { flush = fn; return 1; };
      for (let i = 0; i < 5; i++) session.deliver("settings", initialGuestSettings({ quali: true }));
      session.deliver("settings", initialGuestSettings({ quali: true, laps: changed ? 5 : 3, revision: changed ? 1 : 0 }));
      session.deliver("qgo", {});
      assert.equal(starts, 0, "pending rules order the guest's grid handoff");
      at += 1001; flush();
      assert.equal(starts, changed ? 0 : 1, "only approved rules can start the race");
    } finally { h.lobby.cancel(); }
  });
}

test("a failed quali prepare (sheet never opens) cancels the lobby so persistOrder is not gated for the page session", async () => {
  const { h } = await guestInQuali({}, false);
  try {
    await new Promise((r) => setImmediate(r));
    assert.equal(h.lobby.qualifying(), false, "friendQualifying is cleared");
    assert.equal(h.lobby.status().guests, 0, "…and the room is torn down, as a quit would");
  } finally { h.lobby.cancel(); }
});

test("a quali sheet that did open keeps the room armed", async () => {
  const { h } = await guestInQuali({}, true);
  try {
    await new Promise((r) => setImmediate(r));
    assert.equal(h.lobby.qualifying(), true);
    assert.equal(h.lobby.status().guests, 1);
  } finally { h.lobby.cancel(); }
});

// ── codeHost must not leak a dead room code before invite+publish (2026-10-14) ──
// ACCEPTANCE: guests who copy the six-letter code during "Preparing…" used to
// burn JOIN_TIMEOUT on an empty topic. Reveal #vs-code-value and enable COPY
// only after createInvite.ok AND the first hostRoom publish resolve.
function codeHostRevealHarness({ inviteGate, publishGate, inviteOk = true, publishOk = true } = {}) {
  const h = harness({
    scanFactory: () => ({ stop() {}, start() {} }),
    handshake: {
      createInvite: async () => {
        if (inviteGate) await inviteGate.promise;
        return inviteOk
          ? { ok: true, code: "invite-1" }
          : { ok: false, error: "invite_failed", message: "invite failed" };
      },
    },
    rendezvous: {
      usingPrivateRelay: () => false,
      makeCode: () => "ABC234",
      hostRoom: async () => {
        if (publishGate) await publishGate.promise;
        return publishOk
          ? { ok: true, stop() {}, rotate() {} }
          : { ok: false, error: "no_relay", message: "Could not reach any room service." };
      },
    },
  });
  for (const id of ["vs-code-share", "vs-code-copy"]) {
    const el = {
      id, hidden: false, disabled: false, value: "", textContent: "",
      focus() {}, setAttribute() {}, removeAttribute() {},
    };
    h.elements.set(id, el);
  }
  return h;
}

test("codeHost does not set #vs-code-value or enable COPY until invite.ok and the first publish", async () => {
  const inviteGate = deferred();
  const publishGate = deferred();
  const h = codeHostRevealHarness({ inviteGate, publishGate });
  try {
    const pending = h.lobby.codeHost();
    await new Promise((r) => setImmediate(r));
    // Still inside createInvite — Preparing…, no shareable code.
    assert.equal(h.elements.get("vs-code-value").textContent, "", "code hidden while invite is prepared");
    assert.equal(h.elements.get("vs-code-copy").disabled, true, "COPY disabled while invite is prepared");
    assert.equal(h.elements.get("vs-code-share").disabled, true, "SHARE disabled while invite is prepared");
    assert.equal(h.status.textContent, "Preparing… (this can take a few seconds)");

    inviteGate.resolve();
    await new Promise((r) => setImmediate(r));
    // Invite done; first publish still gated — still must not leak the code.
    assert.equal(h.elements.get("vs-code-value").textContent, "", "code still hidden until the first publish");
    assert.equal(h.elements.get("vs-code-copy").disabled, true);
    assert.equal(h.status.textContent, "Preparing… (this can take a few seconds)");

    publishGate.resolve();
    const res = await pending;
    assert.equal(res.ok, true);
    assert.equal(h.elements.get("vs-code-value").textContent, "ABC234", "code revealed after invite+publish");
    assert.equal(h.elements.get("vs-code-copy").disabled, false, "COPY enabled after invite+publish");
    assert.equal(h.elements.get("vs-code-share").disabled, false);
    assert.equal(h.status.textContent, "Waiting for them to join…");
  } finally { h.lobby.cancel(); }
});

test("#11010 G341: a failed codeHost invite clears the pending transport", async () => {
  const inviteGate = deferred();
  const h = codeHostRevealHarness({ inviteGate, inviteOk: false });
  try {
    const hostP = h.lobby.codeHost();
    await new Promise((r) => setImmediate(r));
    assert.equal(h.lobby.status().pending, true, "precondition: codeHost arms the invite transport");
    inviteGate.resolve();
    const res = await hostP;
    assert.equal(res.ok, false);
    assert.equal(h.lobby.status().pending, false, "invite failure must dropPending before returning");
  } finally { h.lobby.cancel(); }
});

function codeHostPrivateHarness({ swapOk = true, accOk = true } = {}) {
  const h = harness({
    scanFactory: () => ({ stop() {}, start() {} }),
    handshake: {
      createInvite: async () => ({ ok: true, code: "invite-1" }),
      acceptAnswer: async () => (accOk ? { ok: true, peer: null } : { ok: false, message: "bad answer" }),
    },
    rendezvous: {
      usingPrivateRelay: () => true,
      makeCode: () => "PRIV01",
      swap: async () => (swapOk ? { ok: true, payload: "answer-1" } : { ok: false, message: "swap failed" }),
    },
  });
  for (const id of ["vs-code-share", "vs-code-copy", "vs-code-value"]) {
    h.elements.set(id, { id, hidden: false, disabled: false, value: "", textContent: "", focus() {}, setAttribute() {}, removeAttribute() {} });
  }
  return h;
}

test("#11010 G341: a failed private-relay codeHost swap clears the pending transport", async () => {
  const h = codeHostPrivateHarness({ swapOk: false });
  try {
    assert.equal(h.lobby.status().pending, false, "precondition");
    const res = await h.lobby.codeHost();
    assert.equal(res.ok, false);
    assert.equal(h.lobby.status().pending, false, "rendezvous swap failure must dropPending before returning");
  } finally { h.lobby.cancel(); }
});

test("#11010 G341: a failed private-relay codeHost acceptAnswer clears the pending transport", async () => {
  const h = codeHostPrivateHarness({ accOk: false });
  try {
    const res = await h.lobby.codeHost();
    assert.equal(res.ok, false);
    assert.equal(h.lobby.status().pending, false, "acceptAnswer failure must dropPending before returning");
  } finally { h.lobby.cancel(); }
});

// #12495: a room service that resolves !ok before settling (NetNostr.directExchange
// UNSUPPORTED / NO_MODULE / CRYPTO) never calls onFail, so the pending host
// transport must be dropped on the returned failure itself.
function countClosedTransports(h) {
  const made = [];
  h.lobby.setTransportFactory(({ role }) => {
    const t = { role, closed: 0, status: "new", onClose() {}, close() { t.closed++; } };
    made.push(t);
    return t;
  });
  return made;
}

test("#12495: codeHost drops its host transport when hostRoom resolves !ok without onFail", async () => {
  const h = harness({
    scanFactory: () => ({ stop() {}, start() {} }),
    handshake: { createInvite: async () => ({ ok: true, code: "invite-1" }) },
    rendezvous: {
      usingPrivateRelay: () => false,
      makeCode: () => "ABC234",
      hostRoom: async () => ({ ok: false, error: "no_module", message: "The room service did not load." }),
    },
  });
  for (const id of ["vs-code-share", "vs-code-copy", "vs-code-value"]) {
    h.elements.set(id, { id, hidden: false, disabled: false, value: "", textContent: "", focus() {}, setAttribute() {}, removeAttribute() {} });
  }
  const made = countClosedTransports(h);
  try {
    const res = await h.lobby.codeHost();
    assert.equal(res.ok, false);
    assert.equal(res.error, "no_module");
    assert.equal(made.length, 1, "codeHost built one host transport");
    assert.equal(made[0].closed, 1, "the transport codeHost built is closed");
    assert.equal(h.lobby.status().pending, false, "no handshake is left pending");
  } finally { h.lobby.cancel(); }
});

test("#11010: guest in friend quali releases on host qabort; a later QGO does not double-start", async () => {
  const { h, made } = closableHarness();
  let finishStarts = 0;
  let qualiGo = null;
  h.G.raceQuali = true;
  h.G.startRace = async () => { finishStarts++; return { ok: true }; };
  h.G.netPlay = { start: () => ({ ok: true }) };
  h.net.qualiNet.openQualiForNet = (done) => { qualiGo = done; return Promise.resolve(); };
  h.net.qualiNet.takeGoCallback = () => { const g = qualiGo; qualiGo = null; return g; };
  h.net.qualiNet.resetSoft = () => { qualiGo = null; };
  try {
    await h.lobby.join();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
    made[0].deliver("hello", { team: "beta", driver: 0, rank: 1 });
    made[0].deliver("settings", initialGuestSettings({ quali: true, revision: 0 }));
    h.lobby.setReady(true);
    made[0].deliver("go", {});
    await new Promise((r) => setImmediate(r));
    const qualiEl = { id: "quali", hidden: false, classList: { contains() { return false; }, remove() {} }, removeAttribute() {} };
    h.elements.set("quali", qualiEl);
    assert.equal(h.lobby.qualifying(), true);
    assert.equal(h.elements.get("vsfriend").hidden, true, "quali hides the lobby shell");
    made[0].deliver("qabort", null);
    assert.equal(h.lobby.qualifying(), false);
    assert.equal(qualiEl.hidden, true, "host cancel must dismiss the quali sheet");
    assert.equal(h.elements.get("vsfriend").hidden, false, "host cancel puts the room back");
    assert.equal(qualiGo, null, "the quali sheet must not still own a TO THE GRID callback");
    const before = finishStarts;
    made[0].deliver("qgo", { revision: 0, grid: ["alpha:0", "beta:0"] });
    await new Promise((r) => setImmediate(r));
    assert.equal(finishStarts, before + 1, "QGO starts once");
    if (qualiGo) {
      await qualiGo();
      await new Promise((r) => setImmediate(r));
    }
    assert.equal(finishStarts, before + 1, "a stale quali callback must not double-start");
  } finally { h.lobby.cancel(); }
});

test("codeHost never reveals a dead code when invite or publish fails", async () => {
  const inviteFail = codeHostRevealHarness({ inviteOk: false });
  try {
    assert.equal((await inviteFail.lobby.codeHost()).ok, false);
    assert.equal(inviteFail.elements.get("vs-code-value").textContent, "");
    assert.equal(inviteFail.elements.get("vs-code-copy").disabled, true);
  } finally { inviteFail.lobby.cancel(); }

  const publishFail = codeHostRevealHarness({ publishOk: false });
  try {
    assert.equal((await publishFail.lobby.codeHost()).ok, false);
    assert.equal(publishFail.elements.get("vs-code-value").textContent, "");
    assert.equal(publishFail.elements.get("vs-code-copy").disabled, true);
    assert.equal(publishFail.status.textContent, "Could not reach any room service.");
  } finally { publishFail.lobby.cancel(); }
});


for (const outcome of [false, { kind: "canceled" }]) {
  test(`failed guest start restores rules and releases session/pump: ${JSON.stringify(outcome)}`, async () => {
    const { h, s } = await connectedGuest();
    let closes = 0, pumps = 0;
    s.close = () => { closes++; }; s.pump = () => { pumps++; };
    try {
      s.deliver("settings", { laps: 7 }); h.lobby.setReady(true);
      h.G.startRace = async () => outcome;
      s.deliver("go", {});
      await new Promise((r) => setImmediate(r));
      assert.equal(h.lobby.status().guests, 0);
      assert.equal(h.G.raceLaps, 3);
      assert.equal(closes, 1);
      const before = pumps;
      await new Promise((r) => setTimeout(r, 60));
      assert.equal(pumps, before, "lobby pump stopped");
      h.lobby.cancel(); assert.equal(closes, 1, "cleanup is idempotent");
      await h.lobby.join(); assert.equal(h.lobby.status().role, "guest", "fresh join is usable");
    } finally { h.lobby.cancel(); }
  });
}

test("guest readiness follows effective settings revision and identical replay preserves consent", async () => {
  const { h, s } = await connectedGuest();
  try {
    s.deliver("settings", initialGuestSettings());
    h.lobby.setReady(true);
    s.deliver("settings", initialGuestSettings());
    assert.equal(h.lobby.roomState().selfReady, true);
    s.deliver("settings", { laps: 7, revision: 1 });
    assert.equal(h.lobby.roomState().selfReady, false);
    h.lobby.setReady(true);
    assert.equal(s.sent.filter((m) => m.t === "ready").at(-1).d.revision, 1);
    let starts = 0; h.G.startRace = async () => { starts++; return false; };
    s.deliver("go", { revision: 0 });
    assert.equal(starts, 0, "stale start revision is refused");
    s.deliver("go", { revision: 1 });
    await new Promise((r) => setImmediate(r));
    assert.equal(starts, 1);
  } finally { h.lobby.cancel(); }
});

test("host settings edits invalidate every ready acknowledgment and stale READY cannot unlock START", async () => {
  const { h, made } = await connectedHost();
  const s = made[0];
  try {
    s.deliver("hello", { team: "beta", driver: 0 });
    s.deliver("ready", { ready: true, revision: 0 }); h.lobby.setReady(true);
    h.G.raceLaps = 7; h.lobby.roomChanged("rules");
    const revision = s.sent.filter((m) => m.t === "settings").at(-1).d.revision;
    assert.equal(revision, 1);
    s.deliver("ready", { ready: true, revision: 0 }); h.lobby.setReady(true);
    assert.equal(h.lobby.startFromRoom(), false);
    s.deliver("ready", { ready: true, revision });
    assert.equal(h.lobby.roomState().peerReady, true);
    h.lobby.roomChanged("rules");
    assert.equal(h.lobby.roomState().peerReady, true, "identical publish preserves guest consent");
  } finally { h.lobby.cancel(); }
});

test("rejected settings block GO until valid settings are accepted and explicitly readied", async () => {
  const { h, s } = await connectedGuest();
  let starts = 0; h.G.startRace = async () => { starts++; return false; };
  try {
    s.deliver("settings", initialGuestSettings()); h.lobby.setReady(true);
    s.deliver("settings", { laps: 0 }); s.deliver("go", {});
    assert.equal(starts, 0); assert.equal(h.G.raceLaps, 3);
    h.lobby.setReady(true); assert.equal(h.lobby.roomState().selfReady, false);
    s.deliver("settings", { laps: 7, revision: 1 }); s.deliver("go", {});
    assert.equal(starts, 0, "a partial snapshot cannot recover rejected settings");
    s.deliver("settings", { track: 0, laps: 7, weather: "dry", tod: "day", quali: false, difficulty: "normal", revision: 1 }); s.deliver("go", { revision: 1 });
    assert.equal(starts, 0);
    h.lobby.setReady(true); s.deliver("go", { revision: 1 });
    await new Promise((r) => setImmediate(r)); assert.equal(starts, 1);
  } finally { h.lobby.cancel(); }
});

test("guest roster bursts settle to each peer's latest HELLO and READY without another event", async () => {
  const { h, s } = await connectedGuest();
  try {
    for (const [from, team, driver] of [[undefined, "beta", 0], ["g2", "alpha", 1], ["g3", "beta", 1]]) {
      for (let n = 0; n < 8; n++) {
        s.deliver("hello", { from, team, driver, parts: { label: n } });
        s.deliver("ready", { from, ready: n !== 7 });
      }
    }
    assert.equal(h.lobby.roomState().peers.length, 3, "host link does not share one aggregate window");
    await new Promise((r) => setTimeout(r, 1050));
    assert.ok(h.lobby.roomState().peers.every((p) => p.parts.label === 7));
    assert.equal(h.lobby.roomState().peerReady, false, "final not-ready flushes too");
    for (const from of [undefined, "g2", "g3"]) s.deliver("ready", { from, ready: true });
    assert.equal(h.lobby.roomState().peerReady, true);
  } finally { h.lobby.cancel(); }
});

test("LEFT and cancel discard queued roster state", async () => {
  const { h, s } = await connectedGuest();
  try {
    for (let n = 0; n < 8; n++) s.deliver("hello", { from: "g2", team: "beta", driver: 1 });
    s.deliver("left", { from: "g2" });
    await new Promise((r) => setTimeout(r, 1050));
    assert.equal(h.lobby.roomState().peers.length, 0, "queued HELLO cannot resurrect a departed peer");
  } finally { h.lobby.cancel(); }
});


test("delayed first full SETTINGS cannot inherit pre-snapshot READY", async () => {
  const { h, s } = await connectedGuest({ receiveSettings: false });
  let starts = 0; h.G.startRace = async () => { starts++; return false; };
  try {
    h.lobby.setReady(true);
    assert.equal(h.lobby.roomState().selfReady, false);
    assert.equal(h.status.textContent, "Waiting for the host’s complete race settings before READY.");
    s.deliver("go", { revision: 0 }); assert.equal(starts, 0);
    s.deliver("settings", { laps: 77, revision: 0 }); h.lobby.setReady(true);
    assert.equal(h.lobby.roomState().selfReady, false, "partial first settings do not enable readiness");
    const snapshot = initialGuestSettings({ laps: 77, weather: "wet", tod: "night", difficulty: "hard" });
    s.deliver("settings", snapshot);
    assert.equal(h.G.raceLaps, 77); assert.equal(h.lobby.roomState().selfReady, false);
    s.deliver("go", { revision: 0 }); s.deliver("go", {});
    assert.equal(starts, 0, "first snapshot still needs explicit consent, even for legacy GO");
    h.lobby.setReady(true); s.deliver("settings", snapshot);
    assert.equal(h.lobby.roomState().selfReady, true, "identical first snapshot replay preserves fresh consent");
    s.deliver("go", { revision: 0 }); await new Promise((r) => setImmediate(r));
    assert.equal(starts, 1);
  } finally { h.lobby.cancel(); }
});

test("a guest that un-readied inside one round trip of START still takes GO at the host's revision (#4815)", async () => {
  const { h, s } = await connectedGuest();
  let starts = 0; h.G.startRace = async () => { starts++; return false; };
  try {
    h.lobby.setReady(true); h.lobby.setReady(false);
    s.deliver("go", { revision: 1 });
    assert.equal(starts, 0, "another revision is still refused");
    s.deliver("go", { revision: 0 });
    await new Promise((r) => setImmediate(r));
    assert.equal(starts, 1, "the host saw this guest READY at this revision: GO starts");
  } finally { h.lobby.cancel(); }
});

test("revisionless initial settings keep legacy optional defaults but require an initial READY", async () => {
  const { h, s } = await connectedGuest({ receiveSettings: false });
  let starts = 0; h.G.startRace = async () => { starts++; return false; };
  try {
    h.G.seed = 123; h.G.raceRound = 4;
    const snapshot = initialGuestSettings(); delete snapshot.revision;
    s.deliver("settings", snapshot);
    assert.equal(h.G.seed, 123); assert.equal(h.G.raceRound, 4);
    s.deliver("go", {}); assert.equal(starts, 0);
    h.lobby.setReady(true); s.deliver("go", {});
    await new Promise((r) => setImmediate(r)); assert.equal(starts, 1);
  } finally { h.lobby.cancel(); }
});

test("revisionless READY after a host edit explains the required client update", async () => {
  const { h, made } = await connectedHost();
  try {
    const s = made[0]; s.deliver("hello", { team: "beta", driver: 0 });
    s.deliver("ready", { ready: true }); h.lobby.setReady(true);
    assert.equal(h.lobby.roomState().peerReady, true);
    h.G.raceLaps = 7; h.lobby.roomChanged("rules");
    s.deliver("ready", { ready: true });
    assert.equal(h.lobby.roomState().peerReady, false);
    assert.equal(h.status.textContent, "This player needs to update or reload Apex 26 before confirming changed race settings.");
  } finally { h.lobby.cancel(); }
});

test("guest coalescing retains the last valid profile when the final HELLO is invalid", async () => {
  const { h, s } = await connectedGuest();
  try {
    for (let n = 0; n < 8; n++) s.deliver("hello", { from: "g2", team: "beta", driver: 1, parts: { label: n } });
    for (const profile of [{ team: "evil", driver: 999 }, { team: "beta", driver: 99 }, { team: "beta", driver: "1" }]) {
      s.deliver("hello", Object.assign({ from: "g2", label: "invalid-final" }, profile));
    }
    s.deliver("ready", { from: "g2", ready: true });
    for (let n = 0; n < 7; n++) s.deliver("ready", { from: "g2", ready: true });
    s.deliver("ready", { from: "g2", ready: "invalid-final" });
    await new Promise((r) => setTimeout(r, 1050));
    assert.equal(h.lobby.roomState().peers[0].parts.label, 7);
    assert.equal(h.lobby.roomState().peerReady, true, "invalid READY cannot replace the pending legitimate state");
  } finally { h.lobby.cancel(); }
});

test("HELLO keeps only the profile fields; guest SETTINGS skip unchanged snapshots and are rate-gated", async () => {
  const { h, s } = await connectedGuest();
  try {
    s.deliver("hello", { from: "g2", team: "beta", driver: 1, evil: "x".repeat(5000), parts: { engine: "a", bad: { deep: 1 } } });
    const prof = h.lobby.roomState().peers[0];
    assert.deepEqual(Object.keys(prof).sort(), ["driver", "from", "parts", "team"]);
    assert.equal(JSON.stringify(prof.parts), '{"engine":"a"}');
    const laps0 = h.G.raceLaps; h.G.raceLaps = 99;
    s.deliver("settings", initialGuestSettings({ laps: laps0 }));
    h.G.raceLaps = 98;
    const snap = initialGuestSettings({ laps: laps0 });
    s.deliver("settings", snap); s.deliver("settings", snap);
    assert.equal(h.G.raceLaps, 98, "an unchanged snapshot is not re-applied");
    // One arrival, four late arrivals, then a trailing revision. At expiry
    // only the oldest token is free. The four later arrivals still count.
    let at = performance.now() + 2000, scheduled;
    h.context.performance = { now: () => at };
    h.context.setTimeout = (fn) => { scheduled = fn; return 1; };
    s.deliver("settings", initialGuestSettings({ laps: 4 }));
    at += 900;
    for (let laps = 5; laps <= 10; laps++) s.deliver("settings", initialGuestSettings({ laps }));
    assert.equal(h.G.raceLaps, 8, "only five settings apply inside the first window");
    at += 101; scheduled();
    assert.equal(h.G.raceLaps, 10, "the latest snapshot uses the single released token");
    s.deliver("settings", initialGuestSettings({ laps: 11 }));
    assert.equal(h.G.raceLaps, 10, "staggered arrivals retain their own timestamps");
    at += 900; scheduled();
    assert.equal(h.G.raceLaps, 11);
  } finally { h.lobby.cancel(); }
});

// hunt F3: the connect poll cleared its interval without nulling the handle, so onFail's
// `watcherArmed = !!pollTimer` read a FINISHED watcher as armed — an empty expired room got the
// "INVITE ANOTHER" copy and kept the dead code live with SHARE/COPY on.
test("an expired room after a failed connect is taken down with host copy, not read as watched", async () => {
  const { h, rooms, ts } = codeRoomHarness();
  try {
    assert.equal((await h.lobby.codeHost()).ok, true);
    await rooms[0].onJoiner("g", "answer-1");
    ts[0].status = "closed";                        // the joiner's connect fails; the poll stops itself
    await new Promise((r) => setTimeout(r, 900));
    rooms[0].onFail({ ok: false, error: "expired", message: "x" });
    assert.equal(h.status.textContent, "The room code expired — tap NEW CODE for another.", "no watcher is armed any more");
    assert.equal(h.elements.get("vs-code-value").textContent, "", "the dead code is no longer shown");
    assert.equal(h.elements.get("vs-code-share").disabled, true, "SHARE is off for a dead code");
  } finally { h.lobby.cancel(); }
});

test("removing one of two code-room guests rotates the room code (the removed player cannot walk back in)", async () => {
  const { h, rooms, ts, made, until, withGuest, codes } = codeRoomHarness();
  await withGuest();
  try {
    await rooms[1].onJoiner("g2", "answer-2");
    ts[1].status = "open";
    await until(() => made.length === 2, "guest 2's session was bound");
    await until(() => rooms.length >= 3, "the code reopened for a third seat");
    const before = rooms.length;
    codes.next = "NEW567";
    assert.equal(h.lobby.removeGuest("g1"), true);
    for (const fn of ts[0].closers) fn();   // the fake transport closes only when the test says so
    await until(() => rooms.length > before, "a room was hosted after the removal");
    assert.equal(rooms[rooms.length - 1].code, "NEW567", "the old code is not advertised again");
  } finally { h.lobby.cancel(); }
});

// #6622: a remove that lands while ANOTHER guest's answer is mid-ICE. onJoiner had closed the room
// (codeRoom null, codeReopen = the old code), so the old guard rotated nothing and the reopen after
// that guest settled re-advertised the code the removed player still holds.
for (const settle of ["connects", "fails"]) {
  test(`removing a guest while another answer negotiates reopens a FRESH code when it ${settle} (#6622)`, async () => {
    const { h, rooms, ts, made, until, withGuest, codes } = codeRoomHarness();
    await withGuest();
    try {
      await rooms[1].onJoiner("g2", "answer-2");
      ts[1].status = "open";
      await until(() => made.length === 2, "guest 2's session was bound");
      await until(() => rooms.length >= 3, "the code reopened for a third seat");
      await rooms[2].onJoiner("g3", "answer-3");          // guest 3 answers: the room closes while it negotiates
      assert.equal(rooms[2].stopped, 1, "the room is closed mid-handshake");
      const before = rooms.length;
      codes.next = "NEW567";
      assert.equal(h.lobby.removeGuest("g1"), true);
      for (const fn of ts[0].closers) fn();
      await new Promise((r) => setTimeout(r, 400));
      assert.equal(rooms.length, before, "nothing is rotated while guest 3 is mid-ICE (its handshake is not dropped)");
      if (settle === "connects") ts[2].status = "open"; else ts[2].status = "closed";
      await until(() => rooms.length > before, "a room was hosted once guest 3 settled");
      assert.equal(rooms[rooms.length - 1].code, "NEW567", "the removed player's code is never reopened");
      assert.ok(rooms.every((r, i) => i < before || r.code !== "ABC234"), "no later room re-advertises the old code");
    } finally { h.lobby.cancel(); }
  });
}

// ── H3-7 (2026-10-22): removing the LAST guest rotates only a CODE room ──────
// Closed PR #3535 (cursor/net-lobby-evict-rotate-h3a7): quiet rotate expiry
// must use host copy, not nostr's guest "six characters" line.
async function evictOnly(h, ts) {
  assert.equal(h.lobby.removeGuest("g1"), true, "the host can remove its guest");
  const t = ts[0];
  t.status = "closed";
  for (const fn of t.closers) fn("peer");          // the guest's close is the evict ack
  assert.equal(h.lobby.status().guests, 0);
}

test("removing the last guest of a LINK room mints no room code", async () => {
  const { h, made, rooms, ts, until } = codeRoomHarness();
  try {
    assert.equal((await h.lobby.host()).ok, true);
    h.lobby.watchForOpen();
    ts[0].status = "open";
    await until(() => made.length === 1, "the link guest's session was bound");
    await evictOnly(h, ts);
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(rooms.length, 0, "a link/QR room never opens a public code room on a remove");
    assert.equal(h.elements.get("vs-room").hidden, false, "the host stays in the waiting room");
  } finally { h.lobby.cancel(); }
});

test("removing the last guest of a CODE room rotates it, and its expiry reads in host copy", async () => {
  const { h, rooms, ts, until, withGuest, codes } = codeRoomHarness();
  try {
    await withGuest();
    codes.next = "XYZ789";
    await evictOnly(h, ts);
    await until(() => rooms.some((r) => r.code === "XYZ789"), "the code rotated after the remove");
    rooms[rooms.length - 1].onFail({ error: "expired", message: "Check the six characters and try again." });
    assert.equal(h.status.textContent, "The room code has expired — INVITE ANOTHER makes a new one.", "the host never sees the guest's copy");
    assert.ok(h.status.textContent.includes("INVITE ANOTHER"), "the host's own copy: " + h.status.textContent);
  } finally { h.lobby.cancel(); }
});

// UI hunt 2026-10-29 #8: the HOST / JOIN steps offered only CLOSE.
test("BACK from a HOST step drops only that attempt and returns to the HOST/JOIN choice", async () => {
  const h = harness({ scanFactory: () => ({ stop() {}, start() {} }) });
  try {
    h.lobby.wire();
    h.lobby.open();
    assert.equal(h.elements.get("vs-back").hidden, true, "the choice itself has nothing to go back to");
    assert.equal((await h.lobby.host()).ok, true);
    assert.equal(h.elements.get("vs-pick").hidden, true);
    assert.equal(h.elements.get("vs-back").hidden, false, "a HOST step offers BACK");
    assert.equal(h.lobby.status().pending, true, "an offer is out");
    h.click("vs-back");
    assert.equal(h.elements.get("vs-pick").hidden, false, "back on the HOST/JOIN choice");
    assert.equal(h.elements.get("vs-back").hidden, true);
    assert.equal(h.elements.get("vsfriend").hidden, false, "the lobby stays open");
    assert.equal(h.lobby.status().pending, false, "the half-built offer is torn down");
    await h.lobby.join();
    assert.deepEqual(h.transports, ["host", "guest"], "the other path starts fresh");
  } finally { h.lobby.cancel(); }
});

// UI hunt 3: Escape / the back gesture press data-esc-close, which named CLOSE
// on every step, so they threw the lobby away where the on-screen BACK stepped back.
test("Escape follows the visible BACK on a sub-step and CLOSE on the choice; BACK re-offers every route", async () => {
  const h = harness({ scanFactory: () => ({ stop() {}, start() {} }) });
  try {
    h.lobby.wire();
    h.lobby.open();
    const door = () => h.elements.get("vsfriend")["data-esc-close"];
    assert.equal(door(), "vs-close", "the choice: Escape closes the lobby");
    assert.equal((await h.lobby.host()).ok, true);
    assert.equal(door(), "vs-back", "a HOST step: Escape steps back like BACK");
    h.elements.get("vs-join").hidden = true; h.elements.get("vs-code-join").hidden = true;   // an emptied room's INVITE ANOTHER
    h.click("vs-back");
    assert.equal(door(), "vs-close");
    assert.equal(h.elements.get("vs-join").hidden, false, "JOIN is offered again");
    assert.equal(h.elements.get("vs-code-join").hidden, false);
  } finally { h.lobby.cancel(); }
});

// ── DAMAGE: HANDLING is a room rule (#3971) ───────────────────────────────────
test("the host publishes DAMAGE: HANDLING; a guest applies it in memory and keeps its own saved choice", async () => {
  assert.match(SOURCE, /damage: !!G\.raceDamage,/);
  const { h, s } = await connectedGuest();
  try {
    const stored = new Map([["damageHandling", false]]);
    h.G.store = {
      get: (k, d) => (stored.has(k) ? stored.get(k) : d),
      set: (k, v) => { stored.set(k, v); },
      rawDel: (k) => stored.delete(k),
    };
    let on = false;
    Object.defineProperty(h.G, "raceDamage", { get: () => on, set: (v) => { on = v; h.G.store.set("damageHandling", v); }, configurable: true });
    s.deliver("settings", { laps: 5, damage: true });
    assert.equal(h.G.raceDamage, true, "the host's rule applies");
    assert.equal(stored.get("damageHandling"), false, "the guest's saved choice is put back");
    for (const bad of [{ damage: "on" }, { damage: 1 }]) {
      s.deliver("settings", Object.assign({ laps: 9 }, bad));
      assert.equal(h.G.raceLaps, 5, `${JSON.stringify(bad)} must reject the payload whole`);
    }
    s.deliver("settings", { laps: 6 });   // an older host omits it: ours stays
    assert.equal(h.G.raceDamage, true);
  } finally { h.lobby.cancel(); }
});

// ── #6496 pin: the lobby's raceSettings / qualiNet calls ──
// game.js relayed six G rows (setNetRoom, openRaceSetup, onPeerQuali,
// onPeerQualiLive, openQualiForNet, refreshQualiGate) to raceSettings and
// qualiNet; #6496 hands those handles to NetLobby.create directly. The same
// spies sit on BOTH routes (the G rows and the deps bag), so this pin holds the
// call sequence fixed across the carve whichever route the lobby takes.
function relaySpies() {
  // JSON copies: the lobby's objects come from the VM realm (deepEqual compares prototypes).
  const log = [], tag = (a) => a.map((x) => typeof x === "function" ? "fn" : JSON.parse(JSON.stringify(x)));
  const spy = (name) => (...a) => { log.push([name, ...tag(a)]); };
  const raceSettings = { setNetRoom: spy("setNetRoom"), openRaceSetup: spy("openRaceSetup") };
  const qualiNet = {
    onPeerQuali: spy("onPeerQuali"), onPeerQualiLive: spy("onPeerQualiLive"),
    openQualiForNet: spy("openQualiForNet"), refreshQualiGate: spy("refreshQualiGate"),
  };
  return { log, net: { raceSettings, qualiNet }, gProps: Object.assign({}, raceSettings, qualiNet) };
}

test("pin #6496: host room enter, peer laps, EDIT RACE and close reach raceSettings / qualiNet", async () => {
  const spies = relaySpies();
  const { h, made } = await connectedHost({ net: spies.net, gProps: spies.gProps });
  try {
    made[0].deliver("hello", { team: "beta", driver: 0 });
    made[0].deliver("quali", { driverId: "beta:0", t: "71.5" });
    made[0].deliver("qlive", { driverId: "beta:0", t: 8, frac: 0.3 });
    h.click("vs-edit-race");
  } finally { h.lobby.cancel(); }
  assert.deepEqual(spies.log, [
    ["setNetRoom", true],
    ["onPeerQuali", { driverId: "beta:0", t: 71.5 }],
    ["onPeerQualiLive", { driverId: "beta:0", t: 8, frac: 0.3 }],
    ["openRaceSetup"],
    ["setNetRoom", false],
  ]);
});

test("pin #6496: guest friend-quali start, gate refresh and room close reach raceSettings / qualiNet", async () => {
  const spies = relaySpies();
  const { setNetRoom } = spies.gProps;
  const { h, made, closers } = closableHarness({ net: spies.net, gProps: spies.gProps });
  h.G.setNetRoom = h.net.raceSettings.setNetRoom = setNetRoom;   // closableHarness swaps in its own flag recorder
  h.G.raceQuali = true;
  try {
    await h.lobby.join();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(made.length, 1);
    made[0].deliver("hello", { team: "beta", driver: 0, rank: 1 });
    made[0].deliver("settings", initialGuestSettings({ quali: true })); h.lobby.setReady(true);
    made[0].deliver("go", {});
    await new Promise((r) => setImmediate(r));
    assert.equal(h.lobby.qualifying(), true, "friend quali is armed");
    made[0].deliver("quali", { driverId: "beta:0", t: 80 });
    closers[0]("transport");
  } finally { h.lobby.cancel(); }
  assert.deepEqual(spies.log, [
    ["setNetRoom", true],                        // the room opens
    ["setNetRoom", false],                       // GO: the room becomes a qualifying session
    ["openQualiForNet", "fn"],                   // ... whose TO THE GRID calls the lobby back
    ["onPeerQuali", { driverId: "beta:0", t: 80 }],
    ["refreshQualiGate"],                        // the host left: the gate re-reads the field
    ["setNetRoom", false],                       // cancel()
  ]);
});

// #7311: releaseEphemeral() (#6632 L6) had no caller, so a guest that joined a
// room on the host's custom circuit kept that circuit in Tracks.LIST after it
// left. Stub CustomTracks/TrackDef: this pins the lobby's lifecycle, the
// real circuit build is lobby-settings.test.mjs.
test("leaving the room releases the host's custom circuit from Tracks.LIST (#7311)", async () => {
  const { h, s } = await connectedGuest();
  try {
    const ctx = h.context;
    ctx.CustomTracks = { sanitize: (d) => (d && d.pts ? { id: "custom-hash1", name: d.name, pts: d.pts } : null), toRaw: (it) => it };
    ctx.TrackDef = { fromRaw: (raw) => ({ id: raw.id, custom: true }) };
    const before = ctx.Tracks.LIST.length;
    s.deliver("settings", initialGuestSettings({ track: -1, circuit: { name: "Loop", pts: [[0, 0], [1, 0], [1, 1]] }, revision: 1 }));
    assert.equal(ctx.Tracks.LIST.length, before + 1, "the host's circuit was installed");
    assert.equal(h.G.trackIdx, before, "…and picked");
    h.G.netPlay = { active: () => true };   // mid-race: restoreOwnRules must keep the circuit
    h.lobby.cancel();
    assert.equal(ctx.Tracks.LIST.length, before + 1, "never released mid-race");
    h.G.netPlay = { active: () => false };
  } finally { h.lobby.cancel(); }
  assert.equal(h.context.Tracks.LIST.length, 1, "cancel() released the slot");
  assert.equal(h.G.trackIdx, 0, "the guest's own track is back");
});

for (const custom of [false, true]) test(`#7711 row 1: a host that leaves during the race build gives the guest its own rules back when that race ends${custom ? " (the host's custom circuit)" : ""}`, async () => {
  const closers = [];
  const made = [];
  const h = harness({ scanFactory: () => ({ stop() {}, start() {} }), teams: TWO_TEAMS,
    netSession: fakeNetSession(made), transportStatus: "open" });
  h.lobby.setTransportFactory(() => {
    const t = { status: "open", onClose(fn) { closers.push(fn); }, close() { t.status = "closed"; } };
    return t;
  });
  h.G.raceLaps = 3; h.G.difficulty = "normal"; h.G.duel = true;
  const said = [];
  h.G.announce = (msg) => said.push(msg);
  let onStop = null, netStarts = 0;
  h.G.netPlay = {   // NetPlay's contract: an inactive local stop runs the armed hook once
    active: () => false,
    start() { netStarts++; return { ok: true }; }, hostStart() {},
    setOnStop(fn) { onStop = fn; },
    stop(why) { if (why === "local" && onStop) { const f = onStop; onStop = null; f(); } return false; },
  };
  let built = 0;
  h.G.startRace = async () => {
    built++;
    h.context.UiLayers = { inRace: () => false };   // state "count" is set at the END of the build (#14496 A)
    closers[closers.length - 1]("remote");          // the host's last transport closes mid-build
    return { ok: true };
  };
  try {
    await h.lobby.join();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(made.length, 1, "the guest's session was bound");
    const LIST = h.context.Tracks.LIST, ownTracks = LIST.length, ownIdx = h.G.trackIdx;
    if (custom) {
      h.context.CustomTracks = { sanitize: (d) => (d && d.pts ? { id: "custom-hash1", name: d.name, pts: d.pts } : null), toRaw: (it) => it };
      h.context.TrackDef = { fromRaw: (raw) => ({ id: raw.id, custom: true }) };
    }
    made[0].deliver("settings", initialGuestSettings({ laps: 9, difficulty: "hard",
      ...(custom ? { track: -1, circuit: { name: "Loop", pts: [[0, 0], [1, 0], [1, 1]] } } : {}) }));
    assert.equal(h.G.raceLaps, 9, "precondition: the host's rules are in force");
    const roomIdx = h.G.trackIdx;
    if (custom) assert.equal(roomIdx, ownTracks, "precondition: the host's circuit is installed and picked");
    h.lobby.setReady(true);
    made[0].deliver("go", {});
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    assert.equal(built, 1, "the guest built the race");
    assert.equal(netStarts, 0, "nobody left to race: NetPlay never started");
    assert.equal(h.G.raceLaps, 9, "the solo race still runs on the room's rules");
    assert.equal(h.G.trackIdx, roomIdx, "…on the room's circuit");
    if (custom) assert.equal(LIST.length, ownTracks + 1, "…which stays in Tracks.LIST while it is raced");
    h.G.netPlay.stop("local");                      // quit / race again ends that race
    assert.equal(h.G.raceLaps, 3);
    assert.equal(h.G.difficulty, "normal");
    assert.equal(h.G.duel, true, "the guest's solo Duel choice comes back");
    assert.equal(h.G.trackIdx, ownIdx);
    assert.equal(LIST.length, ownTracks, "the host's circuit is released with the race");
    assert.deepEqual(said, ["HOST LEFT — RIVALS NOW AI"], "the player is told why the race is solo");
  } finally { delete h.context.UiLayers; h.lobby.cancel(); }
});

test("the last guest leaving mid-load leaves the host in its race, not back in the pick (#14496 A)", async () => {
  const { h, made, closers } = closableHarness();
  let built = 0; const live = [];
  h.G.startRace = async (room) => {
    built++;
    live.push(room.live());
    closers.at(-1)("remote"); assert.equal(h.status.textContent, "Connection closed.");
    live.push(room.live());
    return { ok: true };
  };
  h.G.netPlay = { active: () => false, start() { assert.fail("no networking without a peer"); }, setOnStop() {} };
  try {
    h.lobby.open(); h.lobby.wire();
    await h.lobby.host();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
    made[0].deliver("hello", { team: "beta", driver: 0 });
    made[0].deliver("ready", { ready: true });
    h.lobby.setReady(true);
    assert.equal(h.lobby.startFromRoom(), true);
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    assert.equal(built, 1);
    assert.deepEqual(live, [true, false], "the emptied room says so, and the solo countdown can pause (#14834)");
    assert.equal(h.elements.get("vsfriend").hidden, true, "the lobby closes behind the solo race");
    assert.equal(h.lobby.status().guests, 0);
  } finally { h.lobby.cancel(); }
});

test("a build that fails after the host left mid-load quits to the menu with the guest's own rules (#14496 A)", async () => {
  const { h, made, closers } = closableHarness();
  let quits = 0;
  h.G.raceLaps = 3;
  h.G.quitToMenu = () => { quits++; };
  h.G.startRace = async () => { closers.at(-1)("remote"); throw new Error("scenery failed"); };
  try {
    h.lobby.open();
    await h.lobby.join();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
    made[0].deliver("settings", initialGuestSettings({ laps: 9 }));
    h.lobby.setReady(true);
    assert.equal(h.elements.get("vsfriend").hidden, false, "no qualifying: the lobby is still up while the race builds");
    made[0].deliver("go", {});
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    assert.equal(quits, 1, "there is no room to go back to");
    assert.equal(h.G.raceLaps, 3);
    assert.equal(h.elements.get("vsfriend").hidden, true);
  } finally { h.lobby.cancel(); }
});

// ── every RULES row applies and restores (#7929 B): applySettings and restoreOwnRules loop RULES ──
test("a guest applies and restores every RULES row", async () => {
  const { h, s } = await connectedGuest({ receiveSettings: false });
  const RULES = Array.from(h.context.LobbySettings.RULES, (r) => Array.from(r));
  const wire = { track: 0, laps: 11, quali: true, grid: "random", changeable: true, weather: "wet", tod: "night", difficulty: "hard",
    tyres: "high", reliab: "high", dirtyAir: "cfd", aiPace: "catchup", damage: true, seed: 4242, round: 9 };
  assert.deepEqual(RULES.map((r) => r[0]).sort(), Object.keys(wire).sort(), "the fixture names every RULES wire key");
  const stored = new Map();
  h.G.store = { get: (k, d) => (stored.has(k) ? stored.get(k) : d), set: (k, v) => stored.set(k, v), rawDel: (k) => stored.delete(k) };
  h.context.PhysicsConsts = { DirtyAir: { isLevel: () => true } };
  h.context.AiBand = { isMode: () => true };
  const own = {};
  for (const [name, prop] of RULES) { if (name !== "track") h.G[prop] = own[prop] = name === "quali" || name === "changeable" || name === "damage" ? false : "own-" + name; }
  h.G.raceLaps = 3; own.raceLaps = 3; h.G.seed = 77; own.seed = 77; h.G.raceRound = 1; own.raceRound = 1;
  try {
    s.deliver("settings", initialGuestSettings(wire));
    for (const [name, prop] of RULES) if (name !== "track") assert.equal(h.G[prop], wire[name], `${name} -> G.${prop} applied`);
  } finally { h.lobby.cancel(); }
  for (const [name, prop] of RULES) if (name !== "track") assert.equal(h.G[prop], own[prop], `G.${prop} restored`);
});

test("a room carries the host's WIND: applied for the room, never saved, the guest's own level back after (#14495)", async () => {
  const { h, s } = await connectedGuest({ receiveSettings: false });
  let level = "real";
  h.context.Wind = { isLevel: (v) => v === "off" || v === "real", level: () => level, setLevel: (v) => (level = v) };
  const writes = [];
  h.G.store = { get: (k, d) => d, set: (k) => writes.push(k), rawDel() {} };
  try {
    s.deliver("settings", initialGuestSettings({ wind: "off" }));
    assert.equal(level, "off", "the guest races in the host's still air");
    s.deliver("settings", initialGuestSettings({ wind: "real", revision: 1 }));
    assert.equal(level, "real");
    assert.ok(h.elements.get("vs-race-note").textContent.startsWith("Host changed Wind."), "the room names the change");
    s.deliver("settings", initialGuestSettings({ wind: "off", revision: 2 }));
    s.deliver("settings", initialGuestSettings({ revision: 3 }));
    assert.equal(level, "off", "a payload without wind keeps the current level");
  } finally { h.lobby.cancel(); }
  assert.equal(level, "real", "the guest's own level is restored");
  assert.ok(!writes.includes("wind"), "the room never touches the saved WIND");
});

// ── OVERALL SPEED (#16043 N1): the host's pace rules the room ─────────────────
// G.PACE here is game.js's own accessor, run in the lobby's realm: the setter is what a slider or a preset hits mid-race.
function livePace(h, own) {
  const accessor = gameSource().split("\n").find((l) => l.startsWith("  get PACE() ") && l.includes("set PACE(v)"));
  h.context.driveTune = Object.assign(h.net.driveTune, { PACE: own }); h.context.GameCams = { init() {} }; h.context.vTop = () => 1;
  const g = vm.runInContext("({ " + accessor + " })", h.context, { filename: absSrc(GAME_REL) });
  Object.defineProperty(h.G, "PACE", Object.assign(Object.getOwnPropertyDescriptor(g, "PACE"), { configurable: true }));
  const slider = { disabled: false };   // the slider itself: steer-presets.test.mjs
  h.context.SteerTuning = { roomPace(v) { slider.disabled = !!v; } };
  return slider;
}

test("#16043 N1: a guest races at the host's OVERALL SPEED and gets its own back on leave", async () => {
  const { h, s } = await connectedGuest({ receiveSettings: false });
  const slider = livePace(h, 1.2), writes = [];
  h.G.store = { get: (k, d) => d, set: (k) => writes.push(k), rawDel() {} };
  try {
    s.deliver("settings", initialGuestSettings({ pace: 0.84 }));
    assert.equal(h.G.PACE, 0.84, "the host's pace moves the guest's car");
    assert.equal(slider.disabled, true, "the slider is off while the room rules it");
    h.G.PACE = 1.26;   // a driving preset re-applies the saved slider
    assert.equal(h.G.PACE, 0.84, "nothing on this phone moves the room's pace");
    s.deliver("settings", initialGuestSettings({ pace: 1, revision: 1 }));
    assert.equal(h.G.PACE, 1);
    assert.ok(h.elements.get("vs-race-note").textContent.startsWith("Host changed Overall speed."), "the room names the change");
    for (const bad of ["1", 0, -1, 9, true]) {
      s.deliver("settings", initialGuestSettings({ pace: bad, laps: 9, revision: 2 }));
      assert.equal(h.G.raceLaps, 3, `pace ${JSON.stringify(bad)} rejects the payload whole`);
      assert.equal(h.G.PACE, 1);
    }
  } finally { h.lobby.cancel(); }
  assert.equal(h.G.PACE, 1.26, "the guest's own latest value is back");
  assert.equal(slider.disabled, false);
  assert.equal(writes.indexOf("pace"), -1, "the room never touches the saved slider");
  h.G.PACE = 1.1;
  assert.equal(h.G.PACE, 1.1, "and the slider is the player's again");
});

test("#16043 N1: an older host sends no pace, and the guest keeps its own", async () => {
  const { h, s } = await connectedGuest({ receiveSettings: false });
  const slider = livePace(h, 1.2);
  try {
    s.deliver("settings", initialGuestSettings());
    h.lobby.setReady(true);
    assert.equal(h.lobby.roomState().selfReady, true, "the room still works without the field");
    assert.equal(h.G.PACE, 1.2);
    assert.equal(slider.disabled, false);
    h.G.PACE = 1.1;
    assert.equal(h.G.PACE, 1.1);
  } finally { h.lobby.cancel(); }
});

test("#16043 N1: the host publishes its pace, a change clears READY, and the race holds it", async () => {
  const h = await readyHostRoom();
  const slider = livePace(h, 0.84);
  let stop = null;
  h.G.startRace = async () => ({ ok: true });
  h.G.netPlay = { start: (o) => { stop = o.onStop; return { ok: true }; }, hostStart() {} };
  const settings = () => h.fixtureSession.sent.filter((m) => m.t === "settings").at(-1).d;
  const ready = () => { h.fixtureSession.deliver("ready", { ready: true, revision: settings().revision }); h.lobby.setReady(true); };
  try {
    h.lobby.roomChanged("rules"); ready();
    assert.equal(settings().pace, 0.84);
    h.G.PACE = 1;   // the host may still move it in the room
    assert.equal(h.lobby.startFromRoom(), false, "guests must see the new speed first");
    assert.equal(settings().pace, 1);
    ready();
    assert.equal(h.lobby.startFromRoom(), true);
    await settle(h);
    h.G.PACE = 1.3;
    assert.equal(h.G.PACE, 1, "the host cannot speed up its own car mid-race either");
    assert.equal(slider.disabled, true);
    stop();
    assert.equal(h.G.PACE, 1.3, "its own value rules again after the race");
    assert.equal(slider.disabled, false);
  } finally { h.lobby.cancel(); }
});

test("the host publishes its WIND level (#14495)", async () => {
  const made = [];
  const h = harness({ scanFactory: () => ({ stop() {}, start() {} }), teams: TWO_TEAMS,
    netSession: fakeNetSession(made), transportStatus: "open" });
  h.context.Wind = { isLevel: () => true, level: () => "off", setLevel() {} };
  try {
    h.lobby.wire();
    await h.lobby.host();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(made[0].sent.find((m) => m.t === "settings")?.d.wind, "off");
  } finally { h.lobby.cancel(); }
});

test("#10474 row 2: a startRace that throws with the lobby still up leaves START enabled, not greyed", async () => {
  // startFromRoom greys START (starting = true) before the build. The catch cleared `starting` but never
  // re-rendered the room, so START stayed disabled over a lobby saying "Could not start the race".
  const made = [];
  const h = harness({ scanFactory: () => ({ stop() {}, start() {} }), teams: TWO_TEAMS,
    netSession: fakeNetSession(made), transportStatus: "open" });
  const start = { id: "vs-start", hidden: true, textContent: "", title: "", setAttribute(k, v) { this[k] = v; } };
  h.elements.set("vs-start", start);
  let quits = 0;
  h.G.quitToMenu = () => { quits++; };
  h.G.startRace = async () => { throw new Error("build exploded"); };
  h.G.netPlay = { start: () => ({ ok: true }), hostStart() {} };
  try {
    h.lobby.wire();
    await h.lobby.host();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && !made.length; i++) await new Promise((r) => setTimeout(r, 50));
    made[0].deliver("hello", { team: "beta", driver: 0 });
    made[0].deliver("ready", { ready: true });
    h.lobby.setReady(true);
    h.elements.get("vsfriend").hidden = false;          // the room is on screen when the build throws
    assert.equal(h.lobby.startFromRoom(), true, "host starts the race");
    assert.equal(start["aria-disabled"], "true", "START greys while the build runs");
    for (let i = 0; i < 40 && !/Could not start/.test(h.status.textContent); i++) await new Promise((r) => setTimeout(r, 25));
    assert.equal(h.status.textContent, "Could not start the race: build exploded");
    assert.equal(quits, 0, "the visible room stays up");
    assert.equal(start["aria-disabled"], "false", "START is pressable again for a retry");
  } finally { h.lobby.cancel(); }
});

// #14762: renderRoom() replaces every roster row, so a focused CODES MATCH / Remove
// button was destroyed. mini-dom nodes stand in for the parts focus depends on.
function focusableRoom(h) {
  const dom = makeDom(), doc = h.context.document, isFrag = new WeakSet();
  const make = (tag) => {
    const el = dom.makeElement(tag), append = el.appendChild;
    el.appendChild = (c) => { if (isFrag.has(c)) c.children.splice(0).forEach(append); else append(c); return c; };
    return el;
  };
  doc.createElement = make;
  doc.createDocumentFragment = () => { const f = make("frag"); isFrag.add(f); return f; };
  // As a browser: a removed node is not the active element.
  Object.defineProperty(doc, "activeElement", { get: () => (dom.document.activeElement?.isConnected ? dom.document.activeElement : dom.body) });
  for (const id of ["vs-roster", "vs-ready", "vs-edit-car", "vs-race-summary", "vs-start", "vs-invite-more"]) {
    const el = make(id === "vs-roster" ? "ul" : "button");
    el.id = id; dom.body.appendChild(el); h.elements.set(id, el);
  }
}

test("a roster repaint keeps focus on the same player's button, else on READY (#14762)", async () => {
  const { h, made } = await connectedHost({ prepare: focusableRoom,
    rendezvous: { usingPrivateRelay: () => false, verifyFor: async () => "1234" } });
  const doc = h.context.document, roster = h.elements.get("vs-roster"), ready = h.elements.get("vs-ready");
  const buttons = (kind) => roster.querySelectorAll("button").filter((b) => b.dataset[kind] != null);
  try {
    await h.lobby.inviteAnother();
    await h.lobby.host();
    h.lobby.watchForOpen();
    for (let i = 0; i < 40 && made.length < 2; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(made.length, 2);
    made[0].deliver("hello", { team: "beta", driver: 0 });
    made[1].deliver("hello", { team: "beta", driver: 1 });
    assert.equal(buttons("rosterRemove").length, 2);
    assert.equal(buttons("verifyConfirm").length, 2);

    const [first, second] = buttons("rosterRemove");
    const [confirm1] = buttons("verifyConfirm");
    second.focus();
    made[0].deliver("ready", { ready: true, revision: 0 });      // another player's change repaints the room
    assert.equal(second.isConnected, false, "the row really was rebuilt");
    assert.equal(doc.activeElement.dataset.rosterRemove, second.dataset.rosterRemove);

    // The first player's CODES MATCH goes, so every later button moves up one place: still the same player.
    confirm1.dispatchEvent({ type: "click" });
    assert.equal(buttons("verifyConfirm").length, 1);
    assert.equal(doc.activeElement.dataset.rosterRemove, second.dataset.rosterRemove);

    // A CODES MATCH that survives another player's change keeps focus too.
    buttons("verifyConfirm")[0].focus();
    made[0].deliver("ready", { ready: false, revision: 0 });
    assert.equal(doc.activeElement.dataset.verifyConfirm, second.dataset.rosterRemove);

    // The player's own press removes the pressed button: READY, never a Remove button.
    const confirm2 = buttons("verifyConfirm")[0];
    confirm2.focus(); confirm2.dispatchEvent({ type: "click" });
    assert.equal(doc.activeElement, ready);

    // Remove goes disabled while the guest is being evicted: not a usable home for focus.
    const remove = buttons("rosterRemove").find((b) => b.dataset.rosterRemove === first.dataset.rosterRemove);
    remove.focus(); remove.dispatchEvent({ type: "click" });
    assert.equal(doc.activeElement, ready);

    // Focus outside the roster is left alone.
    const car = h.elements.get("vs-edit-car");
    car.focus(); h.lobby.roomChanged("car");
    assert.equal(doc.activeElement, car);
  } finally { h.lobby.cancel(); }
});

test("START and INVITE ANOTHER stay focusable while unavailable, and a press then does nothing (#14823)", async () => {
  const { h, made } = await connectedHost({ prepare: focusableRoom });
  const doc = h.context.document, start = h.elements.get("vs-start"), invite = h.elements.get("vs-invite-more");
  const gos = () => made.flatMap((s) => s.sent).filter((m) => m.t === "go").length;
  const off = (b) => { assert.ok(!b.disabled, "native disabled drops focus: " + b.id); return b.getAttribute("aria-disabled") === "true"; };
  let release;
  h.G.startRace = () => new Promise((_, reject) => { release = reject; });
  h.G.netPlay = { start: () => ({ ok: true }), hostStart() {} };
  try {
    const guestReady = (ready) => made[0].deliver("ready", { ready, revision: made[0].sent.filter((m) => m.t === "settings").at(-1)?.d.revision ?? 0 });
    made[0].deliver("hello", { team: "beta", driver: 0 });
    guestReady(true); h.lobby.setReady(true);
    assert.equal(off(start), false);
    start.focus();
    guestReady(false);                               // a guest's change takes START away under the host's focus
    assert.equal(off(start), true);
    assert.equal(h.lobby.startFromRoom(), false);
    assert.equal(gos(), 0, "a press while not ready sends no GO");
    guestReady(true);
    h.elements.get("vsfriend").hidden = false;
    assert.equal(h.lobby.startFromRoom(), true);
    assert.equal(off(start), true);
    assert.equal(h.lobby.startFromRoom(), false);
    assert.equal(gos(), 1, "a second press sends no second GO");
    release(new Error("build failed"));
    for (let i = 0; i < 40 && off(start); i++) await new Promise((r) => setTimeout(r, 25));
    assert.equal(off(start), false);
    assert.equal(doc.activeElement, start);
    assert.equal(off(invite), false);
  } finally { h.lobby.cancel(); }
});

test("a room that fills up keeps focus on INVITE ANOTHER, which then opens nothing (#14823)", async () => {
  const { h, made } = await connectedHost({ prepare: focusableRoom });
  const doc = h.context.document, invite = h.elements.get("vs-invite-more");
  try {
    for (let n = 2; n <= 3; n++) {
      await h.lobby.inviteAnother();
      await h.lobby.host();
      h.lobby.watchForOpen();
      if (n === 3) invite.focus();
      for (let i = 0; i < 40 && made.length < n; i++) await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(made.length, 3);
    assert.equal(invite.textContent, "ROOM FULL (4 PLAYERS)");
    assert.ok(!invite.disabled, "native disabled drops focus");
    assert.equal(invite.getAttribute("aria-disabled"), "true");
    assert.equal(doc.activeElement, invite);
    assert.equal((await h.lobby.inviteAnother()).ok, false);
    assert.equal(h.elements.get("vs-room").hidden, false, "the room stays up");
  } finally { h.lobby.cancel(); }
});

test("a refused START press asks for no tilt permission, an accepted one asks once (#14856)", async () => {
  const { h, made } = await connectedHost({ prepare: focusableRoom });
  const start = h.elements.get("vs-start");
  let tilts = 0;
  h.G.getSteerMode = () => "tilt";
  h.G.enableTilt = () => { tilts++; };
  h.G.startRace = () => new Promise(() => {});
  h.G.netPlay = { start: () => ({ ok: true }), hostStart() {} };
  try {
    made[0].deliver("hello", { team: "beta", driver: 0 });
    h.elements.get("vsfriend").hidden = false;
    assert.equal(start.onclick(), false, "nobody is ready");
    assert.equal(tilts, 0, "a refused press asks for no tilt");
    made[0].deliver("ready", { ready: true, revision: made[0].sent.filter((m) => m.t === "settings").at(-1)?.d.revision ?? 0 });
    h.lobby.setReady(true);
    assert.equal(start.onclick(), true);
    assert.equal(tilts, 1, "the press that starts the race asks");
    assert.equal(start.onclick(), false, "already starting");
    assert.equal(tilts, 1, "a press while starting asks for no tilt");
  } finally { h.lobby.cancel(); }
});
