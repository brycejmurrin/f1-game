/* Apex 26 — ApexBridge: drive the live game on a real phone from a Claude session, through one GitHub issue.

   THE ROUTE. A phone and a Claude cloud container both refuse inbound connections, the container's proxy refuses
   WebSockets, public relays share one rate-limited proxy IP, and a claude.ai artifact cannot frame another site
   (docs/notes/PHONE-BRIDGE-2026-10-30.md). Both CAN reach api.github.com: the session posts a command as an issue
   comment (GitHub MCP), this page polls the thread and answers with a comment of its own.

   OPT-IN TWICE. It runs only with `?apex=1&bridge=<issue number>` (apex loads this LAZY_AGENT bundle) AND a token the
   owner pasted on this device (TOKEN_KEY): a fine-grained token limited to Issues on this one repository. The token
   never rides in a URL. With no token the page shows a paste box and polls nothing.

   WHO MAY COMMAND. Only comments whose author_association is OWNER, created after this page's own hello comment
   (server time, so a reload never replays old commands). A command is a fenced `apex-cmd` JSON block; the answer is a
   fenced `apex-result` block naming the command's comment id.

   DRIVER LEASE (#6582 unit 9, D1). When the issue body names `driver: <host>:<id>` and `lease-until: <ISO>`, only a
   command whose fence carries `"by":"<that driver>"` runs; any other is answered `not-driver`. No driver line, or a
   lease past its time, leaves the link open to every OWNER command as before. A driver with no readable lease-until
   holds until the body changes (fail closed). A poll that finds commands reads the body first, at most every LEASE_MS;
   until one read has succeeded on this link, commands wait unrun (not refused) and the next poll tries again, each
   wait longer (pollDelay's error doubling); after LEASE_TRIES failed reads they are answered `lease-unreadable`. Only an
   OWNER-authored issue's body counts, and lines inside a ``` fence never do. The lease is cooperative (every session
   posts as the OWNER and `by` is self-asserted): it keeps honest lanes apart, it is not a security boundary.

   NO EVAL. A command is one of CMDS. `call` reaches any __apex method but the CALL_DENY ones; `tap` / `set` / `nav`
   press or set any visible, enabled control outside the TAP_DENY areas (UI NAVIGATION below); `key` / `scroll` act
   on the focused element or a visible one. Saves, career, garage files, every lobby / net hook and the link's own
   token form are out, by deny-list. Replies are capped at
   MAX_REPLY chars (GitHub's comment limit is 65,536). The CLAUDE LINK badge counts commands; tapping it ends the link.

   DRIVING. `drive` gives the car to SoakRun's driver (to the pit box, or an autopilot lap) and takes it back on `stop`,
   a pause, a quit, a hidden page or a real touch (DRIVING below). A "CLAUDE DRIVING" banner shows while it holds the car.

   STATUS (#6581). While linked, ONE `apex-status` comment per issue (its id kept on this device, so a reload edits the
   same one) is edited every 15 s while a command runs, 60 s while idle (Bryce's D4, #6582), and on every visibility change: build, screen, state, visible, last command id.
   A phone iOS has paused reads as a stale `at`, not as silence.

   CONCURRENCY (#6582). Every command is a READ (READ_CMDS, `drive {stop|status}`, `call` of a CALL_READ method with
   the args it allows) or an ACTION (everything else). ACTIONs run one at a time, oldest first; a READ starts the moment
   a poll picks it, beside the running ACTION, and polling never waits on either. So `drive {stop}` reaches a running
   drive, and `reload` / `path` / `bench` wait their turn behind it. Replies may arrive out of order: `re` is the key.

   POLLING (#6582 AP-b). Every POLL_BUSY_MS while a command runs or waits, and for BUSY_TAIL_MS after a reply or the
   hello; every POLL_MS otherwise (ETag: an unchanged thread is a 304). pollDelay mirrors the agent-side watcher
   nextDelay (#6641): a 403 / 429 waits for retry-after or the reset, RATE_FLOOR calls left waits for the reset, RATE_LOW
   polls 4× slower, a 5xx or network error doubles per failure (cap 60 s).

   PLANS (#6582). `plan {name, args}` runs one of PLANS: a code-reviewed list of CMDS steps (plus `when` waits) kept in
   this file, never sent in a comment, under the same deny-lists. It is an ACTION and answers once with every step.

   PERF COMMANDS. `path` pins the three.js path BENCHMARK pins (BenchRun.pathPrefs) and reloads, `bench` starts and
   reads a BenchRun, `snap` returns a small JPEG of the canvas, `batch` runs up to BATCH_MAX steps from one comment.
   Recipes: .claude/skills/phone-bridge/references/commands.md. */
