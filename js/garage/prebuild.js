/* Apex 26 — the GARAGE pre-built while the title or race settings sits idle.

   WHY. The garage's first frame builds the room (GarageScene rebuild: shell,
   props, the live and dress atlases), the player's car (Car3D.build into the
   six-slot preview LRU) and compiles their programs, synchronously, ON THE TAP:
   1.3-1.8 s of frozen screen under SwiftShader. Race settings already drew two
   hidden garage frames once its circuit was done (the RACE! drive-out opens on
   the garage); the title did nothing, so GARAGE from the title paid it all.

   WHAT. One sequence, three steps, each its own task behind the menu's own idle
   gate (game.js menuIdle/menuSlice, the gate the circuit warm uses):
     1. the car  — setupCam.prebuild("car"): the preview mesh for the CURRENT
        team/parts/seat, through the same LRU the garage uses (never a new slot
        type; the LRU stays at six);
     2. the room — setupCam.prebuild("room"): GarageScene.prepare, built with the
        SETUP garage's ctx, so the tap's first draw() hits its cache;
     3. the programs — two hidden setup-garage frames (render()'s
        `_menuGate.garageWarm` branch) after one gfx.warm() request per session.
   What the title is DRAWING decides which steps may run (plan()): the Home
   garage already draws the room, car and programs every frame, so building the
   setup ctx's room there would only be undone by the next Home frame; a circuit
   Home shows on the canvas, so no hidden frame can be drawn over it.

   KEYED, NOT ONE-SHOT. `_menuGate.garageKey` is setupCam.prebuildKey() (team,
   parts, seat, and the room's ctx); a team pick, a seat, a part or the circuit
   moves it, and a livery edit busts the mesh key (setup-sheet.js
   G.setupCam.meshKey = "") — either re-arms the prebuild on the next idle title.

   DRAWN, NOT JUST BUILT. `_menuGate.garageReady` means the setup garage DREW
   for that key (render() sets it: the hidden warm frames or a visible garage
   frame) — it compiled the programs. A frameless plan (a circuit or garage Home)
   only records `prepped` (car, and the room when the plan built it): enough for
   the title's poll to stop, never for race settings, whose RACE! drive-out
   would otherwise compile on the tap. Settings then skips what is prepped and
   draws the frames.

   NEVER: during a race start (loading card or the drive-out studio), with the
   garage open, behind a hidden tab, during the title intro, before the menu
   world's own hidden frames have drawn, while Settings (#pmsettings) is open
   (D·IP2: the 3.7 s Settings freeze was this prep overlapping the sheet), or —
   on the title, where it is speculative — under Save-Data / prefers-reduced-data,
   or on a low-deviceMemory client (< 4 GB: PERF item 13, the idle title holds
   ~11 MB; race settings still prebuilds because RACE! needs that garage).
   PHONES (#7706 Phase 4, #7700: a blanket hold made the first GARAGE tap build
   everything cold, 2.3-2.6 s of black vs 37-56 ms prebuilt, headless): the
   title runs the same plan after the intro, under PHONE_BUDGET_MS of build time
   per page visit (team/part re-keys cannot churn the battery), and holds ONE
   prebuild (item 13's ~11 MB); it is freed on pagehide and at race start.
   INTENT (intent()): a press on GARAGE, the select screen's car card or START
   RACE builds the car and room before the click lands, budget or not (but charged to
   it); a touch press must hold still INTENT_SETTLE_MS first, so a scroll builds nothing
   (#8621 r2), and START RACE builds only when its drive-out will play.
   The car/room CPU steps run while the material pack downloads; only the
   hidden program frames wait for packSettled, because a draw before the pack
   lands compiles the programs again. Car/room steps yield before each sync
   build and abandon between steps if a sheet opens mid-run.

   OFF SWITCH (the before/after on one tree): apex26.garagePrewarm = "off" at
   boot, or __apex.garagePrewarm(false); tools/shot/garage-tap.mjs runs both.
   READ IT: __apex.garagePrebuild() (state()); Log "garage prewarm …" and
   "garage first frame …" (tap to first drawn garage frame, in ms). */
