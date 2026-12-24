/* Apex 26 — SimDrill: the runtime the strategy drills share (#6559 kind "sim", steps 16-17; design #6554 §0).
   A strategy drill is a DECISION game: the race is held, the player makes a call, and DrillFork (js/race/drill-fork.js)
   RUNS every option from the same saved world; the card shows what each call was worth. No number is invented: each
   one is a branch's own lap times. Bryce's decision 3 (#6559): the AI drives your car while you make the calls, so
   "your car" is the drill race's AI car and every call goes through the production pit API (DrillFork's decisions,
   the AI pit wall's own plan); the player's car waits parked on the run-off, because the session ends without it.
   THE LIVE RACE IS HELD the whole drill (G.agentCtl.freeze: the frame keeps rendering, physics never steps), so a
   branch's ticks are the only ticks: DrillFork's rule that the host holds live play while a job runs. Branches are
   time-sliced from a frame callback (SLICE_MS of sim per frame), never from inside G.update. sync(true) (tests)
   makes drain() run the queue in one call instead.
   panel() is the drill's one decision card: a top-centre status block plus two big thumb buttons at the bottom
   corners (64 px, inside the safe areas, #6554 §1.3); keys name each button. Read-only on the cars: a drill writes
   car state only in its own placement (begin() and the round staging that replays it from the captured base).
   THE ARC NEVER REACHES THE DRIVER: nothing here reads curvature or the racing line; the AI's own law drives.
   LAZY_LEARN; DrillFork is its own bundle (LAZY_DRILL_FORK), loaded here on the first sim drill. */
