/* Apex 26 — OverlayPublisher: the game page's half of the stream overlay.
   Samples window.__apex (field, info, sectorState) at 4 Hz on a timer, never in the
   frame loop, and taps #announce with a MutationObserver for captions. Read-only:
   no car writes, no physics reads, and it runs only while an overlay is listening
   (OverlayBridge.host). js/game.js does not know it exists. */
const OverlayPublisher = (function () {
  "use strict";

  const TICK_MS = 250;
  const BATTLE_S = 1.0;   // Broadcast's battle threshold (js/race/broadcast.js BATTLE_S)
  // The seq of the newest frame the live publisher built (0: none yet). A test
  // that changes the field reads it in the same turn, then waits for a frame
  // past it instead of guessing the 4 Hz cadence with wall time.
  let latest = 0;

  function css(rgb) {
    return Array.isArray(rgb) && rgb.length >= 3
      ? "rgb(" + rgb.slice(0, 3).map((v) => Math.round(Math.max(0, Math.min(1, +v || 0)) * 255)).join(",") + ")" : "";
  }
  // Memo per team id, cleared when the table (its identity or length) changes; a hit
  // re-checks the slot and the three colour channels, so a livery edit in place still shows.
  const memo = new Map();
  let memoTeams = null, memoLen = -1;
  function teamColour(teamId, teams) {
    if (!Array.isArray(teams)) return "";
    if (teams !== memoTeams || teams.length !== memoLen) { memo.clear(); memoTeams = teams; memoLen = teams.length; }
    const m = memo.get(teamId), t = m && m.i >= 0 ? teams[m.i] : null, c = t && t.color;
    if (m && (m.i < 0 || (t === m.t && t.id === teamId && c === m.c && Array.isArray(c) && c[0] === m.r && c[1] === m.g && c[2] === m.b))) return m.s;
    const i = teams.findIndex((x) => x && x.id === teamId), hit = i >= 0 ? teams[i] : null, col = hit && hit.color;
    const arr = Array.isArray(col);
    const str = hit ? css(col) : "";
    memo.set(teamId, { i, t: hit, c: col, r: arr ? col[0] : NaN, g: arr ? col[1] : NaN, b: arr ? col[2] : NaN, s: str });
    return str;
  }

  // THE BATTLE from the brief rows' own intervals. field() brief rows carry no
  // progress or speed, so OverlayFeed's progress scan saw 0 for every car and
  // called P1·P2 a 0.00 s fight at any real gap. Same pick as Broadcast.battles:
  // the closest running pair under BATTLE_S, tighter and further up the order first.
  function battleOf(rows) {
    let best = null, score = Infinity;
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
    const ranked = field && inSession ? field.positions.map((r) => ({
      pos: r.pos, code: r.code, team: teamColour(r.team, src.teams),
      intervalS: r.pos === 1 ? null : r.intervalS, gapToLeaderS: r.pos === 1 ? null : r.gapToLeaderS,
      isPlayer: r.isPlayer, pit: !!r.inPit, out: !!r.retired,
    })) : [];
    return {
      seq: src.seq | 0, t: field ? field.t : 0, host: String(src.host || ""),
      state,
      track: info.track || null,
      lap: field && field.player ? field.player.lap : 0,
      laps: (field && field.lapsTarget) || info.lapsTarget || 0,
      ranked,
      battle: field && inSession ? battleOf(field.positions) : null,
      sectorLast: inSession && sec && sec.last,
      sectorBests: inSession && sec && sec.bests,
      fieldSectorBests: inSession && sec && sec.fieldBest,
      caption: src.caption || null,
    };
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
      last = key;
      onCaption(Object.assign(c, { id: "a" + ++n }));
    };
    const obs = new Obs(read);
    obs.observe(box, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["hidden", "class", "data-kind"] });
    read();
    return { read, disconnect: () => obs.disconnect() };
  }

  // Publish while a bridge reports listeners. deps: { bridge, apex(), document,
  // teams, timers }. Returns { tick, stop } (tick is exposed for tests).
  function start(deps) {
    const timers = deps.timers || {
      setInterval: (fn, ms) => setInterval(fn, ms),
      clearInterval: (id) => clearInterval(id),
    };
    const differ = OverlayFeed.createDiffer();
    // Seq continues from the last publish: onPeers re-runs start() under the same bridge.id, and an overlay
    // kept open through the stop drops every frame at or below its floor (#9142).
    let seq = latest, caption = null, stopped = false;
    const tap = tapCaptions(deps.document, (c) => { caption = c; });
    function tick() {
      // Expire silent peers before the __apex gate. report() otherwise runs only on an incoming message,
      // so a crashed overlay tab kept this loop alive when the agent surface had not loaded (#10876).
      // That expiry can stop this publisher (onPeers(0)): no patch goes out after stop.
      if (typeof deps.bridge.peers === "function" && deps.bridge.peers() === 0) return null;
      if (stopped) return null;
      const apex = deps.apex();
      if (!apex) return null;
      let field = null, info = null, sectors = null;
      try { field = apex.field(); } catch (_) { /* not ready: no track */ }
      try { info = apex.info(); } catch (_) { /* not ready */ }
      try { sectors = apex.sectorState(); } catch (_) { /* not ready */ }
      if (deps.bridge.takeFresh()) differ.reset();
      // Transient __apex.field() failures ({ ok:false }) used to map to an empty
      // ranked list and wipe the tower for a tick. Hold the last good publish.
      if (field && field.ok === false) return null;
      latest = ++seq;
      const frame = OverlayFeed.frame(input({ seq, host: deps.bridge.id, field, info, sectors, caption, teams: deps.teams }));
      const patch = differ.next(frame, Date.now());
      if (patch) deps.bridge.send(patch);
      return patch;
    }
    const timer = timers.setInterval(tick, TICK_MS);
    return {
      tick,
      stop() { stopped = true; timers.clearInterval(timer); if (tap) tap.disconnect(); },
    };
  }

  // GAME PAGE BOOT: listen for overlays; on the first one, make sure __apex is
  // loaded (GameMetrics holds game.js's memoised loader) and publish; stop at none.
  function boot() {
    if (typeof document === "undefined" || !document.getElementById("announce") || typeof OverlayBridge === "undefined") return null;
    let pub = null, askedFor = null, failed = null;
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
        if (window.__apex) return;
        failed = load;
        Log.warn("ui", "overlay: the agent surface did not load");
      });
    };
    const apex = () => { if (window.__apex) return window.__apex; ask(); return null; };
    const bridge = OverlayBridge.host({
      onPeers(n) {
        if (n > 0 && pub) ask(true);
        else if (n > 0) {
          ask(true).then(() => {
            if (pub || bridge.peers() === 0) return;
            Log.info("ui", "overlay listener connected: publishing");
            pub = start({ bridge, apex, document,
              teams: typeof Teams !== "undefined" ? Teams.LIST : [] });
          });
        } else if (n === 0 && pub) {
          pub.stop(); pub = null;
          Log.info("ui", "overlay listeners gone: stopped publishing");
        }
      },
    });
    return bridge;
  }

  return Object.freeze({ TICK_MS, BATTLE_S, lastSeq: () => latest, css, battleOf, input, tapCaptions, start, boot });
})();
Object.freeze(OverlayPublisher);
if (typeof document !== "undefined" && !document.querySelector('main#overlay[role="region"]')) OverlayPublisher.boot();
