/* HUD customization controls and color stylesheet, loaded on demand. */
"use strict";
const HudLayoutEditor = (() => {
  function createHiddenReason({ doc, store, ELEMENTS, hudLive, has, shownProf, shown, mirrorMode, visibilityIds }) {
    /* WHY AN ELEMENT IS NOT ON SCREEN. [ids, test(has, attr, hide), reason, soft].
       The classes are js/ui/hud.js's and the rules css/hud.css's /
       css/track-detail.css's; first match wins. SOFT = the sliders still matter:
       a placed chip shows in a touch cockpit (data-hl-user), and a chip that
       appears only on an event (flag, limits strike, message) is edited blind.
       "cockpit-cam" is the wheel's LCD (gear / speed); the touch-cockpit row
       follows the painted LAYOUT set (shown(), = body[data-hl-set]) instead,
       whatever the wheel. */
    // SPEED rides .hud-bottom with GEAR on BROADCAST+TV (css/hud.css hides the
    // whole band) and shares the wheel-LCD hide with GEAR on cockpit-cam. It is
    // NOT in the plain hud-bcam list — TV cams keep a plated #hud-speed.
    const BOTTOM = ["gearbox", "speed", "energy", "tyre", "ot", "aero", "bb"];
    const CHIPS = ["energy", "ot", "aero"];
    const READOUTS = ["damage", "rel", "strat", "inputs"];   // css/hud.css hides all four on the same classes
    // Data Hub WATCH / HIGHLIGHTS (css/hud.css). Hard: a placed chip does not
    // bring the driving HUD back. "tower" here is the POS/LAP band (.hud-top),
    // not #bc-tower. The radio card stands down with the rest of the HUD.
    const REPLAY_HUD = ["tower", "map", "gaps", "sectors", "limits", "flag", "mirror", "announce"]
      .concat(BOTTOM, READOUTS);
    const replayOn = (h) => h("bc-on") || h("watch-controls-on");
    // body.hud-prof-* / hud-met-* are painted by js/ui/hud.js while the race HUD
    // is up. Under SETTINGS #hud is hidden, so those classes lag the store —
    // trust shownProf() / hudMetricsLayout so MOVE & SIZE greys chips the active
    // style already hides (#3273). A forced metrics name wins; AUTO/null falls
    // back to whatever class is still on the body (tests + last-race leftover).
    const profIs = (name) => (hudLive() ? has("hud-prof-" + name) : shownProf() === name);
    const metIs = (name) => {
      if (hudLive()) return has("hud-met-" + name);
      // Default must match hud.js (store-registry ratchet); AUTO/FULL mean
      // "no forced strip" so fall back to any leftover body.hud-met-* class.
      const want = store ? store.get("hudMetricsLayout", "full") : "full";
      if (want && want !== "auto" && want !== "full") return want === name;
      return has("hud-met-" + name);
    };
    const HIDE_RULES = Object.freeze([
      [REPLAY_HUD, replayOn, "a real-race watch keeps the driving HUD off"],
      [["map"], (h) => h("hud-hide-map"), "MAP is off for this camera or style (HUD & CAMERA › HUD › MAP)"],
      [["gaps"], (h) => h("hud-hide-gaps"), "GAPS is off for this style (HUD & CAMERA › HUD › GAPS)"],
      [BOTTOM, (h) => h("hud-prof-broadcast") && h("hud-bcam"), "BROADCAST style on a TV camera keeps the frame clean"],
      [CHIPS.concat(["bb", "sectors"], READOUTS), () => profIs("minimal"), "MINIMAL style"],
      [CHIPS.concat(["bb"]), () => metIs("timing"), "LAYOUT is TIMING"],
      [CHIPS.concat(["bb", "sectors", "tyre"]), () => metIs("compact"), "LAYOUT is COMPACT"],
      [["sectors"], () => metIs("driver"), "LAYOUT is DRIVER"],
      [["gearbox", "ot", "aero", "energy", "bb", "limits"].concat(READOUTS), (h) => h("hud-bcam"), "TV camera"],
      [["sectors"], (h) => h("hud-bcam") && !h("hud-prof-broadcast"), "TV camera"],
      // css/track-detail.css: body.cockpit-cam hides GEAR + SPEED with no data-hl-user escape.
      [["gearbox", "speed"], (h) => h("cockpit-cam"), "the wheel's display shows it in the cockpit"],
      [["gearbox", "speed", "energy", "tyre", "ot", "aero", "bb", "sectors", "limits"].concat(READOUTS), (h, a, off) => off, "turned off in the HUD element list (HUD & CAMERA › HUD)"],
      [["tyre"], (h, a, off, el, live) => !!(live && el && el.hidden), "TYRE WEAR is off (RACE SETTINGS)"],
      [CHIPS.concat(["tyre", "bb"]), (h, a) => shown() === "cockpit" && !h("desktop") && !a, "touch cockpit: no room beside the wheel — move it to show it", true],
      [["ot", "aero", "bb"], (h, a) => shown() === "helmet" && !h("desktop") && !a, "touch helmet: the OT / AERO buttons carry it — move it to show it", true],
      [["bb"], (h, a) => !h("desktop") && !a, "touch screens: move it to show it", true],
      [["flag"], () => true, "shows when a flag is out", true],
      [["limits"], () => true, "shows on a track-limits strike", true],
      [["announce"], () => true, "shows with a race message", true],
      // MIRROR: HUD & CAMERA › HUD › MIRROR off greys the sliders (hard). AUTO / a
      // chase cam / a session collapse soft-hides the frame — like SPEED's wheel
      // LCD rule, a place (data-hl-user) turns it ON via revealMirror(). MirrorPass AFT views stay without it (#15253).
      [["mirror"], (h, a) => !a && mirrorMode() === "off", "MIRROR is off (HUD & CAMERA › HUD › MIRROR)"],
      [["mirror"], (h, a, off, el) => !a && !!(el && el.hidden), "MIRROR is not needed now — move it to show it (never in REAR CAM or REVERSE)", true],
    ].map(Object.freeze));
    /** Live: is element `el` drawn? (hidden attribute, display none, zero box) */
    function drawn(el) {
      if (!el || el.hidden) return false;
      if (typeof getComputedStyle === "function") {
        try { if (getComputedStyle(el).display === "none") return false; } catch (_) { /* a fake or detached node: fall through to the box */ }
      }
      if (!el.getBoundingClientRect) return true;
      const r = el.getBoundingClientRect();
      return !!(r.width && r.height);
    }
    /** Why element `id` is not on screen now: {reason, soft} or null when it is
     *  (or nothing says otherwise). While the HUD is up the live element has the
     *  last word: drawn = null whatever the classes say; hidden with no known
     *  class reads "hidden right now" (soft). Outside a race the classes decide. */
    function hiddenReason(id) {
      const row = ELEMENTS.find((e) => e[0] === id);
      if (!row || !doc) return null;
      const el = doc.querySelector(row[2]);
      const live = hudLive();
      if (live && el && el.hasAttribute && el.hasAttribute("data-col-drop")) return { reason: "not enough room", soft: true };
      if (live && drawn(el)) return null;
      const user = !!(el && el.hasAttribute && el.hasAttribute("data-hl-user"));
      const hideAttr = doc.body && doc.body.getAttribute ? String(doc.body.getAttribute("data-hud-hide") || "") : "";
      const ids = visibilityIds(id), hidden = hideAttr.split(/\s+/);
      const off = ids.length > 0 && ids.every((key) => hidden.indexOf(key) >= 0);
      for (const [ids, test, reason, soft] of HIDE_RULES) {
        if (ids.indexOf(id) >= 0 && test(has, user, off, el, live)) return { reason, soft: !!soft };
      }
      return live ? { reason: "hidden right now", soft: true } : null;
    }

    return hiddenReason;
  }

  function createPanelLayouts(store, doc) {
    const options = {
      tower: { compact: "Compact race strip", trial: "Compact Time Trial strip", full: "Full strip", "two-rows": "Two-row timing strip" },
      map: { focus: "Focus on nearby cars", dim: "Dim distant cars" },
      gaps: { inline: "Side by side", stacked: "Two rows", tight: "Tight two rows" },
      sectors: { inline: "Across one row", stacked: "Three rows", columns: "Labels above times" },
      limits: { stacked: "Label above strikes", compact: "Strikes and penalty", badge: "Prominent strike badge" },
      flag: { wrap: "Wrap long calls" },
      mirror: { outline: "Strong outline" },
      announce: { compact: "Compact messages", readable: "Room for longer messages" },
      gearbox: { inline: "Tachometer beside gear" },
      speed: { stacked: "Unit below speed" },
      energy: { text: "Charge readout only", gauge: "Gauge below charge" },
      tyre: { wear: "Wear only", plan: "Include pit plan", compact: "Wear and urgent pit call", stacked: "Pit plan above wear" },
      ot: { badge: "Status badge" },
      aero: { badge: "Status badge" },
      bb: { badge: "Framed brake bias" },
      damage: { stacked: "Diagram above text", diagram: "Diagram with severe warnings", compact: "Short damage readout", wrap: "Diagram beside wrapped text" },
      rel: { near: "Nearest cars", full: "Full list", detail: "Focus on gaps" },
      strat: { next: "Next stop only", stacked: "Next stop and alerts" },
      finish: { wide: "Summary beside results button" },
      inputs: { bars: "Live bars", values: "Live percentages" },
      camera: { pill: "Pill shape", square: "Square corners" },
      pause: { round: "Round shape", square: "Square corners" },
    };
    const templates = {
      race: { tower: "compact", tyre: "compact", damage: "compact", rel: "near", strat: "next", gaps: "stacked" },
      trial: { tower: "trial", sectors: "stacked", limits: "compact", map: "focus", gaps: "stacked" },
    };
    const key = "hudElements";
    let draft = {}, paintedRelative;
    function read(raw = store?.get(key, null)) {
      const modes = {};
      for (const [id, choices] of Object.entries(options)) {
        const mode = raw?.panelLayouts?.[id];
        if (mode === "auto" || (typeof mode === "string" && Object.hasOwn(choices, mode))) modes[id] = mode;
      }
      if (!modes.rel && raw?.relDetail === "full") modes.rel = "full";
      return modes;
    }
    function view() {
      const value = draft.view ?? store?.get(key, null)?.panelLayouts?.view;
      return Object.hasOwn(templates, value) ? value : "custom";
    }
    function effective() {
      const overrides = { ...read(), ...draft };
      const base = templates[view()] || {};
      for (const [id, mode] of Object.entries(overrides)) if (mode === "view-default" || id === "view") delete overrides[id];
      return { ...base, ...overrides };
    }
    function paint() {
      const body = doc?.body;
      if (!body?.dataset) return;
      const modes = effective();
      const tokens = Object.entries(modes).filter(([, mode]) => mode !== "auto").map(([id, mode]) => id + "-" + mode);
      if (tokens.length) body.dataset.hudPanelLayout = tokens.join(" ");
      else delete body.dataset.hudPanelLayout;
      const limits = doc.querySelector?.("#hud-limits")?.firstChild;
      if (limits?.nodeType === 3) limits.data = modes.limits === "compact" ? "TL " : "LIMITS ";
      if (modes.rel) body.dataset.hudRelLayout = modes.rel;
      else delete body.dataset.hudRelLayout;
      if (typeof GameHud !== "undefined" && GameHud.invalidateFit) GameHud.invalidateFit();
      if (modes.rel !== paintedRelative && !body.hasAttribute?.("data-hud-expanded-preview")) {
        paintedRelative = modes.rel;
        if (typeof HudRelative !== "undefined") HudRelative.refit?.(true);
      }
    }
    // Keep warnings readable when the phone's manually placed panels share a lane.
    // Visibility keeps Relative's measured footprint so yielding stays stable.
    if (typeof ResizeObserver !== "undefined" && doc?.querySelector) {
      const gap = doc.querySelector(".hud-gaps"), tower = doc.querySelector(".hud-top");
      const relative = doc.querySelector("#hud-rel"), flags = [doc.querySelector("#hud-flag"), doc.querySelector("#announce")];
      const overlaps = (a, b) => a.width > 0 && b.width > 0 && a.height > 0 && b.height > 0
        && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      const fit = () => {
        const phone = ["left", "right", "shared"].includes(doc.documentElement.dataset.hudIsland);
        const active = phone && !doc.body.hasAttribute("data-hud-arrange");
        if (gap && tower) {
          const a = gap.getBoundingClientRect(), b = tower.getBoundingClientRect();
          const beforeTower = a.left < b.left && a.top < b.bottom && a.bottom > b.top;
          const inlineWidth = [...gap.children].reduce((sum, el) => sum + el.getBoundingClientRect().width, 12);
          gap.toggleAttribute("data-gap-stack", active && b.height > 0 && beforeTower && inlineWidth + 6 > b.left - a.left);
        }
        if (relative) relative.toggleAttribute("data-hud-yield", active && flags.some(el => el && !el.hidden
          && getComputedStyle(el).visibility !== "hidden" && overlaps(relative.getBoundingClientRect(), el.getBoundingClientRect())));
      };
      const observer = new ResizeObserver(fit);
      for (const el of [gap, tower, relative, ...flags].filter(Boolean)) observer.observe(el);
      doc.defaultView?.addEventListener("resize", fit);
      if (typeof MutationObserver !== "undefined") {
        const viewport = new MutationObserver(fit);
        viewport.observe(doc.documentElement, { attributeFilter: ["data-hud-island"] });
        viewport.observe(doc.body, { attributeFilter: ["data-hud-arrange", "data-hud-panel-layout"] });
      }
    }
    const choices = id => Object.entries(Object.hasOwn(options, id) ? options[id] : {});
    function save(changes) {
      if (!store) return;
      const next = { ...(store.get(key, null) ?? HudElements.defaults()) };
      const modes = read(next);
      const preset = changes.view ?? next.panelLayouts?.view;
      for (const [id, mode] of Object.entries(changes)) {
        if (mode === "view-default" || (mode === "auto" && !templates[preset]?.[id])) delete modes[id];
        else if (mode === "auto" || choices(id).some(([value]) => value === mode)) modes[id] = mode;
      }
      if (Object.hasOwn(templates, preset)) modes.view = preset;
      delete next.relDetail;
      delete next.panelLayouts;
      if (modes.rel === "full") { next.relDetail = "full"; delete modes.rel; }
      if (Object.keys(modes).length) next.panelLayouts = modes;
      store.set(key, next);
      paint();
    }
    store?.subscribe?.(change => { if (change.clear || change.key === key || change.keys?.includes(key)) paint(); });
    paint();
    const followsView = id => !!templates[view()]?.[id];
    const value = id => {
      const mode = draft[id] ?? read()[id];
      return mode && mode !== "view-default" ? mode : followsView(id) ? "view-default" : "auto";
    };
    return { choices, value, mode: id => effective()[id] || "auto", view, save, followsView,
      preview: modes => { draft = modes; paint(); } };
  }

  function createColors(ELEMENTS, store, doc) {
    const parts = [];
    const mapLines = {
      "map-sector-1": "SECTOR 1 · Line", "map-sector-2": "SECTOR 2 · Line", "map-sector-3": "SECTOR 3 · Line",
      "map-pit-line": "PIT LANE · Line", "map-zone": "AERO ZONES · Line",
    };
    const add = (id, label, selector, property) => parts.push({ id, label, selector, property });
    function panel(id, label, selector, ink = selector) {
      add(id + "-fill", label + " · Background", selector, "background-color");
      add(id + "-text", label + " · Text", ink, "color");
    }
    for (const [id, label, selector] of ELEMENTS) {
      if (id === "map") {
        add("map-fill", "TRACK MAP · Background", selector, "background-color");
        add("map-frame", "TRACK MAP · Frame", selector, "--map-frame-color");
      } else if (id === "mirror") {
        add("mirror-frame", "MIRROR · Frame", selector, "outline-color");
      } else if (id === "tower") {
        panel(id, label, ".hud-top .hud-box, #bc-tower");
      } else {
        panel(id, label, selector, id === "energy" ? "#hud-energy .hud-energy-label" : selector);
      }
    }
    for (const [id, label] of [["pos", "POSITION"], ["lap", "LAP"], ["time", "LAP TIME"], ["best", "BEST"], ["delta", "DELTA"], ["lastout", "LAST OUT"]]) {
      const box = id === "delta" ? "#hud-delta" : id === "lastout" ? "#hud-lastout" : "#hud-box-" + id;
      add(id + "-fill", label + " · Background", box + (id === "pos" ? ", #bc-tower .bc-pos" : ""), "background-color");
      add(id + "-text", label + " · Text", id === "pos" ? "#hud-pos:not([data-delta]), #bc-tower .bc-row:not([data-delta]) .bc-pos" : box + " .hud-value", "color");
    }
    for (const [state, label] of [["up", "POSITION GAINED"], ["down", "POSITION LOST"]]) {
      const broadcast = ', #bc-tower .bc-row[data-delta="' + state + '"] .bc-pos';
      add("pos-" + state + "-fill", label + " · Background", '#hud-box-pos:has(#hud-pos[data-delta="' + state + '"])' + broadcast, "background-color");
      add("pos-" + state + "-text", label + " · Text", '#hud-pos[data-delta="' + state + '"]' + broadcast, "color");
    }
    // Use the race producers' state attributes. A missing override leaves the
    // shipped paint (including team and accessibility palettes) in control.
    function event(id, label, plate, ink = plate) {
      add(id + "-fill", label + " · Background", plate, "background-color");
      add(id + "-text", label + " · Text", ink, "color");
    }
    function states(group, root, attr, labels, plateSuffix = "", inkSuffix = plateSuffix) {
      for (const [state, label] of Object.entries(labels)) {
        const selector = root + "[" + attr + '="' + state + '"]';
        event(group + "-" + state, label, selector + plateSuffix, selector + inkSuffix);
      }
    }
    for (const [state, label] of [["pb", "PERSONAL BEST LAP"], ["lap", "COMPLETED LAP"]]) {
      const ink = '#hud-time[data-hold="' + state + '"]';
      event("tower-time-" + state, label, "#hud-box-time:has(" + ink + ")", "#hud-box-time " + ink);
    }
    states("tower-delta", "#hud-delta", "data-sign", { fast: "FASTER DELTA", slow: "SLOWER DELTA" }, "", " .hud-value");
    add("tower-ghost", "GHOST REFERENCE · Indicator", '#hud-delta[data-ref="ghost"] .hud-label::after', "color");
    for (const [state, label] of Object.entries({ on: "CAMERA CAR", fl: "FASTEST LAP", pit: "PITTING", out: "RETIRED" })) {
      const row = "#bc-tower .bc-row." + state;
      event("tower-broadcast-" + state, "BROADCAST " + label, row + " button", row + (state === "pit" ? " .bc-gap" : " .bc-code"));
    }
    for (const [state, label] of Object.entries({ yellow: "YELLOW FLAG", vsc: "VIRTUAL SAFETY CAR", sc: "SAFETY CAR", red: "RED FLAG", blue: "BLUE FLAG" })) {
      event("flag-" + state, label, state === "blue" ? '#hud-flag[data-flag="blue"]' : "#hud-flag.flag-" + state);
    }
    event("limits-warn", "TRACK LIMIT WARNING", "#hud-limits.limits-warn");
    event("limits-hot", "TRACK LIMIT PENALTY RISK", "#hud-limits.limits-hot");
    add("limits-dots", "STRIKE DOTS & PENALTY · Text", "#hud-limits .limits-dots", "color");
    add("limits-stripe", "TRACK LIMITS · Stripe", "#hud-limits:not(.limits-warn, .limits-hot)", "border-left-color");
    add("limits-warn-stripe", "TRACK LIMIT WARNING · Stripe", "#hud-limits.limits-warn", "border-left-color");
    add("limits-hot-stripe", "TRACK LIMIT PENALTY RISK · Stripe", "#hud-limits.limits-hot", "border-left-color");
    for (const [id, label, ink] of [
      ["camera", "CAMERA BUTTON", "Label"],
      ["pause", "PAUSE BUTTON", "Icon"],
    ]) {
      add(id + "-fill", label + " · Background", ":root", "--hud-" + id + "-fill");
      add(id + "-text", label + " · " + ink, ":root", "--hud-" + id + "-text");
      add(id + "-border", label + " · Outline", ":root", "--hud-" + id + "-border");
    }
    for (const [state, label] of Object.entries({ session: "SESSION BEST", personal: "PERSONAL BEST", slow: "SLOWER SECTOR" })) {
      const row = '#hud-sectors [data-split="' + state + '"]';
      event("sectors-" + state, label, row, row + " .sec-val");
      add("sectors-" + state + "-stripe", label + " · Stripe", row, "border-left-color");
    }
    add("sectors-label", "SECTOR LABELS · Text", "#hud-sectors .sec-lbl", "color");
    add("sectors-pending", "PENDING SPLIT · Text", "#hud-sectors .sec-row:not([data-split]) .sec-val", "color");
    event("announce-badge", "RADIO BADGE", "#announce-num");
    for (const [kind, label] of Object.entries({ race: "RACE RADIO", comm: "COMMENTARY", coach: "COACH", practice: "PRACTICE", info: "INFORMATION", warning: "WARNING", "penalty-warn": "PENALTY WARNING", "penalty-hit": "PENALTY ISSUED", box: "BOX CALL" })) {
      const card = kind === "race" ? "#announce:not([data-kind])" : '#announce[data-kind="' + kind + '"]';
      event("announce-" + kind, label, card, card + " #announce-text");
      add("announce-" + kind + "-channel", label + " · Channel text", card + " #announce-who", "color");
    }
    for (const [state, label] of Object.entries({ off: "UNAVAILABLE", armed: "ARMED", active: "ACTIVE", cool: "NEXT LAP" })) {
      event("ot-" + state, label, "#hud-ot.ot-" + state);
    }
    for (const [state, label] of Object.entries({ off: "CORNER MODE", armed: "ARMED", open: "STRAIGHT MODE", none: "NO ZONES" })) {
      event("aero-" + state, label, "#hud-aero.ax-" + state);
    }
    states("ot-gate", "#hud-ot", "data-gate", { caution: "CAUTION", "low-grip": "LOW GRIP", "opening-lap": "OPENING LAP", "waiting-for-leader": "ON GRID", "race-control": "RACE CONTROL" });
    states("aero-zone", "#hud-aero", "data-zone", { near: "APPROACHING ZONE", in: "IN ZONE", auto: "AUTOMATIC", straight: "AUTOMATIC STRAIGHT" });
    event("mirror-collapsed", "COLLAPSED MIRROR", "#hud-mirror-chip");
    add("gearbox-redline", "REDLINE · Rev bar", "#hud-tach.redline #hud-rpm-fill", "background");
    for (const [state, label] of [["deploy", "DEPLOYING"], ["harvest", "HARVESTING"]]) {
      const bar = '#hud-energy[data-ers="' + state + '"]';
      add("energy-" + state + "-bar", label + " · Bar", bar + " #hud-energy-fill", "background");
      add("energy-" + state + "-text", label + " · Text", bar + " .hud-energy-label", "color");
    }
    states("tyre-temp", "#hud-tyre", "data-temp", { hot: "HOT TYRE", cold: "COLD TYRE" }, " #hud-tyre-code");
    states("tyre-plan", "#hud-tyre", "data-plan", { soon: "BOX NEXT LAP", now: "BOX THIS LAP", cheap: "LOW COST STOP" }, " #hud-plan");
    for (const [state, label] of [["ok", "HEALTHY"], ["warn", "WORN"], ["gone", "WORN OUT"]]) {
      add("tyre-wear-" + state, label + " · Wear bar", '#hud-tyre[data-wear="' + state + '"] #hud-tyre-fill', "background");
    }
    add("tyre-commit", "PIT COMMITMENT · Progress", '#hud-tyre[data-pit="commit"] #hud-tyre-code', "--you");
    states("tyre-stop", "#hud-tyre", "data-pit", { lane: "IN PIT LANE", box: "IN PIT BOX" }, " #hud-tyre-code");
    states("tyre-cue", "#hud-pit", "data-phase", { near: "APPROACHING ENTRY", enter: "HOLD THE LANE", armed: "STOP CALLED", lane: "STAY IN LANE", keep: "RETURN TO LANE", "near-box": "APPROACHING BOX", stop: "STOP HERE", square: "ALIGN CAR", missed: "BOX MISSED", box: "SERVICE", served: "RELEASE", merge: "MERGE", out: "EXIT ROAD" });
    event("tyre-work", "WORK ON CAR", "#hud-work");
    states("gaps-ghost", ".hud-gaps > div", "data-ghost", { fast: "AHEAD OF GHOST", slow: "BEHIND GHOST" });
    for (const [id, label] of [["ahead", "CAR AHEAD"], ["behind", "CAR BEHIND"]]) {
      event("gaps-" + id, label, '#hud-gap-' + id + ':not([data-ghost])');
    }
    event("gaps-tow", "SLIPSTREAM", ".hud-gaps > div[data-tow]");
    event("gaps-window", "RIVAL PIT WINDOW", '.hud-gaps > div[data-pit]:not([data-pit="IN"])::after');
    event("gaps-in", "RIVAL IN PITS", '.hud-gaps > div[data-pit="IN"]::after');
    states("rel-lap", "#hud-rel > div", "data-lap", { up: "LAP AHEAD", down: "LAP BEHIND" });
    event("rel-self", "PLAYER ROW", "#hud-rel > div[data-self]");
    add("rel-rival-code", "RIVAL DRIVER · Text", '#hud-rel > div:not([data-self]) [data-k="code"]', "color");
    add("rel-rival-gap", "RIVAL GAP · Text", '#hud-rel > div:not([data-self]) [data-k="gap"]', "color");
    states("strat", "#hud-strat > div", "data-k", { uc: "UNDERCUT", cov: "COVER" });
    for (const [level, label] of [["1", "LIGHT"], ["2", "MODERATE"], ["3", "SEVERE"]]) {
      add("damage-" + level, label + " DAMAGE · Diagram", '#hud-damage [data-lvl="' + level + '"]', "fill");
    }
    add("damage-outline", "CAR DIAGRAM · Outline", "#hud-damage [data-part]", "stroke");
    // The start gantry and side warnings have no movable piece of their own.
    add("tower-lights", "START LIGHTS · Lit lamp", "#lights .light.on", "background");
    add("tower-countdown", "START COUNTDOWN · Text", "#lights.count::after", "color");
    add("tower-go", "START SIGNAL · Go text", '#lights.count[data-count="GO"]::after', "color");
    for (const [side, label] of [["l", "LEFT"], ["r", "RIGHT"]]) {
      add("gaps-along-" + side, "CAR ALONGSIDE · " + label, '#hud[data-along~="' + side + '"]::after', "--along-" + side);
    }
    for (const [id, label] of Object.entries(mapLines)) add(id, label, null, null);
    for (const [name, label] of Object.entries({ player: "PLAYER CAR", rivals: "OTHER CARS", ghost: "GHOST CAR",
      approaching: "PIT RECOMMENDED", armed: "PIT ARMED", lane: "PLAYER IN PITS" })) {
      add("map-" + name, label + " · Marker", null, null);
    }
    for (const channel of ["throttle", "brake", "steering"]) {
      add("inputs-" + channel, channel.toUpperCase() + " · Trace", null, null);
    }
    // POSITION digits on a plate the player coloured, for a text colour they did not pick. The gain / loss hue
    // stays where every colour-vision palette clears 4.5:1 on the plate; between those, black or white always does.
    function posInk(fill, state) {
      const rgb = [1, 3, 5].map(i => parseInt(fill.slice(i, i + 2), 16) / 255);
      const onBlack = AppearanceOpts.wcag(rgb, [0, 0, 0]);
      if (state && onBlack >= 18) return "color-mix(in srgb, var(--" + (state === "up" ? "faster" : "slower") + ") 48%, var(--hud-ink-dark))";
      if (state && onBlack <= 1.7) return state === "up" ? "var(--faster)" : "var(--slower-ink)";
      return onBlack >= 4.5826 ? "black" : "white";   // sqrt(21): where the two are equal
    }
    let activeColors = {}, edits = null, mapRevision = 0;
    let sheet = null;
    function options(element) {
      return parts.filter(part => part.id.startsWith(element + "-") ||
        (element === "tower" && /^(pos|lap|time|best|delta|lastout)-/.test(part.id)));
    }
    function read() {
      const raw = store && store.get("hudColors", null);
      return Object.fromEntries(parts.filter(p => raw && /^#[0-9a-f]{6}$/i.test(raw[p.id])).map(p => [p.id, raw[p.id]]));
    }
    function paint() {
      const colors = read();
      for (const [id, value] of Object.entries(edits || {})) {
        if (value) colors[id] = value;
        else delete colors[id];
      }
      if (Object.keys(mapLines).some(id => activeColors[id] !== colors[id])) mapRevision++;
      activeColors = colors;
      if (!sheet && Object.keys(colors).length && doc?.head) {
        sheet = doc.createElement("style");
        doc.head.appendChild(sheet);
      }
      if (!sheet) return;
      const rules = parts.filter(p => p.selector && colors[p.id]).map(p =>
        p.selector + " { " + p.property + ": " + colors[p.id] + " !important; }");
      // LAP and running TIME inherit tower ink on a dark strip. Give dark custom
      // digits a light backing in high contrast unless the player chose the plate too.
      const appearance = typeof AppearanceOpts !== "undefined" ? AppearanceOpts : null;
      for (const id of ["lap", "time"]) {
        const ink = colors[id + "-text"] || colors["tower-text"];
        if (!ink || colors[id + "-fill"] || colors["tower-fill"]) continue;
        if (appearance?.needsLightHudPlate(ink)) {
          const customLap = colors["tower-time-lap-fill"] || colors["tower-time-lap-text"];
          const timeState = customLap ? ":not([data-hold])" : ':not([data-hold="pb"])';
          const value = "#hud-" + id + (id === "time" ? timeState : "");
          rules.push(':root[data-ui-contrast="high"] ' + value + " { background-color: white; text-shadow: none; }");
        }
      }
      for (const state of ["", "up", "down"]) {
        const part = state ? "pos-" + state : "pos";
        const fill = (state && colors[part + "-fill"]) || colors["pos-fill"];
        if (!fill || colors[part + "-text"] || !appearance) continue;
        rules.push(parts.find(p => p.id === part + "-text").selector + " { color: " + posInk(fill, state) + " !important; }");
      }
      sheet.textContent = rules.join("\n");
    }
    function save(id, value) {
      if (!parts.some(part => part.id === id) || (value !== null && !/^#[0-9a-f]{6}$/i.test(value))) return;
      if (edits) { edits[id] = value; paint(); return; }
      const colors = read();
      if (value) colors[id] = value;
      else delete colors[id];
      if (store) store.set("hudColors", Object.keys(colors).length ? colors : null);
      paint();
    }
    if (store && store.subscribe) store.subscribe(change => {
      if (change.key === "hudColors" || change.keys?.includes("hudColors")) paint();
    });
    paint();
    function finish(accept) {
      const changed = Object.keys(edits || {}).length;
      paint();
      edits = null;
      if (accept && changed && store) store.set("hudColors", Object.keys(activeColors).length ? activeColors : null);
      paint();
    }
    return { options, read: () => ({ ...activeColors }), save, value: id => activeColors[id], panels: createPanelLayouts(store, doc),
      get mapRevision() { return mapRevision; },
      snapshot: () => ({ ...edits }), preview: patch => { edits = { ...patch }; paint(); }, finish };
  }

  function peek(on, holdMs) {
    if (typeof ScreenLooks === "undefined") return;
    if (on) ScreenLooks.peek("hud", holdMs || 0);
    else ScreenLooks.endPeek();
  }
  const NAMES = { x: "LEFT / RIGHT", y: "UP / DOWN", s: "SIZE" };

  const PHONE_MODES = [
    ["off", "OFF"], ["safe", "SAFE"], ["iphone15", "AUTO"],
    ["iphone15-shared", "SHARED"], ["island-left", "LEFT"], ["island-right", "RIGHT"],
  ];
  const PHONE_HELMET = {
    tower: { x: 7.71225, y: 0, s: 63.82815 },
    map: { x: -5.2887323, y: 0, s: 135.9375, edge: true },
    gaps: { x: -0.1338065, y: 0, s: 76, width: 12.9, textSize: 95 },
    flag: { x: -36.9790225, y: 21.63, s: 84, width: 24.314, edge: true },
    announce: { x: -47.1901474, y: 29.75965, s: 64, edge: true },
    tyre: { x: 27.9367314, y: -69.55471, s: 64.61538, edge: true },
    // Reserve a two-line damage slot level with the Limits chip on the iPhone 15.
    damage: { x: -6.3355646, y: -37.582698, s: 55.5, width: 17.764243, minHeight: 14.7, textSize: 115, edge: true },
    sectors: { x: 5.2841504, y: -5.633747, s: 68, width: 15.879591, edge: true },
    limits: { x: 5.2841574, y: -14.040553, s: 66, width: 16.360791, textSize: 90, edge: true },
  };
  const PHONE_BUTTONS = {
    L: { x: -0.074928, y: -0.091546 },
    R: { x: -0.0573556, y: -0.0516166 },
    gap: 4,
    controls: {
      "btn-steer-left": { width: 120, height: 110 },
      "btn-steer-right": { width: 120, height: 110 },
      "btn-throttle": { size: 130, width: 80, x: -0.006726, y: -0.03972 },
      "btn-brake": { size: 130, width: 80, x: -0.006726, y: -0.047365 },
      "btn-boost": { width: 85.23, height: 85.23, x: -0.023062, y: -0.055009 },
      "btn-ot": { width: 85.23, height: 85.23, x: -0.023062, y: -0.047365 },
      "btn-aero": { width: 85.23, height: 85.23, x: -0.023062, y: -0.03972 },
    },
  };

  function offsetPhoneHud(helmet, ids, pixels) {
    for (const id of ids) helmet[id] = { ...helmet[id], x: helmet[id].x + pixels * 100 / 852 };
  }

  function phoneHelmetPreset(side) {
    const helmet = Object.fromEntries(Object.entries(PHONE_HELMET).map(([id, entry]) => [id, { ...entry }]));
    if (side !== "left" && side !== "right") {
      // Shared stores the browser-safe positions. The measured iPhone profile
      // paints the upper right group farther out without saving that offset.
      offsetPhoneHud(helmet, ["map", "gaps", "flag", "announce"], 35.10);
      offsetPhoneHud(helmet, ["tyre", "damage", "sectors", "limits"], -35.06);
      return helmet;
    }
    offsetPhoneHud(helmet, ["map", "gaps", "flag", "announce"], side === "left" ? 32 : -8);
    offsetPhoneHud(helmet, ["tyre", "damage", "sectors", "limits"], 8);
    if (side === "right") {
      // Keep Flag and Radio under the 174 px map and Gaps in the top row.
      helmet.flag = { ...helmet.flag, x: -37.915, y: 21.35, textSize: 86 };
      helmet.announce = { ...helmet.announce, y: 28.31, s: 50 };
    }
    return helmet;
  }

  // The notch banks the previous stock preset saved. Reapplying refreshes an entry that still
  // matches it and keeps a hand-edited one.
  const LEGACY_PHONE_HELMET = {
    ...PHONE_HELMET,
    flag: { x: -38.08583, y: 21.63, s: 84, width: 21.67694, edge: true },
    tyre: { x: 27.9367314, y: -69.045804, s: 64.61538, edge: true },
    damage: { x: -6.3355646, y: -32.404581, s: 55.5, width: 17.764243, minHeight: 14.7, edge: true },
    sectors: { x: 5.2841504, y: -5.124841, s: 68, width: 15.879591, edge: true },
    limits: { x: 5.2841574, y: -12.068543, s: 66, width: 16.360791, textSize: 83, edge: true },
  };
  const LEGACY_STEER_X = { left: -0.0640284, right: -0.0640284 - 8 / 734 };

  function legacyPhoneHelmetPreset(side) {
    const helmet = Object.fromEntries(Object.entries(LEGACY_PHONE_HELMET).map(([id, entry]) => [id, { ...entry }]));
    offsetPhoneHud(helmet, ["map", "gaps", "flag", "announce"], side === "left" ? 32 : -8);
    offsetPhoneHud(helmet, ["tyre", "damage", "sectors", "limits"], 8);
    if (side === "right") {
      helmet.flag = { ...helmet.flag, x: -38.466, y: 21.35, width: 23, textSize: 86 };
      helmet.announce = { ...helmet.announce, y: 28.31, s: 50 };
      helmet.gaps = { ...helmet.gaps, x: -22.19, y: 59.67, s: 64, edge: true };
    }
    return helmet;
  }

  function sameStock(a, b) {
    if (!a || !b) return false;
    const keys = Object.keys(b);
    return Object.keys(a).length === keys.length && keys.every((key) =>
      typeof b[key] === "number" ? Math.abs(a[key] - b[key]) < 1e-6 : a[key] === b[key]);
  }

  // #11332: a newer stored layout (v > 4) is kept, never relabelled v4.
  function applyPhonePreset(store) {
    if (typeof Dom !== "undefined" && Dom.isDesktop(typeof document !== "undefined" ? document : null)) {
      return { ok: false, failed: true, applied: 0 };
    }
    const layout = store.get("hudLayout", null);
    const mode = store.get("hudIslandLayout", "off");
    const keepLayout = Number(layout?.v) > 4;
    if (keepLayout && !applyPhonePreset.warned) {
      Log.warn("ui", "HUD layout v" + layout.v + " is newer than v4; the phone preset keeps it");
      applyPhonePreset.warned = true;
    }
    const v4 = +layout?.v === 4;
    let standard;
    if (v4) standard = layout.standard;
    else if (layout?.standard) {
      standard = {
        helmet: layout.standard.helmet ?? HudLayout.arrangeSnapshot("helmet", "standard", ""),
        other: layout.standard.other ?? HudLayout.arrangeSnapshot("other", "standard", ""),
      };
    } else {
      standard = {
        other: HudLayout.arrangeSnapshot("other", "standard", ""),
        helmet: HudLayout.arrangeSnapshot("helmet", "standard", ""),
      };
    }
    const helmet = { ...standard?.helmet, ...phoneHelmetPreset() };
    const dock = DockLayout.load(store);
    dock.buttons = { ...PHONE_BUTTONS, controls: { ...dock.buttons.controls, ...PHONE_BUTTONS.controls } };
    const leftButtons = { ...dock.buttons, R: { ...PHONE_BUTTONS.R, x: PHONE_BUTTONS.R.x - 8 / 734 } };
    // Keep steering at the Shared height below the cutout.
    const rightButtons = {
      ...dock.buttons,
      L: { ...PHONE_BUTTONS.L, y: PHONE_BUTTONS.L.y + 12 / 373 },
    };
    const byIsland = { ...layout?.byIsland };
    dock.byIsland ||= {};
    for (const [side, sideButtons] of [["left", leftButtons], ["right", rightButtons]]) {
      const bank = byIsland[side];
      const saved = bank?.standard?.helmet;
      const fresh = phoneHelmetPreset(side);
      if (!saved) byIsland[side] = { ...bank, standard: { ...bank?.standard, helmet: { ...helmet, ...fresh } } };
      else {
        const legacy = legacyPhoneHelmetPreset(side);
        const refreshed = { ...saved };
        for (const id of Object.keys(fresh)) if (sameStock(saved[id], legacy[id])) refreshed[id] = fresh[id];
        byIsland[side] = { ...bank, standard: { ...bank.standard, helmet: refreshed } };
      }
      const dockBank = dock.byIsland[side] ||= {};
      dockBank.buttons ??= sideButtons;
      // Reapplying replaces the former stock inset without moving hand-edited steering.
      const steer = dockBank.buttons.L;
      if (typeof steer?.x === "number" && Math.abs(steer.x - LEGACY_STEER_X[side]) < 1e-6) {
        dockBank.buttons = { ...dockBank.buttons, L: { ...steer, x: sideButtons.L.x } };
      }
    }
    const hud = { hudIslandLayout: mode === "off" ? "iphone15" : mode };
    // #11885: a v3 blob's keys never ride along
    if (!keepLayout) hud.hudLayout = { ...v4 && layout, v: 4, standard: { ...standard, helmet }, byIsland };
    const settings = { hud, driving: { dockLayout: dock }, display: { hudBtnScale: 130, hudBtnShape: "square" } };
    const result = SettingsExport.applySettings({
      format: SettingsExport.FORMAT, mode: "changes", device: { desktop: false }, settings,
    });
    // The caller checks every row sent applied (one fewer when the layout is kept).
    return result && { ...result, keptLayout: keepLayout, expected: keepLayout ? 4 : 5 };
  }

  function build({ host, doc, store, ELEMENTS, IDS, PRESETS, TOUCH_UNFIT, profile, get, set, apply, isShipped,
    presetOf, applyPreset, visibility, setVisibility, presetFits, hiddenReason, resetEl, resetSet,
    relativeSize, factoryEl, camera, setPreview, select, mount, subscribeMode, keptLayoutNotice }) {
    const txt = (k, n, id, sn, pn) => {
      if (k === "s") return relativeSize(n, id, sn, pn) + "% of default";
      if (!n) return factoryEl(id, sn, pn)[k] ? "0%" : "SHIPPED";
      if (k === "x") return Math.abs(n) + "% " + (n < 0 ? "left" : "right");
      return Math.abs(n) + "% " + (n < 0 ? "up" : "down");
    };

    const el = (tag, props, kids) => {
      const e = doc.createElement(tag);
      for (const k in props || {}) {
        if (k === "attrs") { for (const a in props.attrs) e.setAttribute(a, props.attrs[a]); } else e[k] = props[k];
      }
      for (const c of kids || []) e.appendChild(c);
      return e;
    };
    const sum = el("summary", { id: "pm-hudlayout-sum", className: "adv-more-btn" });
    const body = el("div", { id: "pm-hudlayout-body", attrs: { role: "group", "aria-label": "HUD element position and size" } });
    const fold = el("details", { className: "pm-renderer-sub" }, [sum, body]);
    fold.id = "pm-hudlayout"; mount(fold);   // a plain assignment, so tools/check/shell-ids.mjs sees the mount-once guard's target
    let editing = camera(), editingProf = profile(), sel = IDS[0];
    const paintSum = () => { sum.textContent = "EXACT HUD PLACEMENT · " + (isShipped(undefined, editingProf) ? "SHIPPED" : "CUSTOM"); };

    const help = el("p", { className: "adv-help" });
    body.appendChild(help);
    const paintHelp = () => {
      help.textContent = "Choose an element to show, hide, move or resize. AUTO follows the camera and HUD style. " +
        "Editing " + editingProf.toUpperCase() + " · " + editing.toUpperCase() + ": other styles and camera layouts keep their own positions. " +
          "Start with a preset or reset an element. Finish editing a value to apply it; leave the value fields to preview the HUD in a race.";
    };
    // Use the settings control's native-select and disabled-option semantics.
    function stepper(id, label, options, read, write) {
      const built = SettingRow.build(id, label, options);
      SettingRow.wire(built.row, { values: options, read, write });
      body.appendChild(built.row);
      return built.sel;
    }
    stepper("pm-hl-island", "IN-RACE CUTOUT MODE", PHONE_MODES,
      () => store?.get("hudIslandLayout", "off") || "off",
      (value) => store?.set("hudIslandLayout", value));
    const phoneHelp = el("p", { className: "adv-help", textContent: "Auto follows the iPhone 15 island. Shared clears the island on either side. Safe uses browser insets." });
    const phoneStatus = el("p", { className: "adv-help", attrs: { role: "status" } });
    const phoneApply = el("button", { type: "button", className: "pm-btn", textContent: "SET UP IPHONE HUD & TOUCH BUTTONS" });
    phoneApply.onclick = async () => {
      phoneApply.disabled = true;
      try {
        if (typeof Dom !== "undefined" && Dom.isDesktop(document)) {
          phoneStatus.textContent = "The phone preset could not be applied here.";
          return;
        }
        const result = await applyPhonePreset(store);
        if (!result.ok || result.failed || result.applied !== result.expected) {
          phoneStatus.textContent = "The phone preset could not be applied here.";
          return;
        }
        apply();
        SettingRow.paint("pm-hl-island", store.get("hudIslandLayout", "off"), PHONE_MODES);
        paintAll();
        phoneStatus.textContent = result.keptLayout
          ? "Applied to Button steering. The HUD layout was saved by a newer version and is kept."
          : "Applied to Standard Helmet HUD and Button steering. Existing notch layouts are kept.";
      } catch (_) {
        phoneStatus.textContent = "The phone preset could not be applied here.";
      } finally {
        phoneApply.disabled = false;
      }
    };
    body.appendChild(phoneHelp);
    stepper("pm-hl-cutout-guide", "PREVIEW CUTOUT GUIDE", SettingsExport.CUTOUT_GUIDES.map(([id, label]) => [id, label]),
      () => store?.get("hudCutoutGuide", "iphone15") || "iphone15",
      (value) => store?.set("hudCutoutGuide", value));
    body.appendChild(el("p", { className: "adv-help", textContent: "Shows an estimated cutout or the live browser safe area while arranging. On other phones, choose Safe for in-race clearance." }));
    body.appendChild(phoneApply);
    body.appendChild(el("p", { className: "adv-help", textContent: "Replaces the shared aligned panels in Standard Helmet HUD and the shared Button steering layout. Uses square touch buttons." }));
    body.appendChild(phoneStatus);
    const keptStatus = el("p", { className: "adv-help", attrs: { role: "status" } });
    keptStatus.id = "pm-hl-kept";
    body.appendChild(keptStatus);
    const paintKept = () => { keptStatus.textContent = keptLayoutNotice ? keptLayoutNotice() : ""; };
    const setPick = stepper("pm-hl-set", "LAYOUT FOR", [["cockpit", "COCKPIT CAM"], ["helmet", "HELMET CAM"], ["other", "OTHER CAMS"]], () => editing, (v) => {
      editing = v; if (fold.open) setPreview(v, editingProf); apply(); paintAll(); peek(true, 900);
    });
    const presetPick = stepper("pm-hl-preset", "PRESET",
      PRESETS.map((p) => [p[0], p[1]]).concat([["custom", "CUSTOM", true]]), () => presetOf(editing, editingProf), (v) => {
        applyPreset(v, editing, editingProf); paintAll(); peek(true, 900);
      });
    const pick = stepper("pm-hl-el", "ELEMENT", ELEMENTS.map((e) => [e[0], e[1]]), () => sel, (v) => {
      sel = v; select(sel); apply(); paintAll(); peek(true, 900);
    });

    stepper("pm-hl-visibility", "VISIBILITY", [], () => visibility(sel)?.value || "", (v) => {
      setVisibility(sel, v); paintAll(); peek(true, 900);
    });
    function paintVisibility() {
      const current = visibility(sel);
      doc.getElementById("pm-hl-visibility").hidden = !current;
      SettingRow.paint("pm-hl-visibility", current ? current.value : "", current ? current.choices : []);
    }

    const painters = [], sliders = [];
    let previewPending = false;
    for (const k of ["x", "y", "s"]) {
      const out = el("b");
      const paintValue = n => { out.textContent = txt(k, n, sel, editing, editingProf); };
      const inp = el("input", { type: "number", step: "any",
        attrs: { "aria-label": NAMES[k].toLowerCase() + " of selected element" } });
      inp.id = "pm-hl-" + k;
      sliders.push(inp);
      let dirty = false;
      const commit = () => {
        dirty = false;
        const raw = inp.value.trim(), n = raw ? Number(raw) : NaN;
        if (!Number.isFinite(n) || (k === "s" && n <= 0)) {
          inp.value = String(get(sel, editing, editingProf)[k]);
          return;
        }
        const e = set(sel, { [k]: n }, editing, editingProf);
        inp.value = String(e[k]);
        paintValue(e[k]); paintSum(); paintPreset();
        previewPending = true;
      };
      // Drafts stay in the native field. In particular, a minus sign or an
      // exponent halfway through typing must neither save nor fade the form.
      inp.addEventListener("focus", () => peek(false));
      inp.addEventListener("input", () => { dirty = true; peek(false); });
      inp.addEventListener("change", commit);
      inp.addEventListener("blur", () => {
        if (dirty) commit();
        if (!previewPending) return;
        // Blur precedes the next field's focus. Wait for that focus before
        // deciding whether the committed HUD can be previewed comfortably.
        setTimeout(() => {
          if (!fold.open) { previewPending = false; return; }
          if (previewPending && !sliders.includes(doc.activeElement)) {
            previewPending = false;
            peek(true, 900);
          }
        }, 0);
      });
      painters.push(() => {
        const n = get(sel, editing, editingProf)[k];
        if (doc.activeElement !== inp) inp.value = String(n);
        paintValue(n);
      });
      body.appendChild(el("label", { className: "tune-row" }, [
        el("span", { className: "tune-label" }, [el("span", { textContent: NAMES[k] + " " }), out]), inp]));
    }

    // WHY the sliders are off: one line under them, empty when the element shows.
    const why = el("p", { className: "adv-help", attrs: { "aria-live": "polite" } });
    why.id = "pm-hl-why";
    body.appendChild(why);

    const resetOne = el("button", { type: "button", className: "opt-btn", textContent: "RESET ELEMENT" });
    resetOne.id = "pm-hl-reset-el";
    resetOne.addEventListener("click", () => { resetEl(sel, editing, editingProf); paintAll(); peek(true, 900); });
    const resetAll = el("button", { type: "button", className: "opt-btn", textContent: "RESET LAYOUT" });
    resetAll.id = "pm-hl-reset-set";
    resetAll.addEventListener("click", () => { resetSet(editing, editingProf); paintAll(); peek(true, 900); });
    body.appendChild(el("div", { className: "opt-row" }, [resetOne, resetAll]));

    function paintPreset() {
      for (const pid in TOUCH_UNFIT) SettingRow.optionDisabled("pm-hl-preset", pid, !presetFits(pid));
      const p = presetOf(editing, editingProf); if (presetPick.value !== p) presetPick.value = p;
    }
    // The picker says which elements the current mode does not draw; a HARD
    // reason greys the sliders (they would move nothing), a soft one only notes it.
    function paintHidden() {
      for (const o of pick.options) {
        const r = hiddenReason(o.value), base = ELEMENTS.find((e) => e[0] === o.value)[1];
        const t = r ? base + " (" + (r.soft ? "" : "hidden: ") + r.reason + ")" : base;
        if (o.textContent !== t) o.textContent = t;
      }
      const r = hiddenReason(sel), off = !!(r && !r.soft);
      for (const inp of sliders) inp.disabled = off;
      resetOne.disabled = off;
      why.textContent = off ? "Not drawn now: " + r.reason + ". Its controls come back when it shows." : r ? "Note: " + r.reason + "." : "";
    }
    // Closed, only the summary line shows. The rest reads computed style and boxes (hiddenReason), a forced
    // layout on every camera switch in a race (#14457): the toggle below paints it when the fold opens.
    const paintClosed = () => { editingProf = profile(); paintSum(); };
    function paintAll() {
      if (!fold.open) editingProf = profile();
      if (setPick.value !== editing) setPick.value = editing;
      if (pick.value !== sel) pick.value = sel;
      for (const p of painters) p();
      paintSum(); paintPreset(); paintHelp(); paintVisibility(); paintHidden(); paintKept();
    }
    // Open: preview the layout being edited and outline the selected element.
    // Closed: the race shows the camera's layout again.
    fold.addEventListener("toggle", () => {
      if (fold.open) { editing = camera(); editingProf = profile(); setPreview(editing, editingProf); select(sel); apply(); paintAll(); }
      else { setPreview(null, null); select(null); previewPending = false; apply(); paintClosed(); }
    });
    // The STYLE / LAYOUT / MAP / GAPS rows share this HUD fold: a change there
    // moves the edited style and what is hidden. Next tick, after it applied.
    const refresh = () => {
      if (!fold.open) { paintClosed(); return; }
      editingProf = profile(); setPreview(editing, editingProf); apply(); paintAll();
    };
    host.addEventListener("change", (ev) => { if (!fold.contains(ev.target)) setTimeout(refresh, 0); });
    // SettingRow.wire stops `change` propagation and the chevrons fire none, so
    // the bubbling listener above misses those rows: follow their store keys.
    const ROW_KEYS = ["hudProfile", "hudMetricsLayout", "hudMapVis", "hudGapsVis", "hudMirror", "hudElements"];
    if (store && store.subscribe) store.subscribe((c) => {
      if (c && (ROW_KEYS.indexOf(c.key) >= 0 || (Array.isArray(c.keys) && c.keys.some((k) => ROW_KEYS.indexOf(k) >= 0)))) setTimeout(refresh, 0);
    });
    subscribeMode(refresh);   // setCam: the race camera or the painted style changed
    host.appendChild(fold);
    paintAll();
  }

  return { createColors, createHiddenReason, phoneHelmetPreset, applyPhonePreset, build,
    mirrorSample: doc => [doc.querySelector("#hud-mirror"), doc.querySelector("#hud-mirror-chip")] };
})();