const SimDrill = (function () {
  "use strict";

  // No pedal. Brake held at a standstill is reverse, so the parked car backed onto the road (#8338 m7).
  const PARK = Object.freeze({ steer: 0, throttle: false, brake: false });
  const PARK_X = 20;        // m: the player's car waits off the road, clear of the drill car's line
  const SLICE_MS = 8;       // sim wall time per frame: the phone stays responsive while a branch runs
  let syncMode = false;

  async function ensureFork() {
    if (typeof DrillFork !== "undefined") return true;
    if (typeof ScriptLoader === "undefined" || typeof ApexRoster === "undefined") return false;
    await ScriptLoader.create().load(ApexRoster.LAZY_DRILL_FORK, [], { strict: true }).catch(() => false);
    return typeof DrillFork !== "undefined";
  }
  const frame = (f) => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(f) : setTimeout(f, 0));

  /** Placement (a begin()-time write): park the player, put `you` on `lap` with `wear` on its set, `beforePitM`
   *  metres short of the pit entry at speed. The fuel load follows the lap (fuelLap), the set dates from lap 1. */
  function place(G, you, o) {
    const L = G.track.total, p = G.player;
    p.x = p.xVis = p.rPrevX = PARK_X;
    p.speed = 0;
    // The bicycle reads px/pz, not x. Left at the grid pose, the first branch tick
    // projects the car back onto the road (x 20 → 2.8) and into the field (#8338 m7).
    RealRace.seatOnRoad(G.track, p);
    const entry = (you.s + G.pits.toEntry(you)) % L, s = (((entry - o.beforePitM) % L) + L) % L;
    you.s = you._prevS = you.rPrevS = s;
    you.prog = (o.lap - 1) * L + s;
    you.lap = you.fuelLap = o.lap;
    you.tyreLap0 = 1;
    you.tyreWear = o.wear;
    you.x = you.xVis = you.rPrevX = TrackLine.at(G.track, s).x;
    you.speed = G.vTop() * (o.speedFrac || 0.8);
    you.gear = 7;
    RealRace.seatOnRoad(G.track, you);
  }

  /** The branch queue over one DrillFork. run(F, list, cb): list [{key, decisions, until, opts}], cb({key: job}).
   *  o.onFail(err): a branch step or its done callback threw; the queue is already cancelled (#10640 L2). */
  function create(G, o) {
    let df = null, queue = [], pending = false;
    const exact = { exact: true }, onFail = o && o.onFail;
    function cancel() { const q = queue; queue = []; for (const x of q) df.cancel(x.job); }
    /** A throw never leaves a job at queue[0] (every later run() would pump it again) nor a card on RUNNING. */
    function fail(e) {
      Log.warn("ui", "sim drill branch threw: " + (e && e.stack || e));
      try { cancel(); } catch (c) { queue = []; Log.warn("ui", "sim drill cancel threw: " + (c && c.message || c)); }
      try { if (onFail) onFail(e); } catch (f) { Log.warn("ui", "sim drill onFail threw: " + (f && f.message || f)); }
    }
    /** One step of the head job; false when it threw (the queue is gone). */
    function stepHead(ms, whole) {
      const q = queue[0];
      try {
        if (whole) df.run(q.job);
        if (whole || df.step(q.job, ms)) { queue.shift(); q.done(q.job); }
        return true;
      } catch (e) { fail(e); return false; }
    }
    function pump() {
      pending = false;
      if (!queue.length || !stepHead(SLICE_MS, false)) return;
      if (queue.length) schedule();
    }
    function schedule() { if (!syncMode && !pending) { pending = true; frame(pump); } }
    function run(F, list, cb) {
      const out = {};
      let left = list.length;
      for (const b of list) {
        const job = df.branch(F, b.decisions, b.until, Object.assign({ input: PARK }, b.opts));
        queue.push({ job, done: (j) => { out[b.key] = j; if (--left === 0) cb(out); } });
      }
      schedule();
    }
    return {
      ready: async () => { if (!(await ensureFork())) return false; df = DrillFork.create(G); return true; },
      fork: () => df.fork(),
      /** False until a ready() resolved true: RETRY must load again before it can fork (#11663 H1). */
      loaded: () => df !== null,
      run,
      busy: () => queue.length > 0,
      /** Tests and tools: run every queued branch now. */
      drain() { while (queue.length && stepHead(0, true)); },
      slice(ms) { if (queue.length) stepHead(ms || 0, false); },
      cancel,
      capture: () => G.coach.captureWorld(),
      restore: (w) => G.coach.restoreWorld(w, exact),
    };
  }

  // ── the decision card ──────────────────────────────────────────────────────
  let el = null, keyFn = null, shownText = "", walk = false;
  const LEAVE = /^(QUIT|BACK TO LESSON)$/;   // the button a pad's B presses; a panel without one ignores B
  const BTN = "position:fixed;bottom:calc(12px + env(safe-area-inset-bottom));min-width:132px;min-height:64px;padding:0 18px;" +
    "font:700 18px/1 system-ui,sans-serif;letter-spacing:.06em;border:2px solid #fff;border-radius:12px;color:#fff;pointer-events:auto;";
  function hide() {
    if (el) el.remove();
    el = null;
    walk = false;
    if (keyFn) removeEventListener("keydown", keyFn, true);
    keyFn = null;
  }
  /** spec: {title, lines: [string], mount?: (box) => void, buttons: [{label, key, side: "left"|"right", run}]} — replaces the card. */
  function panel(spec) {
    hide();
    if (typeof document === "undefined" || !document.body) return null;
    el = document.createElement("div");
    el.id = "sim-drill";
    shownText = [spec.title, ...(spec.lines || []), ...(spec.buttons || []).map((b) => b.label)].join("\n");
    el.setAttribute("role", "status");
    el.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:40;font:15px/1.35 system-ui,sans-serif;color:#fff;";
    const box = document.createElement("div");
    box.style.cssText = "position:absolute;top:calc(8px + env(safe-area-inset-top));left:50%;transform:translateX(-50%);" +
      "max-width:min(520px,calc(100vw - 32px));padding:10px 14px;background:rgba(10,14,22,.86);border-radius:12px;";
    const h = document.createElement("div");
    h.style.cssText = "font-weight:700;letter-spacing:.04em;margin-bottom:4px;";
    h.textContent = spec.title;
    box.appendChild(h);
    for (const line of spec.lines || []) { const d = document.createElement("div"); d.textContent = line; box.appendChild(d); }
    el.appendChild(box);
    const keys = {};
    for (const b of spec.buttons || []) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = b.label;
      btn.dataset.simKey = b.key;
      if (LEAVE.test(b.label)) { btn.id = "sim-drill-leave"; el.setAttribute("data-esc-close", btn.id); }
      btn.style.cssText = BTN + (b.side === "left" ? "left:calc(16px + env(safe-area-inset-left));background:#b3261e;"
        : "right:calc(16px + env(safe-area-inset-right));background:#1d4f91;");
      btn.addEventListener("click", () => b.run());
      el.appendChild(btn);
      keys[b.key] = b.run;
    }
    document.body.appendChild(el);
    if (spec.mount) spec.mount(box);
    walk = (spec.buttons || []).length > 0 || (el.querySelectorAll?.("button, input") || []).length > 0;
    if (Object.keys(keys).length && typeof addEventListener === "function") {
      keyFn = (e) => {
        const f = keys[(e.key || "").toLowerCase()];
        const t = e.target;
        // The pad seeds focus on a button: an Enter or Space held from the last panel must not click this one.
        if (e.repeat && t && t.dataset && t.dataset.simKey && (e.key === "Enter" || e.key === " ")) e.preventDefault();
        if (!f || e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ||
          (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || "")))) return;
        const layer = window.UiLayers?.top();
        if (layer && layer !== el) return;
        e.preventDefault();
        e.stopPropagation();
        f();
      };
      addEventListener("keydown", keyFn, true);
    }
    return el;
  }

  /** The panel a gamepad or a paired phone walks (DrillCard.padCard), or null: a panel with nothing to press
   *  ("DRIVE THE OUT-LAP") never takes the pad from the car (#14838). */
  const padNode = () => (walk ? el : null);

  /** Set G.raceTyreWear (its setter persists), then put the SAVED tyreWear option back, so a tab closed mid-drill
   *  cannot leave the player's setting at "real" (LobbySettings.roomOnly's pattern). */
  function keepWear(G, level) {
    const st = G.store, had = st && st.get ? st.get("tyreWear", undefined) : undefined;
    G.raceTyreWear = level;
    if (!st) return;
    if (had === undefined) { if (st.rawDel) st.rawDel("tyreWear"); } else if (st.set) st.set("tyreWear", had);
  }

  /** Tyre wear REAL for a drill's race (TyreModel runs temperatures only when wear is on), live only, never saved.
   *  Returns the undo. The tyre drills' one copy (#10293: tyre-heat, stint, vsc, undercut). */
  function stageRealWear(G) {
    const previous = G.raceTyreWear;
    if (previous !== "real") keepWear(G, "real");
    return () => { if (G.raceTyreWear !== previous) keepWear(G, previous); };
  }

  /** Load the run's DrillFork (begin, and RETRY after a failed load: #11663 H1), then go(); a miss is fail(why) and
   *  shows the drill's failure card again. live(): false once the run was superseded (abort, a second begin). */
  function reload(r, live, go, fail) {
    r.phase = "loading";
    r.sim.ready().then((ok) => {
      if (!live()) return;
      if (!ok) fail("The what-if service (DrillFork) did not load.");
      else go();
    }).catch((e) => { if (live()) fail("Could not start: " + (e && e.message || e)); });
  }

  /** The sim drills' one teardown (#10640 L6: vsc, stint, undercut). Every step runs on its own, so a throw in one
   *  never leaves the card, the queued branches, the caution hold, the freeze or the staged wear behind.
   *  o: {tag, caution: release holdCaution("DRILL"), release(r): the drill's own step after cancel, unwear()}. */
  function teardown(G, r, o) {
    o = o || {};
    const steps = [
      () => hide(),
      () => { if (r && r.sim) r.sim.cancel(); },
      () => { if (r && o.release) o.release(r); },
      () => { if (o.caution && G.holdCaution) G.holdCaution(0, "DRILL"); },
      () => { if (G.agentCtl) G.agentCtl.freeze(false); },
      () => { if (o.unwear) o.unwear(); },
    ];
    for (const f of steps) {
      try { f(); } catch (e) { Log.warn("ui", (o.tag || "sim drill") + " teardown: " + (e && e.message || e)); }
    }
  }

  return Object.freeze({ create, place, panel, hide, padNode, reload, teardown, PARK, stageRealWear, shown: () => (el ? shownText : null), sync: (on) => { syncMode = !!on; return syncMode; } });
})();
