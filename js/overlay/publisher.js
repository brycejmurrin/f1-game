/* Apex 26 — OverlayPublisher: the game page's half of the stream overlay.
   Samples window.__apex (field, info, sectorState) at 4 Hz on a timer, never in the
   frame loop, and taps #announce with a MutationObserver for captions. Read-only:
   no car writes, no physics reads, and it runs only while an overlay is listening
   (OverlayBridge.host). js/game.js does not know it exists. */
const OverlayPublisher = (function () {
  "use strict";

  const TICK_MS = 250, BATTLE_S = 1;   // Broadcast's battle threshold (js/race/broadcast.js BATTLE_S)
  // The seq of the newest frame the live publisher built (0: none yet). A test
  // that changes the field reads it in the same turn, then waits for a frame
  // past it instead of guessing the 4 Hz cadence with wall time.
  let latest = 0;

  function css(rgb) {
    return Array.isArray(rgb) && rgb.length >= 3 ? "rgb(" + rgb.slice(0, 3).map((v) => Math.round(Math.max(0, Math.min(1, +v || 0)) * 255)).join(",") + ")" : "";
  }
  // The team's one on-screen colour (Teams.ink, #16624), memoised per team id. The memo is cleared when the table (its
  // identity or length) changes; a hit re-checks the slot, color and color2 (`ink` is fixed data), so a livery edit in place still shows.
  const memo = new Map();
  let memoTeams = null, memoLen = -1;
  const same = (a, b) => a && b ? a[0] === b[0] && a[1] === b[1] && a[2] === b[2] : !a && !b;
  const copy = (c) => c?.slice?.(0, 3);
  function teamColour(teamId, teams) {
    if (!Array.isArray(teams)) return "";
    if (teams !== memoTeams || teams.length !== memoLen) { memo.clear(); memoTeams = teams; memoLen = teams.length; }
    const m = memo.get(teamId), t = m && m.i >= 0 ? teams[m.i] : null;
    if (m && (m.i < 0 || (t && t === m.t && t.id === teamId && same(t.color, m.a) && same(t.color2, m.b)))) return m.s;
    const i = teams.findIndex((x) => x && x.id === teamId), hit = i >= 0 ? teams[i] : null;
    const str = css(hit?.color) && css(Teams.ink(hit));
    memo.set(teamId, { i, t: hit, a: copy(hit?.color), b: copy(hit?.color2), s: str });
    return str;
  }

  // THE BATTLE from the brief rows' own intervals. field() brief rows carry no
  // progress or speed, so OverlayFeed's progress scan saw 0 for every car and
  // called P1·P2 a 0.00 s fight at any real gap. Same pick as Broadcast.battles:
  // the closest running pair under BATTLE_S, tighter and further up the order first.
  function battleOf(rows) {
    let best = null, score = 1 / 0;
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1], b = rows[i];
      if (!a || !b || a.retired || b.retired || a.inPit || b.inPit) continue;
      const g = b.intervalS;
      if (!Number.isFinite(g) || g < 0 || g >= BATTLE_S) continue;
      const sc = g + i * 0.08;
      if (sc < score) { score = sc; best = { ahead: String(a.code || a.id || "—"), behind: String(b.code || b.id || "—"), gapS: +g.toFixed(3) }; }
    }
    return best;
  }

  // One OverlayFeed.frame input from the __apex reads. Pure: every source is passed in.
  function input(src) {
    const field = src.field && Array.isArray(src.field.positions) ? src.field : null;
    const info = src.info || {};
    const sec = src.sectors || null;
    // A tower only in a session: quitToMenu leaves the finished race's cars in
    // __apex.field(), so the menus would keep the last race's tower (#7406).
    const state = info.state || (field && field.raceState) || "idle";
    const inSession = state === "race" || state === "count" || state === "results";
    const ranked = field && inSession ? field.positions.map((r) => ({ pos: r.pos, code: r.code, team: teamColour(r.team, src.teams), intervalS: r.pos === 1 ? null : r.intervalS, gapToLeaderS: r.pos === 1 ? null : r.gapToLeaderS, isPlayer: r.isPlayer, pit: !!r.inPit, out: !!r.retired })) : [];
    return { seq: src.seq | 0, t: field ? field.t : 0, host: String(src.host || ""), state,
      track: info.track || null, lap: field && field.player ? field.player.lap : 0,
      laps: (field && field.lapsTarget) || info.lapsTarget || 0, ranked,
      battle: field && inSession ? battleOf(field.positions) : null,
      sectorLast: inSession && sec && sec.last, sectorBests: inSession && sec && sec.bests,
      fieldSectorBests: inSession && sec && sec.fieldBest, caption: src.caption || null };
  }

  // THE CAPTION TAP. showAnnounce fills #announce-num / -who / -text and
  // dataset.kind; every visible change is a new caption id, a hidden card is null.
  function tapCaptions(doc, onCaption, Observer) {
    const box = doc && doc.getElementById && doc.getElementById("announce");
    const Obs = Observer || (typeof MutationObserver === "function" ? MutationObserver : null);
    if (!box || !Obs) return null;
    const part = (id) => { const el = doc.getElementById(id); return el ? String(el.textContent || "").trim() : ""; };
    let n = 0, last = "";
    const read = () => {
      const shown = !box.hidden && !box.classList.contains("hidden") && (part("announce-text") || part("announce-who"));
      if (!shown) { if (last) { last = ""; onCaption(null); } return; }
      const c = { n: part("announce-num") || null, who: part("announce-who"), text: part("announce-text"), kind: box.dataset.kind || "" };
      const key = [c.n, c.who, c.text, c.kind].join("|");
      if (key === last) return;
      last = key; onCaption(Object.assign(c, { id: "a" + ++n }));
    };
    const obs = new Obs(read);
    obs.observe(box, { childList: 1, subtree: 1, characterData: 1, attributes: 1, attributeFilter: ["hidden", "class", "data-kind"] });
    read();
    return { read, disconnect: () => obs.disconnect() };
  }

  // Publish while a bridge reports listeners. deps: { bridge, apex(), document,
  // teams, timers }. Returns { tick, stop } (tick is exposed for tests).
  function start(deps) {
    const timers = deps.timers || { setInterval: (fn, ms) => setInterval(fn, ms), clearInterval: (id) => clearInterval(id) };
    const differ = OverlayFeed.createDiffer();
    // Seq continues from the last publish: onPeers re-runs start() under the same bridge.id, and an overlay
    // kept open through the stop drops every frame at or below its floor (#9142).
    let seq = latest, caption, stopped = 0;
    const tap = tapCaptions(deps.document, (c) => { caption = c; });
    function tick() {
      // Expire silent peers before the __apex gate. report() otherwise runs only on an incoming message,
      // so a crashed overlay tab kept this loop alive when the agent surface had not loaded (#10876).
      // That expiry can stop this publisher (onPeers(0)): no patch goes out after stop.
      if (!deps.bridge.peers() || stopped) return null;
      const apex = deps.apex();
      if (!apex) return null;
      let field, info, sectors;
      try { field = apex.field(); } catch (_) { /* not ready: no track */ }
      try { info = apex.info(); } catch (_) { /* not ready */ }
      try { sectors = apex.sectorState(); } catch (_) { /* not ready */ }
      if (deps.bridge.takeFresh()) differ.reset();
      // Transient __apex.field() failures ({ ok:false }) used to map to an empty
      // ranked list and wipe the tower for a tick. Hold the last good publish.
      if (field && field.ok === false) return null;
      latest = ++seq;
      const patch = differ.next(OverlayFeed.frame(input({ seq, host: deps.bridge.id, field, info, sectors, caption, teams: deps.teams })), Date.now());
      if (patch) deps.bridge.send(patch);
      return patch;
    }
    const timer = timers.setInterval(tick, TICK_MS);
    return { tick, stop() { stopped = 1; timers.clearInterval(timer); if (tap) tap.disconnect(); } };
  }

  // GAME PAGE BOOT: listen for overlays; on the first one, make sure __apex is
  // loaded (GameMetrics holds game.js's memoised loader) and publish; stop at none.
  function boot() {
    if (typeof document === "undefined" || !document.getElementById("announce") || typeof OverlayBridge === "undefined") return null;
    let pub = null, askedFor, failed;
    const loader = () => (typeof GameMetrics !== "undefined" && GameMetrics.agentLoader && GameMetrics.agentLoader()) || null;
    // An overlay that connects before game.js installs the loader (boot) has none to ask: the tick asks once it exists.
    // The loader is one memoised function that resolves even when the fetch failed (lazy-bundles swallows it), so a
    // load that settles with no __apex is marked failed: the tick never re-asks it (no 4 Hz retry storm), a peer
    // hello (retry) does (#11347).
    const ask = (retry) => {
      const load = window.__apex ? null : loader();
      if (!load || (load === askedFor && !(retry && load === failed))) return Promise.resolve();
      askedFor = load; failed = null;
      return Promise.resolve().then(load).catch(() => {}).then(() => {
        if (!window.__apex) { failed = load; Log.warn("ui", "overlay: the agent surface did not load"); }
      });
    };
    const apex = () => window.__apex || (ask(), null);
    let bridge = null, hid = 0;
    const onPeers = (n) => {
      if (hid || !bridge) return;
      if (!n) { if (pub) { pub.stop(); pub = null; } return; }
      const p = ask(true);
      if (!pub) p.then(() => {
        if (!hid && !pub && bridge && bridge.peers()) pub = start({ bridge, apex, document, teams: typeof Teams !== "undefined" ? Teams.LIST : [] });
      });
    };
    const openHost = () => { hid = 0; bridge = OverlayBridge.host({ onPeers }); };
    const shut = () => { if (hid) return; hid = 1; if (pub) { pub.stop(); pub = null; } if (bridge) { bridge.close(); bridge = null; } };
    openHost();
    if (window.addEventListener) {
      window.addEventListener("pagehide", shut);
      window.addEventListener("pageshow", (e) => { if (e && e.persisted && hid) openHost(); });
    }
  }

  return Object.freeze({ TICK_MS, BATTLE_S, lastSeq: () => latest, css, battleOf, input, tapCaptions, start, boot });
})();
Object.freeze(OverlayPublisher);
if (typeof document !== "undefined" && !document.querySelector('main#overlay[role="region"]')) OverlayPublisher.boot();