const GaragePrebuild = (function () {
  "use strict";

  const POLL_MS = 1000;      // the title's idle check: a few property reads
  // The title prebuild is one 1.0-1.5 s task at 4x CPU (Car3D.build + the framing
  // hull). Started at the first idle it sat exactly where the first tap lands (a
  // RACE tap waited 1.2-3.5 s), so it waits for this much REAL quiet on a visible
  // title: no pointer, key, wheel or visibility change. Input never starts it.
  const QUIET_MS = 3000;
  const GIVE_UP_MS = 30000;  // a hidden frame withheld this long (a TLX compile) is logged as pending
  // A phone's speculative title builds (car + room, sync ms) per page visit: one full
  // prebuild (~1.0-1.5 s car at 4x CPU) plus a re-key; then the title waits for intent.
  const PHONE_BUDGET_MS = 3000;
  // intent() (#8621 r2): a touch press must stay down and still this long before a build starts
  // (a scroll's pointercancel or its first move lands well inside it); one heavy build per task.
  const INTENT_SETTLE_MS = 150, INTENT_SLOP_PX = 10;

  // Settled = uploaded, failed or unsupported (js/render/shared/assets.js state()).
  function packSettled(s) {
    return !s || s.supported === false || !!s.uploaded || !!s.error || s.tier === "off";
  }

  // The Save-Data client hint (NetworkInformation.saveData) or the
  // prefers-reduced-data media feature; either one means "no speculative work".
  function saveData(nav, matchMedia) {
    try {
      if (nav && nav.connection && nav.connection.saveData === true) return true;
      return !!(matchMedia && matchMedia("(prefers-reduced-data: reduce)").matches);
    } catch (_) { return false; }
  }

  // Phones: `hint` is G.gfx, GLX, or any object exposing isMobile.
  function isPhone(hint) {
    try { return !!(hint && hint.isMobile); } catch (_) { return false; }
  }
  // Low-RAM clients (deviceMemory < 4 GB) must not keep the title's speculative
  // garage prebuild — ~11 MB idle in the menu (PERF-KNOWN-WINS item 13 /
  // LIVE-MEMORY-H12 #4). Race settings ignores this.
  function lowMemory(nav) {
    try { return !!(nav && typeof nav.deviceMemory === "number" && nav.deviceMemory > 0 && nav.deviceMemory < 4); } catch (_) { return false; }
  }
  // Phone OR low RAM: TitleWarm's "once per update" gate reads this.
  const phoneHold = (nav, hint) => isPhone(hint) || lowMemory(nav);

  // What the title draws under its buttons (UiExperience.state()).
  function homeKind(st) {
    if (!st) return "none";
    if (st.world && st.world.active) return "track";
    if (st.home) return st.scene && st.scene.mode === "studio" ? "studio" : "garage";
    return "none";
  }

  // Which steps may run without stealing a visible frame or thrashing the room.
  function plan(want, kind) {
    if (want === "settings" || kind === "none") return { car: true, room: true, frames: true };
    if (kind === "track") return { car: true, room: true, frames: false };
    return { car: true, room: false, frames: false };   // garage/studio Home draws them itself
  }

  // Why the prebuild may not start now; [] means go. `e` is a plain snapshot.
  function blockers(e) {
    const out = [];
    if (e.state !== "menu") out.push("state");
    if (e.setupOpen) out.push("garage-open");
    if (e.starting) out.push("race-start");
    if (e.tabHidden) out.push("tab-hidden");
    if (e.headless) out.push("headless");
    if (e.surface !== e.want) out.push("surface");
    if (e.want === "title") {
      if (e.off) out.push("off");
      if (e.intro) out.push("title-intro");
      if (e.saveData) out.push("save-data");
      if (e.lowMemory) out.push("low-memory");
      if (e.phone && e.phoneSpentMs >= PHONE_BUDGET_MS) out.push("phone-budget");
      if (e.quietMs < QUIET_MS) out.push("input-recent");
      // Speculative title work must not run under Settings — the overlay still
      // counts as surface "title", so sheetOpen is its own gate (D·IP2).
      if (e.sheetOpen) out.push("menu-sheet");
      // Pack is NOT a start blocker: car/room build while it downloads. Frames
      // still wait on packSettled inside run() so programs compile once.
      if (e.kind === "track" && !e.worldReady) out.push("world-build");
      if (e.kind === "garage" && !e.homePainted) out.push("home-unpainted");
    }
    if (e.worldWarm || e.warming) out.push("world-warm");
    return out;
  }

  function sheetOpenNow() {
    return typeof MenuSheetGate !== "undefined" && MenuSheetGate.open && MenuSheetGate.open();
  }
  // Settings opening over the title abandons speculative work; race settings' run never yields to it.
  const sheetBlocks = (want) => want === "title" && sheetOpenNow();
  const packNow = () => packSettled(typeof Assets !== "undefined" && Assets.state ? Assets.state() : null);

  // THE A/B SWITCH: localStorage apex26.garagePrewarm = "off" (read at boot) or
  // __apex.garagePrewarm(false) turns the TITLE prebuild off — the tip's behaviour,
  // so one tree measures both. Race settings' prewarm (older, RACE!'s) stays on.
  function readSwitch(storage) {
    try {
      const disk = storage === undefined ? (typeof localStorage !== "undefined" ? localStorage : null) : storage;
      const v = disk && disk.getItem("apex26.garagePrewarm");
      return !(v === "off" || v === '"off"' || v === "0" || v === "false");
    } catch (_) { return true; }
  }

  function create(G, d) {
    const gate = d.gate, cam = d.setupCam, $ = G.$;
    const now = () => performance.now(), ms = (t) => Math.round(t);
    let enabled = readSwitch();
    let running = false, warmed = false, last = null, open = null, firstFrame = null, timer = 0, visits = 0;
    let prepped = null;   // { key, room }: built on the CPU by a frameless plan, frames NOT drawn
    let phoneSpent = 0, intentBusy = false, intents = 0;   // a phone's speculative build ms this visit; intent() in flight
    // Quiet clock: reset by input, a visibility change, and every poll that finds
    // the title not showing, so the title's own first seconds count as noisy.
    let quietSince = null;   // first read starts it: the clock may not exist yet at create()
    const noisy = () => { quietSince = now(); };
    const quietMs = () => { if (quietSince === null) quietSince = now(); return now() - quietSince; };
    // The window listeners, kept so stop() removes them all (#12461 H6); start() puts them back.
    const subs = [];   // [event, handler, capture]
    let listening = false;
    const listen = (ev, fn, capture = true) => { subs.push([ev, fn, capture]); };
    function attach() {
      if (listening || typeof addEventListener !== "function") return;
      listening = true;
      for (const [ev, fn, capture] of subs) addEventListener(ev, fn, capture ? { capture: true, passive: true } : undefined);
    }
    function detach() {
      if (!listening || typeof removeEventListener !== "function") return;
      listening = false;
      for (const [ev, fn, capture] of subs) removeEventListener(ev, fn, capture ? { capture: true } : undefined);
    }
    for (const ev of ["pointerdown", "keydown", "wheel", "touchstart", "visibilitychange"]) listen(ev, noisy);
    const ui = () => { const u = d.ui(); return u && u.state ? u.state() : null; };
    const kind = () => homeKind(ui());
    const gfxWarming = () => !!(G.gfx.warming && G.gfx.warming());
    // The caller still owns the run and no sheet has opened over the title.
    const stillOn = (current, want) => current() && !sheetBlocks(want);
    function surface() {
      const rs = $("race-settings"), ov = $("overlay");
      if (rs && !rs.hidden) return "settings";
      return ov && !ov.hidden && !ov.inert ? "title" : "";
    }
    const starting = () => !!(G.loadingScreen && G.loadingScreen.active()) || !!d.studio();
    const navNow = () => typeof navigator !== "undefined" ? navigator : null;
    // Prefer the live gfx façade (isMobile); fall back to GLX.
    const phoneNow = () => isPhone(G.gfx) || (typeof GLX !== "undefined" && isPhone(GLX));
    function env(want) {
      const ov = $("overlay"), st = ui(), k = homeKind(st), nav = navNow();
      return {
        want, kind: k, off: !enabled, state: G.state, setupOpen: !!G.setupPreviewOn, starting: starting(),
        tabHidden: typeof document !== "undefined" && !!document.hidden, headless: !!G.headlessMode,
        surface: surface(), intro: !!(ov && ov.hasAttribute("data-intro")),
        saveData: saveData(nav, typeof matchMedia === "function" ? matchMedia : null),
        phone: phoneNow(), lowMemory: lowMemory(nav), phoneSpentMs: phoneSpent,
        packSettled: packNow(),
        worldReady: !!d.worldReady(), homePainted: !!(st && st.painted),
        worldWarm: gate.warm > 0, warming: !!(G.gfx && G.gfx.warming && G.gfx.warming()),
        quietMs: quietMs(), sheetOpen: sheetOpenNow(),
      };
    }
    // Two slices before a sync car/room build so a just-opened Settings sheet
    // can paint and trip sheetOpen before we spend 1+ s on Car3D.build.
    // Skipped when MenuSheetGate is absent (unit harness keeps the old
    // one-slice-between-steps flush counts).
    async function yieldBeforeHeavy(current, want) {
      if (typeof MenuSheetGate === "undefined" || !MenuSheetGate.open) return !!current();
      await d.menuSlice();
      if (!stillOn(current, want)) return false;
      await d.menuSlice();
      return !!stillOn(current, want);
    }
    // Ready = drawn for THIS key (or, for the title only, built as far as the
    // current Home's plan allows), and the car under that key still cached.
    function ready(want = "title") {
      if (gate.garageKey !== cam.prebuildKey() || cam.meshKey !== cam.previewKey()) return false;
      if (gate.garageReady) return true;
      return want === "title" && !!prepped && prepped.key === gate.garageKey && !plan(want, kind()).frames;
    }
    // A phone's TITLE and INTENT builds are charged to its budget (#8621 r2: an intent build
    // is still a 1-2.5 s phone stall, so the title's speculative work stops after it); race
    // settings is not speculative. Intent is charged but never refused by the budget.
    const spends = (want) => (want === "title" || want === "intent") && phoneNow();
    const overBudget = (want) => spends(want) && phoneSpent >= PHONE_BUDGET_MS;
    function finish(rec, result) {
      if (spends(rec.want)) phoneSpent += rec.carMs + rec.roomMs;
      rec.result = result; rec.ms = ms(now() - rec.t0); delete rec.t0;
      last = rec;
      Log.info("game", `garage prewarm ${result} in ${rec.ms} ms (${rec.want}, home ${rec.kind}: car ${rec.carMs} ms, ` +
        `room ${rec.room ? rec.roomMs + " ms" : "skipped"}, frames ${rec.frames ? rec.frameMs + " ms" : "skipped"})`);
      return result === "ready";
    }
    // The sequence. `current` is the caller's ownership test (the circuit
    // build's, or the title's); false at any await abandons the rest.
    async function run(current, want) {
      if (running || ready(want)) return false;
      // The menu world's warm is WAITED for below, not refused: menuFinish queues
      // it right before the circuit build's tail calls this.
      if (blockers(env(want)).some((r) => r !== "world-warm")) return false;
      running = true;
      try {
        if (!(await d.menuIdle(current))) return false;
        // The menu world's own hidden frames (and any compile they started) first.
        const until = now() + GIVE_UP_MS;
        while ((gate.warm > 0 || gfxWarming()) && current() && now() < until) await d.menuSlice();
        if (!current() || blockers(env(want)).length) return false;
        const k = kind(), p = plan(want, k);
        const rec = { want, kind: k, key: cam.prebuildKey(), t0: now(), carMs: 0, roomMs: 0, frameMs: 0, room: p.room, frames: p.frames };
        // What a frameless run already built for this key is not built again.
        const had = prepped && prepped.key === rec.key ? prepped : null;
        if (!had) prepped = null;
        gate.garageReady = false; gate.garageKey = rec.key;
        let t = now();
        if (!had || cam.meshKey !== cam.previewKey()) {
          // Two slices before the sync car build: Settings can unhide and park.
          if (!(await yieldBeforeHeavy(current, want))) return finish(rec, "superseded");
          cam.prebuild("car"); rec.carMs = ms(now() - t);
          await d.menuSlice();
          if (!stillOn(current, want)) return finish(rec, "superseded");
        }
        const roomOwed = p.room && !(had && had.room);
        // A phone whose car step spent the budget stops here; the car stays in the LRU, the tap (or intent) builds the room.
        if (roomOwed && spends(want) && phoneSpent + rec.carMs >= PHONE_BUDGET_MS) {
          prepped = { key: rec.key, room: !!(had && had.room) };
          return finish(rec, "budget");
        }
        if (roomOwed) {
          if (!(await yieldBeforeHeavy(current, want))) return finish(rec, "superseded");
          t = now(); cam.prebuild("room"); rec.roomMs = ms(now() - t);
          await d.menuSlice();
          if (!stillOn(current, want)) return finish(rec, "superseded");
        }
        if (!p.frames) { prepped = { key: rec.key, room: p.room || !!(had && had.room) }; return finish(rec, "ready"); }
        // Programs sample the material pack — wait for it before the hidden
        // frames, or the first real garage present recompiles them.
        const packUntil = now() + GIVE_UP_MS;
        while (!packNow() && current() && now() < packUntil) await d.menuSlice();
        if (!stillOn(current, want)) return finish(rec, "superseded");
        if (!packNow()) {
          prepped = { key: rec.key, room: true };
          return finish(rec, "pending");
        }
        // TLX compiles the next present's programs once warm() is asked; one
        // request per session — a repeat links nothing yet holds presents.
        // Do not request while Settings is open (parkWarm holds garageWarm too).
        if (sheetBlocks(want)) return finish(rec, "superseded");
        if (!warmed && G.gfx.warm) { G.gfx.warm(); warmed = true; }
        t = now(); gate.garageWarm = 2;
        while (!gate.garageReady && current() && now() - t < GIVE_UP_MS) {
          if (sheetBlocks(want)) { gate.garageWarm = 0; return finish(rec, "superseded"); }
          // render() owes exactly these frames. Once they are spent and no
          // program warm is in flight, waiting out GIVE_UP_MS cannot paint
          // one: the present that started the warm returned without drawing
          // (measured 30027 ms of this wait on software GL / three WebGL2,
          // while memState().warm.total was 1.5 s). The visible tap draws.
          if (gate.garageWarm <= 0 && !gfxWarming()) break;
          await d.menuSlice();
        }
        rec.frameMs = ms(now() - t);
        if (gate.garageReady) return finish(rec, "ready");
        if (!current()) { gate.garageWarm = 0; return finish(rec, "superseded"); }
        return finish(rec, "pending");   // still armed: render() flips garageReady when it draws
      } finally { running = false; }
    }
    // Input mid-sequence abandons the rest (the car step's mesh stays in the LRU).
    const titleCurrent = () => G.state === "menu" && !G.setupPreviewOn && surface() === "title" && !starting()
      && quietMs() >= QUIET_MS && !sheetOpenNow();
    // Park menu/garage warm presents while Settings is open (MenuSheetGate); the
    // quiet clock resets so title prewarm does not restart under the sheet.
    let unwatch = () => {};
    if (typeof MenuSheetGate !== "undefined" && MenuSheetGate.watch) {
      unwatch = MenuSheetGate.watch(gate, { noisy }) || unwatch;
    }
    // Away from the menu (a race, the results) the 1 s poll does no work: no
    // DOM reads, no sheet query. It stamps the quiet clock once on leaving and
    // once on coming back, so the title's first seconds still count as noisy.
    let away = false;
    function tick() {
      timer = setTimeout(tick, POLL_MS);
      if (G.state !== "menu") { if (!away) { away = true; noisy(); } return; }
      if (away) { away = false; noisy(); }
      if (surface() !== "title" || sheetOpenNow()) noisy();
      if (running || sheetOpenNow()) return;
      // Low-RAM clients: never start a title prebuild, and free one already held so
      // the idle menu does not keep ~11 MB (PERF item 13). Race settings still runs,
      // and keeps its build: freeing it there made RACE! pay the cold build (#7720).
      // Phones run the budgeted plan instead (blockers: phone-budget) and keep ONE prebuild.
      if (lowMemory(navNow())) {
        if (surface() !== "settings" && (prepped || gate.garageReady || gate.garageKey)) release();
        return;
      }
      if (ready("title") || overBudget("title")) return;
      run(titleCurrent, "title").catch((e) => Log.warn("game", "garage prewarm failed", e));
    }
    // A phone leaving the page (tab switch, app switch, bfcache) frees its title prebuild; the
    // next visit gets a fresh budget. Refused under an open garage (release() says so).
    // Menu only: mid-race the pit-garage room stays for the next stop (#5051, #7720).
    listen("pagehide", () => { if (!phoneNow() || G.state !== "menu") return; phoneSpent = 0; release(); }, false);
    // INTENT PREFETCH (#7706 Phase 4). A pointerdown on a door into the garage (GARAGE, the
    // select car card, START RACE) starts the CPU steps a few hundred ms before the click
    // lands. No idle, quiet or budget wait: the player is going there, and the tap would
    // build the same car and room synchronously. One macrotask first so the pressed state
    // paints, the room one task later; either stops once the garage or a race has opened.
    // The programs stay the tap's (or the idle title's hidden frames').
    // THE PRESS MUST HOLD (#8621 r2). A touch pointerdown is also how a SCROLL starts (the
    // select screen's car list, a sheet): building on it froze the phone 1-2.5 s at the start
    // of a swipe. A touch/pen press therefore waits INTENT_SETTLE_MS, and the build only runs
    // if that press is still down and still (no pointercancel — the browser took it for a
    // pan — no move past INTENT_SLOP_PX, no release: a released tap's click already ran). A
    // mouse cannot scroll by dragging, so it builds one task later as before. Each heavy
    // build is its own task (the unit pins it): never car and room in one frame.
    const later = (fn, ms = 0) => setTimeout(fn, ms);
    let press = null;   // { id, touch, x, y, gone }: the newest pointer press, from the capture listeners below
    function onPress(e) {
      if (!e) return;
      // A second finger (a pinch, a two-finger pan) ends the press an intent is waiting on.
      if (e.type === "pointerdown") { if (press) press.gone = true; press = { id: e.pointerId, touch: e.pointerType !== "mouse", x: +e.clientX || 0, y: +e.clientY || 0, gone: false }; return; }
      if (!press || press.gone || (e.pointerId !== undefined && e.pointerId !== press.id)) return;
      if (e.type !== "pointermove") { press.gone = true; return; }   // pointercancel, pointerup
      if (Math.hypot((+e.clientX || 0) - press.x, (+e.clientY || 0) - press.y) > INTENT_SLOP_PX) press.gone = true;
    }
    for (const ev of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) listen(ev, onPress);
    // No press on record (a keyboard or scripted call) counts as held.
    const held = (p) => !p || !p.gone;
    function intent(from) {
      if (!enabled || intentBusy || running || G.state !== "menu" || G.setupPreviewOn || starting() || G.headlessMode || sheetOpenNow()) return false;
      // START RACE only opens on the garage when its drive-out plays (tuner off, automation: straight to the flyby).
      if (from === "rs-go" && cam.driveOutPlays && !cam.driveOutPlays()) return false;
      const p = press, wait = p && p.touch ? INTENT_SETTLE_MS : 0;
      const key = cam.prebuildKey(), want = surface() === "settings" ? "settings" : "title";
      if (gate.garageKey === key && gate.garageReady && cam.meshKey === cam.previewKey()) return false;   // drawn already
      intentBusy = true; intents++;
      const live = () => G.state === "menu" && !G.setupPreviewOn && !starting() && cam.prebuildKey() === key;
      const rec = { want: "intent", from, kind: kind(), key, t0: now(), carMs: 0, roomMs: 0, frameMs: 0, room: false, frames: false };
      // try/finally: a build that throws must not leave intent switched off for the page.
      const room = () => {
        try {
          if (!live()) return void finish(rec, "superseded");
          if (!held(p)) return void finish(rec, "cancelled");
          const t = now(); cam.roomReady() || cam.prebuild("room"); rec.roomMs = ms(now() - t); rec.room = true;
          prepped = { key, room: true };
          finish(rec, "ready");
        } finally { intentBusy = false; }
      };
      later(() => {
        let queued = false;
        try {
          if (!live()) return void finish(rec, "superseded");
          if (!held(p)) return void finish(rec, "cancelled");   // a scroll, or a tap that let go: nothing built
          if (gate.garageKey !== key) { gate.garageReady = false; gate.garageKey = key; }
          const t = now();
          if (cam.meshKey !== cam.previewKey()) { cam.prebuild("car"); rec.carMs = ms(now() - t); }
          const roomHad = !!(prepped && prepped.key === key && prepped.room) || !!cam.roomReady();
          prepped = { key, room: roomHad };
          if (roomHad || !plan(want, kind()).room) return void finish(rec, "ready");
          queued = true; later(room);
        } finally { if (!queued) intentBusy = false; }
      }, wait);
      return true;
    }
    function start() { attach(); if (!timer) timer = setTimeout(tick, POLL_MS); }
    function stop() { clearTimeout(timer); timer = 0; try { unwatch(); } catch (_) { /* once */ } unwatch = () => {}; detach(); }
    // THE MEASURE: tap (markOpen, in openGarage) to the first garage frame that
    // DREW, plus the time spent inside the frame calls on the way.
    function markOpen(from) { open = { from, visit: ++visits, at: now(), work: 0, calls: 0, prebuilt: ready() }; if (from !== "pit") coverUp(); }
    // COLD COVER (#7700). Until the garage's first frame is ON SCREEN, render() hides the
    // canvas while TLX compiles (garageWarmVeil) and a soft-present backend shows black until
    // its first blit lands: on a cold start that was seconds of plain black. #cs-cold sits
    // under the sheet over the whole bay from the tap and drops on the first presented frame:
    // a native present in the same task (a warm garage never shows it), a soft one once its
    // blit is shown. No added wait, and no fade-in (a fade starting under the tap's long task
    // presented its opacity-0 start for seconds).
    // A pit stop keeps the race on the canvas until the drive-in, so it opens uncovered.
    let cover = null;   // { el, gen, seen }: gen = soft blit generation the first frame submitted (-1: none yet)
    let coverRaf = 0;   // the queued coverTick; coverDown cancels it so the next raise does not start a second loop
    function coverUp() {
      const host = $("carsetup");
      if (!host || typeof document === "undefined") return;
      let el = document.getElementById("cs-cold");
      if (!el) {
        el = document.createElement("div"); el.id = "cs-cold";
        el.setAttribute("role", "status"); el.setAttribute("aria-live", "polite");
        const label = document.createElement("span"); label.textContent = "PREPARING GARAGE";
        const bar = document.createElement("span"); bar.setAttribute("aria-hidden", "true");   // the running bar (css: #cs-cold > :last-child)
        el.append(label, bar); host.prepend(el);
      }
      el.hidden = false;
      const first = !cover;
      cover = { el, gen: -1, seen: false, at: now() };
      if (first) coverRaf = requestAnimationFrame(coverTick);
    }
    // coveredMs (#7908): tap → the cover dropped over a DRAWN frame, so a cold garage's whole covered window is on record.
    // A garage the curtain HOLDS shows the plate, never a bare black canvas (#7908, Bryce's A, 2026-12-02): a pit visit opens uncovered over the race frame,
    // and a TLX warm there (or any later re-veil) raises it; it drops on the next drawn frame as on a tap.
    function holdCover() { if (!cover && G.setupPreviewOn) coverUp(); }
    function coverDown() {
      if (coverRaf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(coverRaf);
      coverRaf = 0;
      if (cover && firstFrame && firstFrame.coveredMs === null) { firstFrame.coveredMs = ms(now() - cover.at); Log.info("game", `garage cover down ${firstFrame.coveredMs} ms after the tap`); }
      if (cover) cover.el.hidden = true; cover = null;
    }
    // "On screen": the first frame drew (timed() recorded it), the canvas is not veiled, and a
    // soft-present backend has SHOWN the blit that frame submitted. A garage closed first drops it too.
    function coverTick() {
      coverRaf = 0;
      if (!cover) return;
      const host = $("carsetup");
      if (host && !host.hidden) cover.seen = true;
      if (!host || (cover.seen && host.hidden) || G.headlessMode) { coverDown(); return; }   // headless draws nothing to wait for
      if (cover.gen >= 0) {
        const canvas = document.getElementById("game");
        const soft = blitState();
        if ((!soft || soft.shownGen >= cover.gen) && !(canvas && canvas.style.visibility === "hidden")) { coverDown(); return; }
      }
      coverRaf = requestAnimationFrame(coverTick);
    }
    // Only a blit that reports what it has SHOWN (TLX's async readback) is waited for. GLX's soft
    // canvas sits at opacity 0 over the live #game until it captures on demand, so it is native here.
    const blitState = () => { const s = G.gfx && G.gfx.softPresentState ? G.gfx.softPresentState() : null; return s && s.on && typeof s.shownGen === "number" ? s : null; };
    function coverFrame() {
      if (!cover || cover.gen >= 0) return;   // the FIRST drawn frame's blit; a later one must not move the bar
      const soft = blitState();
      if (!soft) { coverDown(); return; }   // a native present shows THIS frame: drop in the same task, so a warm garage never flashes the cover
      cover.gen = Math.max(1, soft.submittedGen);
    }
    function timed(fn) {
      return function (dt, hold) {
        const t = now(), ok = fn(dt, hold);
        if (open && G.setupPreviewOn) {
          open.work += now() - t; open.calls++;
          if (ok) {
            firstFrame = { from: open.from, visit: open.visit, tapMs: ms(now() - open.at), workMs: ms(open.work), calls: open.calls, prebuilt: open.prebuilt, coveredMs: cover ? null : 0 };
            open = null;
            Log.info("game", `garage first frame ${firstFrame.tapMs} ms after the tap (${firstFrame.workMs} ms in ${firstFrame.calls} frame call(s), prebuilt ${firstFrame.prebuilt})`);
          }
        }
        if (ok && G.setupPreviewOn) coverFrame();   // after firstFrame: a native present drops the cover now and stamps coveredMs
        return ok;
      };
    }
    function state() {
      const dbg = typeof GarageScene !== "undefined" && GarageScene.debug ? GarageScene.debug() : null;
      return { enabled, ready: ready(), garageReady: !!gate.garageReady, prepped: !!prepped, garageWarm: gate.garageWarm, key: gate.garageKey || "",
        running, kind: kind(), blockers: blockers(env("title")), programsWarm: warmed, room: !!cam.roomReady(),
        previewMeshes: dbg ? dbg.previewMeshes : null, exterior: cam.exteriorState ? cam.exteriorState() : null, last, firstFrame,
        phone: phoneNow() ? { spentMs: phoneSpent, budgetMs: PHONE_BUDGET_MS } : null, intents,
        cover: !cover ? "down" : cover.gen >= 0 ? "drawn" : "up" };
    }
    // true also RE-ARMS: readiness and the last run are forgotten, so the next idle
    // title runs a fresh cycle (a spec on a shared page never reads a stale one).
    function setEnabled(on) {
      if (on !== undefined) enabled = !!on;
      if (on === true) { gate.garageReady = false; gate.garageKey = ""; last = null; prepped = null; }
      return enabled;
    }
    // RACE START frees the garage (GarageScene.release via setupCam.release) and
    // forgets readiness, so the next idle title builds it again. Refused while a
    // garage is on screen (the drive-out studio, a pit visit).
    function release() {
      if (!cam.release || !cam.release()) return false;
      // Off the menu (race start, quit) the pit-stop rigs go too; never after a mid-race
      // pit-garage visit, or the next stop builds its rig on the box frame (#5051, #7720).
      if (G.state === "menu" && typeof PitCrewAnim !== "undefined" && PitCrewAnim.free) PitCrewAnim.free(G.gfx);
      prepped = null;
      gate.garageReady = false; gate.garageKey = ""; gate.garageWarm = 0;
      Log.info("game", "garage released for the race");
      return true;
    }
    // RACE SETTINGS moved its circuit, weather or hour: key the drive-out's exterior on it now (#5660).
    const prewarmExterior = () => { if (cam.prewarmExterior) cam.prewarmExterior(); };
    attach();
    _instance = { run, start, stop, markOpen, timed, holdCover, state, setEnabled, release, prewarmExterior, intent };
    return _instance;
  }
  // The page's one instance, for __apex.garagePrebuild() (the MirrorPass.instance() idiom: no G member).
  let _instance = null;

  // blockers, plan, homeKind, readSwitch, QUIET_MS and PHONE_BUDGET_MS are exported for the garage-prebuild tests.
  return { create, instance: () => _instance, readSwitch, blockers, plan, homeKind, packSettled, saveData, phoneHold, isPhone, lowMemory,
    sheetOpenNow, QUIET_MS, PHONE_BUDGET_MS, INTENT_SETTLE_MS, INTENT_SLOP_PX };
})();
Object.freeze(GaragePrebuild);