const ApexBridge = (function () {
  "use strict";

  const V = 1;
  const REPO = "brycejmurrin/f1-game";
  const API = "https://api.github.com";
  const TOKEN_KEY = "apex26.bridgeToken";
  const POLL_MS = 4000;                    // idle cadence
  const HIDDEN_POLL_MS = 60000;            // hidden tab: no 4 s timer wake just to skip (#7490)
  const POLL_BUSY_MS = 1000, BUSY_TAIL_MS = 60000;   // busy cadence, and how long it lasts after a reply
  const RELOAD_WAIT_MS = 500, RELOAD_REPLY_CAP_MS = 4000;   // reload after the reply POST (#7490)
  const RATE_LOW = 200, RATE_FLOOR = 25, RATE_MAX_WAIT_MS = 15 * 60000;   // as watch.mjs LOW / FLOOR / MAX_WAIT_MS
  const BACKOFF_MS = 60000;
  const MAX_REPLY = 60000;
  const REQ_MS = 20000;   // one GitHub request's ceiling (#7491)
  const CMD_RE = /```apex-cmd[ \t]*\n([\s\S]*?)```/;
  // `call` reaches EVERY __apex method except these (Bryce 2026-11-25, "Broad allow-list"; was an allow-list of 50):
  // saves and files (save, persistState, settingsFile, garageFile), career, the lobby and net, a write of the garage's
  // stored parts (garageParts), a URL the page would fetch (loadCarModel). A prefix denies every method it starts.
  // Nothing in __apex evaluates a string, and JSON carries no function, so `call` stays eval-free.
  const CALL_DENY_PREFIX = ["save", "persist", "settingsFile", "garageFile", "career", "lobby", "net"];
  const CALL_DENY = new Set(["garageParts", "loadCarModel", "eval"]);
  function callAllowed(m) {
    return typeof m === "string" && /^[a-z][A-Za-z0-9]{0,40}$/.test(m) && !(m in Object.prototype) &&
      !CALL_DENY.has(m) && !CALL_DENY_PREFIX.some((p) => m.startsWith(p));
  }

  let _run = null, _badge = null;
  // #6636: a command the link issued (run0 = _run when it began) stops pressing once that link has ended (TAP TO END).
  // A command run with no link (run0 null: the dev page, a unit test) is never refused.
  const linkEnded = (run0) => !!run0 && _run !== run0;

  function say(msg) {
    try { Log.info("apex", "[bridge] " + msg); } catch (_) { /* Log may not be up */ }
  }
  // The issue number from `?bridge=<n>`, or 0 (BridgeLink.issueInSearch is the one regex).
  function issueOf(search) {
    return BridgeLink.issueInSearch(search);
  }
  function token() {
    try { return localStorage.getItem(TOKEN_KEY) || ""; } catch (_) { return ""; }
  }
  function setToken(t) {
    try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch (_) { /* blocked */ }
  }

  function pct(sorted, p) {
    if (!sorted.length) return null;
    return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  }
  const r2 = (v) => (v == null ? null : Math.round(v * 100) / 100);

  // rAF interval stats over `seconds` (clamped 1–60): what the page really gets, unlike the governor's smoothed fps.
  // `start` / `end` hold the governor at each end and `renderRate` the draw cadence: under a 45 / 30 / half mode, or a
  // scale that moved, the rAF rate alone is not the drawn rate (#15635 M4). `drawn`: frames the render gate let through.
  function frames(args) {
    const before = gov(), rate0 = renderRate();
    return sampleFrames(args).then((out) => {
      const rate = renderRate();
      const drawn = rate && rate0 && rate.drawn >= rate0.drawn ? rate.drawn - rate0.drawn : null;   // the count restarts with init()
      return Object.assign(out, { drawn, start: before, end: gov(), labs: activeLabs(),
        renderRate: rate && { mode: rate.mode, tier: rate.tier, active: rate.active, changed: !rate0 || rate0.mode !== rate.mode || rate0.active !== rate.active } });
    });
  }
  function renderRate() {
    try { return RenderRate.state(); } catch (_) { return null; }   // absent or throwing: this build cannot say
  }
  function sampleFrames(args) {
    const secs = Math.max(1, Math.min(60, Number(args && args.seconds) || 5));
    const run = _run;
    const capMs = secs * 1000 + 2000;
    return new Promise((resolve) => {
      const dts = [];
      let last = null, longTasks = 0, obs = null, settled = false;
      const hidden0 = typeof document !== "undefined" && !!document.hidden;
      const finish = (out) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (obs) try { obs.disconnect(); } catch (_) { /* gone */ }
        resolve(out);
      };
      const timer = setTimeout(() => finish({
        seconds: secs, timedOut: true, frames: dts.length,
        hidden: typeof document !== "undefined" ? document.hidden : null,
        linkEnded: _run !== run,
      }), capMs);
      if (hidden0) {
        finish({ seconds: secs, timedOut: true, hidden: true, frames: 0, linkEnded: _run !== run });
        return;
      }
      try {
        obs = new PerformanceObserver((l) => { longTasks += l.getEntries().length; });
        obs.observe({ type: "longtask", buffered: false });
      } catch (_) { obs = null; }
      const t0 = performance.now();
      const tick = (t) => {
        if (_run !== run) {
          finish({ seconds: secs, timedOut: true, linkEnded: true, frames: dts.length, hidden: document.hidden });
          return;
        }
        if (typeof document !== "undefined" && document.hidden) {
          finish({ seconds: secs, timedOut: true, hidden: true, frames: dts.length, linkEnded: false });
          return;
        }
        if (last != null) dts.push(t - last);
        last = t;
        if (t - t0 < secs * 1000) requestAnimationFrame(tick);
        else {
          const s = dts.slice().sort((a, b) => a - b);
          const mean = s.reduce((a, b) => a + b, 0) / (s.length || 1);
          finish({
            seconds: secs, frames: s.length, fps: r2(1000 / mean), meanMs: r2(mean),
            p50: r2(pct(s, 0.5)), p95: r2(pct(s, 0.95)), p99: r2(pct(s, 0.99)), maxMs: r2(s[s.length - 1]),
            over33: s.filter((d) => d > 33.4).length, longTasks: obs ? longTasks : null,
            hidden: typeof document !== "undefined" ? document.hidden : null, timedOut: false,
          });
        }
      };
      requestAnimationFrame(tick);
    });
  }

  // The governor and the car-warm queue at one instant, for the two ends of a frame sample (#15640). scaleMoves counts
  // from the race's start; warmQueue is the car pieces the lights still owe. null: this build cannot say.
  function gov() {
    const read = (fn) => { try { const v = fn(); return v == null ? null : v; } catch (_) { return null; } };
    const rs = read(() => window.__apex.renderScale({ lite: true })) || {};
    return {
      state: gameState(),
      scale: rs.scale == null ? null : r2(rs.scale),
      scaleMoves: read(() => PerfGov.scaleMoves()),
      tier: rs.tier == null ? null : rs.tier,
      warmQueue: read(() => CarDraw.instance().deferredCarWarm()),
    };
  }

  // The `?lab=` experiment flags this page booted with, so an A/B's two arms never read the same (#15635 M8). Only names
  // the code knows are posted; any other text in the parameter reads "unlisted". A new lab adds its name here
  // (tests/unit/phone-readings-honest.test.mjs).
  const LABS = new Set(["aiLod", "bloomUpPairs", "coldBuild", "csmIndexSlot", "dpr2", "dpr3",
    "hdrPeakEarly", "instCellGroups", "mainRecCull", "noAudioIdle", "noRivalEps", "postSubmit", "qualiPacedBuild", "skyCacheExactWarm",
    "ssrReceiverEarly", "tlxLite", "traaRejectEarly", "uboRangeMerge", "velocityStoreDiscard"]);
  function activeLabs() {
    const m = /[?&]lab=([^&#]*)/.exec(String(location.search || ""));
    if (!m) return [];
    let text = m[1];
    try { text = decodeURIComponent(text); } catch (_) { /* a bad escape: read it raw */ }
    const names = text.split(",").map((s) => s.trim()).filter(Boolean);
    return knownLabs(names);
  }
  const knownLabs = (names) => [...new Set(names.map((n) => (LABS.has(n) || /^fxaaSub\d{1,2}$/.test(n) ? n : "unlisted")))];
  // A benchmark leg as it may be posted: its switches by known name only.
  const postedLeg = (l) => (l && l.made ? Object.assign({}, l, { made: Object.assign({}, l.made, { labs: knownLabs(l.made.labs || []) }) }) : l);
  // What tools/perf/bench-compare.mjs reads of a COMPARE run, small enough for one reply.
  const comparedLeg = (l) => { const { kind, label, state, warmup, api, backend, track, weather, tod, rendererMismatch, fallbackWhy, made, drive } = postedLeg(l);
    return { kind, label, state, warmup, api, backend, track, weather, tod, rendererMismatch, fallbackWhy, made, drive,
      steps: (l.steps || []).map(({ id, frames, fps, missedPerMin, spans, quality, renderRate, callbacks }) => ({ id, frames, fps, missedPerMin, spans, quality, renderRate, callbacks })) }; };

  // Hello facts: never post invite hashes or unrelated query params (#7490).
  function safeHref() {
    const raw = String(location.href || "");
    const noHash = raw.split("#")[0];
    let origin = typeof location !== "undefined" && location.origin ? String(location.origin) : "";
    let path = typeof location !== "undefined" && location.pathname ? String(location.pathname) : "";
    if (typeof URL !== "undefined") {
      try {
        const u = new URL(noHash);
        origin = u.origin;
        path = u.pathname;
      } catch (_) { /* fall through */ }
    }
    if (!origin) {
      const m = /^([^:]+:\/\/[^/]+)(\/[^?]*)?/.exec(noHash);
      if (m) { origin = m[1]; path = m[2] || "/"; }
      else if (!path) path = noHash.startsWith("/") ? noHash.split("?")[0] || "/" : "/";
    }
    if (!path) path = "/";
    const q = noHash.indexOf("?");
    const search = q >= 0 ? noHash.slice(q + 1) : String(location.search || "").replace(/^\?/, "");
    const bits = [];
    for (const k of ["apex", "bridge"]) {
      const m = new RegExp("(?:^|&)" + k + "=([^&]*)").exec(search);
      if (m) bits.push(k + "=" + m[1]);
    }
    return origin + path + (bits.length ? "?" + bits.join("&") : "");
  }

  function facts() {
    const nav = typeof navigator !== "undefined" ? navigator : {};
    const meta = typeof document !== "undefined" && document.querySelector && document.querySelector('meta[name="apex-sha"]');
    let info = null;
    try { info = window.__apex && window.__apex.info ? window.__apex.info() : null; } catch (e) { info = { error: String(e && e.message) }; }
    return {
      v: V, sha: meta ? meta.content : null, href: safeHref(), labs: activeLabs(),
      ua: nav.userAgent || null, dpr: window.devicePixelRatio, w: window.innerWidth, h: window.innerHeight,
      gpu: !!nav.gpu, cores: nav.hardwareConcurrency || null, mem: nav.deviceMemory || null,
      apex: !!window.__apex, info, render: pathState(), wakeLock: wakeState(_run),
    };
  }

  // The resolution ledger for a "looks pixelated" report (#5166): every layer between a CSS pixel and a device pixel,
  // read on the device. Painted px per CSS px of HUD text = the zoom chain's product × visualViewport.scale × dpr; the
  // 3D canvas backing = its CSS size × dpr × the governor's render scale. The SW cache names say which build this phone
  // holds; `standalone` tells the Home Screen app from Safari.
  async function display() {
    const d = typeof document !== "undefined" ? document : null;
    const nav = typeof navigator !== "undefined" ? navigator : {};
    const cs = (el) => { try { return el && typeof getComputedStyle === "function" ? getComputedStyle(el) : null; } catch (_) { return null; } };
    const rect = (el) => { try { const r = el.getBoundingClientRect(); return [r2(r.width), r2(r.height)]; } catch (_) { return null; } };
    const mq = (q) => { try { return typeof matchMedia === "function" ? matchMedia(q).matches : null; } catch (_) { return null; } };
    const el = (id) => (d && d.getElementById ? d.getElementById(id) : null);
    const name = (e) => (e.id ? "#" + e.id : String(e.tagName || "?").toLowerCase());
    // Every ancestor (the element included) whose zoom is not 1 or whose transform is not none, root-most last, and
    // the product of those zooms: what multiplies this element's CSS px before dpr.
    const chain = (start) => {
      const steps = [];
      let zoomProduct = 1;
      for (let e = start; e && e.nodeType === 1; e = e.parentElement) {
        const s = cs(e);
        if (!s) break;
        const z = parseFloat(s.zoom), t = s.transform;
        const odd = (isFinite(z) && z !== 1) || (t && t !== "none");
        if (isFinite(z)) zoomProduct *= z;
        if (odd) steps.push({ el: name(e), zoom: isFinite(z) ? z : s.zoom || null, transform: t && t !== "none" ? t : undefined });
      }
      return { steps, zoomProduct: r2(zoomProduct) };
    };
    const vars = (e, names) => {
      const s = cs(e);
      if (!s) return null;
      const out = {};
      for (const n of names) { const v = String(s.getPropertyValue(n) || "").trim(); out[n] = v === "" ? null : v; }
      return out;
    };
    const canvas = (c) => c && {
      css: [c.clientWidth, c.clientHeight], rect: rect(c), buffer: [c.width, c.height], hidden: !!c.hidden,
      engine: c.getAttribute ? c.getAttribute("data-engine") : null, chain: chain(c),
    };
    const text = (e) => e && { hidden: !!e.hidden, rect: rect(e), fontSize: (cs(e) || {}).fontSize || null, chain: chain(e) };
    const root = d && d.documentElement, hud = el("hud");
    const vv = typeof visualViewport !== "undefined" && visualViewport ? visualViewport : null;
    const meta = (n) => { const m = d && d.querySelector && d.querySelector('meta[name="' + n + '"]'); return m ? m.content : null; };
    let swCaches = null;
    try { if (typeof caches !== "undefined" && caches && caches.keys) swCaches = (await caches.keys()).filter((k) => /^apex26-/.test(k)); } catch (_) { swCaches = null; }
    let sw = null;
    try { const c = nav.serviceWorker && nav.serviceWorker.controller; sw = c ? { scriptURL: c.scriptURL, state: c.state } : null; } catch (_) { sw = null; }
    let renderScale = null;
    try { renderScale = window.__apex && window.__apex.renderScale ? window.__apex.renderScale({ lite: true }) : null; } catch (e) { renderScale = { error: String(e && e.message) }; }
    const VARS = ["--ui-scale", "--vwz", "--hud-scale", "--hud-z-top", "--hud-z-bot", "--sheet-scale"];
    return {
      dpr: window.devicePixelRatio,
      inner: [window.innerWidth, window.innerHeight],
      screen: typeof screen !== "undefined" && screen ? [screen.width, screen.height] : null,
      client: root ? [root.clientWidth, root.clientHeight] : null,
      visualViewport: vv ? { scale: vv.scale, w: r2(vv.width), h: r2(vv.height), x: r2(vv.offsetLeft), y: r2(vv.offsetTop) } : null,
      standalone: { nav: !!nav.standalone, mq: mq("(display-mode: standalone)"), fullscreen: mq("(display-mode: fullscreen)") },
      vars: { root: vars(root, VARS), hud: vars(hud, VARS) },
      game: canvas(el("game")), soft: canvas(el("game-soft")),
      hud: hud ? { hidden: !!hud.hidden, css: [hud.clientWidth, hud.clientHeight], chain: chain(hud), fontSize: (cs(hud) || {}).fontSize || null,
        time: text(el("hud-time")), pos: text(el("hud-pos")) } : null,
      overlay: text(el("overlay")),
      renderScale,
      build: { sha: meta("apex-sha"), build: meta("apex-build"), swCaches, sw },
    };
  }

  // The geometry ledger (docs/notes/GEOMETRY-TRUTH-HUNT-2026-11-09.md): what the DEVICE reports for every number the UI
  // contract assumes, read on the phone because Chromium emulation cannot answer for WebKit. `zoom` is a self-test of
  // CSS zoom semantics on this engine (a 100 px box at zoom 2: rect 200 = standardized, 100 = legacy; whether vw and
  // env() lengths inside it are multiplied by the zoom). `wish` vs `paint` is each slider's stored value against the
  // fit cap it actually paints at. Read-only: the probe node is removed before the function returns.
  function geom() {
    const d = typeof document !== "undefined" ? document : null;
    const root = d && d.documentElement, body = d && d.body;
    const mq = (q) => { try { return typeof matchMedia === "function" ? matchMedia(q).matches : null; } catch (_) { return null; } };
    const vv = typeof visualViewport !== "undefined" && visualViewport ? visualViewport : null;
    const sc = typeof screen !== "undefined" && screen ? screen : null;
    const out = {
      inner: [window.innerWidth, window.innerHeight],
      client: root ? [root.clientWidth, root.clientHeight] : null,
      visualViewport: vv ? { scale: vv.scale, w: r2(vv.width), h: r2(vv.height), x: r2(vv.offsetLeft), y: r2(vv.offsetTop) } : null,
      screen: sc ? [sc.width, sc.height, sc.availWidth, sc.availHeight] : null,
      orientation: sc && sc.orientation ? [sc.orientation.type, sc.orientation.angle] : null,
      dpr: window.devicePixelRatio,
      standalone: { nav: !!(typeof navigator !== "undefined" && navigator.standalone), mq: mq("(display-mode: standalone)") },
      units: null, insets: null, zoom: null, media: {}, tiers: null, wish: null, paint: null,
    };
    for (const q of GEOM_MEDIA) out.media[q] = mq(q);
    if (!d || !body || typeof d.createElement !== "function" || typeof getComputedStyle !== "function") return out;
    const cs = getComputedStyle(root), v = (n) => { const s = String(cs.getPropertyValue(n) || "").trim(); return s === "" ? null : s; };
    const p = d.createElement("div");
    try {
      body.appendChild(p);
      const box = (css) => { p.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;" + css; return p.getBoundingClientRect(); };
      out.units = {};
      for (const u of ["vh", "svh", "dvh", "lvh"]) out.units[u] = r2(box("left:0;top:0;width:1px;height:100" + u).height);
      for (const u of ["vw", "svw"]) out.units[u] = r2(box("left:0;top:0;height:1px;width:100" + u).width);
      const e = box("left:env(safe-area-inset-left,0px);top:env(safe-area-inset-top,0px);right:env(safe-area-inset-right,0px);bottom:env(safe-area-inset-bottom,0px)");
      const full = box("left:0;top:0;right:0;bottom:0");
      out.insets = { left: r2(e.left - full.left), top: r2(e.top - full.top), right: r2(full.right - e.right), bottom: r2(full.bottom - e.bottom), fixedBox: [r2(full.width), r2(full.height)] };
      const z = box("left:0;top:0;width:100px;height:50px;zoom:2");
      const c = d.createElement("div");
      c.style.cssText = "box-sizing:content-box;width:10vw;height:1px;padding-left:env(safe-area-inset-left,0px)";
      p.appendChild(c);
      const cr = c.getBoundingClientRect(), vw = out.units.vw || 0, cps = getComputedStyle(c);
      out.zoom = {
        currentCSSZoom: typeof p.currentCSSZoom === "number" ? p.currentCSSZoom : null,
        rectOf100At2: r2(z.width), offsetOf100At2: p.offsetWidth,
        vwInZoom2: vw ? r2((cr.width - parseFloat(cps.paddingLeft) * (z.width / 100)) / (vw / 10)) : null,   // painted 10vw ÷ real 10vw: 2 = vw is multiplied
        envInZoom2: out.insets.left ? r2(parseFloat(cps.paddingLeft) * (z.width / 100) / out.insets.left) : null,   // painted inset ÷ real inset
      };
    } catch (err) { out.error = String(err && err.message); }
    try { p.remove(); } catch (_) { /* detached already */ }
    out.tiers = { density: body.getAttribute("data-density"), shape: body.getAttribute("data-shape"), desktop: Dom.isDesktop(d),
      html: root.dataset ? Object.assign({}, root.dataset) : null };
    out.wish = { ui: v("--ui-scale"), hud: v("--hud-scale"), btn: v("--hud-btn-scale"), textBoost: v("--hud-text-boost") };
    out.paint = { hudTop: v("--hud-z-top"), hudBot: v("--hud-z-bot"), dock: v("--hud-z-dock"), dockLeft: v("--hud-z-dock-l"), sheet: v("--sheet-scale"), kb: v("--kb"),
      gut: v("--gut"), sal: v("--sal"), sar: v("--sar"), sat: v("--sat"), sab: v("--sab") };
    // #8113 iOS 26+ standalone short viewport: where the world canvas and the topmost shell actually end against the
    // screen. gap > 0 in portrait = the black strip is back (screen bottom minus #game's painted bottom, CSS px).
    const bottom = (e) => { try { return e && e.getBoundingClientRect ? r2(e.getBoundingClientRect().bottom) : null; } catch (_) { return null; } };
    const shells = d.querySelectorAll ? d.querySelectorAll(".screen:not([hidden])") : [];
    // The title (#overlay, not a .screen: it hides with [hidden]) and the rotate blocker (#rotate-device, shown by CSS
    // display, z-system above everything) are shells too: without them the title read shellId null and the blocker
    // never showed (#8149). Topmost wins: blocker, then the last open .screen, then the title.
    const game = d.getElementById("game"), overlay = d.getElementById("overlay"), rotate = d.getElementById("rotate-device");
    const titleUp = !!(overlay && !overlay.hidden);
    let rotateUp = false;
    try { rotateUp = !!rotate && getComputedStyle(rotate).display !== "none"; } catch (_) { rotateUp = false; }
    const shell = rotateUp ? rotate : shells.length ? shells[shells.length - 1] : titleUp ? overlay : null;   // last in DOM ~ topmost
    const sh = sc ? (mq("(orientation: portrait)") ? Math.max(sc.width, sc.height) : Math.min(sc.width, sc.height)) : null;
    out.fill = { fillH: v("--vp-fill-h"), screenH: sh, innerH: window.innerHeight, gameBottom: bottom(game),
      shellBottom: bottom(shell), shellId: shell ? shell.id || null : null,
      title: titleUp, rotate: rotateUp,
      gap: sh != null && game ? r2(sh - bottom(game)) : null };
    return out;
  }

  // #6637: these end the session through G.endRace, and a DRIVER CAREER round's endRace scores it into the career save
  // (Career.scoreRound). Refused while a career round is live, and whenever the flow cannot be read (fail closed).
  const CALL_CAREER_SCORES = new Set(["finishRace"]);
  function careerLive(api) {
    try { const i = api.info(); return !i || i.flow === "career" || i.flow == null; } catch (_) { return true; }
  }
  function call(args) {
    const m = args && args.method;
    if (!callAllowed(m)) throw new Error("method not allowed: " + m);
    const api = window.__apex;
    if (!api || typeof api[m] !== "function") throw new Error("__apex." + m + " unavailable");
    if (CALL_CAREER_SCORES.has(m) && careerLive(api)) throw new Error(m + " refused: it would score a DRIVER CAREER round");
    if (m === "gpuCapture" && _run) _run.gpuTouched = true;
    return api[m].apply(api, Array.isArray(args.args) ? args.args : []);
  }

  // GPU CAPTURE (#7491): enable() stores its mode, and every later launch wraps every GL call in Spector. A capture
  // the link turned on ends with the link (stop() turns it off and clears the stored mode); one already on when the
  // link started is the player's own and stays.
  const gpuMod = () => window.ApexGpuCapture || null;   // its file sets window.ApexGpuCapture; callers try/catch
  function gpuStored() { try { const g = gpuMod(); return !!(g && g.stored()); } catch (_) { return false; } }
  function gpuOff() {
    try { const g = gpuMod(); if (g) g.disable(); } catch (e) { say("gpuCapture off failed: " + ((e && e.message) || e)); }
  }

  // Frame-phase ledger (#6941): PerfSpans p50/p95/p99 per phase. {on, reset} change the recorder (an ACTION);
  // no args only reads it (isRead).
  function ledger(a) {
    const P = typeof PerfSpans !== "undefined" ? PerfSpans : null;
    if (!P) throw new Error("PerfSpans unavailable");
    if (a && a.reset) P.reset();
    if (a && a.on !== undefined) P.on(!!a.on);
    const r = P.report();
    return { on: r.on, ring: r.ring, phases: P.phases, spans: r.spans };
  }

  function perfModule(name, mod, ops, args) {
    const op = args && args.op;
    if (!mod || !ops.includes(op) || typeof mod[op] !== "function") throw new Error(name + "." + op + " unavailable");
    return mod[op](args.opts);
  }

  // PHONE TEST recorder. A recording too long for one comment comes back in pages (#15635 M13): `{op:"json"}` answers
  // page 0 of `pages`, `{op:"json", page:n}` the rest, all cut from the text page 0 read, so a recording still running
  // cannot shift under them. Joined in order the `text`s are the JSON. A short one is the plain string, as before.
  const PAGE_CHARS = 28000;   // a quote or backslash doubles inside the reply's own JSON: still under MAX_REPLY
  let _pagedJson = null;
  function recorder(args) {
    const PR = typeof PhoneRecorder !== "undefined" ? PhoneRecorder : null;
    const ops = ["start", "stop", "isOn", "json"];
    if (!args || args.op !== "json") return perfModule("PhoneRecorder", PR, ops, args);
    const page = args.page == null ? 0 : Number(args.page);
    if (!(Number.isInteger(page) && page >= 0)) throw new Error("recorder.page must be a whole number from 0");
    if (page === 0) {
      const text = perfModule("PhoneRecorder", PR, ops, args);
      _pagedJson = null;
      if (args.page == null && (typeof text !== "string" || JSON.stringify(text).length <= MAX_REPLY)) return text;
      _pagedJson = String(text);
    }
    if (_pagedJson == null) throw new Error("no paged recording: ask for page 0 first");
    const pages = Math.max(1, Math.ceil(_pagedJson.length / PAGE_CHARS));
    if (page >= pages) throw new Error("recorder.page must be under " + pages);
    return { page, pages, chars: _pagedJson.length, text: _pagedJson.slice(page * PAGE_CHARS, (page + 1) * PAGE_CHARS) };
  }

  // apex26.* storage through GameStore when it is up (its broken-storage bookkeeping), else localStorage.
  const gs = () => (typeof GameStore !== "undefined" && GameStore.store ? GameStore.store : null);
  function raw(k) { try { const s = gs(); return s ? s.raw(k) : localStorage.getItem(k); } catch (_) { return null; } }
  function rawSet(k, v) {
    const s = gs();
    try { if (v == null) { if (s) s.rawDel(k); else localStorage.removeItem(k); } else if (s) s.rawSet(k, v); else localStorage.setItem(k, v); } catch (_) { /* blocked */ }
  }
  async function waitReplies(run, capMs) {
    const t0 = Date.now();
    while (_run === run && run.inflight.size && Date.now() - t0 < capMs) {
      const ps = [...run.inflight];
      if (ps.length) await Promise.allSettled(ps);
      else break;
      await new Promise((res) => setTimeout(res, 0));
    }
  }
  function laterReload(fn) {
    const run = _run;
    setTimeout(async () => {
      if (_run !== run) return;
      if (!run) { fn(); return; }   // no link (console, unit): nothing in flight to wait for (#11737 S3)
      await waitReplies(run, RELOAD_REPLY_CAP_MS);
      if (_run === run) fn();
    }, RELOAD_WAIT_MS);
  }
  const later = (fn) => { setTimeout(fn, 500); };

  // The renderer pin BENCHMARK uses (BenchRun.pathPrefs): three.js on WebGPU or WebGL2, or AUTO. THREE PATH is chosen
  // only at boot, so a change reloads (`reload: false` to stage it) and the link re-forms with a new hello.
  const PATHS = ["webgpu", "webgl2", "auto"];
  // Every media bucket a phone-landscape rule in css/ keys on (the band edges at 380/400/500/560 and 700/761/900).
  const GEOM_MEDIA = ["(pointer: coarse)", "(hover: hover)", "(any-pointer: fine)", "(orientation: landscape)", "(max-height: 380px)", "(max-height: 400px)",
    "(max-height: 500px)", "(max-height: 560px)", "(min-width: 700px)", "(min-width: 761px)", "(min-width: 900px)"];
  function pathState() {
    const RP = typeof RendererPicker !== "undefined" ? RendererPicker : null;
    let live = null, engine = null, fallbackWhy = null;
    try { live = RP ? RP.liveThreeApi() || RP.liveBackend() : null; } catch (_) { /* not booted */ }
    try { engine = document.getElementById("game").getAttribute("data-engine"); } catch (_) { /* no canvas */ }
    try { fallbackWhy = sessionStorage.getItem("apex26.gfxFallbackWhy"); } catch (_) { /* private mode */ }
    return { backend: raw("apex26.gfxBackend"), threePath: raw("apex26.tlxForceGL"), live, engine, fallbackWhy };
  }
  function path(args) {
    const to = args && args.to;
    if (to == null) return pathState();
    if (!PATHS.includes(to)) throw new Error("path.to must be one of " + PATHS.join(", "));
    const BR = typeof BenchRun !== "undefined" ? BenchRun : null;
    const p = to === "auto" ? { backend: "three", threePath: null } : BR ? BR.pathPrefs(to, null) : null;
    if (!p) throw new Error("BenchRun unavailable");
    const was = pathState();
    rawSet("apex26.gfxBackend", p.backend);
    rawSet("apex26.tlxForceGL", p.threePath);
    try { for (const k of (typeof RendererPicker !== "undefined" && RendererPicker.RENDERER_SS_KEYS) || []) sessionStorage.removeItem(k); } catch (_) { /* private mode */ }
    const reloading = args.reload !== false;
    if (reloading) laterReload(() => location.reload());
    return { was, pinned: p, reloading };
  }

  // SETTINGS > GRAPHICS > BENCHMARK (BenchRun). start reloads per leg; each reload re-links with a new hello, and the
  // plan (BenchRun.KEY) carries the run across them. `result` is the summary; `leg` one leg in full.
  function bench(args) {
    const BR = typeof BenchRun !== "undefined" ? BenchRun : null;
    if (!BR) throw new Error("BenchRun unavailable");
    const op = args && args.op;
    if (op === "tests") return BR.TESTS.map((t) => ({ id: t.id, label: t.label, legs: t.legs.length }));
    if (op === "start") {
      if (!BR.TESTS.some((t) => t.id === args.test)) throw new Error("unknown bench test: " + args.test);
      const ok = BR.run(args.test);
      if (!ok) throw new Error("a benchmark is already running");
      return { started: args.test };
    }
    if (op === "stop") return { stopped: BR.stop() };
    let plan = null;
    try { plan = JSON.parse(raw(BR.KEY) || "null"); } catch (_) { plan = null; }
    if (op === "status") {
      return plan && { test: plan.test, state: plan.state, i: plan.i, startedAt: plan.startedAt, finishedAt: plan.finishedAt,
        legs: (plan.legs || []).map((l) => ({ label: BenchSummary.legLabel(l), state: l.state, reason: l.reason || null })) };
    }
    if (op === "result") {
      return plan && { test: plan.test, state: plan.state, startedAt: plan.startedAt, finishedAt: plan.finishedAt,
        facts: plan.facts || null, summary: plan.summary || null, scenes: plan.scenes || null,
        mixed: plan.mixed || null, made: (plan.legs || []).map((l) => (l.made ? postedLeg(l).made : null)),
        legs: plan.test === "compare" ? plan.legs.map(comparedLeg) : undefined,
        pageLabs: activeLabs() };   // the page answering now; `made` is what each leg ran with
    }
    if (op === "leg") return plan && plan.legs ? postedLeg(plan.legs[Number(args.i) || 0]) || null : null;
    throw new Error("bench.op must be tests, start, stop, status, result or leg");
  }

  // A downscaled JPEG of what the player sees, as a data URL under SNAP_MAX chars (the reply cap minus the envelope).
  // Quality steps down until the image fits. A WebGL / WebGPU canvas without preserveDrawingBuffer is readable only in
  // the task that PRESENTED it, and a bare rAF read can land before the game's draw or on a frame RenderRate skipped:
  // the first snap after an idle gap came back solid black (#6417). So wait for the renderer's own next present
  // (awaitSoftPresent(ms, "frame") resolves from inside present(); on the soft overlay, a newer blit) and read in that
  // continuation with no await between. `fresh` says which: "frame", "blit", "stale" (nothing presented: paused) or
  // "raf" (no renderer hook).
  const SNAP_MAX = 56000, SNAP_WAIT_MS = 1500;
  function snapRead(args, w, fresh) {
    const soft = document.getElementById("game-soft");
    const src = soft && !soft.hidden && soft.width ? soft : document.getElementById("game");
    if (!src || !src.width || !src.height) throw new Error("no rendered canvas");
    const c = document.createElement("canvas");
    c.width = w; c.height = Math.max(1, Math.round(src.height * w / src.width));
    c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
    const enc = snapEncode((q) => c.toDataURL("image/jpeg", q), args && args.q);
    return { w: c.width, h: c.height, q: enc.q, from: src.id, fresh, chars: enc.url.length, jpeg: enc.url };
  }
  // Step q down by 0.1 from the asked value until the JPEG fits SNAP_MAX. q is clamped to [0.1, 1] first: a q under
  // 0.1 skipped the loop and threw, and Infinity never stepped down (Infinity - 0.1), so it spun forever.
  function snapEncode(encode, askQ) {
    const n = Number(askQ);
    for (let q = n > 0 ? Math.min(1, Math.max(0.1, Math.round(Math.min(n, 1) * 10) / 10)) : 0.6; q >= 0.1; q = Math.round((q - 0.1) * 10) / 10) {
      const url = encode(q);
      if (url.length <= SNAP_MAX) return { q, url };
    }
    throw new Error("snapshot over " + SNAP_MAX + " chars at q 0.1; ask a smaller w");
  }
  async function snap(args) {
    const w = Math.max(64, Math.min(640, Number(args && args.w) || 320));
    const R = typeof GLX !== "undefined" && GLX && typeof GLX.awaitSoftPresent === "function" ? GLX : null;
    if (!R) { await new Promise((res) => requestAnimationFrame(res)); return snapRead(args, w, "raf"); }
    const soft = typeof R.softPresent === "function" && !!R.softPresent();
    let fresh;
    try {
      if (soft && typeof R.invalidateSoftPresent === "function") R.invalidateSoftPresent({ capture: true });   // ask for the blit
      const r = await (soft ? R.awaitSoftPresent(SNAP_WAIT_MS) : R.awaitSoftPresent(SNAP_WAIT_MS, "frame"));
      fresh = r === "stale" ? "stale" : soft ? "blit" : "frame";
    } catch (_) { fresh = "stale"; }
    return snapRead(args, w, fresh);   // synchronous: still inside the presenting task
  }

  // Several steps in one comment: one 4 s round trip instead of one each. Stops at the first failure; `reload` and
  // a `path` change may only be the last step (the page is gone after them). 25 (#6581, Bryce's D5 on #6582; was
  // 10): a whole nav → drive → tap → snap recipe with its waits fits one comment.
  const BATCH_MAX = 25;
  async function batch(args) {
    const steps = args && Array.isArray(args.steps) ? args.steps : null;
    if (!steps || !steps.length || steps.length > BATCH_MAX) throw new Error("batch.steps must hold 1–" + BATCH_MAX + " steps");
    // #6636: a batch the link issued stops once that link ends (TAP TO END): no later step, above all no later drive.
    const run = _run, out = [];
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i] || {};
      if (_run !== run) { out.push({ cmd: s.cmd, ok: false, error: "the link ended" }); break; }
      const ends = s.cmd === "reload" || (s.cmd === "path" && s.args && s.args.to != null && s.args.reload !== false);
      let r;
      if (s.cmd === "batch") r = { ok: false, error: "batch cannot nest" };
      else if (ends && i < steps.length - 1) r = { ok: false, error: s.cmd + " must be the last step" };
      else r = await handle(s);
      out.push(Object.assign({ cmd: s.cmd }, r));
      if (!r.ok || (r.value && r.value.ok === false)) break;   // a tap / nav that did not arrive stops the batch too
    }
    // #7491: under the reply cap, as plan() does: two big steps no longer turn the whole reply into {value:null}.
    return fitSteps(out, MAX_REPLY - 2000);
  }

  // UI NAVIGATION (#6383). `tap` presses ONE control the player uses — by id, label text, data attribute, or a circuit tile by
  // track id — with the real event sequence (pointerdown, pointerup, click) on the real element, so the same handlers,
  // focus moves and timers run as for a thumb. `nav` chains taps through a whole route and waits for each screen. Neither
  // sets game state nor takes a CSS selector, and nothing inside a TAP_DENY area (career, saves, garage files, the
  // lobby and net, the token form) can be pressed.
  // A synthetic tap carries no user activation: audio unlock, haptics, tilt permission and fullscreen stay as they were.
  const ROWS = ["laps", "weather", "mixed", "time", "diff", "quali", "caution", "reliab", "line", "tyres", "dirty"];
  // THE DENY-LIST (Bryce 2026-11-25, "Broad allow-list"): any visible, enabled control the player can press, EXCEPT
  // what is inside these areas: saves and data, career, VS FRIEND / phone pairing (net), the garage and career files,
  // and this link's own token form and badge. An id matches itself and every `<id>-…` below it, on the control or any
  // ancestor, so the doors into an area (mb-career, pm-open-files) are refused with what is behind them.
  const TAP_DENY = [
    "career", "cr-career", "mb-career", "mb-continue",                                  // career
    "save", "mb-saves", "pm-open-files", "pm-panel-files", "pm-files", "pm-settings-file", "pm-other-save-files",
    "pm-share-code", "pm-restore", "pm-checkpoint-save", "cs-garage-file", "cs-garage-reset", "ct-import",   // saves & files
    "vs", "vsfriend", "mb-vs", "mb-phonepad", "pm-phonepad", "mb-steerphone",           // net: VS FRIEND, phone pairing
    "bridge-link", "apex-bridge",                                                         // the token form and the badge
  ];
  const CONTROL_TAGS = new Set(["BUTTON", "A", "SUMMARY", "INPUT", "SELECT", "LABEL", "OPTION"]);
  const CONTROL_ROLES = new Set(["button", "tab", "switch", "menuitem", "menuitemradio", "menuitemcheckbox", "option", "checkbox", "radio", "link", "slider"]);
  const CONTROLS = 'button,a,summary,input,select,label,[role],[data-track-idx],[tabindex]';
  // Topmost first: the first visible one names the screen; none = the race itself (info().state).
  const SCREENS = [["results", "results"], ["pausemenu", "pause"], ["quali", "quali"], ["race-settings", "setup"],
    ["loading", "loading"], ["carsetup", "garage"], ["season-setup", "season"], ["select", "select"], ["pmsettings", "settings"],
    ["datahub", "datahub"], ["learn", "learn"], ["photo-studio", "studio"], ["howtoplay", "help"], ["overlay", "title"]];
  const NAV_STEP_MS = 20000, NAV_GO_MS = 60000;
  const byId = (id) => (typeof document !== "undefined" && document.getElementById ? document.getElementById(id) : null);
  function shown(el) {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      if (e.hidden) return false;
      try { if (typeof getComputedStyle === "function") { const st = getComputedStyle(e); if (st.display === "none" || (e === el && st.visibility === "hidden")) return false; } } catch (_) { /* detached */ }
    }
    return !!el;
  }
  function gameState() { try { return window.__apex && window.__apex.info ? window.__apex.info().state : null; } catch (_) { return null; } }
  function door() {
    try { const p = window.__apex && window.__apex.menuPrep ? window.__apex.menuPrep() : null; return p ? p.door || null : null; } catch (_) { return null; }
  }
  // The garage drive-out plays while the game state is still "menu": the door read says when it is up.
  function screenNow() {
    for (const [id, name] of SCREENS) if (shown(byId(id))) return name;
    const st = gameState();
    if (st === "menu" && (door() || {}).driveOut) return "drive-out";
    return st === "count" || st === "race" ? "race" : st;
  }
  // A miss that a wait can cure (not in the page yet, hidden, disabled): `tap {waitMs}` retries these, nothing else.
  const notYet = (msg) => Object.assign(new Error(msg), { notYet: true });
  function tileFor(track) {
    if (!/^[a-z0-9_-]{1,40}$/.test(String(track || ""))) throw new Error("tile must be a track id");
    const T = typeof Tracks !== "undefined" ? Tracks : null;
    const i = T && T.LIST ? T.LIST.findIndex((t) => t && t.id === track) : -1;
    if (i < 0) throw new Error("unknown track: " + track);
    const strip = byId("sel-tracks");
    for (const r of (strip && strip.children) || []) if (r.dataset && r.dataset.trackIdx === String(i)) return r;
    throw notYet("no " + track + " tile on the picker (open SELECT first)");
  }
  function press(el) {
    const mk = (type) => (typeof PointerEvent === "function"
      ? new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "touch", isPrimary: true, button: 0 })
      : new Event(type, { bubbles: true, cancelable: true }));
    el.dispatchEvent(mk("pointerdown"));
    el.dispatchEvent(mk("pointerup"));
    // detail 1 is the pointer click this follows. el.click() is detail 0, so wireTap
    // fires again and a toggle undoes itself (#8337: BOOST, OT, AERO, shift paddles).
    // Checkbox and radio keep click(): a dispatched MouseEvent skips their activation.
    const nativeToggle = el.tagName === "INPUT" && (el.type === "checkbox" || el.type === "radio");
    if (!nativeToggle && typeof MouseEvent === "function") {
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    } else el.click();
  }
  const attr = (el, k) => (el && typeof el.getAttribute === "function" ? el.getAttribute(k) : null);
  function deniedArea(el) {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const id = e.id || "";
      if (id && TAP_DENY.some((p) => id === p || id.startsWith(p + "-"))) return id;
    }
    return null;
  }
  function isControl(el) {
    return CONTROL_TAGS.has(el.tagName) || CONTROL_ROLES.has(attr(el, "role")) || (el.dataset && el.dataset.trackIdx != null) || attr(el, "tabindex") != null;
  }
  const norm = (t) => String(t == null ? "" : t).replace(/\s+/g, " ").trim().toUpperCase();
  const labelOf = (el) => norm(attr(el, "aria-label") || el.textContent || attr(el, "value") || "");
  // One element from { id } | { tile } | { text } | { data: {name: value} } (+ `within`: an id to search under, `nth`).
  function findEl(a) {
    if (a.tile != null) return [tileFor(a.tile), "tile:" + a.tile];
    if (a.id != null) {
      if (!/^[A-Za-z][\w-]{0,80}$/.test(String(a.id))) throw new Error("id must be an element id (letters, digits, - and _)");
      const el = byId(a.id);
      if (!el) throw notYet("#" + a.id + " not in the page");
      return [el, a.id];
    }
    const data = a.data && typeof a.data === "object" ? Object.entries(a.data) : null;
    if (a.text == null && !data) throw new Error("name the control: id, tile, text or data");
    if (data && (!data.length || data.length > 3 || data.some(([k, v]) => !/^[a-z][a-z0-9-]{0,40}$/.test(k) || String(v).length > 80))) throw new Error("data takes 1-3 {name: value} pairs (data-<name>)");
    const root = a.within != null ? byId(a.within) : document;
    if (!root || typeof root.querySelectorAll !== "function") throw new Error(a.within != null ? "#" + a.within + " not in the page" : "no document to search");
    const want = a.text != null ? norm(a.text) : null;
    if (want === "") throw new Error("text is empty");
    const pool = Array.from(root.querySelectorAll(CONTROLS)).filter((el) => shown(el) && !deniedArea(el) &&
      (!data || data.every(([k, v]) => attr(el, "data-" + k) === String(v))));
    let hits = want == null ? pool : pool.filter((el) => labelOf(el) === want);
    if (want != null && !hits.length) hits = pool.filter((el) => labelOf(el).startsWith(want));
    const what = want != null ? "text:" + want : "data:" + data.map(([k, v]) => k + "=" + v).join(",");
    if (!hits.length) throw notYet("no visible control matches " + what);
    if (a.nth != null && !(Number.isInteger(a.nth) && a.nth >= 0)) throw new Error("nth must be a whole number from 0");
    const nth = a.nth != null ? a.nth : null;
    if (hits.length > 1 && nth == null) throw new Error(hits.length + " controls match " + what + " (" + hits.slice(0, 6).map((h) => h.id || h.tagName).join(", ") + "): add nth or within");
    const el = hits[nth || 0];
    if (!el) throw new Error("nth " + nth + " is past the " + hits.length + " matches");
    return [el, el.id || what];
  }
  // The checks every press and every set makes: shown, enabled, a control, outside the denied areas.
  function usable(el, what) {
    const area = deniedArea(el);
    if (area) throw new Error(what + " is refused: inside #" + area + " (saves, career, net or the link)");
    if (!isControl(el)) throw new Error(what + " is not a control");
    const forEl = el.tagName === "LABEL" ? (el.control || (attr(el, "for") ? byId(attr(el, "for")) : null)) : el;
    if (forEl && forEl.tagName === "INPUT" && forEl.type === "file") throw new Error(what + " opens a file picker");
    if (el.tagName === "A" && attr(el, "href") && !String(attr(el, "href")).startsWith("#")) throw new Error(what + " leaves the game");
    if (!shown(el)) throw notYet(what + " is not visible (screen " + screenNow() + ")");
    if (el.disabled || attr(el, "aria-disabled") === "true") throw notYet(what + " is disabled");
    return el;
  }
  function tapEl(args) {
    const [el, what] = findEl(args || {});
    press(usable(el, what));
    return what;
  }
  const pause = (ms) => new Promise((res) => setTimeout(res, ms));
  async function until(pred, ms) {
    const end = Date.now() + ms;
    for (;;) {
      let v = false;
      try { v = pred(); } catch (_) { v = false; }
      if (v) return true;
      if (Date.now() >= end) return false;
      await pause(100);
    }
  }
  const SCREEN_NAMES = new Set(SCREENS.map((s) => s[1]).concat(["drive-out", "race"]));
  // `waitMs` (#6581, capped TAP_WAIT_MAX): poll until the control is in the page, visible and enabled, then press it —
  // END TIME TRIAL appears only once the car is in its box, so a tap sent with the drive no longer races it. Only a
  // notYet miss is retried; a refused area, a bad name or an ambiguous label fails at once.
  const TAP_WAIT_MAX = 30000;
  async function tap(args) {
    const a = args || {};
    if (a.until != null && !SCREEN_NAMES.has(a.until)) throw new Error("tap.until must be one of " + [...SCREEN_NAMES].join(", "));
    const wait = Math.max(0, Math.min(TAP_WAIT_MAX, Number(a.waitMs) || 0)), t0 = Date.now(), run0 = _run;
    let what;
    for (;;) {
      if (linkEnded(run0)) throw new Error("the link ended: tap refused");   // #6636: no press after TAP TO END
      try { what = tapEl(a); break; } catch (e) {
        if (!e || !e.notYet || Date.now() - t0 >= wait) throw new Error(String((e && e.message) || e) + (wait && e && e.notYet ? " after " + wait + " ms" : ""));
        await pause(100);
      }
    }
    const ms = Math.max(0, Math.min(NAV_GO_MS, Number(a.ms) || NAV_STEP_MS));
    const ok = a.until == null ? true : await until(() => screenNow() === a.until, ms);
    return Object.assign({ tapped: what, screen: screenNow(), state: gameState(), ok }, wait ? { waited: Date.now() - t0 } : null);
  }
  // WHEN (#6581): wait until the screen, the game state or the page's visibility reads a value (≤ WHEN_MAX ms), so a
  // batch step waits for what it needs instead of a guessed `wait`. `ok` false stops a batch. `visible` true / false
  // is the page; `visible: "<id>"` (#6582) waits for that element to be shown (the `shown` test a tap makes).
  const WHEN_MAX = 60000;
  async function when(args) {
    const a = args || {};
    const keys = ["screen", "state", "visible"].filter((k) => a[k] != null);
    if (keys.length !== 1) throw new Error("when takes ONE of screen, state, visible (and ms)");
    if (a.screen != null && !SCREEN_NAMES.has(a.screen)) throw new Error("when.screen must be one of " + [...SCREEN_NAMES].join(", "));
    const elId = typeof a.visible === "string" && /^[A-Za-z][\w-]{0,80}$/.test(a.visible) ? a.visible : null;
    if (a.visible != null && typeof a.visible !== "boolean" && !elId) throw new Error("when.visible takes true, false or an element id");
    const read = elId ? () => shown(byId(elId))
      : { screen: screenNow, state: gameState, visible: () => typeof document === "undefined" || !document.hidden }[keys[0]];
    const want = elId ? true : a[keys[0]];
    const ms = Math.max(0, Math.min(WHEN_MAX, Number(a.ms) || NAV_STEP_MS)), t0 = Date.now();
    const ok = await until(() => read() === want, ms);
    return Object.assign({ ok, [keys[0]]: read(), screen: screenNow(), state: gameState(), waited: Date.now() - t0 }, elId ? { id: elId } : null);
  }
  // One SettingRow (rs-<row>): tap its › chevron until the select reads `want`, at most once per option.
  async function setRow(row, want) {
    const sel = byId("rs-" + row + "-sel");
    if (!sel) throw new Error("rs-" + row + " not in the page");
    const values = Array.from(sel.options || []).map((o) => o.value);
    if (!values.includes(String(want))) throw new Error(row + " must be one of " + values.join(", "));
    if (sel.disabled) throw new Error(row + " is locked on this session");
    for (let k = 0; k <= values.length && sel.value !== String(want); k++) { tapEl({ id: "rs-" + row + "-next" }); await pause(60); }
    if (sel.value !== String(want)) throw new Error(row + " stuck at " + sel.value);
    return sel.value;
  }
  // SET (Bryce 2026-11-25). { id | text | data, value }: a control through its own UI path — a SettingRow's › chevron
  // (its handler stores and applies the value, as a thumb does), a <select>'s change, a checkbox's click, a range's
  // input + change. { key, value }: a preference by its SETTINGS FILE key (SettingsExport.SPEC: preferences only, by
  // construction never the garage, saves or accounts), written the way a settings-file import writes it. Most screens
  // read a stored key at the next reload, so that reply says `reload: true` (send `reload` after the last one).
  // #11737 S1: a bare substring /net|turn|career/ hit speedVignette, camTuneTrack, cockpitTurnChaseLead and lookCareer.
  // Stems no preference contains stay substrings (ALLCAPS, apex26. and compounds included); net, turn (the TURN relay)
  // and career deny at the start of a word (camelCase, acronym or separator split); the two real rows are allowed by name.
  const DENY_STEM = /token|save|slot|lobby|relay|spotify|account/i, DENY_WORD = /^(net|turn|career)/;
  const DENY_ALLOW = new Set(["lookCareer", "cockpitTurnChaseLead"]);
  const SET_KEY_DENY = { test: (key) => {
    const k = String(key);
    if (DENY_STEM.test(k)) return true;
    if (DENY_ALLOW.has(k)) return false;
    return k.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])|[^A-Za-z]+/).some((w) => DENY_WORD.test(w.toLowerCase()));
  } };
  const settingsApi = () => (typeof SettingsExport !== "undefined" && Array.isArray(SettingsExport.SPEC) ? SettingsExport : null);
  const fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }));
  async function setControl(el, what, want) {
    if (el.tagName === "SELECT") {
      const values = Array.from(el.options || []).map((o) => o.value);
      if (!values.includes(String(want))) throw new Error(what + " must be one of " + values.join(", "));
      const sib = Array.from((el.parentElement && el.parentElement.children) || []).find((c) => attr(c, "data-step") === "1");
      const next = sib || (el.id && el.id.endsWith("-sel") ? byId(el.id.slice(0, -4) + "-next") : null);
      if (next && shown(next) && !next.disabled) {
        for (let k = 0; k <= values.length && el.value !== String(want); k++) { press(next); await pause(60); }
      } else if (el.value !== String(want)) { el.value = String(want); fire(el, "input"); fire(el, "change"); }
      if (el.value !== String(want)) throw new Error(what + " stuck at " + el.value);
      return el.value;
    }
    if (el.tagName === "INPUT" && (el.type === "checkbox" || el.type === "radio")) {
      if (typeof want !== "boolean") throw new Error(what + " takes true or false");
      if (!!el.checked !== want) press(el);
      if (!!el.checked !== want) throw new Error(what + " stuck at " + el.checked);   // a radio never unchecks itself (#11737 S2)
      return !!el.checked;
    }
    if (el.tagName === "INPUT" && (el.type === "range" || el.type === "number")) {
      const n = Number(want);
      if (!Number.isFinite(n)) throw new Error(what + " takes a number");
      el.value = String(n); fire(el, "input"); fire(el, "change");
      return Number(el.value);
    }
    throw new Error(what + " is not a select, checkbox, radio or range");
  }
  // The SETTINGS FILE import's own rules (settings-export-body.js applySettings): never an `info` row (a migration
  // version) or a `noImport` one, a row's `normalize` first, then its type and `oneOf`. Tables (an object or computed
  // default) are set on their own screen, and a row with no default to type-check needs a `oneOf`. A computed default
  // with a `oneOf` (gfxSsao, the device's own choice) is a single value: the `oneOf` is its type (#11743 B1).
  function setKey(key, value) {
    const SE = settingsApi(), S = gs();
    if (!SE || !S) throw new Error("the settings store is not up");
    if (typeof key !== "string" || SET_KEY_DENY.test(key)) throw new Error("key not allowed: " + key);
    const row = SE.SPEC.find((r) => r && r.k === key);
    if (!row || row.info || row.noImport) throw new Error("not a settings key: " + key + " (the SPEC rows in js/ui/settings-export.js)");
    const def = row.def;
    if ((typeof def === "function" && !row.oneOf) || (def !== null && typeof def === "object")) throw new Error(key + " is a table: set it on its own screen");
    if (value !== null && typeof value === "object") throw new Error(key + " takes a single value");
    let v = value;
    if (v !== null && row.normalize) { v = row.normalize(v); if (v === undefined) throw new Error(key + ": " + JSON.stringify(value) + " is not a value it takes"); }
    if (v !== null && def == null && !row.oneOf) throw new Error(key + " has no type to check: set it on its own screen");
    if (v !== null && def != null && typeof def !== "function" && typeof v !== typeof def) throw new Error(key + " takes a " + typeof def);
    if (v !== null && row.oneOf && !row.oneOf.some((o) => o === v)) throw new Error(key + " must be one of " + row.oneOf.join(", "));
    if (typeof v === "string" && v.length > 200) throw new Error(key + ": value too long");
    const rk = "apex26." + key, read = () => (row.lane === "raw" ? S.raw(rk) : S.get(key, undefined));
    const was = read();
    const ok = row.lane === "raw" ? (v === null ? S.rawDel(rk) : S.rawSet(rk, String(v))) : S.set(key, v === null ? undefined : v);
    if (ok === false) throw new Error("storage refused the write");
    const now = read();
    return { key, was: was === undefined ? null : was, now: now === undefined ? null : now, reload: true };
  }
  async function set(args) {
    const a = args || {};
    if (!Object.prototype.hasOwnProperty.call(a, "value")) throw new Error("set needs a value");
    if (a.key != null) return setKey(a.key, a.value);
    const [el, what] = findEl(a);
    usable(el, what);
    return { set: what, value: await setControl(el, what, a.value), screen: screenNow() };
  }
  // SETTINGS (#6582 unit 4, #7921 m2). `settings {op}` over the SettingsExport.SPEC rows minus SET_KEY_DENY:
  // `read` every row's effective value (stored, else the shipped default) and whether it is CHANGED; `diff` only the
  // changed rows with their default; `snapshot` copies the stored values into this page's memory (never the disk, never
  // a comment); `restore` writes back each row that moved since the snapshot, the way it was stored. `keys` (names) or
  // `group` narrows any op; without `keys` a table reads as {table: <chars>}. read / diff are READs; snapshot and restore
  // are ACTIONs (one at a time), and restore says `reload: true`.
  let _settingsSnap = null;
  const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function settingsRows(a) {
    const SE = settingsApi(), S = gs();
    if (!SE || !S) throw new Error("the settings store is not up");
    const keys = a.keys == null ? null : Array.isArray(a.keys) && a.keys.every((k) => typeof k === "string") ? a.keys : null;
    if (a.keys != null && !keys) throw new Error("settings.keys must be a list of key names");
    if (a.group != null && typeof a.group !== "string") throw new Error("settings.group must be a string");
    const rows = SE.SPEC.filter((r) => r && typeof r.k === "string" && !SET_KEY_DENY.test(r.k)
      && (!keys || keys.includes(r.k)) && (a.group == null || r.group === a.group));
    const unknown = keys ? keys.filter((k) => !rows.some((r) => r.k === k)) : [];
    return { S, rows, unknown };
  }
  // What the PLAYER stored, null when never written. The store's get() and raw() answer the shipped default for a key
  // SettingsDefaults names, which would make a snapshot record "the default" and a restore WRITE it: so getStored()
  // for the JSON lane, and the store's storedOnly raw read for a raw key with a shipped default: it honours a refused
  // write's in-session override, which the disk does not hold (#11743 B2). An object is cloned, never the store's cached
  // one, so a snapshot cannot move with an in-place edit (#11743 B3).
  const shipped = (k) => typeof SettingsDefaults !== "undefined" && !!SettingsDefaults.has && SettingsDefaults.has(k);
  function storedOf(S, r) {
    const rk = "apex26." + r.k;
    let v;
    if (r.lane !== "raw") v = typeof S.getStored === "function" ? S.getStored(r.k) : S.get(r.k, undefined);
    else v = S.raw(rk, shipped(r.k) ? { storedOnly: true } : undefined);
    if (v !== null && typeof v === "object") v = JSON.parse(JSON.stringify(v));
    return v === undefined ? null : v;
  }
  const defaultOfRow = (r) => (shipped(r.k) ? SettingsDefaults.get(r.k) : typeof r.def === "function" ? undefined : r.def);   // a computed default needs the game
  function settings(args) {
    const a = args || {}, op = a.op || "read";
    if (!["read", "diff", "snapshot", "restore"].includes(op)) throw new Error("settings.op must be read, diff, snapshot or restore");
    const { S, rows, unknown } = settingsRows(a);
    const extra = unknown.length ? { unknown } : {};
    if (op === "snapshot") {
      _settingsSnap = { at: Date.now(), values: rows.filter((r) => !r.info && !r.noImport).map((r) => [r, storedOf(S, r)]) };
      return Object.assign({ op, keys: _settingsSnap.values.length, at: _settingsSnap.at }, extra);
    }
    if (op === "restore") {
      if (!_settingsSnap) throw new Error("no snapshot on this page: send settings {op:\"snapshot\"} first");
      const want = new Set(rows.map((r) => r.k)), restored = [], failed = [];
      for (const [r, v] of _settingsSnap.values) {
        if (!want.has(r.k) || sameJson(storedOf(S, r), v)) continue;
        const ok = r.lane === "raw" ? (v === null ? S.rawDel("apex26." + r.k) : S.rawSet("apex26." + r.k, String(v))) : S.set(r.k, v === null ? undefined : JSON.parse(JSON.stringify(v)));
        (ok === false ? failed : restored).push(r.k);
      }
      return Object.assign({ op, restored, failed, from: _settingsSnap.at, reload: restored.length > 0 }, extra);
    }
    const out = {};
    let changed = 0;
    // As the SETTINGS FILE's collect(): normalize first, then the row's own `changed` test, else a JSON compare.
    for (const r of rows) {
      const raw = storedOf(S, r), def = defaultOfRow(r);
      const stored = raw !== null && r.normalize ? (r.normalize(raw) ?? null) : raw;
      const diff = stored !== null && !r.info && def !== undefined && (r.changed ? !!r.changed(stored) : !sameJson(stored, def));
      if (diff) changed++;
      if (op === "diff" && !diff) continue;
      let value = op === "diff" ? stored : stored !== null ? stored : def === undefined ? null : def;
      // A whole-SPEC read lists a table by size only (a reply is capped at MAX_REPLY): name it in `keys` to read it.
      if (!a.keys && value !== null && typeof value === "object") value = { table: JSON.stringify(value).length };
      out[r.k] = op === "diff" ? { value, def: !a.keys && def !== null && typeof def === "object" ? { table: JSON.stringify(def).length } : def }
        : Object.assign({ value }, diff ? { changed: true } : {}, r.group ? { group: r.group } : {});
    }
    return Object.assign({ op, rows: rows.length, changed, settings: out }, _settingsSnap ? { snapshotAt: _settingsSnap.at } : {}, extra);
  }
  // KEY / SCROLL. `key` sends one keydown + keyup (synthetic: not trusted, so it never ends a `drive`) to the focused
  // element or a named one; `scroll` moves a visible element, or the page, by px, to its top / bottom, or brings an
  // element into view.
  const KEYS = ["Escape", "Enter", "Space", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown", "Backspace"];
  function key(args) {
    const a = args || {};
    if (!KEYS.includes(a.key)) throw new Error("key must be one of " + KEYS.join(", "));
    const el = a.id != null ? usable(findEl({ id: a.id })[0], a.id) : (document.activeElement || document.body);
    if (!el) throw new Error("nothing has the focus");
    if (deniedArea(el)) throw new Error("key refused: the focus is inside #" + deniedArea(el));
    // A key on the body reaches the page's global handlers, which act for whatever screen is up: not while a denied one is.
    const up = a.id == null && (el === document.body || el === document.documentElement) ? TAP_DENY.find((p) => shown(byId(p))) : null;
    if (up) throw new Error("key refused: #" + up + " is on screen and nothing in it has the focus");
    const k = a.key === "Space" ? " " : a.key;
    const init = { key: k, code: a.key, bubbles: true, cancelable: true, shiftKey: !!a.shift };
    const KE = typeof KeyboardEvent === "function" ? KeyboardEvent : Event;
    const go = el.dispatchEvent(new KE("keydown", init));
    el.dispatchEvent(new KE("keyup", init));
    return { key: a.key, to: el.id || el.tagName || "document", prevented: !go, screen: screenNow() };
  }
  function scroll(args) {
    const a = args || {};
    let el = null;
    if (a.id != null) {
      el = findEl({ id: a.id })[0];
      if (deniedArea(el)) throw new Error("scroll refused: inside #" + deniedArea(el));
      if (!shown(el)) throw new Error(a.id + " is not visible");
    } else el = document.scrollingElement || document.documentElement;
    if (a.into) { if (a.id == null) throw new Error("into needs an id"); el.scrollIntoView({ block: "center" }); }
    else if (a.to === "top") el.scrollTop = 0;
    else if (a.to === "bottom") el.scrollTop = el.scrollHeight;
    else if (Number.isFinite(Number(a.by)) && a.by != null) el.scrollTop += Number(a.by);
    else throw new Error("scroll takes by (px), to top / bottom, or into:true with an id");
    return { scrolled: a.id || "page", top: Math.round(el.scrollTop || 0), height: el.scrollHeight || 0, view: el.clientHeight || 0 };
  }
  const FLOWS = { tt: "mb-tt", race: "mb-race" };
  // ROUTES (#6582 unit 6, #7921 m3): `nav {to}` opens one title door and waits for its screen; `to:"settings"` with
  // `tab` then opens that settings page (its hub door, then its panel). SAVES & DATA is a TAP_DENY door: not a tab here.
  // Each route is its [door id, screen] steps: SEASON's door opens its circuit picker (js/ui/title-flow.js), and
  // SEASON SETUP opens over it from CUSTOMISE (js/ui/select-screen.js `sel-customise`).
  const ROUTES = { season: [["mb-season", "select"], ["sel-customise", "season"]], learn: [["mb-learn", "learn"]], data: [["mb-data", "datahub"]],
    watch: [["mb-watch", "datahub"]], studio: [["mb-photo", "studio"]], help: [["mb-help", "help"]], garage: [["mb-garage", "garage"]],
    settings: [["mb-settings", "settings"]] };
  const TABS = ["controls", "driving", "display", "appearance", "a11y", "audio", "graphics", "visual", "progress", "credits", "advanced"];
  function tabSteps(tab) {   // [door id, panel id] pairs, as js/ui/settings-tabs.js routes names them
    if (tab === "audio") return [["pm-audio", "audioset"]];
    if (tab === "advanced") return [["pm-open-controls", "pm-panel-controls"], ["pm-advanced", "advanced"]];
    return [["pm-open-" + tab, "pm-panel-" + tab]];
  }
  async function route(a, step, done) {
    if (!own(ROUTES, a.to)) throw new Error("nav.to must be one of " + Object.keys(ROUTES).join(", "));
    if (a.tab != null && (a.to !== "settings" || !TABS.includes(a.tab))) throw new Error("nav.tab takes to:\"settings\" and one of " + TABS.join(", "));
    for (const k of ["flow", "entry", "track", "weather", "tod", "go", "quali"]) if (a[k] != null) throw new Error("nav.to takes no " + k);
    for (const [door, screen] of ROUTES[a.to]) if (!(await step(door, () => tapEl({ id: door }), screen))) return done(false);
    for (const [id, panel] of a.tab != null ? tabSteps(a.tab) : []) if (!(await step(id, () => tapEl({ id }), () => shown(byId(panel))))) return done(false);
    return done(true);
  }
  async function nav(args) {
    const a = args || {};
    const entry = a.entry || "setup", flow = a.flow || "tt", isRoute = a.to != null;
    if (!isRoute) {
      if (!["setup", "garage", "daily"].includes(entry)) throw new Error("nav.entry must be setup, garage or daily");
      if (!FLOWS[flow]) throw new Error("nav.flow must be tt or race");
      if (entry === "daily" && (flow !== "tt" || a.track != null || a.weather != null || a.tod != null)) throw new Error("daily pins its own circuit, weather and hour (flow tt, no track/weather/tod)");
      if (entry !== "daily" && a.track == null) throw new Error("nav.track is required");
      if (a.quali != null && a.quali !== "sim" && a.quali !== "stop") throw new Error("nav.quali must be sim or stop");
    }
    const steps = [];
    const t0 = Date.now(), run0 = _run;
    const step = async (name, act, wantScreen, ms) => {
      const s0 = Date.now();
      let out = null;
      if (linkEnded(run0)) { steps.push({ step: name, ok: false, screen: screenNow(), error: "the link ended" }); return false; }   // #6636
      try { out = await act(); } catch (e) { steps.push({ step: name, ok: false, screen: screenNow(), error: String(e.message || e) }); return false; }
      const ok = wantScreen ? await until(typeof wantScreen === "function" ? wantScreen : () => screenNow() === wantScreen, ms || NAV_STEP_MS) : true;
      steps.push(Object.assign({ step: name, ok, screen: screenNow(), ms: Date.now() - s0 }, out != null && out !== true ? { value: out } : {}));
      return ok;
    };
    const done = (ok) => Object.assign({ ok }, isRoute ? Object.assign({ to: a.to }, a.tab != null ? { tab: a.tab } : {}) : { flow, entry },
      { screen: screenNow(), state: gameState(), ms: Date.now() - t0, steps, door: door() });
    if (screenNow() !== "title") throw new Error("nav starts on the title screen (now " + screenNow() + ")");
    if (isRoute) return route(a, step, done);
    const go = [
      () => step(entry === "daily" ? "mb-daily" : FLOWS[flow], () => tapEl({ id: entry === "daily" ? "mb-daily" : FLOWS[flow] }), "select"),
    ];
    if (entry !== "daily") go.push(() => step("tile:" + a.track, () => { tapEl({ tile: a.track }); },
      () => tileFor(a.track).getAttribute("aria-pressed") === "true"));
    if (entry === "garage") {
      go.push(() => step("sel-car", () => tapEl({ id: "sel-car" }), "garage"));
      go.push(() => step("cs-done", () => tapEl({ id: "cs-done" }), "setup"));
    } else go.push(() => step("sel-go", () => tapEl({ id: "sel-go" }), "setup"));
    if (a.weather != null) go.push(() => step("weather", () => setRow("weather", a.weather)));
    if (a.tod != null) go.push(() => step("time", () => setRow("time", a.tod)));
    const raced = () => { const sc = screenNow(); return sc === "drive-out" || sc === "race"; };
    if (a.go !== false) {
      go.push(() => step("rs-go", () => tapEl({ id: "rs-go" }), () => raced() || screenNow() === "quali", NAV_GO_MS));
      // Qualifying on (the setup's QUALIFYING row, or a saved profile that keeps it on) opens the sheet before the
      // grid: SIMULATE takes the model's lap, then TO THE GRID builds the race (__apex.qualiSheet presses them). `quali:"stop"` stays on it.
      const sheet = (op) => window.__apex.qualiSheet(op);
      go.push(async () => screenNow() !== "quali" || a.quali === "stop" ? true
        : (await step("quali:sim", () => { sheet("sim"); }, () => sheet().done))
          && step("quali:go", () => { if (!sheet().go) throw new Error("TO THE GRID is gated (a rival's lap)"); sheet("go"); }, raced, NAV_GO_MS));
    }
    for (const g of go) if (!(await g())) return done(false);
    return done(true);
  }

  // DRIVING (#6397). `drive` hands the player car to SoakRun's closed-loop driver (js/perf/soak-run.js drive(): the
  // AUTO SOAK law plus PitLane's own lane lines) — agent control through the setInput seam, never a player assist. It
  // runs only from this command, and lets go on `stop`, a quit, a pause, a hidden page or a real touch/key. `to:"box"`
  // drives on to the pit entry, down the lane and stops in this car's box; `laps` / `seconds` is an autopilot lap.
  // A drive is an ACTION, but `status` / `stop` are READs (CONCURRENCY): they answer while the drive still runs.
  // No `to:"grid"`: nothing in the game reads a car parked on its grid slot (the grid is placed by race(), a restart
  // re-grids by itself), so there is no state for it to reach.
  const DRIVE_MS = 240000, DRIVE_START_MS = 30000, HANDS_OFF_MS = 300000, END_IDS = ["hud-end-session", "hud-work"];
  async function drive(args) {
    const a = args || {};
    const S = typeof SoakRun !== "undefined" ? SoakRun : null;
    if (!S || typeof S.drive !== "function") throw new Error("SoakRun.drive unavailable");
    if (a.stop) { const was = S.driving(), last = S.driveStop("bridge"); return { stopped: was, last: last || S.driveStatus().last || null }; }
    if (a.status) return S.driveStatus();
    if (a.to === "grid") throw new Error("drive.to grid: no game state reads a parked grid slot (race() places the grid)");
    const n = [a.to != null, a.laps != null, a.seconds != null].filter(Boolean).length;
    if (n !== 1) throw new Error('drive takes one of {to:"box"}, {laps:1-5}, {seconds:1-600}, {stop:true}, {status:true}');
    if (a.to != null && a.to !== "box") throw new Error('drive.to must be "box"');
    if (a.laps != null && !(Number.isInteger(a.laps) && a.laps >= 1 && a.laps <= 5)) throw new Error("drive.laps must be 1-5");
    if (a.seconds != null && !(Number(a.seconds) >= 1 && Number(a.seconds) <= 600)) throw new Error("drive.seconds must be 1-600");
    if (a.handsOff != null && typeof a.handsOff !== "boolean") throw new Error("drive.handsOff takes true or false");
    const hands = a.handsOff === true;
    // A hands-off drive is capped shorter (no touch ends it) and needs its STOP on screen before the car is taken.
    const ms = Math.max(5000, Math.min(hands ? HANDS_OFF_MS : 600000, Number(a.ms) || DRIVE_MS));
    if (hands && a.seconds != null && Number(a.seconds) * 1000 > HANDS_OFF_MS) throw new Error("a hands-off drive is at most " + HANDS_OFF_MS / 1000 + " s");
    const run0 = _run;
    // Straight after `nav`'s RACE! the garage drive-out is still playing (state "menu"): wait for the session.
    await until(() => { const st = gameState(); return st === "race" || st === "count"; }, DRIVE_START_MS);
    if (linkEnded(run0)) throw new Error("the link ended: drive refused");   // #6636
    if (hands && !drivingBanner(true, true)) throw new Error("drive.handsOff needs the STOP banner on screen (no page body)");
    const run = S.drive({ to: a.to, laps: a.laps, seconds: a.seconds != null ? Number(a.seconds) : undefined, ms, handsOff: hands || undefined });
    // The banner goes when the drive ends for ANY reason (stop, a real touch, pause, hidden, quit, the link ending):
    // every end resolves this promise. A newer drive owns the banner, so the replaced one's end does not hide it.
    const mine = ++_drvTok;
    drivingBanner(true, hands);
    const off = () => { if (mine === _drvTok) drivingBanner(false); };
    run.then(off, off);
    if (a.wait === false) { run.catch(() => {}); return Object.assign({ started: true }, S.driveStatus()); }
    const r = await run;
    // In the box: wait for the HUD to show the pit actions, so a following `tap` in the same batch finds them.
    if (r.inBox) await until(() => END_IDS.some((id) => shown(byId(id))), 1500);
    // `ok` false when the goal was not met, so a batch stops before a tap that would miss.
    const ok = a.to === "box" ? r.inBox : r.reason === (a.laps != null ? "laps" : "seconds");
    return Object.assign({ ok, screen: screenNow(), state: gameState(), pitActions: END_IDS.filter((id) => shown(byId(id))) }, r);
  }

  // RECTS (#6581, #6582 unit 1): where HUD and menu elements sit, read on the device — `display` / `geom` give sizes
  // only and `snap` is the canvas, so #6518's SPEED vs STEER RIGHT overlap could not be measured. Ids only, never a
  // selector; an id inside a TAP_DENY area answers `refused`; at most RECTS_MAX. Read-only.
  const RECTS_MAX = 40;
  function rectsOf(args) {
    const ids = args && Array.isArray(args.ids) ? args.ids : null;
    if (!ids || !ids.length || ids.length > RECTS_MAX) throw new Error("ids must hold 1–" + RECTS_MAX + " element ids");
    return ids.map((id) => {
      if (typeof id !== "string" || !/^[A-Za-z][\w-]{0,80}$/.test(id)) throw new Error("not an element id: " + JSON.stringify(id));
      // A denied id answers `refused` whether or not it exists, so the answer never says what is in the page.
      if (TAP_DENY.some((p) => id === p || id.startsWith(p + "-"))) return { id, refused: true };
      const el = byId(id);
      if (!el) return { id, missing: true };
      if (deniedArea(el)) return { id, refused: true };
      const r = el.getBoundingClientRect();
      let fontSize = null;
      try { fontSize = getComputedStyle(el).fontSize || null; } catch (_) { /* detached */ }
      return { id, x: r2(r.left), y: r2(r.top), w: r2(r.width), h: r2(r.height), visible: shown(el) && r.width > 0 && r.height > 0, fontSize };
    });
  }
  const rects = (args) => ({ viewport: [window.innerWidth, window.innerHeight], screen: screenNow(), rects: rectsOf(args) });
  // Every visible pair that intersects, with the shared box (HudLayout's own collision boxes, js/ui/hud-layout.js).
  function overlaps(args) {
    const all = rectsOf(args), rs = all.filter((r) => r.visible), out = [];
    for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) {
      const a = rs[i], b = rs[j], x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
      const w = Math.min(a.x + a.w, b.x + b.w) - x, h = Math.min(a.y + a.h, b.y + b.h) - y;
      if (w > 0 && h > 0) out.push({ a: a.id, b: b.id, x: r2(x), y: r2(y), w: r2(w), h: r2(h), area: r2(w * h) });
    }
    return { screen: screenNow(), checked: rs.map((r) => r.id), skipped: all.filter((r) => !r.visible).map((r) => r.id), overlaps: out };
  }

  // DOM (#6582 unit 5, #7921 m5): the current screen's layout as data — every visible element under its root that has
  // an id, a role or is a control or heading, with its box, short label and state. `screen` names the screen to read
  // (it must be up); `id` reads under one element instead. A denied area is skipped and counted, never described.
  // tools/bridge/overlay.mjs draws these boxes over a `snap` as SVG on the session side. Read-only.
  const DOM_MAX = 200, DOM_TEXT = 40, HEADINGS = new Set(["H1", "H2", "H3"]);
  const deniedId = (id) => !!id && TAP_DENY.some((p) => id === p || id.startsWith(p + "-"));
  const holdsDenied = (el) => Array.from(el.children || []).some((k) => k && (deniedId(k.id) || holdsDenied(k)));
  function dom(args) {
    const a = args || {};
    let root = null, name = screenNow();
    if (a.id != null) {
      root = findEl({ id: a.id })[0];
      if (deniedArea(root)) throw new Error("dom refused: inside #" + deniedArea(root));
    } else if (a.screen != null) {
      const hit = SCREENS.find(([, n]) => n === a.screen);
      if (!hit) throw new Error("dom.screen must be one of " + SCREENS.map(([, n]) => n).join(", "));
      if (!shown(byId(hit[0]))) throw new Error(a.screen + " is not on screen (now " + name + ")");
      root = byId(hit[0]); name = a.screen;
    } else { const hit = SCREENS.find(([id]) => shown(byId(id))); root = hit ? byId(hit[0]) : document.body; }
    if (!root || !shown(root)) throw new Error("nothing to read");
    const nodes = [];
    let refused = 0, truncated = false;
    const walk = (el) => {
      for (const c of el.children || []) {
        if (!c || c.nodeType !== 1 || c.hidden) continue;
        if (!shown(c)) continue;
        if (deniedId(c.id)) { refused++; continue; }
        const ctl = isControl(c), role = attr(c, "role");
        if (c.id || ctl || role || HEADINGS.has(c.tagName)) {
          if (nodes.length >= DOM_MAX) { truncated = true; return; }
          const r = c.getBoundingClientRect ? c.getBoundingClientRect() : null;
          if (r && r.width > 0 && r.height > 0) {
            // textContent carries every descendant's text: a label is never built over a denied child (#8438 review).
            const label = attr(c, "aria-label") || ((ctl || HEADINGS.has(c.tagName) || !(c.children && c.children.length)) && !holdsDenied(c)
              ? String(c.textContent || "").replace(/\s+/g, " ").trim() : "");
            nodes.push(Object.assign({ tag: String(c.tagName).toLowerCase(), x: r2(r.left), y: r2(r.top), w: r2(r.width), h: r2(r.height) },
              c.id ? { id: c.id } : {}, role ? { role } : {}, ctl ? { control: true } : {}, label ? { text: label.slice(0, DOM_TEXT) } : {},
              c.disabled ? { disabled: true } : {}, attr(c, "aria-pressed") === "true" || c.checked ? { on: true } : {}));
          }
        }
        walk(c);
        if (truncated) return;
      }
    };
    walk(root);
    return Object.assign({ screen: name, root: root.id || "body", viewport: [window.innerWidth, window.innerHeight], count: nodes.length, nodes },
      refused ? { refused } : {}, truncated ? { truncated: true } : {});
  }

  // A visible "CLAUDE DRIVING" strip (#6581) so Bryce knows not to touch, and why a touch ends it. pointer-events none:
  // the touch reaches the game, and SoakRun's real-input listener hands the car back.
  let _drvTok = 0, _drvBanner = null;
  // `handsOff` (#6581 item 7): touches no longer take the car back, so the strip carries a big STOP that does.
  function drivingBanner(on, handsOff) {
    if (typeof document === "undefined" || !document.body || typeof document.createElement !== "function") return false;
    if (_drvBanner && (!on || _drvBanner.handsOff !== !!handsOff)) { try { _drvBanner.remove(); } catch (_) { /* gone */ } _drvBanner = null; }
    if (!on || _drvBanner) return !!_drvBanner;
    const b = _drvBanner = document.createElement("div");
    b.id = "apex-bridge-driving";
    b.handsOff = !!handsOff;
    b.setAttribute("role", "status");
    b.textContent = handsOff ? "CLAUDE DRIVING · HANDS OFF " : "CLAUDE DRIVING · A TOUCH TAKES THE CAR BACK";
    if (handsOff) {
      const stopBtn = document.createElement("button");
      stopBtn.id = "apex-bridge-driving-stop";
      stopBtn.type = "button";
      stopBtn.textContent = "STOP";
      stopBtn.style.cssText = "pointer-events:auto;min-width:96px;min-height:56px;margin-left:10px;border:0;border-radius:10px;"
        + "font:800 18px system-ui,sans-serif;background:#fff;color:#b3401f;touch-action:manipulation";
      stopBtn.addEventListener("click", () => { try { SoakRun.driveStop("stop button"); } catch (_) { /* no driver */ } });
      b.appendChild(stopBtn);
    }
    b.style.cssText = "position:fixed;top:calc(max(4px,env(safe-area-inset-top)) + 26px);left:50%;transform:translateX(-50%);"
      + "z-index:99999;pointer-events:none;padding:6px 14px;border-radius:8px;font:700 13px/1.3 system-ui,sans-serif;"
      + "letter-spacing:.08em;background:rgba(217,119,87,.95);color:#fff;box-shadow:0 2px 10px rgba(0,0,0,.35)";
    document.body.appendChild(b);
    return true;
  }

  // PLANS (#6582 §2 item 5): a named test script that runs ON the phone and answers once. A plan is DATA in this
  // file: its default args and a function from the checked args to a list of CMDS steps, never code from a comment.
  // Each step goes through handle(), so CALL_DENY, TAP_DENY and SET_KEY_DENY hold inside a plan as anywhere. A step
  // with `ifVisible: "<id>"` is skipped (ok) while that element is not shown. The plan stops at the first step that
  // fails (ok false, or a value whose ok is false, as in a batch). Limits: PLAN_STEPS_MAX steps, PLAN_MS in all.
  const PLAN_STEPS_MAX = 40, PLAN_MS = 600000;
  const PLAN_REFUSE = new Set(["plan", "batch", "reload", "path", "bench"]);   // the page or the queue would be gone
  const PLAN_ARG = {
    track: (v) => { if (!/^[a-z0-9_-]{1,40}$/.test(String(v))) throw new Error("plan.args.track must be a track id"); return String(v); },
    seconds: (v) => { const n = Number(v); if (!(Number.isInteger(n) && n >= 1 && n <= 60)) throw new Error("plan.args.seconds must be 1-60"); return n; },
    cycles: (v) => { const n = Number(v); if (!(Number.isInteger(n) && n >= 1 && n <= 5)) throw new Error("plan.args.cycles must be 1-5"); return n; },
  };
  const HUD_AUDIT_IDS = ["hud-speed", "btn-brake", "btn-throttle", "btn-steer-left", "btn-steer-right", "btn-boost", "btn-ot", "btn-aero", "btn-cam"];
  const realStart = (track) => [
    { cmd: "display" },
    { cmd: "call", args: { method: "race", args: [track] } },
    { cmd: "when", args: { screen: "race", ms: 60000 } },
    { cmd: "when", args: { state: "race", ms: 60000 } },
  ];
  const PLANS = {
    // TIME TRIAL → the pit box → END TIME TRIAL → the garage (skipping the arrival if it plays) → a picture.
    ttEndGarage: { args: { track: "monza" }, steps: (a) => [
      { cmd: "nav", args: { flow: "tt", track: a.track } },
      { cmd: "drive", args: { to: "box" } },
      { cmd: "when", args: { visible: "hud-end-session", ms: 30000 } },
      { cmd: "tap", args: { id: "hud-end-session" } },
      { cmd: "tap", args: { id: "hud-end-session" } },   // the first only asks (#16039)
      { cmd: "when", args: { screen: "garage", ms: 30000 } },
      { cmd: "tap", args: { id: "cs-arrival-skip" }, ifVisible: "cs-arrival-skip" },
      { cmd: "screen" },
      { cmd: "snap", args: { w: 320 } },
    ] },
    // A race start and a frame sample. `when screen race` (state count or race): race() answers at the grid, and its
    // state is the countdown until `go`, which cuts it short: neither the first seconds nor the steady state (below).
    raceSample: { args: { track: "monza", seconds: 10 }, steps: (a) => [
      { cmd: "display" },
      { cmd: "geom" },
      { cmd: "call", args: { method: "race", args: [a.track] } },
      { cmd: "when", args: { screen: "race", ms: 60000 } },
      { cmd: "call", args: { method: "go" } },
      { cmd: "wait", args: { ms: 3000 } },
      { cmd: "frames", args: { seconds: a.seconds } },
      { cmd: "call", args: { method: "perf" } },
    ] },
    // #15640. The FIRST SECONDS after a real lights-out: no `go`, which skips the lights and leaves the car-warm queue
    // they drain to run inside the sample. The countdown runs by itself once the entry warms end.
    lightsOutSample: { args: { track: "monza", seconds: 10 }, steps: (a) => [
      ...realStart(a.track),
      { cmd: "gov" },
      { cmd: "frames", args: { seconds: a.seconds } },
      { cmd: "gov" },
    ] },
    // The STEADY state: the same start, then 10 s of racing before the first frame counts.
    steadySample: { args: { track: "monza", seconds: 60 }, steps: (a) => [
      ...realStart(a.track),
      { cmd: "wait", args: { ms: 10000 } },
      { cmd: "gov" },
      { cmd: "frames", args: { seconds: a.seconds } },
      { cmd: "gov" },
    ] },
    // #7921 member 1: restart the race `cycles` times and sample perf plus the renderer's object and texture counts
    // after each one, so a leak across restarts shows as a rising series in the one reply. race and go start a race
    // (the plan is an ACTION, like raceSample); perf, tlxMem and texCensus are reads. Each cycle is 7 steps, so 5 cycles stay under PLAN_STEPS_MAX.
    soakRestarts: { args: { track: "monza", cycles: 3 }, steps: (a) => {
      const out = [];
      for (let i = 0; i < a.cycles; i++) out.push(
        { cmd: "call", args: { method: "race", args: [a.track] } },
        { cmd: "when", args: { screen: "race", ms: 60000 } },
        { cmd: "call", args: { method: "go" } },
        { cmd: "wait", args: { ms: 3000 } },
        { cmd: "call", args: { method: "perf" } },
        { cmd: "call", args: { method: "tlxMem" } },
        { cmd: "call", args: { method: "texCensus" } });
      return out;
    } },
    // The HUD's geometry on this device, read where it stands: the speed readout against the touch buttons (#6518).
    hudAudit: { args: {}, steps: () => [
      { cmd: "geom" },
      { cmd: "display" },
      { cmd: "screen" },
      { cmd: "overlaps", args: { ids: HUD_AUDIT_IDS } },
      { cmd: "snap", args: { w: 320 } },
    ] },
  };
  const own = (o, k) => typeof k === "string" && Object.prototype.hasOwnProperty.call(o, k);
  function planSteps(name, given) {
    if (!own(PLANS, name)) throw new Error("unknown plan: " + name + " (plans: " + Object.keys(PLANS).join(", ") + ")");
    const p = PLANS[name], g = given == null ? {} : given;
    if (typeof g !== "object" || Array.isArray(g)) throw new Error("plan.args must be an object");
    for (const k of Object.keys(g)) if (!own(p.args, k)) throw new Error("plan " + name + " takes " + (Object.keys(p.args).join(", ") || "no args"));
    const pa = {};
    for (const k of Object.keys(p.args)) pa[k] = PLAN_ARG[k](g[k] == null ? p.args[k] : g[k]);
    const steps = p.steps(pa);
    if (steps.length > PLAN_STEPS_MAX) throw new Error("plan " + name + " has " + steps.length + " steps (max " + PLAN_STEPS_MAX + ")");
    return [pa, steps];
  }
  // The summary fits MAX_REPLY: the biggest step values are cut to a head first, so every step's ok / ms survives.
  function fitSteps(out, budget) {
    // Each step is stringified once and the total kept by delta (was a whole-reply stringify per cut, O(steps²); #13022).
    const size = (v) => (v === undefined ? 0 : JSON.stringify(v).length);
    let total = JSON.stringify(out).length;
    if (total <= budget) return out;   // the common reply: one stringify, as before
    const vsize = out.map((s) => size(s.value)), esize = out.map((s) => JSON.stringify(s).length);
    while (total > budget) {
      let big = -1, n = 0;
      vsize.forEach((k, i) => { if (k > n) { n = k; big = i; } });
      if (big < 0) break;
      const s = out[big];
      out[big] = Object.assign({}, s, { value: undefined, cut: n, head: JSON.stringify(s.value).slice(0, 200) });
      const k = JSON.stringify(out[big]).length;
      total += k - esize[big]; esize[big] = k; vsize[big] = 0;
    }
    return out;
  }
  const PLAN_LATE = "plan time limit (" + PLAN_MS + " ms)";
  async function plan(args) {
    const a = args || {};
    const [pa, steps] = planSteps(a.name, a.args);
    const t0 = Date.now(), out = [], run = _run;
    let failed = null;
    for (let i = 0; i < steps.length && failed == null; i++) {
      const s = steps[i];
      // The link ended (a badge tap, a re-link): no further step starts (a step already running finishes).
      if (_run !== run) { out.push({ i, cmd: s.cmd, ok: false, error: "link ended" }); failed = i; break; }
      if (s.ifVisible && !shown(byId(s.ifVisible))) { out.push({ i, cmd: s.cmd, ok: true, skipped: true }); continue; }
      const left = PLAN_MS - (Date.now() - t0);
      let r, timer = null;
      if (PLAN_REFUSE.has(s.cmd)) r = { ok: false, error: s.cmd + " cannot run inside a plan" };
      else if (left <= 0) r = { ok: false, error: PLAN_LATE };
      else {
        r = await Promise.race([handle({ cmd: s.cmd, args: s.args }),
          new Promise((res) => { timer = setTimeout(() => res({ ok: false, error: PLAN_LATE }), left); })]);
        clearTimeout(timer);
        if (r.error === PLAN_LATE) giveBack("plan limit");
      }
      out.push(Object.assign({ i, cmd: s.cmd }, r));
      if (!r.ok || (r.value && r.value.ok === false)) failed = i;
    }
    return { plan: a.name, args: pa, ok: failed == null, failed, ms: Date.now() - t0, steps: fitSteps(out, MAX_REPLY - 2000) };
  }

  const CMDS = {
    ping: () => ({ pong: true, t: Date.now() }),
    facts,
    display,
    geom,
    frames,
    gov,
    call,
    gpuTest: (a) => perfModule("GpuTestRun", typeof GpuTestRun !== "undefined" ? GpuTestRun : null, ["start", "stop", "status", "active"], a),
    recorder,
    ledger,
    reload: () => { laterReload(() => location.reload()); return { reloading: true }; },
    wait: (a) => new Promise((res) => { const ms = Math.max(0, Math.min(30000, Number(a && a.ms) || 0)); setTimeout(() => res({ waited: ms }), ms); }),
    path,
    bench,
    snap,
    tap,
    nav,
    set,
    settings,
    key,
    scroll,
    screen: () => ({ screen: screenNow(), state: gameState() }),
    when,
    rects,
    overlaps,
    dom,
    plan,
    drive,
    batch,
  };

  function safeJson(v) {
    let s;
    try { s = JSON.stringify(v === undefined ? null : v); } catch (e) { return { value: null, note: "unserialisable: " + e.message }; }
    if (s.length > MAX_REPLY) return { value: null, truncated: s.length, head: s.slice(0, 2000) };
    return { value: JSON.parse(s) };
  }

  // bench / gpuTest / recorder / a path pin read LAZY_PERF globals, which land at idle (or never, after a dropped
  // fetch): ask the game's LazyBundles instance for the rig first, so the command waits instead of "unavailable".
  const PERF_CMDS = new Set(["bench", "gpuTest", "recorder", "path", "drive"]);
  async function perfRig() {
    try {
      const lb = typeof LazyBundles !== "undefined" && LazyBundles.live ? LazyBundles.live() : null;
      if (lb) await lb.ensurePerfRig();
    } catch (_) { /* the command reports what is missing */ }
  }

  // #11369 A2: one command's ceiling, over the longest one (a 600 s drive, a PLAN_MS plan), so a promise that never
  // settles answers and frees the ACTION queue. The perf rig gets its own ceiling first, so a slow rig never eats into
  // a long drive's. A batch is bounded by its steps' own; a plain value cannot hang and is not raced.
  const CMD_MS = PLAN_MS + 60000, CMD_LATE = "cmd timeout (" + CMD_MS + " ms)";
  // Out of time mid-drive (a plan's limit, a command's ceiling): give the car back, as a stop would.
  function giveBack(why) {
    try { if (typeof SoakRun !== "undefined" && SoakRun.driving()) SoakRun.driveStop(why); } catch (_) { /* no driver */ }
  }
  async function ceiling(p) {
    if (!p || !p.then) return p;
    let timer = null;
    try { return await Promise.race([p, new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(CMD_LATE)), CMD_MS); })]); }
    finally { clearTimeout(timer); }
  }
  async function handle(msg) {
    const fn = msg && Object.prototype.hasOwnProperty.call(CMDS, msg.cmd) ? CMDS[msg.cmd] : null;
    if (!fn) return { ok: false, error: "unknown cmd: " + (msg && msg.cmd) };
    const t0 = performance.now();
    try {
      if (PERF_CMDS.has(msg.cmd)) await ceiling(perfRig());
      const work = fn(msg.args || {});
      const v = msg.cmd === "batch" ? await work : await ceiling(work);
      return Object.assign({ ok: true, ms: r2(performance.now() - t0) }, safeJson(v));
    } catch (e) {
      const error = String((e && e.message) || e);
      if (error === CMD_LATE) giveBack("cmd timeout");   // before the next ACTION starts
      return { ok: false, error };
    }
  }

  // DRIVER LEASE. leaseOf: the issue body's driver / lease-until lines (null: no driver). notDriver: the refusal for a
  // command under a live lease that another host sent, else null. Both pure.
  const LEASE_MS = 60000, LEASE_TRIES = 3;
  function leaseOf(body) {
    const text = String(body || "").replace(/^```[\s\S]*?^```/gm, "");   // a format example in a fence is not the lease
    const d = /^driver:[ \t]*(\S+)[ \t]*$/m.exec(text);
    if (!d) return null;
    const u = /^lease-until:[ \t]*(\S+)[ \t]*$/m.exec(text), t = u ? Date.parse(u[1]) : NaN;
    return { driver: d[1], until: Number.isFinite(t) ? t : Infinity };
  }
  function notDriver(lease, msg, now) {
    if (!lease || lease.until <= now || (msg && msg.by === lease.driver)) return null;
    return { ok: false, error: "not-driver", driver: lease.driver, until: Number.isFinite(lease.until) ? new Date(lease.until).toISOString() : null };
  }
  // Stamps leaseAt only on success: a failed read is retried on the next poll that has commands, and the last good
  // lease stays (run.leaseKnown false until the first success holds every command back).
  async function readLease(run) {
    try {
      const r = await gh("", { run });
      if (!r.ok) return;
      const issue = (await r.json()) || {};
      run.lease = issue.author_association === "OWNER" ? leaseOf(issue.body) : null;
      run.leaseAt = Date.now(); run.leaseKnown = true; run.leaseFails = 0;
    } catch (_) { /* keep the last lease: a failed read never opens the link */ }
  }

  // The owner's apex-cmd comments created at or after `cutoff` (ISO, server time) that are not in `seen`, oldest first.
  // `floor` (optional, the poll window's `since`): a comment created before it that comes back EDITED is skipped, because
  // pruneSeen may have dropped its id (#11749 D3); an unedited one never returns past the window.
  function pickCommands(comments, cutoff, seen, floor) {
    const out = [];
    for (const c of comments || []) {
      if (!c || seen.has(c.id) || c.author_association !== "OWNER" || !(c.created_at >= cutoff)) continue;
      if (floor && c.created_at < floor && c.updated_at && c.updated_at > c.created_at) continue;
      const m = CMD_RE.exec(c.body || "");
      if (!m) continue;
      let msg;
      try { msg = JSON.parse(m[1]); } catch (e) { msg = { cmd: null, parseError: e.message }; }
      out.push({ id: c.id, at: c.created_at, msg });
    }
    return out;
  }

  // #11749 D3: `seen` (id -> created_at) keeps only ids that can still come back unedited: one created before the
  // window (`since`) and absent from the page just read has updated_at below the window, so it is never listed again.
  function pruneSeen(run, page) {
    const listed = new Set();
    for (const c of page || []) if (c) listed.add(c.id);
    for (const [id, at] of run.seen) if (!(at >= run.since) && !listed.has(id)) run.seen.delete(id);
  }

  // `path` is under this issue; `o.repoPath` is under the repo (a comment edit). `o.run`: a run that just ended.
  function gh(path, opts) {
    const o = opts || {}, run = o.run || _run;
    const headers = { Accept: "application/vnd.github+json", Authorization: "Bearer " + run.token, "X-GitHub-Api-Version": "2022-11-28" };
    if (o.etag) headers["If-None-Match"] = o.etag;
    if (o.body) headers["Content-Type"] = "application/json";
    // #7491: every request ends within REQ_MS. A hung reply POST held run.acting (every later ACTION queued unanswered),
    // a hung poll stopped the chain while the badge read live. The page's own timer rejects even when fetch ignores the
    // abort; the controller (where there is one) cancels the request itself.
    const ctl = typeof AbortController === "function" ? new AbortController() : null;
    let timer = 0;
    const late = new Promise((_res, rej) => {
      timer = setTimeout(() => { try { if (ctl) ctl.abort(); } catch (_) { /* already settled */ } rej(new Error("timed out after " + REQ_MS / 1000 + " s")); }, REQ_MS);
    });
    const req = fetch(API + "/repos/" + REPO + (o.repoPath || "/issues/" + run.issue + path), {
      method: o.method || (o.body ? "POST" : "GET"), headers, body: o.body ? JSON.stringify(o.body) : undefined, cache: "no-store",
      keepalive: !!o.keepalive, signal: ctl ? ctl.signal : undefined,
    });
    return Promise.race([req, late]).finally(() => clearTimeout(timer));
  }
  const fence = (obj) => "```apex-result\n" + JSON.stringify(obj) + "\n```";

  async function post(obj, run) {
    const r = await gh("/comments", { run, body: { body: fence(obj) } });
    if (!r.ok) {
      let msg = "";
      try { msg = String((await r.json()).message || ""); } catch (_) { /* no JSON body */ }
      throw Object.assign(new Error("post " + r.status + (msg ? " " + msg.slice(0, 80) : "")), { status: r.status });
    }
    return r.json();
  }

  async function pollOnce() {
    const run = _run;
    const o = run.outbox.shift();   // ONE failed reply per poll, oldest first (never a burst of POSTs)
    if (o) await reply(run, o.obj, o.tries);
    if (o && Date.now() < run.backoff) return -1;   // that retry failed: its hold covers this poll's read too
    if (_run !== run) return -1;
    // `since` (run.since) walks forward; `cutoff` stays the hello's time, the floor a command must be created after.
    const r = await gh("/comments?per_page=100&since=" + encodeURIComponent(run.since), { etag: run.etag });
    if (_run !== run) return -1;   // #12597: stopped or relinked during the read; a stale 401 must not end the new link
    run.lastRes = r;
    run.errors = r.status === 200 || r.status === 304 ? 0 : run.errors + 1;
    if (r.status === 304) return 0;
    if (r.status === 401) { stop("token rejected"); setToken(""); return -1; }
    if (!r.ok) {
      // 403 / 429 / 5xx: pollDelay reads the headers; any other refusal (a 404 issue) holds BACKOFF_MS.
      if (!(r.status === 403 || r.status === 429 || r.status >= 500)) run.backoff = Date.now() + BACKOFF_MS;
      say("poll " + r.status + ", backing off");
      return -1;
    }
    run.etag = r.headers.get("etag") || null;
    const page = await r.json();
    // Advance the window to the newest comment on this page, so the next poll reads PAST it: a fixed `since` served
    // page 1 (100 comments) forever and re-parsed the whole thread. The newest CREATED time is the safe bound — every
    // comment not yet listed was created after it (the list is oldest first), so its updated_at is too, while an
    // edited old comment's updated_at could jump past them. `since` is inclusive: the boundary comment comes back once
    // more and `seen` drops it.
    let newest = run.since;
    for (const c of page || []) if (c && c.created_at > newest) newest = c.created_at;
    const cmds = pickCommands(page, run.cutoff, run.seen, run.since);
    if (cmds.length && Date.now() - run.leaseAt >= LEASE_MS) await readLease(run);
    if (_run !== run) return -1;   // stopped or relinked during the lease read
    if (!cmds.length) run.leaseFails = 0;   // the waiting commands are gone: a later one starts its own count
    if (cmds.length && !run.leaseKnown) {
      // Never read the lease on this link: run nothing, keep the window and drop the ETag so the same page comes back,
      // each retry later than the last (#11372 B3); after LEASE_TRIES the waiting commands are answered, not run.
      const n = ++run.leaseFails;
      if (n < LEASE_TRIES) {
        run.etag = null; run.backoff = Math.max(run.backoff, Date.now() + pollDelay(null, { baseMs: POLL_MS, now: Date.now(), errors: n }).ms);
        say("could not read the driver lease; " + cmds.length + " command(s) wait");
        return 0;
      }
      run.leaseFails = 0;
      say("could not read the driver lease " + n + " times; " + cmds.length + " command(s) answered lease-unreadable");
      for (const c of cmds) {
        run.seen.set(c.id, c.at);
        track(run, reply(run, { re: c.id, cmd: c.msg && c.msg.cmd, ok: false, error: "lease-unreadable", tries: n }));
      }
      run.since = newest;
      pruneSeen(run, page);
      return 0;
    }
    for (const c of cmds) {
      if (_run !== run) break;
      dispatch(run, c);
    }
    // Only once every command on the page is dispatched (seen + started or queued): a stop() mid-page leaves the window
    // where it was. A reply that fails to post waits in run.outbox (bounded: see reply).
    if (_run === run) { run.since = newest; pruneSeen(run, page); }
    return cmds.length;
  }

  // CONCURRENCY (#6582). READ: answers beside a running ACTION. `call` is a READ only for a CALL_READ method whose
  // args pass its check (a reader that takes an arg to reset, download or set something is a READ only without it).
  const READ_CMDS = new Set(["ping", "facts", "display", "geom", "frames", "gov", "screen", "snap", "rects", "overlaps", "dom"]);
  const isObj = M4.isObj;
  const none = (xs) => xs.length === 0, any = () => true;
  const CALL_READ = {
    perf: none, info: none, timing: none, lapHistory: none, classification: none, audio: none, lifecycle: none, flags: none,
    inputState: none, cameraState: none, raceEntryProfile: none, raceEntryStages: none, texCensus: none, tlxMem: none, assets: none, probe: none,
    physState: any, world: any, field: any, logs: any, scene: any,   // option bags that only filter or shape the read
    renderScale: (xs) => xs.length === 0 || (xs.length === 1 && isObj(xs[0]) && xs[0].lite === true && Object.keys(xs[0]).length === 1),
    diag: (xs) => xs.length === 1 && isObj(xs[0]) && xs[0].download === false,
    frametimeBench: (xs) => xs.length === 0 || (xs.length === 1 && xs[0] === "snapshot"),
  };
  function isRead(msg) {
    const c = msg && msg.cmd, a = (msg && isObj(msg.args) && msg.args) || {};
    if (c === "ledger") return Object.keys(a).length === 0;
    if (READ_CMDS.has(c)) return true;
    if (c === "drive") return !!(a.stop || a.status);
    if (c === "settings") return a.op == null || a.op === "read" || a.op === "diff";   // snapshot and restore are ACTIONs
    if (c !== "call" || !own(CALL_READ, a.method) || !callAllowed(a.method)) return false;
    return CALL_READ[a.method](Array.isArray(a.args) ? a.args : []);
  }
  function dispatch(run, c) {
    run.seen.set(c.id, c.at);
    const refused = notDriver(run.lease, c.msg, Date.now());
    if (refused) {
      run.last = { id: c.id, cmd: c.msg && c.msg.cmd, busy: false, refused: refused.error };   // the status comment shows it
      track(run, reply(run, Object.assign({ re: c.id, cmd: c.msg && c.msg.cmd }, refused)));
      return;
    }
    run.last = { id: c.id, cmd: c.msg && c.msg.cmd, busy: true };
    run.activeAt = Date.now();
    if (!run.statusSlow) armStatus(STATUS_BUSY_MS);   // busy: the next edit within 15 s (not while rate-limited)
    if (isRead(c.msg)) track(run, serve(run, c));
    else { run.queue.push(c); pump(run); }
  }
  function pump(run) {
    if (run.acting || !run.queue.length || _run !== run) return;
    const c = run.acting = run.queue.shift();
    track(run, serve(run, c).finally(() => { run.acting = null; pump(run); }));
  }
  function track(run, p) {
    run.inflight.add(p);
    p.finally(() => run.inflight.delete(p)).catch(() => { /* serve reports its own failure */ });
  }
  async function serve(run, c) {
    run.running++;
    let res;
    try { res = await handle(c.msg); } finally { run.running--; }
    if (run.last) run.last.busy = run.running > 0 || run.queue.length > 0;
    if (_run !== run) return;
    run.served++;
    run.activeAt = Date.now();
    paintBadge();
    await reply(run, Object.assign({ re: c.id, cmd: c.msg && c.msg.cmd }, res));
  }
  // A failed reply waits in run.outbox: at most OUTBOX_TRIES posts each, OUTBOX_MAX entries (the oldest drops first).
  // A 403 / 429 (GitHub's rate limits) holds the poll REPLY_SLOW_MS, as statusSlow slows the status edit.
  // A post GitHub accepted but answered after REQ_MS still fails here, so a retry can duplicate it: a retried reply
  // carries `retry: true` and its `attempt` (2, 3), so a reader can keep the first answer per `re` (#11372 B2).
  const OUTBOX_TRIES = 3, OUTBOX_MAX = 10, REPLY_SLOW_MS = 60000;
  async function reply(run, obj, tries) {
    const n = (tries || 0) + 1;
    try { await post(n > 1 ? Object.assign({}, obj, { retry: true, attempt: n }) : obj, run); } catch (e) {
      if (_run !== run) return;
      const slow = e.status === 403 || e.status === 429;
      run.backoff = Math.max(run.backoff, Date.now() + (slow ? REPLY_SLOW_MS : POLL_MS * 3));
      if (n >= OUTBOX_TRIES) { run.dropped++; say("reply to " + obj.re + " dropped after " + n + " tries (" + e.message + ")"); return; }
      run.outbox.push({ obj, tries: n });
      if (run.outbox.length > OUTBOX_MAX) { run.dropped++; say("reply to " + run.outbox.shift().obj.re + " dropped (outbox full)"); }
      say("reply to " + obj.re + " failed (" + e.message + "), retried " + (slow ? "after " + REPLY_SLOW_MS / 1000 + " s" : "next poll"));
    }
  }
  // Every command dispatched so far has answered (or failed to post). Tests and plans' callers await it.
  async function drain() {
    const run = _run;
    while (run && run.inflight.size) await Promise.all([...run.inflight]);
  }

  // STATUS (#6581): one comment, edited in place. A long batch blocks the poll chain, not this timer, so `last.busy`
  // shows it running. A hidden page posts with keepalive (iOS may freeze the page right after).
  const STATUS_BUSY_MS = 15000, STATUS_IDLE_MS = 60000, STATUS_FIRST_MS = 5000, STATUS_MIN_MS = 5000;
  // The status comment's id on this device, as "<issue>:<comment id>" (one literal key, save-schema-registry.js).
  const STATUS_KEY = "apex26.bridgeStatus";
  function storedStatusId(issue) { const m = /^(\d+):(\d+)$/.exec(raw(STATUS_KEY) || ""); return m && Number(m[1]) === issue ? Number(m[2]) : 0; }
  // WAKE LOCK (#6581 item 6): a linked phone must not auto-lock mid-window. iOS drops the lock whenever the page hides,
  // so it is asked for again on visible; it cannot stop an app switch (the hidden-page handling stays).
  const wakeApi = () => (typeof navigator !== "undefined" && navigator.wakeLock && typeof navigator.wakeLock.request === "function" ? navigator.wakeLock : null);
  function wakeState(run) {
    return { supported: !!wakeApi(), held: !!(run && run.wake && !run.wake.released), refused: (run && run.wakeErr) || null };
  }
  // One request at a time (a visibility flip mid-request must not orphan a second sentinel); an older one is released.
  function wakeAcquire(run) {
    const w = wakeApi();
    if (!w || run.wakePending || (run.wake && !run.wake.released)) return run.wakePending;
    run.wakePending = (async () => {
      try {
        const l = await w.request("screen");
        if (_run !== run) { wakeRelease({ wake: l }); return; }
        if (run.wake && run.wake !== l) wakeRelease({ wake: run.wake });
        run.wake = l; run.wakeErr = null;
      } catch (e) { run.wake = null; run.wakeErr = String((e && e.name) || e); } finally { run.wakePending = null; }
    })();
    return run.wakePending;
  }
  function wakeRelease(run) {
    const l = run.wake;
    run.wake = null;
    try { if (l && !l.released) { const r = l.release(); if (r && r.catch) r.catch(() => {}); } } catch (_) { /* released */ }
  }
  function statusOf(run, ended) {
    const d = typeof document !== "undefined" ? document : null;
    let sha = null, screen = null, driving = null;
    try { const m = d && d.querySelector ? d.querySelector('meta[name="apex-sha"]') : null; sha = m ? m.content : null; } catch (_) { /* no head */ }
    try { screen = screenNow(); } catch (_) { /* no DOM */ }
    try { driving = typeof SoakRun !== "undefined" && SoakRun.driving ? !!SoakRun.driving() : null; } catch (_) { /* no driver */ }
    return { status: true, v: V, at: new Date().toISOString(), linked: !ended, ended: ended || undefined, sha, screen,
      state: gameState(), visible: d ? !d.hidden : null, wake: wakeState(run).held, driving, served: run.served, last: run.last || null, hello: run.cutoff,
      running: run.running || 0, queued: run.queue ? run.queue.length : 0, dropped: run.dropped || 0, pollMs: run.poll ? run.poll.ms : null };
  }
  // An edit asked for while one is in flight (a visibility flip, the link's end) is queued and sent right after it, so
  // the newest state always lands; a 403 / 429 (GitHub's rate limits) slows the cadence to STATUS_SLOW_MS.
  const STATUS_SLOW_MS = 300000;
  async function postStatus(run, ended, keepalive) {
    if (run.statusBusy) {
      run.statusAgain = { ended: ended || (run.statusAgain && run.statusAgain.ended), keepalive: keepalive || (run.statusAgain && run.statusAgain.keepalive) };
      return run.statusBusy;
    }
    const p = run.statusBusy = statusEdit(run, ended, keepalive).finally(() => {
      run.statusBusy = null;
      const again = run.statusAgain;
      run.statusAgain = null;
      if (again) postStatus(run, again.ended, again.keepalive);
    });
    return p;
  }
  async function statusEdit(run, ended, keepalive) {
    run.statusAt = Date.now();
    try {
      const body = { body: "```apex-status\n" + JSON.stringify(statusOf(run, ended)) + "\n```" };
      let id = run.statusId;
      // A stored id is edited only once it reads back as this issue's own apex-status comment: the key never steers an
      // edit onto another comment (security review, #6639).
      if (!id && (id = storedStatusId(run.issue))) {
        const g = await gh("", { run, repoPath: "/issues/comments/" + id });
        // Only a 404 (deleted) or a wrong comment clears the stored id: a 5xx / 403 / 429 readback keeps it and posts
        // nothing, so an outage or a rate limit never leaves a second apex-status comment (#11372 B1).
        if (!g.ok && g.status !== 404) { run.statusSlow = g.status === 403 || g.status === 429; throw new Error("read " + g.status); }
        const c = g.ok ? await g.json() : null;
        if (!c || !String(c.issue_url || "").endsWith("/issues/" + run.issue) || !String(c.body || "").startsWith("```apex-status")) id = 0;
      }
      if (id) {
        const r = await gh("", { run, repoPath: "/issues/comments/" + id, method: "PATCH", body, keepalive });
        if (r.ok) { run.statusId = id; run.statusSlow = false; return id; }
        run.statusSlow = r.status === 403 || r.status === 429;
        if (r.status !== 404) throw new Error("edit " + r.status);   // 404: deleted, post a fresh one
      }
      const r = await gh("/comments", { run, body, keepalive });
      run.statusSlow = r.status === 403 || r.status === 429;
      if (!r.ok) throw new Error("post " + r.status);
      id = (await r.json()).id;
      run.statusId = id;
      rawSet(STATUS_KEY, run.issue + ":" + id);
      return id;
    } catch (e) { say("status failed: " + e.message); return null; }
  }
  // Arms the next edit `ms` from now, unless one is already due sooner (a stream of commands never postpones it).
  function armStatus(ms) {
    const run = _run;
    if (!run) return;
    const due = Date.now() + ms;
    if (run.statusTimer && run.statusDue <= due) return;
    clearTimeout(run.statusTimer);
    run.statusDue = due;
    run.statusTimer = setTimeout(async () => {
      if (_run !== run) return;
      run.statusTimer = null;
      if (typeof document !== "undefined" && document.hidden) {
        if (_run === run) armStatus(STATUS_MIN_MS);
        return;
      }
      await postStatus(run);
      if (_run === run) armStatus(run.statusSlow ? STATUS_SLOW_MS : run.last && run.last.busy ? STATUS_BUSY_MS : STATUS_IDLE_MS);
    }, ms);
  }

  // The wait before the next poll from the last poll's response (null = a network error); the agent-side watcher's
  // nextDelay maths (#6641), so the phone and the agent's watcher back off alike.
  function pollDelay(res, ctx) {
    const baseMs = ctx.baseMs, now = ctx.now, errors = ctx.errors || 0;
    if (!res) return { ms: Math.min(60000, baseMs * 2 ** Math.min(errors, 4)), why: "network error x" + errors };
    const h = (n) => (res.headers && res.headers.get ? res.headers.get(n) : null);
    // A header that is absent or not a finite number reads as null: NaN slipped through min/max into setTimeout(NaN),
    // a ~0 ms poll while rate-limited.
    const num = (n) => { const v = h(n); if (v == null || String(v).trim() === "") return null; const x = Number(v); return Number.isFinite(x) ? x : null; };
    const remaining = num("x-ratelimit-remaining"), reset = num("x-ratelimit-reset");
    // Retry-After is delay-seconds OR an HTTP-date (RFC 9110 §10.2.3).
    const retryRaw = h("retry-after"), retryDate = retryRaw != null && num("retry-after") == null ? Date.parse(String(retryRaw)) : NaN;
    const retryMs = num("retry-after") != null ? num("retry-after") * 1000 : Number.isFinite(retryDate) ? Math.max(0, retryDate - now) : null;
    const untilReset = reset == null ? null : Math.max(0, reset * 1000 - now) + 1000;
    if (res.status === 403 || res.status === 429) {
      const ms = retryMs != null ? retryMs : remaining === 0 && untilReset != null ? untilReset : 60000;
      return { ms: Math.min(RATE_MAX_WAIT_MS, Math.max(baseMs, ms)), why: "rate limited (" + res.status + ")" };
    }
    if (res.status >= 500) return { ms: Math.min(60000, baseMs * 2 ** Math.min(errors, 4)), why: "server " + res.status };
    if (remaining != null && remaining < RATE_FLOOR && untilReset != null)
      return { ms: Math.min(RATE_MAX_WAIT_MS, Math.max(baseMs, untilReset)), why: "rate limit " + remaining + " left: waiting for the reset" };
    if (remaining != null && remaining < RATE_LOW) return { ms: baseMs * 4, why: "rate limit " + remaining + " left: polling slower" };
    return { ms: baseMs, why: null };
  }
  // Busy: a command running or queued, or a reply (or the hello) under BUSY_TAIL_MS old. A hidden page reads nothing.
  function pollPlan(run, now) {
    const busy = run.running > 0 || run.queue.length > 0 || !!run.acting || now - run.activeAt < BUSY_TAIL_MS;
    const hidden = typeof document !== "undefined" && !!document.hidden;
    if (hidden) return { ms: HIDDEN_POLL_MS, busy: false, why: "hidden" };
    const d = pollDelay(run.lastRes, { baseMs: busy ? POLL_BUSY_MS : POLL_MS, now, errors: run.errors });
    const held = run.backoff - now;
    return held > d.ms ? { ms: held, busy, why: "backoff" } : { ms: d.ms, busy, why: d.why };
  }
  function schedule() {
    const run = _run;
    if (!run) return;
    const plan = run.poll = pollPlan(run, Date.now());
    run.hiddenArm = plan.why === "hidden";   // onVis re-arms this one at once (#11369 A1)
    if (plan.why !== run.pollWhy) { if (plan.why) say("poll in " + Math.round(plan.ms / 1000) + " s: " + plan.why); run.pollWhy = plan.why; }
    run.timer = setTimeout(async () => {
      run.hiddenArm = false;
      if (_run !== run) return;
      const hidden = typeof document !== "undefined" && document.hidden;
      if (!hidden && Date.now() >= run.backoff) {
        try { await pollOnce(); } catch (e) {
          // A throw may follow a good read (a bad JSON page) that reset `errors`: hold at least POLL_MS * 3, as before.
          run.lastRes = null; run.errors++; run.backoff = Math.max(run.backoff, Date.now() + POLL_MS * 3); say("poll failed " + e.message);
        }
      }
      if (_run === run) schedule();   // a stop()+start() during the poll already armed the new run's own chain
    }, plan.ms);
  }

  async function start(issue, tok) {
    if (_run) return false;
    const run = _run = { issue, token: tok, cutoff: null, since: null, etag: null, seen: new Map(), served: 0, backoff: 0, timer: null, state: "connecting",
      lastRes: { status: 200, headers: null }, errors: 0, activeAt: 0, poll: null, pollWhy: null, hiddenArm: false,   // POLLING
      queue: [], acting: null, running: 0, inflight: new Set(), outbox: [], dropped: 0,   // CONCURRENCY
      lease: null, leaseAt: 0, leaseKnown: false, leaseFails: 0,   // DRIVER LEASE
      gpuTouched: false, gpu0: gpuStored(),   // GPU CAPTURE (#7491): stored before the link? stop() leaves it
      last: null, statusId: 0, statusTimer: null, statusDue: 0, statusBusy: null, statusAgain: null, statusSlow: false, statusAt: 0, onVis: null, wake: null, wakePending: null, wakeErr: null };
    paintBadge();
    try {
      const hello = await post({ hello: true, facts: facts() }, run);
      // #7491: a stop() + start() during the hello made a new run; this one's hello must not take it over.
      if (_run !== run) return false;
      run.cutoff = run.since = hello.created_at;
      run.activeAt = Date.now();   // a session commands right after the hello: poll fast for BUSY_TAIL_MS
      run.state = "live";
      paintBadge();
      say("linked to issue #" + issue);
      schedule();
      armStatus(STATUS_FIRST_MS);
      wakeAcquire(run);
      // Visibility edits honour a rate limit (statusSlow) and a STATUS_MIN_MS floor: a flipping page cannot hammer the API.
      run.onVis = () => {
        if (_run !== run) return;
        if (!document.hidden) wakeAcquire(run);
        // #11369 A1: the hidden plan armed a HIDDEN_POLL_MS timer; a command sent on return must not wait it out.
        if (!document.hidden && run.hiddenArm) { clearTimeout(run.timer); schedule(); }
        if (!run.statusSlow && Date.now() - run.statusAt >= STATUS_MIN_MS) postStatus(run, null, !!document.hidden);
      };
      try { document.addEventListener("visibilitychange", run.onVis); } catch (_) { run.onVis = null; }
      return true;
    } catch (e) {
      // 401 on the hello is the token itself (wrong, expired, revoked, cut short): forget it and ask again, or every
      // reload would retry the same token and never show the box.
      if (/^post 401\b/.test(e.message)) {
        // #11369 A3: a stale run's hello (stop() + start() under it) neither wipes the token the new link stored nor asks.
        if (token() === tok) setToken("");
        if (_run && _run !== run) return false;
        const why = "GitHub rejected the token (" + e.message.slice(5) + "; pasted text: " + tokenShape(tok) + ")";
        if (_run === run) stop(why);
        askToken(issue, why);
      } else if (_run === run) stop("could not reach GitHub (" + e.message + ")");
      return false;
    }
  }

  function stop(why) {
    if (!_run) return;
    try { if (typeof SoakRun !== "undefined" && SoakRun.driving && SoakRun.driving()) SoakRun.driveStop("link ended"); } catch (_) { /* no driver */ }
    _drvTok++;
    drivingBanner(false);
    const run = _run;
    clearTimeout(run.timer);
    clearTimeout(run.statusTimer);
    try { if (run.onVis) document.removeEventListener("visibilitychange", run.onVis); } catch (_) { /* no document */ }
    wakeRelease(run);
    run.queue.length = 0;   // queued ACTIONs never start; running ones finish unanswered
    if (run.gpuTouched && !run.gpu0) gpuOff();
    _run = null;
    // The last edit says the link ended, and why — even in the first seconds (a reload), to the id stored on the device.
    if (why !== "token rejected" && (run.statusId || storedStatusId(run.issue))) postStatus(run, why || "stopped", true);
    say("link ended: " + (why || "stopped"));
    paintBadge(why || "ended");
  }

  function paintBadge(endedWhy) {
    if (typeof document === "undefined" || !document.body) return;
    if (!_badge) {
      _badge = document.createElement("button");
      _badge.id = "apex-bridge-badge";
      _badge.type = "button";
      _badge.style.cssText = "position:fixed;top:max(4px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);"
        + "z-index:99999;padding:4px 10px;border:0;border-radius:8px;font:600 11px/1.4 system-ui,sans-serif;"
        + "background:rgba(217,119,87,.9);color:#fff;letter-spacing:.06em";
      // Live: tap ends the link. Off: tap asks for a token again (a fresh one after a 401).
      _badge.addEventListener("click", () => {
        if (_run) stop("ended on the phone");
        else { const issue = issueOf(location.search); if (issue) askToken(issue); }
      });
      document.body.appendChild(_badge);
    }
    _badge.textContent = _run ? "CLAUDE LINK " + (_run.state === "live" ? "· " + _run.served + " · TAP TO END" : "…")
      : "CLAUDE LINK OFF" + (endedWhy ? " — " + endedWhy : "");
    _badge.disabled = !_run && !!token();
  }

  // No token on this device yet: one paste box. The token stays in this browser's storage only.
  // The game's focus trap (TopModal.onFocusIn, a document-capture focusin) pulls focus back into the top screen, so a
  // plain box on <body> lost the iOS keyboard the moment it was tapped and a modal screen made it inert. The box is
  // its own modal <dialog> (top layer, never inert), a window-capture focusin listener stops that trap seeing focus
  // inside it, and PASTE reads the clipboard directly (iOS asks once) for when typing still fails.
  // What a pasted token looks like, never the secret: Safari has no remote console, so a 401 needs this to tell a
  // wrong token from a wrong paste. A fine-grained token is github_pat_ + 82 chars of [A-Za-z0-9_] (93 in all).
  function tokenShape(t) {
    const s = String(t || "");
    const odd = s.match(/[^A-Za-z0-9_]/g) || [];
    return s.length + " chars, " + (/^github_pat_/.test(s) ? "github_pat_" : /^gh[pousr]_/.test(s) ? s.slice(0, 4) : "unknown") + " prefix, "
      + odd.length + " odd char" + (odd.length === 1 ? "" : "s")
      + (odd.length ? " (" + odd.slice(0, 4).map((c) => "U+" + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")).join(" ") + ")" : "");
  }

  function askToken(issue, note) {
    if (typeof document === "undefined" || !document.body || document.getElementById("apex-bridge-token")) return;
    const el = (tag, cls) => { const n = document.createElement(tag); n.className = cls; return n; };
    const dlg = el("dialog", "apex-bridge-link");
    dlg.id = "apex-bridge-token";
    dlg.style.cssText = "z-index:99999;width:min(92vw,420px);padding:14px;border:0;border-radius:12px;background:#1b1d22;"
      + "color:#eee;font:13px/1.45 system-ui,sans-serif;-webkit-user-select:text;user-select:text";
    const box = document.createElement("form");
    box.method = "dialog";
    box.style.cssText = "display:grid;gap:8px";
    const p = document.createElement("p");
    p.style.margin = "0";
    p.textContent = (note ? note + ". " : "") + "Link this phone to Claude through issue #" + issue + ". Paste a fine-grained GitHub token "
      + "(Issues: read and write, " + REPO + " only). It stays on this device.";
    const input = document.createElement("input");
    input.type = "password";
    input.id = "apex-bridge-token-input";
    input.autocomplete = "off";
    input.setAttribute("aria-label", "GitHub token");
    input.style.cssText = "font:16px system-ui;padding:8px;border-radius:8px;border:1px solid #555;background:#000;color:#fff;"
      + "-webkit-user-select:text;user-select:text;touch-action:auto";
    const btnCss = "font:600 13px system-ui;padding:10px;border-radius:8px;border:0;color:#fff;touch-action:manipulation";
    const paste = document.createElement("button");
    paste.type = "button";
    paste.textContent = "PASTE";
    paste.style.cssText = btnCss + ";background:#444";
    const go = document.createElement("button");
    go.type = "submit";
    go.textContent = "LINK";
    go.style.cssText = btnCss + ";background:#d97757";
    box.append(p, input, paste, go);
    dlg.appendChild(box);
    const shield = (e) => { if (dlg.contains(e.target)) e.stopImmediatePropagation(); };
    window.addEventListener("focusin", shield, true);
    const link = (t) => {
      t = String(t || "").trim();
      if (!t) return;
      window.removeEventListener("focusin", shield, true);
      setToken(t);
      try { dlg.close(); } catch (_) { /* not open */ }
      dlg.remove();
      start(issue, t);
    };
    paste.addEventListener("click", async () => {
      try { link(await navigator.clipboard.readText()); } catch (e) { p.textContent = "Paste refused (" + (e && e.name) + "): long-press the box and Paste."; }
    });
    box.addEventListener("submit", (e) => { e.preventDefault(); link(input.value); });
    document.body.appendChild(dlg);
    try { dlg.showModal(); } catch (_) { dlg.setAttribute("open", ""); }
  }

  function boot() {
    if (typeof window === "undefined" || typeof location === "undefined") return false;
    const issue = issueOf(location.search);
    if (!issue) return false;
    const tok = token();
    if (!tok) { askToken(issue); return false; }
    start(issue, tok);
    return true;
  }

  boot();
  return { V, callAllowed, TAP_DENY, SET_KEY_DENY, CMDS, issueOf, handle, pickCommands, pollOnce, start, stop, boot, frames, facts, geom, tokenShape,
    status: () => (_run ? postStatus(_run) : Promise.resolve(null)), statusDue: () => (_run ? _run.statusDue : 0), BATCH_MAX, CMD_MS,
    CALL_READ, isRead, leaseOf, notDriver, LEASE_TRIES, PLANS, PLAN_STEPS_MAX, planSteps, drain, OUTBOX_TRIES, OUTBOX_MAX,
    outbox: () => (_run ? _run.outbox.length : 0), seen: () => (_run ? _run.seen.size : 0), backoff: () => (_run ? _run.backoff : 0),
    pollDelay, snapEncode, SNAP_MAX, POLL_MS, POLL_BUSY_MS, HIDDEN_POLL_MS, REQ_MS, BUSY_TAIL_MS, RATE_LOW, RATE_MAX_WAIT_MS,
    pollPlan: () => (_run ? pollPlan(_run, Date.now()) : null),
    active: () => !!_run };
})();
Object.freeze(ApexBridge);
