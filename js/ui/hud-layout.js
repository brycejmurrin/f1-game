/* Race HUD storage contract: docs/notes/SCREEN-LOOKS-STORAGE.md. */
const HudLayout = (function () {
  "use strict";

  const KEY = "hudLayout";   // apex26.hudLayout — {v: 4, standard?, minimal?, broadcast?} | null
  // [id, label, selector, transform-origin]. The origin keeps a corner piece
  // growing away from its corner. The four centred by `left: 50%;
  // transform: translateX(-50%)` scale about their UNtransformed left edge,
  // which is the screen's centre line, so they stay centred as they grow.
  // The one HUD element table (#7924 m6): js/ui/hud-elements.js derives its checklist (check rank, checkLabel, optIn = shipped hidden,
  const WIDGETS = Object.freeze([   // parts = [token, label] rows toggled as one); flags: card, clearCtrl, clearReadout (placement rank), seed, toggle (body[data-hud-hide] token)
    ["tower", "TIMING TOWER", ".hud-top", "top left", { parts: [["pos", "POSITION"], ["lap", "LAP"], ["time", "LAP TIME"], ["best", "BEST"], ["delta", "DELTA"], ["lastout", "LAST OUT"]] }],
    ["map", "TRACK MAP", "#minimap", "top left", { clearReadout: 1 }],
    ["gaps", "GAPS", ".hud-gaps", "top left", { card: 1 }],
    ["sectors", "SECTORS", "#hud-sectors", "top right", { card: 1, clearCtrl: 1, toggle: "sectors", check: 1 }],
    ["limits", "TRACK LIMITS", "#hud-limits", "top right", { card: 1, clearReadout: 5, seed: 1, toggle: "limits", check: 9 }],   // "top left" when js/ui/hud.js crosses it to the left column (originOf)
    ["flag", "FLAGS", "#hud-flag", "top left", { card: 1 }],
    ["mirror", "MIRROR", "#hud-mirror", "top left", {}],
    ["announce", "RACE MESSAGES", "#announce", "top left", { clearReadout: 6, seed: 1 }],
    ["gearbox", "GEAR", "#hud-gearbox", "bottom center", { clearReadout: 3, seed: 1, toggle: "gear", check: 3, checkLabel: "GEARBOX" }],
    ["speed", "SPEED", "#hud-speed", "bottom center", { clearReadout: 4, seed: 1, toggle: "speed", check: 2 }],   // its own piece since the HELMET set (visor HUD) lifts it off the wheel
    ["energy", "ENERGY", "#hud-energy", "bottom center", { toggle: "energy", check: 4 }],
    ["tyre", "TYRES", "#hud-tyre", "bottom center", { clearReadout: 2, seed: 1, toggle: "tyre", check: 5 }],
    ["ot", "OVERTAKE", "#hud-ot", "bottom center", { toggle: "ot", check: 6 }],
    ["aero", "AERO", "#hud-aero", "bottom center", { toggle: "aero", check: 7 }],
    ["bb", "BRAKE BIAS", "#hud-bb", "bottom center", { toggle: "bb", check: 8 }],
    ["damage", "DAMAGE", "#hud-damage", "top right", { card: 1, clearReadout: 7, seed: 1, toggle: "damage", check: 10 }],
    ["rel", "RELATIVE", "#hud-rel", "top right", { card: 1, clearCtrl: 1, clearReadout: 8, seed: 1, toggle: "rel", check: 11, optIn: 1 }],
    ["strat", "STRATEGY", "#hud-strat", "top left", { card: 1, clearReadout: 9, seed: 1, toggle: "strat", check: 12, optIn: 1 }],
    ["finish", "FINISH / RETIREMENT CARD", "#retired-card", "center", {}],
    ["inputs", "INPUTS", "#hud-inputs", "top right", { clearCtrl: 1, clearReadout: 10, seed: 1, toggle: "inputs", check: 13, optIn: 1 }],   // under the sector column (desktop + touch); was bottom left over SPEED & GEAR at 150%
  ].map((r) => Object.freeze({ id: r[0], label: r[1], selector: r[2], origin: r[3], ...r[4] })));
  const ELEMENTS = Object.freeze(WIDGETS.map((w) => Object.freeze([w.id, w.label, w.selector, w.origin])));   const byFlag = (k) => WIDGETS.filter((w) => w[k]);
  const IDS = ELEMENTS.map((e) => e[0]);
  const SETS = Object.freeze(["cockpit", "helmet", "other"]);
  const PROFILES = Object.freeze(["standard", "minimal", "broadcast"]);
  const COCKPIT_CAMS = typeof CamGroups !== "undefined" ? CamGroups.COCKPIT_LAYOUT : Object.freeze({ cockpit: 1 });
  const LAYOUT_SET = typeof CamGroups !== "undefined" && CamGroups.layoutSet ? CamGroups.layoutSet : (id) => (COCKPIT_CAMS[id] ? "cockpit" : "other");
  const LIM = Object.freeze({ x: [-Infinity, Infinity], y: [-Infinity, Infinity], s: [0, Infinity] });
  const DEF = Object.freeze({ x: 0, y: 0, s: 100 });
  const fz = (o) => { for (const k in o) if (typeof o[k] === "object") fz(o[k]); return Object.freeze(o); };   // deep (#13124 m3)
  // Fixed placements in the standard phone HUD. Other profiles retain their automatic layout (#16199 overlap audit).
  const PHONE_STANDARD = fz({
    helmet: {
      tower: { x: 0.4694835680751307, y: 1.4418999151823524, s: 70 },
      map: { x: -1.2910798122065723, y: 2.714164546225618, s: 85.9375 },
      gaps: { x: -3.5602503912363113, y: 2.17742790500422, s: 70 },
      sectors: { x: 4.694835680751162, y: -3.701494910941472, s: 70 },
      limits: { x: -73.8935348200313, y: -10.7, s: 80 },   // #16171: 60 was too small to read; up 5 px, off the radio card
      flag: { x: 0.2738654147104829, y: 8, s: 100 },
      mirror: { x: 0.00794818143889378, y: 0.22662213740458376, s: 78.59375 },
      announce: { x: -43.50547730829421, y: 14.808948571849818, s: 50 },
      gearbox: { x: 7.116832942097028, y: -49.458539475820345, s: 92.7001953125 },
      speed: { x: -46.29, y: -32, s: 100 },
      energy: { x: 4.585411776212829, y: -4.38711622916005, s: 101.53846153846153 },
      tyre: { x: -23, y: -77, s: 80 },   // #16171: too wide at 80 for the tower-to-camera-button gap; under GAPS, left of the tower
      damage: { x: -20, y: -44, s: 55.5, width: 17.764243, minHeight: 14.7, textSize: 115, edge: true },
      rel: { x: -78.00334996087636, y: 9.889473563235537, s: 40 },
      strat: { x: 24, y: 8, s: 100.00001537409477 },
      inputs: { x: 79.46, y: -36, s: 70.76108399958467 },
    },
    // Chase lanes (UI matrix 2026-11-25 row 2, 852×393 at UI 70 / BUTTON 143): SPEED beside the gearbox,
    // ERS above both, OT and AERO side by side above ERS. The 11-20 seed put AERO on the speed digits.
    other: {
      tower: { x: 0, y: -5.4239903493137414e-15, s: 80 },
      speed: { x: 10.04, y: -2.29, s: 100 },
      energy: { x: 5.41, y: -14.25, s: 101.53846153846153 },
      ot: { x: -7.5, y: -19.08, s: 100 },
      aero: { x: 10.5, y: -19.08, s: 100 },
    },
  });
  // Retired factory seeds: a stored entry still equal to one was never moved, so it takes today's seed.
  const RETIRED_SEED = { other: {
    speed: { x: 9.474031690140844, y: 2.038273960983889, s: 100 },
    energy: { x: 5.41006455399061, y: -11.279397823731712, s: 101.53846153846153 },
    ot: { x: -5.247454576089348, y: -0.16698473282442747, s: 100 },
    aero: { x: 19.800224960876363, y: 3.9042620865139805, s: 100 },
  }, helmet: { damage: { x: 5.001952838449952, y: -24.25296644319203, s: 60 }, limits: { x: -73.8935348200313, y: -9.446883262265425, s: 60 },
    tyre: { x: 18.309859154929573, y: -80.22689091987381, s: 60 } } };   // #14071, #16171
  // #16199: the pre-fix phone helmet seeds that still overlapped in Arrange (reseed when never moved).
  const RETIRED_PHONE_16199 = { flag: { x: 0.2738654147104829, y: 13.480703986429173, s: 100 }, speed: { x: -22.451413341158062, y: -4.60209892602974, s: 100 },
    damage: { x: -10.450588074178404, y: -37.582698, s: 55.5, width: 17.764243, minHeight: 14.7, textSize: 115, edge: true },
    strat: { x: -0.0003910213942059926, y: 27.819338888309076, s: 100.00001537409477 }, inputs: { x: 74.12673609917152, y: -22.406435538592024, s: 70.76108399958467 } };
  // Portrait phone chase (#6476, hud-survey bryce-393x852 --cam chase at UI 70 / 100): the steer pair fills the
  // bottom-left to x 221 and the pedal column starts at x 290, so the landscape shares landed SPEED on STEER RIGHT
  // and OT / AERO / ERS on the gearbox. SPEED sits left of the gearbox above the steer row; ERS, OT and AERO
  // stack in the left column above the steer row, off the car (#8623 N2: on the centre line, read at 10 px, they sat
  // on the chase car). Not the landscape lane: a portrait screen has no side room.
  // Shares hold from 360×780 to 430×932: the controls and the cluster are pixels, the offsets a share of the screen.
  const PORTRAIT_OTHER = fz({ speed: { x: -20, y: -13.4, s: 100 }, energy: { x: -29, y: -33.4, s: 101.53846153846153 },
    ot: { x: -29, y: -35.8, s: 100 }, aero: { x: -29, y: -41, s: 100 } });
  const RETIRED_PORTRAIT = { energy: { x: 0, y: -33.4, s: 101.53846153846153 }, ot: { x: 0, y: -35.8, s: 100 }, aero: { x: 0, y: -41, s: 100 } };
  // Portrait helmet (#11192, probe at 393×852 on bryce-393x852): the landscape x -73.9 put LIMITS on the minimap's
  // top-right corner (67.8,129.5 → 94.8,141.3 over map 2.7,135.5 → 88.5,221.3). Same row, right of the mirror
  // (ends x 234) and above TYRES / SECTORS (top y 163): about 273 → 300. The other helmet pieces cleared.
  const PORTRAIT_HELMET = fz({ map: { x: -0.77, y: 2.714164546225618, s: 85.9375 }, limits: { x: -21.68, y: -9.446883262265425, s: 60 }, tyre: RETIRED_SEED.helmet.tyre, sectors: { x: -4, y: -14, s: 70 }, speed: { x: -42, y: -36, s: 100 }, energy: { x: -12, y: -22, s: 101.53846153846153 }, announce: { x: -43.50547730829421, y: 2, s: 50 }, gearbox: { x: 7.116832942097028, y: -56, s: 92.7001953125 }, strat: { x: 24, y: 22, s: 100.00001537409477 }, inputs: { x: 54, y: -44, s: 70.76108399958467 }, damage: { x: -6, y: -8, s: 55.5, width: 17.764243, minHeight: 14.7, textSize: 115, edge: true } });   // upright 60 (#16171)
  const PHONE_PORTRAIT = fz({ helmet: { ...PHONE_STANDARD.helmet, ...PORTRAIT_HELMET }, other: { ...PHONE_STANDARD.other, ...PORTRAIT_OTHER } });
  // A portrait PHONE (css/hud.css's (orientation: portrait) and (max-width: 500px)); a portrait tablet keeps the landscape seed.
  const portraitPhone = () => UiShape.portraitNarrow();
  const phoneStandard = () => typeof UiShape !== "undefined" && UiShape.phone() ? (portraitPhone() ? PHONE_PORTRAIT : PHONE_STANDARD) : null;
  // Per set, every factory seed a stored entry may still hold: it was never moved, so it takes the one for this screen.
  const KNOWN_SEEDS = { other: [RETIRED_SEED.other, PHONE_STANDARD.other, PORTRAIT_OTHER, RETIRED_PORTRAIT],
    helmet: [RETIRED_SEED.helmet, RETIRED_PHONE_16199, PHONE_STANDARD.helmet, PORTRAIT_HELMET] };
  const ROTATING = { other: PORTRAIT_OTHER, helmet: PORTRAIT_HELMET };   // reseed()'s pieces: only the ids are read
  const factorySet = (pn, sn) => (pn === "standard" && phoneStandard()?.[sn]) || {};
  /** A stored entry that is still the factory phone seed for its piece. */
  const isSeedEl = (id, entry, sn, pn) => { const f = factorySet(pn, sn)[id]; return !!(entry && f && sameEl(normEl(f), normEl(entry))); };
  function matchesFactory(entries, pn, sn) {
    const factory = factorySet(pn, sn);
    return Object.keys(entries).length === Object.keys(factory).length
      && Object.keys(entries).every(id => factory[id] && sameEl(factory[id], entries[id]));
  }

  // Cockpit readouts clear the wheel and touch controls. See the measurements in SCREEN-LOOKS-STORAGE.md.
  const COCKPIT_STRIP = {
    energy: { x: -30, y: -4, s: 100 },
    tyre: { x: -30, y: -4, s: 100 },
    ot: { x: 30, y: -14, s: 100 },
    aero: { x: 30, y: -14, s: 100 },
    bb: { x: -18, y: 0, s: 100 },
  };
  // Desktop visor readout measurements: docs/notes/HELMET-VISOR-HUD-2026-10-05.md.
  const HELMET_STRIP = { ...COCKPIT_STRIP, gearbox: { x: -30, y: -20, s: 100 }, speed: { x: -30, y: -30, s: 100 } };
  // A touch PHONE's visor: gear on the wheel, speed beside it. On a tablet these screen shares hit the rev bar (#16040).
  const HELMET_TOUCH = { energy: { x: 0, y: -6, s: 100 }, tyre: { x: 0, y: -2, s: 100 },
    gearbox: { x: 0, y: 0, s: 100 }, speed: { x: 12, y: -5, s: 100 } };
  const shipped = () => ({ cockpit: { ...COCKPIT_STRIP }, helmet: { ...HELMET_STRIP }, other: {} });
  const SHIPPED = fz({ standard: shipped(), minimal: shipped(), broadcast: shipped() });
  // Per SET, the shipped layout a TOUCH screen takes instead (every style).
  const TOUCH_SHIPPED = fz({ helmet: { ...HELMET_TOUCH } });
  // TOUCH DEVICES keep the cockpit's shipped hide of ENERGY / TYRES / OVERTAKE /
  // AERO / BRAKE BIAS (css/track-detail.css): the OT / AERO / BOOST buttons carry
  // those states, and on a phone the pedal and steer columns leave no room beside
  // the wheel at any fixed offset (tests/specs/hud-layout.spec.js measured clashes
  // on every phone shape; the hud-survey put the x-30 TYRES on both steer buttons
  // at 844x390). A piece the player PLACES carries data-hl-user and shows.
  // PRESETS: [id, label, partial offsets laid over the set's shipped layout].
  // An offset is a share of the SCREEN. Bottom chips a preset writes leave the
  // flex/grid cluster (data-hl-bottom) and hang from the screen centre / bottom
  // 12px home (css/hud.css) — so x/y are FROM CENTRE, not from the shipped flex
  // slot. Size-only bottom entries (x=y=0) still detach and stack on that home:
  // CLEAN must not size OT/AERO. Measured desktop-1280 chase (hud-survey
  // 2026-10-22 tip): CLEAN with ot/aero s:90 stacked them on SPEED; BIG
  // gearbox x-3 / CORNERS gearbox x+50 were authored for flex homes and put
  // the gearbox on SPEED or past the right edge.

  // TOUCH cockpit / helmet: those desktop offsets land on the steer column
  // and the pedal stack (852×393 cockpit + CORNERS). The chips the touch hide
  // owns stay shipped, so a preset does not set data-hl-user and un-hide them.
  const TOUCH_PRESET_HOLD = {
    cockpit: { energy: 1, tyre: 1, ot: 1, aero: 1, bb: 1 },
    helmet: { gearbox: 1, energy: 1, tyre: 1, ot: 1, aero: 1, bb: 1 },
  };
  // BIG, CORNERS and CLEAN are laid out for the desktop row and break a touch phone (hud-survey,
  // chase, 844x390: CORNERS puts the gearbox at 791..897 past the 844 edge and ENERGY /
  // TYRES over the steer buttons; BIG puts the tower under the CHASE button and the gearbox
  // over SPEED / ERS). CLEAN's 85-90 % scales leave 10 smaller overlaps there (map x tyre, tower x gap
  // chips, gearbox x OT / AERO). Bryce, 2026-10-21: hide them on touch rather than design phone twins.
  const TOUCH_UNFIT = Object.freeze({ big: 1, corners: 1, clean: 1 });
  const presetFits = (pid) => !(touch() && TOUCH_UNFIT[pid]);
  const PRESETS = fz([
    ["shipped", "SHIPPED", {}],
    // Top-band only: size-only OT/AERO would detach to the centre home and stack.
    ["clean", "CLEAN", { tower: { s: 85 }, map: { s: 85 }, gaps: { s: 90 }, sectors: { s: 90 },
      limits: { s: 90 } }],
    ["big", "BIG", { tower: { s: 115 }, map: { s: 120 }, gaps: { x: 7, s: 100 }, gearbox: { x: -32, y: -18, s: 115 } }],
    ["corners", "CORNERS", { gearbox: { x: 38, y: -18 }, energy: { x: -32, y: 0 }, tyre: { x: -44, y: 0 } }],
  ]);

  const store = typeof GameStore !== "undefined" ? GameStore.store : null;
  const doc = typeof document !== "undefined" ? document : null;
  let cam = "other";         // which camera set the race is using (setCam)
  let prof = null;           // the HUD style apply() last painted (setCam notices a change)
  let preview = null;        // the camera set the settings fold is editing, while it is open
  let previewProf = null;    // …and the style it is editing (pinned when the fold opens)
  let arrangePreview = false; // ARRANGE temporarily hides the settings fold
  let foldEl = null;         // the MOVE & SIZE <details>, once built
  let selected = null;       // the element the fold has selected (outlined while peeking)
  let onModeChange = null;   // the fold's repaint, while it is built (style / camera changed)
  let _pub = false;          // true after this IIFE finishes its first apply (HudLayout is then readable)

  function num(v, k, fallback) {
    const n = typeof v === "number" || (typeof v === "string" && v.trim()) ? Number(v) : NaN;
    return Number.isFinite(n) && (k !== "s" || n > 0) ? n : fallback;
  }
  // Panel extents are pre-transform viewport shares. Type scales the widget font.
  const cardFields = { width: [5, 95], minHeight: [2, 60], textSize: [75, 200] };
  const cardKeys = Object.keys(cardFields);
  const cardWidgets = new Set(byFlag("card").map((w) => w.id));
  const cardSizing = id => cardWidgets.has(id);
  function normEl(v, fallback = DEF, allowCard = true) {
    const o = v && typeof v === "object" ? v : {};
    const result = { x: num(o.x, "x", fallback.x), y: num(o.y, "y", fallback.y), s: num(o.s, "s", fallback.s) };
    if (o.edge === true) result.edge = true;
    if (allowCard && ("width" in o || "minHeight" in o || "textSize" in o)) {
      for (const key of cardKeys) {
        const value = num(o[key], key, fallback[key]);
        if (Number.isFinite(value)) result[key] = Math.min(cardFields[key][1], Math.max(cardFields[key][0], value));
      }
    }
    return result;
  }
  const isDefEl = (e) => e.x === 0 && e.y === 0 && e.s === 100 && !e.edge;
  const sameEl = (a, b) => a.x === b.x && a.y === b.y && a.s === b.s && !!a.edge === !!b.edge && cardKeys.every(key => a[key] === b[key]);
  const isSet = (s) => SETS.indexOf(s) >= 0;
  const isProf = (p) => PROFILES.indexOf(p) >= 0;
  /** A touch screen (no body.desktop — js/ui/platform-session.js keeps it live). */
  const touch = () => !!doc?.body?.classList && !Dom.isDesktop(doc);
  /** The shipped {x, y, s} of element `id` in style `pn`, camera set `sn` (a
   *  touch screen takes TOUCH_SHIPPED's for the sets that have one). */
  const shippedEl = (id, sn, pn) => normEl(touch() && TOUCH_SHIPPED[sn] ? typeof UiShape !== "undefined" && UiShape.phone() && TOUCH_SHIPPED[sn][id] : SHIPPED[pn] && SHIPPED[pn][sn] && SHIPPED[pn][sn][id]);
  const factoryEl = (id, sn, pn) => factorySet(pn, sn)[id] || shippedEl(id, sn, pn);
  const relativeSize = (size, id, sn, pn) => Number((size / factoryEl(id, sn, pn).s * 100).toPrecision(4));
  /** Explicit entries own their placement, including values equal to shipped. */
  function normSet(v, sn, pn) {
    const out = {};
    if (!v || typeof v !== "object") return out;
    for (const id of IDS) {
      if (!(id in v)) continue;
      if (!v[id] || typeof v[id] !== "object" || Array.isArray(v[id])) continue;
      out[id] = normEl(v[id], DEF, cardSizing(id));
    }
    return out;
  }
  const normProf = (v, pn) => Object.fromEntries(SETS.map((sn) => [sn, normSet(v && v[sn], sn, pn)]));
  // #11314 H4: "4" is v4. A NEWER blob (v > 4, a rollback) reads as shipped and is never overwritten; an older one is replaced.
  const isV4 = (raw) => raw?.v === 4 || raw?.v === "4", isFuture = (raw) => Number(raw?.v) > 4;
  let warned = false;
  const warnBlob = (raw) => { if (!warned && typeof Log !== "undefined") Log.warn("ui", "HUD layout: stored version " + JSON.stringify(raw?.v) + (isFuture(raw) ? " is newer than v4; kept, edits are not saved" : " is not v4; reset to shipped on the next save")); warned = true; };
  /** Decode explicit placements from the current schema. */
  function migrate(raw) {
    const r = isV4(raw) ? raw : {};
    const out = {};
    for (const pn of PROFILES) out[pn] = normProf(r[pn], pn);
    return out;
  }
  /** The STORED differences per style and camera set. */
  // ARRANGE's in-gesture layout (#5031): painted by apply(), saved once by commit() when the finger lifts.
  // A write by anyone else (a settings import) since the draft began wins over it.
  let draft = null, draftBase = null;
  function rawLayout() {
    const raw = store ? store.get(KEY, null) : null;
    if (draft && raw !== draftBase) draft = null;
    if (draft) return draft;
    if (raw != null && !isV4(raw)) warnBlob(raw);
    return !isV4(raw) ? { v: 4, standard: phoneStandard() } : raw.v === 4 ? raw : { ...raw, v: 4 };
  }
  function islandSlot() {
    const side = doc?.body?.getAttribute?.("data-hud-edit-island") ?? doc?.documentElement?.getAttribute?.("data-hud-island");
    return side === "left" || side === "right" ? side : "";
  }
  // #13124 m1: save() keeps its live draft's decode; callers edit a copy's sets, never entries.
  let memo = null;
  const copySt = (st) => Object.fromEntries(PROFILES.map((p) => [p, Object.fromEntries(SETS.map((s) => [s, { ...st[p][s] }]))]));
  function stored() {
    const raw = rawLayout(), side = islandSlot();
    if (!side && raw === draft && memo?.src === raw && memo.ps === phoneStandard()) return copySt(memo.st);
    const st = migrate(raw), bank = raw.byIsland?.[side];
    for (const pn of PROFILES) for (const sn of SETS) {
      const own = bank?.[pn]?.[sn];
      if (own && typeof own === "object" && !Array.isArray(own)) st[pn][sn] = normSet(own, sn, pn);
    }
    return reseed(st);
  }
  function reseed(st) {
    const ps = phoneStandard();
    if (!ps) return st;
    for (const sn of Object.keys(ROTATING)) {
      const set = st.standard && st.standard[sn];
      if (!set) continue;
      for (const id of Object.keys(ROTATING[sn])) {
        if (set[id] && KNOWN_SEEDS[sn].some((seed) => seed[id] && sameEl(set[id], normEl(seed[id])))) set[id] = normEl(ps[sn][id]);
      }
    }
    return st;
  }
  /** The layout a style + set paints: stored, else shipped, for every element. Pure. */
  function effective(st, sn, pn) {
    const out = {};
    for (const id of IDS) out[id] = st[pn][sn][id] ? normEl(st[pn][sn][id]) : shippedEl(id, sn, pn);
    return out;
  }
  const emptyProf = (p) => SETS.every((sn) => !Object.keys(p[sn]).length);
  function all(pn) {
    const p = isProf(pn) ? pn : shownProf(), st = stored();
    return Object.fromEntries(SETS.map((sn) => [sn, effective(st, sn, p)]));
  }
  const keptLayoutNotice = () => isFuture(store ? store.get(KEY, null) : null) ? "The HUD layout was saved by a newer version and is kept." : "";
  function persist(out) {
    const cur = store ? store.get(KEY, null) : null;
    if (isFuture(cur)) { warnBlob(cur); return false; }
    const st = migrate(out);
    const atFactory = !out.byIsland && PROFILES.every(pn => SETS.every(sn => matchesFactory(st[pn][sn], pn, sn)));
    if (store) SettingRow.saveDelta(store, KEY, out, atFactory); return true;
  }
  function save(st, live, sn, pn) {
    const raw = rawLayout(), side = islandSlot(), out = { v: 4, ...raw };
    if (side) {
      const own = normSet(st[pn][sn], sn, pn), bank = { ...raw.byIsland?.[side] }, prof = bank[pn] = { ...bank[pn], [sn]: own };
      // #11314 H5: a bank at factory over a factory Shared set inherits the same, so a reset drops it (and what it empties).
      // Only this bank: an untouched explicit {} bank is an authored layout (keepUser).
      if (matchesFactory(own, pn, sn) && matchesFactory(migrate(out)[pn][sn], pn, sn) && delete prof[sn] && !Object.keys(prof).length) delete bank[pn];
      out.byIsland = { ...raw.byIsland, [side]: bank };
      if (!Object.keys(bank).length) delete out.byIsland[side];
      if (!Object.keys(out.byIsland).length) delete out.byIsland;
    } else {
      st = { ...st, [pn]: { ...st[pn], [sn]: normSet(st[pn][sn], sn, pn) } };
      for (const profile of PROFILES) {
        if (emptyProf(st[profile])) delete out[profile];
        else out[profile] = st[profile];
      }
    }
    draft = live ? out : null;
    if (live) draftBase = store ? store.get(KEY, null) : null;
    else persist(out);
    memo = !side && live && { src: out, ps: phoneStandard(), st: reseed(copySt(st)) };
  }
  /** Save the live edits set(…, live) painted; false when there were none. */
  function commit() {
    rawLayout();  // Drop a draft superseded by a settings import.
    if (!draft) return false;
    const out = draft; draft = null;
    const ok = persist(out); if (!ok) apply(); return ok;
  }
  // Leaving or backgrounding the page mid-gesture keeps what is on screen.
  if (typeof window !== "undefined" && window.addEventListener) window.addEventListener("pagehide", () => { if (!arrangePreview) commit(); });
  const camSet = (modeId) => LAYOUT_SET(modeId);
  const has = (c) => !!doc?.body?.classList?.contains(c);
  const gameHud = () => (typeof GameHud !== "undefined" ? GameHud : null);
  /** Is the race HUD up? (#hud carries `hidden` outside a race — js/game.js.) */
  function hudLive() {
    const h = doc && doc.getElementById ? doc.getElementById("hud") : null;
    return !!(h && !h.hidden);
  }
  /** The HUD style on screen: the body.hud-prof-* classes js/ui/hud.js paints
   *  while the HUD is up (they ARE what is drawn), else the stored setting. */
  function profile() {
    const fromClass = has("hud-prof-minimal") ? "minimal" : has("hud-prof-broadcast") ? "broadcast" : "standard";
    if (hudLive()) return fromClass;
    const v = store ? store.get("hudProfile", null) : null;
    return isProf(v) ? v : fromClass;
  }
  /** The layout the screen shows now: the one being edited, else the camera's. */
  const shown = () => (preview && isSet(preview) ? preview : cam);
  const shownProf = () => (preview && isProf(previewProf) ? previewProf : profile());
  const profArg = (pn) => (isProf(pn) ? pn : shownProf());
  const setArg = (sn) => (isSet(sn) ? sn : shown());

  /** {x, y, s} for element `id` in camera set `set` of style `pn` (default: on screen). */
  function get(id, set, pn) {
    return normEl(all(pn)[setArg(set)][id]);
  }

  /** transform-origin for element `id` from its LIVE anchor: TRACK LIMITS
   *  crosses to the left column under :root[data-limits-left] (css/hud.css),
   *  and a left-anchored chip must grow away from the LEFT edge. */
  function originOf(id) {
    const row = ELEMENTS.find((e) => e[0] === id);
    if (!row) return null;
    const root = doc && doc.documentElement;
    if (id === "limits" && !stored()[shownProf()][shown()].limits && root && root.hasAttribute && root.hasAttribute("data-limits-left")) return "top left";
    return row[3];
  }

  const manuallyPlaced = (el) => !!(el && el.hasAttribute && el.hasAttribute("data-hl-user"));
  // Automatic placement is disposable output. Once a widget is edited, its
  // saved geometry owns it even outside the viewport or over another control.
  function releaseAutomatic(el) {
    if (!el || !el.style) return;
    if (el.hasAttribute("data-hl-pack")) {
      for (const p of ["translate", "margin-left", "margin-top"]) el.style.removeProperty(p);
    }
    // keepUser's race-time nudge is its own pass's output: it re-measures it, nothing else strips it.
    for (const p of el.hasAttribute("data-hl-keep") ? ["max-width", "max-height"] : ["--hud-clear-x", "--hud-clear-y", "max-width", "max-height"]) el.style.removeProperty(p);
    if (el.id === "hud-rel") el.style.removeProperty("left");
    for (const a of ["data-hl-pack", "data-col-compact", "data-col-drop", "data-lane-collapsed"]) el.removeAttribute(a);
  }

  const bottomHomes = new Map();
  // A manual instrument must leave the capped, transformed flex/grid cluster.
  // Remember its slot so Reset or a different camera restores normal layout.
  function ownBottom(el) {
    const home = bottomHomes.get(el);
    if (el.hasAttribute("data-hl-v4")) {
      if (!home && el.parentNode && el.parentNode.classList.contains("hud-bottom")) {
        const host = doc.getElementById("hud");
        if (!host) return;
        bottomHomes.set(el, { parent: el.parentNode, next: el.nextSibling });
        el.setAttribute("data-hl-bottom", ""); host.appendChild(el);
      }
    } else if (home) {
      if (home.next && home.next.parentNode === home.parent && home.parent.insertBefore) home.parent.insertBefore(el, home.next);
      else home.parent.appendChild(el);
      el.removeAttribute("data-hl-bottom"); bottomHomes.delete(el);
    }
  }

  // Every chip moved off the flex home: collapse the strip plate (#15082), same
  // occupancy-flip contract as gapsEmptySync in js/ui/hud.js (data-empty, not :has).
  function bottomStripEmptySync() {
    const strip = doc && doc.querySelector && doc.querySelector(".hud-bottom");
    if (!strip || !strip.children) return;
    const view = doc.defaultView;
    const styleOf = view && typeof view.getComputedStyle === "function"
      ? (el) => view.getComputedStyle(el) : () => ({ display: "", visibility: "" });
    for (const child of strip.children) {
      if (child.parentNode !== strip) continue;
      if (child.id === "hud-pit-actions") {
        for (const btn of child.children) {
          if (btn.tagName === "BUTTON" && !btn.hidden) { strip.removeAttribute("data-empty"); return; }
        }
        continue;
      }
      if (child.hidden) continue;
      const st = styleOf(child);
      if (st.display === "none" || st.visibility === "hidden") continue;
      strip.removeAttribute("data-empty");
      return;
    }
    if (!doc.body?.classList?.contains("hud-hidden")) strip.setAttribute("data-empty", "");   // HIDE HUD: hidden chips, not an empty strip
  }

  function apply(paintOnly) {
    if (!doc) return;
    const sn = shown(), pn = shownProf(), st = stored(), a = effective(st, sn, pn);
    prof = profile();
    // body[data-hl-set] names the camera set painted now: css/track-detail.css
    // keys the TOUCH cockpit hide of the strip on it, not on body.cockpit-cam —
    // that one means "the wheel's LCD shows gear / speed" and is off for a
    // wheel with no screen (CLASSIC, NONE), where the strip still sits at the
    // cockpit offsets over the steer column.
    const body = doc.body;
    if (body && body.setAttribute) body.setAttribute("data-hl-set", sn);
    for (const [id, , sel] of ELEMENTS) {
      const el = doc.querySelector(sel);
      if (!el || !el.style) continue;
      const e = a[id];
      if (e && (!isDefEl(e) || st[pn][sn][id])) {
        el.style.setProperty("--hl-x", String(e.x));
        el.style.setProperty("--hl-y", String(e.y));
        el.style.setProperty("--hl-s", String(e.s / 100));
        el.style.setProperty("--hl-o", originOf(id));
        el.setAttribute("data-hl", "");
      } else if (el.hasAttribute("data-hl")) {
        el.removeAttribute("data-hl");
        for (const p of ["--hl-x", "--hl-y", "--hl-s", "--hl-o"]) el.style.removeProperty(p);
      }
      if (st[pn][sn][id]) el.setAttribute("data-hl-user", "");
      else if (el.hasAttribute("data-hl-user")) el.removeAttribute("data-hl-user");
      const entry = st[pn][sn][id];
      if (entry?.edge) el.setAttribute("data-hl-edge", "");
      else el.removeAttribute("data-hl-edge");
      if (cardSizing(id)) {
        if (entry?.width != null) el.setAttribute("data-hl-width", "");
        else el.removeAttribute("data-hl-width");
        if (entry?.minHeight != null) el.setAttribute("data-hl-height", "");
        else el.removeAttribute("data-hl-height");
        for (const [key, property, unit] of [["width", "--hl-width", "vw"], ["minHeight", "--hl-height", "vh"], ["textSize", "--hl-type", ""]]) {
          if (entry?.[key] != null) {
            el.style.setProperty(property, unit ? "calc(" + entry[key] + unit + " / var(--hud-z, 1))" : String(entry[key] / 100));
          } else el.style.removeProperty(property);
        }
      }
      if (entry) el.setAttribute("data-hl-v4", "");
      else el.removeAttribute("data-hl-v4");
      // Bryce 2026-11-20: the factory PHONE_STANDARD seed keeps the screen-fit caps (fitHud, js/ui/hud.js);
      // a piece the player moved or sized owns its geometry.
      if (isSeedEl(id, entry, sn, pn)) el.setAttribute("data-hl-seed", "");
      else el.removeAttribute("data-hl-seed");
      if (manuallyPlaced(el)) releaseAutomatic(el);
      ownBottom(el);
      if (selected === id && preview) el.setAttribute("data-hl-sel", "");
      else if (el.hasAttribute("data-hl-sel")) el.removeAttribute("data-hl-sel");
    }
    bottomStripEmptySync();
    // A MOVED radio card leaves auto-placement (js/ui/hud.js radioTopSlot): it stays where it was put.
    if (body && body.toggleAttribute) {
      const radio = st[pn][sn].announce;
      body.toggleAttribute("data-radio-placed", !!radio);
    }
    // A drag/pinch frame (set(…, live, paintOnly)) writes the --hl-* vars and reads no layout (#7239):
    // fit()'s clamp and phone pack measure every piece, so the gesture's caller runs it once at its end.
    if (!paintOnly) fit();
    // A move changes what fitHud measured: let it re-lay the bands out now
    // (js/ui/hud.js; optional — absent at eval and in node harnesses).
    gameHud()?.invalidateFit?.();
    // REL ships ON in BROADCAST only (js/ui/hud-elements.js). Re-apply the hide
    // list when the painted style changes so data-hud-hide~=rel tracks it.
    // Defer until after this IIFE returns: a sync call during init reads
    // HudLayout while the const is still in TDZ and aborts the script.
    if (_pub && typeof HudElements !== "undefined" && HudElements && typeof HudElements.apply === "function") {
      const run = () => { if (body && body.hasAttribute("data-hud-arrange")) return; try { HudElements.apply(); } catch (_) { /* detached / tests */ } };
      if (typeof queueMicrotask === "function") queueMicrotask(run);
      else setTimeout(run, 0);
    }
  }

  /* Keep automatic shipped offsets on screen. Explicit user entries bypass
     every placement correction, including viewport and safe-area bounds. */
  const nodes = HudLayoutPack.nodeTable(doc);   // the fixed HUD nodes the clearance passes look up
  const EDGE = 4;
  // Intersect the visible viewport with hardware insets. Browser zoom and
  // keyboards can expose only part of the layout viewport; never save this fit.
  // CSS spends --hl-x as 1vw and --hl-y as 1svh of the layout viewport. inner* is the
  // visual viewport on iOS and must not convert a pixel clamp into that share (#7403).
  function vp() {
    const r = (doc && doc.documentElement) || {};
    return [r.clientWidth || window.innerWidth, r.clientHeight || window.innerHeight];
  }
  function screenBounds(W = vp()[0], H = vp()[1], gap = EDGE, edgeRect) {
    const sa = doc && doc.documentElement ? Dom.safeInsets(doc.documentElement) : { l: 0, r: 0, t: 0, b: 0 };
    const inset = (side) => Math.max(0, sa[side]);
    const vv = typeof window !== "undefined" && window.visualViewport;
    const x = vv && vv.width > 0 ? vv.offsetLeft || 0 : 0, y = vv && vv.height > 0 ? vv.offsetTop || 0 : 0;
    const viewRight = Math.min(W, x + (vv && vv.width > 0 ? vv.width : W));
    const bounds = { left: Math.max(x, inset("l")) + gap, top: Math.max(y, inset("t")) + gap,
      right: Math.min(W - inset("r"), viewRight) - gap,
      bottom: Math.min(H - inset("b"), y + (vv && vv.height > 0 ? vv.height : H)) - gap };
    if (edgeRect) {
      // An opt-in widget may use the side gutters, with a 44px strip (or its
      // whole width if smaller) inside the safe area. Top and bottom stay safe.
      const width = edgeRect.right - edgeRect.left;
      const overlap = Math.min(width, 44, Math.max(0, bounds.right - bounds.left));
      bounds.left = Math.max(x + gap, bounds.left + overlap - width);
      bounds.right = Math.min(viewRight - gap, bounds.right - overlap + width);
    }
    return bounds;
  }
  function clampAxis(lo, hi, min, max) {
    if (hi - lo > max - min) return min - lo;     // bigger than the available screen: pin its start
    if (lo < min) return min - lo;
    if (hi > max) return max - hi;
    return 0;
  }
  // Pieces that share one NON-ZERO offset move as ONE BLOCK: clamping each on
  // its own pulled AERO (the right-hand chip) back onto OVERTAKE beside it — the
  // shipped cockpit layout moves both +30vw, and at 1280 wide only AERO overran
  // the edge, so it landed on top of OT (measured: visor x 1176 vs 1177). The
  // block is clamped by the UNION of its members' rects and every member gets
  // the same correction, so neighbours keep their spacing. A piece whose only
  // change is SIZE (offset 0,0) is clamped ON ITS OWN: those sit in different
  // corners, and one union of them spans the screen, so the "bigger than the
  // screen" branch pinned it (BIG + TOWER SIZE 200 at 844 wide left the tower
  // ~170 px off the left edge).
  function fit() {
    if (!doc || typeof window === "undefined" || !vp()[0]) return;
    // The fold is never collapsed when SETTINGS closes (or a race resumes), so
    // its preview outlived the page and pinned the edited layout over every
    // camera for the session. A fold no longer on screen hands back the camera's.
    if (preview && !arrangePreview && !(foldEl && foldEl.open && foldEl.getClientRects && foldEl.getClientRects().length)) {
      if (foldEl) foldEl.open = false;
      preview = null; previewProf = null; selected = null; apply();
    }
    resetClearance();
    clearPackMarks();
    const box = vp(), W = box[0], H = box[1];
    paintBrow(W, H);
    const bounds = screenBounds(W, H);
    const a = all()[shown()];
    const groups = new Map();   // "x,y" offset (or "solo:id" at 0,0) -> [{ el, e, r }]
    const measured = [];
    for (const [id, , sel] of ELEMENTS) {
      const e = a[id];
      if (!e || isDefEl(e)) continue;
      const el = nodes.get(sel);
      if (!el || !el.getBoundingClientRect || !el.hasAttribute("data-hl")) continue;
      if (manuallyPlaced(el)) continue;
      el.style.setProperty("--hl-x", String(e.x)); el.style.setProperty("--hl-y", String(e.y)); el.style.setProperty("--hl-o", originOf(id));
      measured.push({ id, el, e });
    }
    for (const m of measured) {
      const r = m.el.getBoundingClientRect();
      if (!r.width || !r.height) continue;                // hidden right now: nothing to keep on screen
      const k = m.e.x || m.e.y ? m.e.x + "," + m.e.y : "solo:" + m.id;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push({ el: m.el, e: m.e, r });
    }
    for (const g of groups.values()) {
      let l = Infinity, t = Infinity, rr = -Infinity, bb = -Infinity;
      for (const m of g) { l = Math.min(l, m.r.left); t = Math.min(t, m.r.top); rr = Math.max(rr, m.r.right); bb = Math.max(bb, m.r.bottom); }
      const dx = clampAxis(l, rr, bounds.left, bounds.right), dy = clampAxis(t, bb, bounds.top, bounds.bottom);
      g.dx = dx; g.dy = dy;
      for (const m of g) {
        if (dx) m.el.style.setProperty("--hl-x", String(+(m.e.x + dx / W * 100).toFixed(2)));
        if (dy) m.el.style.setProperty("--hl-y", String(+(m.e.y + dy / H * 100).toFixed(2)));
      }
    }
    // A CLAMPED BLOCK MUST NOT LAND ON A NEIGHBOUR. Desktop cockpit at HUD 150%: the strip's TYRES (-30vw) runs
    // off the left edge and the clamp brings it back onto BRAKE BIAS (-18vw, its own block; hud-mock 1440x900).
    // Push the untouched neighbour the clamp's way, clear of it; at 100% nothing is hit, so nothing moves.
    const at = (m, g) => ({ L: m.r.left + g.dx, R: m.r.right + g.dx, T: m.r.top + g.dy, B: m.r.bottom + g.dy });
    for (const g of groups.values()) {
      if (!g.dx) continue;
      for (const h of groups.values()) {
        if (h === g || h.dx || h.dy) continue;
        let push = 0;
        for (const p of g) for (const q of h) {
          const A = at(p, g), B = at(q, h);
          if (A.L < B.R && B.L < A.R && A.T < B.B && B.T < A.B) push = g.dx > 0 ? Math.max(push, A.R + EDGE - B.L) : Math.min(push, A.L - EDGE - B.R);
        }
        if (!push) continue;
        // A pushed group is clamped like any block (#11674 L2).
        let l = Infinity, rr = -Infinity;
        for (const q of h) { l = Math.min(l, q.r.left + push); rr = Math.max(rr, q.r.right + push); }
        h.dx = push + clampAxis(l, rr, bounds.left, bounds.right);
        if (!h.dx) continue;
        for (const q of h) q.el.style.setProperty("--hl-x", String(+(q.e.x + h.dx / W * 100).toFixed(2)));
      }
    }
    // READOUT-ON-CONTROL: a MOVE & SIZE offset chosen on a wide desktop can
    // land RELATIVE / INPUTS / SECTORS on a phone's touch discs. After the
    // edge clamp, nudge those three left/up off any visible .touchbtn (and
    // INPUTS off SPEED & GEAR) so a placed chip cannot cover a tap target.
    clearControls(W, H, a);
    keepUser(W, H);
    // Pack primary instruments, then secondary readouts. Neither correction is saved.
    packPhone(W, H, true);   // reset above
    schedulePackFollowUp(); // strat/rel/tyres paint after fitHud, so the first pack misses them (desktop: its clearReadouts)
  }

  function visitPackReadouts(visit) {
    for (const id of ["hud-strat", "hud-rel", "hud-tyre", "hud-inputs", "hud-limits", "hud-flag"]) {
      const el = doc.getElementById(id);
      if (el) visit(el);
    }
  }

  const { PACK_AIR, packPhoneRects, packPhone, clearPackMarks, schedulePackFollowUp, watchPackUnhide, clearMemo } = HudLayoutPack.create({
    doc, nodes, store, vp, screenBounds, ELEMENTS, manuallyPlaced, resetClearance, clearReadouts, clampAxis, visitPackReadouts, clearObst: () => CLEAR_OBST, shownKey: () => shown() + "/" + shownProf(),
  });

  const CLEAR_CTRL = Object.freeze(Object.fromEntries(byFlag("clearCtrl").map((w) => [w.id, 1])));
  /** The painted rects of the visible nodes matching `sel` (desktop ignores the touch discs). */
  function visibleRects(sel, extra) {
    const out = [], fixed = nodes.list(sel), n = extra ? [...fixed, extra] : fixed;
    for (let i = 0; i < n.length; i++) {
      const c = n[i];
      if (!c || c.hidden || (c.classList && c.classList.contains("touchbtn") && Dom.isDesktop(doc))) continue;
      const cs = typeof getComputedStyle === "function" ? getComputedStyle(c) : null;
      if (cs && (cs.display === "none" || cs.visibility === "hidden")) continue;
      const b = c.getBoundingClientRect();
      if (b.width && b.height) out.push(b);
    }
    return out;
  }
  const hits = HudLayoutPack.rectsHit;
  // Rounds of read all, then write all (#11674 L4): each re-measures what it moved, so a HUD scale is never predicted.
  function clearControls(W, H, lay) {   // lay: fit()'s read (#13124 m2)
    if (!doc || !doc.querySelectorAll) return;
    const btns = visibleRects(".touchbtn, #hud-gearbox, #hud-speed");
    if (!btns.length) return;
    const a = lay || all()[shown()];
    let live = [];
    for (const [id, , sel] of ELEMENTS) {
      if (!CLEAR_CTRL[id]) continue;
      const e = a[id];
      if (!e || isDefEl(e)) continue;
      const el = nodes.get(sel);
      if (!el || !el.hasAttribute("data-hl")) continue;
      if (manuallyPlaced(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width && r.height) live.push({ el, e, r });
    }
    for (let n = 0; n < 4 && live.length; n++) {
      if (n) for (const t of live) t.r = t.el.getBoundingClientRect();
      const moved = [];
      for (const t of live) {
        const { el, e, r } = t;
        const hit = btns.find((b) => hits(r, b));
        if (!hit) continue;
        // Seed from what is painted (the edge clamp, an earlier round), so the nudge adds to it.
        const v = (k) => el.style.getPropertyValue ? parseFloat(el.style.getPropertyValue(k)) : NaN, px = v("--hl-x"), py = v("--hl-y");
        let dx = isFinite(px) ? (px - e.x) * W / 100 : 0, dy = isFinite(py) ? (py - e.y) * H / 100 : 0;
        // Slide left (off the right dock) or up (off the pedal row), whichever escape is smaller.
        const left = r.right - hit.left, up = r.bottom - hit.top;
        if (left <= up) dx -= left + 4; else dy -= up + 4;
        t.x = String(+(e.x + dx / W * 100).toFixed(2)); t.y = String(+(e.y + dy / H * 100).toFixed(2));
        moved.push(t);
      }
      for (const t of moved) { t.el.style.setProperty("--hl-x", t.x); t.el.style.setProperty("--hl-y", t.y); }
      live = moved;
    }
  }

  /** #5678: temporarily shift off controls. Try `avoid` only when displaced, falling back to controls alone if still blocked. */
  function keepClear(r, bounds, obs, air = EDGE, avoid) {
    let all = obs;
    const at = (dx, dy) => ({ left: r.left + dx, right: r.right + dx, top: r.top + dy, bottom: r.bottom + dy });
    const hit = (b) => all.find((o) => hits(b, o));
    const inside = (b) => !clampAxis(b.left, b.right, bounds.left, bounds.right) && !clampAxis(b.top, b.bottom, bounds.top, bounds.bottom);
    let dx = clampAxis(r.left, r.right, bounds.left, bounds.right), dy = clampAxis(r.top, r.bottom, bounds.top, bounds.bottom);
    for (let n = 0; n < 4; n++) {
      const b = at(dx, dy), o = hit(b);
      if (!o) break;
      if (!n && avoid) all = obs.concat(avoid);
      const go = [[o.left - air - b.right, 0], [o.right + air - b.left, 0], [0, o.top - air - b.bottom], [0, o.bottom + air - b.top]]
        .map(([x, y]) => [dx + x, dy + y]).filter(([x, y]) => inside(at(x, y)));
      if (!go.length) break;
      go.sort((p, q) => (!!hit(at(p[0], p[1])) - !!hit(at(q[0], q[1]))) || (Math.abs(p[0]) + Math.abs(p[1]) - Math.abs(q[0]) - Math.abs(q[1])));
      [dx, dy] = go[0];
    }
    if (avoid && hit(at(dx, dy))) return keepClear(r, bounds, obs, air);
    return { dx: +dx.toFixed(1), dy: +dy.toFixed(1) };
  }
  // The widest content a piece paints in a race, written for one synchronous measure and put back
  // (the text node's .data, so js/ui/hud.js hText keeps its node). SECTORS reads "--" until S1.
  /** The painted rect of piece `id` with its widest race content (the editor's OVERLAP check uses it too). */
  function maxRect(id, el) {
    const r = el.getBoundingClientRect();
    if (id !== "sectors" || !el.querySelectorAll || !(r.width && r.height)) return r;
    const sample = "▲1:01.980";
    const put = [];
    for (const n of el.querySelectorAll(".sec-val")) {
      const t = n.firstChild;
      if (t && t.nodeType === 3) { put.push([t, t.data]); t.data = sample; } else { put.push([n, null, n.textContent]); n.textContent = sample; }
    }
    const w = el.getBoundingClientRect();
    for (const [n, d, txt] of put) { if (d != null) n.data = d; else n.textContent = txt; }
    return { left: Math.min(r.left, w.left), top: Math.min(r.top, w.top), right: Math.max(r.right, w.right), bottom: Math.max(r.bottom, w.bottom) };
  }
  const KEEP_CTRL = ".touchbtn, .steerbtn, .shiftbtn, #btn-cam, #hud-pit, #hud-pit-actions > button";   // + #pausebtn by id
  const MAP_AVOID = ".hud-top, .hud-gaps, #hud-mirror, #hud-sectors, #hud-tyre";   // + the road (the view's middle third)
  /** #15752: a temporary place and size (100-50%) where the displaced map clears controls and `avoid`, or null:
   *  the spot keepClear chose (`k`), smaller if need be; else the largest size with a clear spot, the nearest one. */
  function shrinkClear(el, r, k, bounds, obs, avoid) {
    const at = String(el.style.getPropertyValue?.("--hl-o") || "top left"), all = obs.concat(avoid);
    for (const stay of [true, false]) for (let n = 20; n >= 10; n--) {
      const s = n / 20, w = (r.right - r.left) * s, h = (r.bottom - r.top) * s;
      const left = at.includes("left") ? r.left : r.right - w, top = at.includes("top") ? r.top : r.bottom - h;
      const xs = stay ? [k.dx] : [clampAxis(left, left + w, bounds.left, bounds.right), ...all.flatMap((o) => [o.left - EDGE - left - w, o.right + EDGE - left])];
      const ys = stay ? [k.dy] : [clampAxis(top, top + h, bounds.top, bounds.bottom), ...all.flatMap((o) => [o.top - EDGE - top - h, o.bottom + EDGE - top])];
      const inside = (b) => !clampAxis(b.left, b.right, bounds.left - .1, bounds.right + .1) && !clampAxis(b.top, b.bottom, bounds.top - .1, bounds.bottom + .1);
      const spots = xs.flatMap((dx) => ys.map((dy) => ({ dx: +dx.toFixed(1), dy: +dy.toFixed(1), s, left: left + dx, right: left + w + dx, top: top + dy, bottom: top + h + dy })))
        .filter((b) => inside(b) && !all.some((o) => hits(b, o)));
      if (spots.length) return spots.reduce((p, q) => (Math.abs(q.dx) + Math.abs(q.dy) < Math.abs(p.dx) + Math.abs(p.dy) ? q : p));
    }
    return null;
  }
  const CLEAR_OBST = KEEP_CTRL + ", #pausebtn, #hud-gearbox, #hud-tyre, #hud-energy, #hud-ot, #hud-aero, #hud-bb, .hud-top, #minimap, .hud-gaps, #hud-sectors, #hud-flag, #hud-mirror, #game-metrics";
  /** The painted rects keepUser keeps a saved piece off (ARRANGE's Bring Into View uses the same list). */
  const ctrlRects = () => visibleRects(KEEP_CTRL, doc.getElementById && doc.getElementById("pausebtn"));
  function keepUser(W = vp()[0], H = vp()[1], only) {
    if (!doc || !doc.querySelectorAll) return;
    const editing = !!(doc.body && doc.body.hasAttribute && doc.body.hasAttribute("data-hud-arrange"));
    const island = doc.documentElement?.getAttribute?.("data-hud-island");
    const islandLayout = (island === "left" || island === "right") && rawLayout().byIsland?.[island]?.[shownProf()]?.[shown()];
    // Clear all, then measure and write in rounds (#11465 H3): a write between two rect reads forces a layout.
    // Measure gaps after the tower, map after both, and radio after all three.
    const pieces = [];
    for (const [id, , sel] of ELEMENTS) {
      const el = nodes.get(sel);
      if (!el || !el.style || (only && el !== only)) continue;
      if (el.hasAttribute("data-hl-keep")) { el.style.removeProperty("--hud-clear-x"); el.style.removeProperty("--hud-clear-y"); el.style.removeProperty("--hud-clear-s"); el.removeAttribute("data-hl-keep"); }
      pieces.push([id, el]);
    }
    let obs = null, moves;
    function measure(id, el) {
      const edge = el.hasAttribute("data-hl-edge"), movedRadio = id === "announce" && !edge;
      if (movedRadio && !bodyAttr("data-radio-placed")) return;   // ordinary radio placement belongs to HudRadioLane
      if (editing || !fixedReadout(el) || el.hidden) return;
      let r = maxRect(id, el);
      // The portrait overlay is fitted after this base correction: measure the saved spot so a repeat cannot follow its own translation.
      if (el.hasAttribute("data-hl-portrait-fit") && portraitPhone() && shown() === "helmet") {
        const x = parseFloat(el.style.getPropertyValue("--hud-portrait-x"));
        const y = parseFloat(el.style.getPropertyValue("--hud-portrait-y"));
        r = { left: r.left - x, right: r.right - x, top: r.top - y, bottom: r.bottom - y };
      }
      const area = (r.right - r.left) * (r.bottom - r.top);
      if (!(area > 0)) return;
      // PARKED is a choice: a piece saved mostly off the screen stays there (unrestricted placement, hud-layout.spec).
      if ((Math.max(0, Math.min(r.right, W) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, H) - Math.max(r.top, 0))) * 2 < area) return;
      if (!obs) obs = ctrlRects();
      const bounds = screenBounds(W, H, 0, edge && island !== "safe" ? r : null);
      const push = island && island !== "safe" ? DockLayout.islandWidget(id, r, bounds, island, W, doc, edge, islandLayout) : 0;
      const target = push ? { ...r, left: r.left + push, right: r.right + push, top: r.top, bottom: r.bottom } : r;
      // With touch shifts visible, a displaced map can cover POS, the mirror or the road. Prefer a clear spot, smaller if need be.
      const avoid = id === "map" && W > H && touch() && visibleRects(".shiftbtn").length && visibleRects(".hud-top, .hud-gaps");
      let k = movedRadio ? typeof HudRadioLane !== "undefined" && HudRadioLane.keepMoved(el, target, bounds, obs, keepClear) : keepClear(target, bounds, obs, EDGE, avoid);
      const home = avoid && keepClear(target, bounds, []);   // a move off the screen edge alone is no displacement
      if (avoid && (k.dx !== home.dx || k.dy !== home.dy)) k = shrinkClear(el, target, k, bounds, obs,
        visibleRects(MAP_AVOID).concat({ left: W / 3, right: W * 2 / 3, top: 0, bottom: H })) || k;
      if (!k) return;
      const dx = push + k.dx;
      if (dx || k.dy || k.s < 1) moves.push([el, dx, k.dy, k.s]);
    }
    const late = ["gaps", "map", "announce"];
    for (let n = -1; n < late.length; n++) {
      moves = []; for (const [id, el] of pieces) if (late.indexOf(id) === n) measure(id, el);
      for (const [el, dx, dy, s] of moves) { if (s < 1) el.style.setProperty("--hud-clear-s", String(s)); el.style.setProperty("--hud-clear-x", dx + "px"); el.style.setProperty("--hud-clear-y", dy + "px"); el.setAttribute("data-hl-keep", ""); }
    }
  }

  // Temporary screen-pixel corrections never enter the saved MOVE & SIZE layout.
  // Controls and primary instruments reserve their space before optional panels.
  const CLEAR_READOUTS = byFlag("clearReadout").sort((a, b) => a.clearReadout - b.clearReadout).map((w) => w.id);
  // A factory phone readout can yield when the screen or the flag/radio content
  // changes. Saved edits and the Arrange preview keep their exact positions.
  const seedWidgets = new Set(byFlag("seed").map((w) => w.selector.slice(1)));
  const seedReadout = (el) => !!(el && seedWidgets.has(el.id) && el.hasAttribute("data-hl-seed") && !bodyAttr("data-hud-arrange"));
  const fixedReadout = (el) => manuallyPlaced(el) && !seedReadout(el);
  function resetClearance() {
    if (!doc || !doc.querySelector) return;
    clearMemo.drop();
    for (const [id, , sel] of ELEMENTS) {
      const el = nodes.get(sel);
      if (fixedReadout(el)) { releaseAutomatic(el); continue; }
      if (CLEAR_READOUTS.indexOf(id) < 0) continue;
      if (el && el.style) {
        el.style.removeProperty("--hud-clear-x"); el.style.removeProperty("--hud-clear-y");
        el.removeAttribute("data-col-compact"); el.removeAttribute("data-col-drop");
      }
    }
  }
  let paintedBrow = "0.0";   // --visor-top as last written; css/hud.css reads an unset one as 0
  /** The y (screen px) where the HELMET visor's opening is clear of its frame and soft rim; 0 with no visor. */
  function visorTop(W, H) {
    if (shown() !== "helmet" || typeof VisorPort === "undefined" || typeof CockpitOpts === "undefined" || CockpitOpts.visor() === "off") return 0;
    return VisorPort.portBox(W, H, CockpitOpts.visorShape()).y0 + Math.max(EDGE, W * .008);
  }
  function paintBrow(W, H) {
    const brow = visorTop(W, H).toFixed(1);
    if (brow !== paintedBrow) doc.documentElement.style.setProperty("--visor-top", (paintedBrow = brow) + "px");
  }
  function refitBrow() {   // the visor, its opening or the window changed under the same camera
    const [W, H] = doc && typeof window !== "undefined" ? vp() : [0, 0];
    if (W && H && visorTop(W, H).toFixed(1) !== paintedBrow) apply();
  }
  // Portrait can paint a landscape v4 map, gaps or mirror over the timing row; the mirror also belongs inside the visor.
  // Measure after normal placement, including safe-area and control corrections.
  function fitPortraitTiming(W, H, map, box) {
    const gaps = nodes.get(".hud-gaps"), mirror = nodes.get("#hud-mirror"), pieces = [mirror, map, gaps];
    for (const el of pieces) {
      if (!el?.hasAttribute("data-hl-portrait-fit")) continue;
      el.removeAttribute("data-hl-portrait-fit");
      el.style.removeProperty("--hud-portrait-x");
      el.style.removeProperty("--hud-portrait-y");
    }
    if (!pieces.some((el) => el?.hasAttribute("data-hl-v4"))
      || shown() !== "helmet" || Dom.isDesktop(doc) || bodyAttr("data-hud-arrange") || !portraitPhone()) return;
    const tower = box(nodes.get(".hud-top"));
    if (!tower) return;
    const lane = screenBounds(W, H), controls = ctrlRects(), priority = [tower], brow = visorTop(W, H);
    for (const el of pieces) {
      const r = box(el), low = el === mirror ? brow : 0;
      if (!r || (el === mirror && !el.hasAttribute("data-hl-v4"))) continue;
      const hit = r.top < low || priority.some(b => hits(r, b));
      if (hit) {
        // Keep the map near the timing row and away from the driving controls.
        // Gaps may use the space alongside the map, or below it.
        const bounds = { ...lane, top: Math.max(lane.top, tower.bottom + EDGE, low) };
        const obstacles = [...priority, ...controls];
        const { dx, dy } = keepClear(r, bounds, obstacles);
        const next = { left: r.left + dx, right: r.right + dx, top: r.top + dy, bottom: r.bottom + dy };
        if (!obstacles.some(b => hits(next, b))) {
          el.style.setProperty("--hud-portrait-x", dx + "px");
          el.style.setProperty("--hud-portrait-y", dy + "px");
          el.setAttribute("data-hl-portrait-fit", "");
        }
      }
      priority.push(box(el) || r);
    }
  }

  let _blkBounds = new Float64Array(128);
  function clearReadouts(W = vp()[0], H = vp()[1], fresh = false) {
    if (!doc.querySelectorAll || (!fresh && clearMemo.same(W, H))) return;   // #13822: nothing moved since the last pass
    if (!fresh) resetClearance();
    const rows = ELEMENTS.filter((e) => CLEAR_READOUTS.indexOf(e[0]) >= 0);
    const box = (el) => {
      if (!el || el.hidden || !el.getBoundingClientRect) return null;
      const cs = typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
      if (cs && (cs.display === "none" || cs.visibility === "hidden")) return null;
      const r = el.getBoundingClientRect();
      return r.width && r.height ? r : null;
    };
    const bounds = screenBounds(W, H);
    const inside = (r) => r.left >= bounds.left && r.top >= bounds.top && r.right <= bounds.right && r.bottom <= bounds.bottom;
    const mapEl = nodes.get("#minimap");
    fitPortraitTiming(W, H, mapEl, box);
    const mapBox = mapEl && !Dom.isDesktop(doc) && has("hud-prof-broadcast") && W > H
      && !mapEl.hasAttribute("data-hl-user") ? box(mapEl) : null;
    const autoMap = mapBox && nodes.list(".touchbtn, .steerbtn, .shiftbtn").some((el) => {
      const r = box(el);
      return r && hits(mapBox, r);
    });
    const blocks = [];
    for (const el of nodes.list(CLEAR_OBST)) {
      if (autoMap && el === mapEl) continue;
      if ((el.id === "hud-tyre" || el.id === "hud-gearbox") && seedReadout(el)) continue;
      const r = box(el); if (r) blocks.push(r);
    }
    // A player-placed radio is an obstacle, never another automatic candidate.
    const placedRadio = bodyAttr("data-radio-placed") && !seedReadout(nodes.get("#announce"));
    if (placedRadio) { const r = box(nodes.get("#announce")); if (r) blocks.push(r); }
    // Edited secondary readouts are fixed obstacles too, not placement candidates.
    for (const [, , sel] of rows) {
      const el = nodes.get(sel);
      if (fixedReadout(el)) { const r = box(el); if (r) blocks.push(r); }
    }
    // Scalar form of the rect-vs-block overlap test: findSlot tries ~1000 candidates, so no object or closure per try.
    // Obstacle bounds (already inflated by EDGE) live in a reused Float64Array, synced lazily as `blocks` grows:
    // reading DOMRect doubles in a ~1000-try loop boxed a heap number per read.
    let synced = 0;
    const blocked = (l, t, rt, bt) => {
      while (synced < blocks.length) {
        if ((synced + 1) * 4 > _blkBounds.length) { const g = new Float64Array(_blkBounds.length * 2); g.set(_blkBounds); _blkBounds = g; }
        const b = blocks[synced], o = synced * 4;
        _blkBounds[o] = b.left - EDGE; _blkBounds[o + 1] = b.right + EDGE; _blkBounds[o + 2] = b.top - EDGE; _blkBounds[o + 3] = b.bottom + EDGE;
        synced++;
      }
      for (let o = 0, e = synced * 4; o < e; o += 4) {
        if (l < _blkBounds[o + 1] && rt > _blkBounds[o] && t < _blkBounds[o + 3] && bt > _blkBounds[o + 2]) return true;
      }
      return false;
    };
    const findSlot = (r) => {
      if (inside(r) && !blocked(r.left, r.top, r.right, r.bottom)) return r;
      let bx = 0, by = 0, cost = Infinity;
      const xs = [r.left, bounds.left, bounds.right - r.width], ys = [r.top, bounds.top, bounds.bottom - r.height];
      for (const b of blocks) { xs.push(b.left - EDGE - r.width, b.right + EDGE); ys.push(b.top - EDGE - r.height, b.bottom + EDGE); }
      for (const x of xs) for (const y of ys) {
        if (x < bounds.left || y < bounds.top || x + r.width > bounds.right || y + r.height > bounds.bottom) continue;
        if (blocked(x, y, x + r.width, y + r.height)) continue;
        const d = (x - r.left) ** 2 + (y - r.top) ** 2;
        if (d < cost) { bx = x; by = y; cost = d; }
      }
      return cost === Infinity ? null : { left: bx, top: by, right: bx + r.width, bottom: by + r.height, width: r.width, height: r.height };
    };
    // ONE READ-BACK FOR ALL DISPLACED PIECES (#15620 H5). A dry walk predicts each painted box, then every correction is
    // written and read back in one layout; unless the real boxes give the same ones again, the piece-by-piece walk decides.
    const correct = (el, css) => ["x", "y"].forEach((k, i) => css ? el.style.setProperty("--hud-clear-" + k, css[i]) : el.style.removeProperty("--hud-clear-" + k));
    let dry = null; const base = blocks.length, seen = (el) => (dry && dry.at.get(el)) || box(el);
    const relativeSlot = (r) => {
      const map = seen(HudRelative.phoneStackMap?.());
      if (!map || map.left < 0) return null;
      const at = (left, top, inset = 0) => {
        const right = left + r.width, bottom = top + r.height;
        return top >= bounds.top && right <= bounds.right && bottom <= bounds.bottom
          && !blocked(left + inset, top + inset, right - inset, bottom - inset)
          ? { left, top, right, bottom } : null;
      };
      // Reuse the cutout clearance of the painted map's left edge.
      const flag = seen(nodes.get("#hud-flag")), radio = seen(nodes.get("#announce"));
      const top = [flag, radio].reduce((y, card) => card && card.left < map.right && card.right > map.left
        ? Math.max(y, card.bottom) : y, map.bottom);
      const under = r.width <= map.width && (at(map.left, top + EDGE) || at(map.left, top + EDGE / 2, EDGE / 2));
      if (under) return under;
      const gaps = seen(nodes.get(".hud-gaps")), tower = seen(nodes.get(".hud-top"));
      const left = Math.max(map.right + EDGE, gaps?.left || 0), beside = Math.max(map.top, gaps?.bottom || 0);
      return at(left, beside + EDGE) || at(left, Math.max(beside, tower?.bottom || 0) + EDGE);
    };
    const run = (plan) => { dry = plan; blocks.length = base; synced = Math.min(synced, base);
    for (const id of CLEAR_READOUTS) {
      const row = rows.find((e) => e[0] === id), el = nodes.get(row[2]);
      if (fixedReadout(el)) continue;
      if ((id === "tyre" || id === "gearbox") && !seedReadout(el)) continue;
      // A stale lane collapse has no rectangle to place after rotation or a
      // camera switch. Reopen it locally; the lane producer owns the next reset.
      if (id === "announce" && el && el.hasAttribute("data-lane-collapsed")) {
        if (dry) return false;
        el.style.setProperty("--announce-lane-w", Math.max(0, bounds.right - bounds.left) + "px");
        el.removeAttribute("data-lane-collapsed");
      }
      let r = dry && dry.home.get(el) || box(el); if (r) dry?.home.set(el, r); else continue;
      // Only the shipped broadcast map yields to controls; custom maps remain
      // fixed obstacles, retaining their saved offset and dimensions.
      if (id === "map" && !autoMap) continue;
      if (id === "announce" && placedRadio) { blocks.push(r); continue; }
      // SPEED moves only on the visor (HELMET), where its shipped offset can meet the
      // enlarged gearbox (desktop) or, on touch, OT / AERO once TEXT LARGER or a big
      // BUTTON SIZE widens the row (UI-HUNT-2-HUD). Everywhere else it has priority.
      if (id === "speed" && shown() !== "helmet") { blocks.push(r); continue; }
      let best = (id === "rel" && typeof HudRelative !== "undefined" ? relativeSlot(r) : null) || findSlot(r);
      if (!best && dry) return false;
      // A narrow dock lane can wrap a long call beyond the available height.
      // Let placement try the card's normal width before accepting a collision.
      if (!best && id === "announce") {
        el.style.setProperty("--announce-lane-w", Math.max(0, bounds.right - bounds.left) + "px");
        r = box(el);
        best = r && findSlot(r);
        if (!best && r) {
          // Wrapping can fit a call between enlarged controls when its normal
          // width cannot. Derive a few real gaps, not repeated global shrink steps.
          const intervals = blocks.filter(b => b.top - EDGE < r.bottom && b.bottom + EDGE > r.top)
            .map(b => [Math.max(bounds.left, b.left - EDGE), Math.min(bounds.right, b.right + EDGE)])
            .filter(([left, right]) => right > left).sort((a, b) => a[0] - b[0]);
          const widths = []; let cursor = bounds.left;
          for (const [left, right] of intervals) { if (left - cursor >= 96) widths.push(left - cursor); cursor = Math.max(cursor, right); }
          if (bounds.right - cursor >= 96) widths.push(bounds.right - cursor);
          for (const width of [...new Set(widths)].sort((a, b) => b - a)) {
            el.style.setProperty("--announce-lane-w", width + "px");
            const wrapped = box(el), slot = wrapped && findSlot(wrapped);
            if (slot) { r = wrapped; best = slot; break; }
          }
        }
        if (!best) { el.setAttribute("data-lane-collapsed", ""); continue; }
      }
      if (!best && id === "inputs") { el.setAttribute("data-col-drop", ""); continue; }
      if (!best && id === "damage") {
        el.setAttribute("data-col-compact", "");
        r = box(el);
        best = r && findSlot(r);
      }
      if (!best && (id === "rel" || id === "strat")) {
        el.setAttribute("data-col-compact", "");
        if (id === "rel" && el.querySelectorAll) {
          const children = el.querySelectorAll(":scope > div");
          for (const child of children) child.removeAttribute("data-col-row");
          const first = Array.from(children).find((child) => !child.hidden && !child.hasAttribute("data-self")) || Array.from(children).find((child) => !child.hidden);
          if (first) first.setAttribute("data-col-row", "");
        }
        r = box(el);
        best = r && findSlot(r);
        if (!best) { el.setAttribute("data-col-drop", ""); continue; }
      }
      if (best && best === r) {
        // No correction was needed: retain this measured obstacle without
        // writing zero offsets and forcing another painted-box read.
        blocks.push(r);
      } else if (best) {
        const x = (best.left - r.left).toFixed(2), y = (best.top - r.top).toFixed(2), css = [x + "px", y + "px"];
        if (!dry) correct(el, css);
        // Read the actual painted box: zoom, saved scale and platform layout
        // can change the relationship between a CSS correction and its pixels.
        const to = !dry ? box(el) : dry.real ? dry.real.get(el) : { left: r.left + +x, right: r.right + +x, top: r.top + +y, bottom: r.bottom + +y, width: r.width, height: r.height };
        if (dry) { if (!to) return false; dry.css.set(el, css); dry.at.set(el, to); }
        if (to) blocks.push(to);
      } else blocks.push(r);
    }
    return true; };
    const plan = { home: new Map(), at: new Map(), css: new Map(), real: null }; let placed = run(plan);
    if (placed && plan.css.size) {
      plan.css.forEach((css, el) => correct(el, css));
      // One layout. A piece walked before the first correction was measured without it in either walk: not read again.
      const walked = [...plan.home.keys()], real = new Map(walked.slice(walked.findIndex((el) => plan.css.has(el))).map((el) => [el, box(el)]));
      const again = { home: plan.home, at: new Map(), css: new Map(), real };
      placed = [...real].every(([el, r]) => { const p = plan.at.get(el) || plan.home.get(el); return r && ["left", "top", "right", "bottom"].every((k) => Math.abs(r[k] - p[k]) <= (plan.css.has(el) ? .05 : 0)); })
        && run(again) && again.css.size === plan.css.size && [...again.css].every(([el, css]) => String(css) === String(plan.css.get(el)));
    }
    if (!placed) { plan.css.forEach((_, el) => correct(el)); run(null); }
    clearMemo.mark(W, H);
  }

  // The pit cue, TYRES and the pit buttons show and hide between layout passes: an "empty" strip would hide them (#16040).
  let stripObserver = null;
  function watchStrip() {
    const strip = doc?.querySelector?.(".hud-bottom");
    if (strip && !stripObserver && typeof MutationObserver === "function") (stripObserver = new MutationObserver(bottomStripEmptySync)).observe(strip, { attributes: true, subtree: true, attributeFilter: ["hidden"] });
  }

  let clearanceObserver = null;
  function watchReadoutSizes() {
    if (clearanceObserver || !doc || typeof ResizeObserver !== "function") return;
    // Text, late fonts and radio wrapping can change a box after the HUD tick.
    // Placement must use those final dimensions, including while the race is paused.
    clearanceObserver = new ResizeObserver(() => {
      if (typeof window !== "undefined" && vp()[0]) clearReadouts();
    });
    for (const [id, , sel] of ELEMENTS) {
      if (CLEAR_READOUTS.indexOf(id) < 0 && id !== "tower" && id !== "gaps") continue;
      const el = doc.querySelector(sel);
      if (el) clearanceObserver.observe(el, { box: "border-box" });
    }
    // A saved piece that appears (DAMAGE) or grows mid-race is re-kept on its own; others cost a hasAttribute.
    const keepObs = new ResizeObserver((es) => {
      if (typeof window === "undefined" || !vp()[0]) return;
      for (const e of es) if (fixedReadout(e.target)) keepUser(...vp(), e.target);
    });
    for (const [, , sel] of ELEMENTS) { const el = doc.querySelector(sel); if (el) keepObs.observe(el, { box: "border-box" }); }
  }

  /** Force the rear-view on when the player places it in MOVE & SIZE.
   *  MirrorPass owns el.hidden; CSS data-hl-user alone cannot unhide it, so a
   *  place must flip the setting to ON (and clear a session collapse). */
  function revealMirror() {
    try {
      const mp = typeof MirrorPass !== "undefined" && MirrorPass.instance && MirrorPass.instance();
      if (mp) {
        const st = typeof mp.state === "function" ? mp.state() : null;
        if (st && st.collapsed) {
          const chip = doc && doc.getElementById && doc.getElementById("hud-mirror-chip");
          if (chip && typeof chip.click === "function") chip.click();
        }
        if (typeof mp.mode === "function" && mp.mode() !== "on" && typeof mp.setMode === "function") mp.setMode("on");
      } else if (store) {
        store.set("hudMirror", "on");
      }
      const e = doc && doc.querySelector && doc.querySelector("#hud-mirror");
      if (e) e.hidden = false;
      if (doc && doc.body && doc.body.classList && doc.body.classList.add) doc.body.classList.add("hud-mirror-on");
    } catch (_) { /* harness / boot order */ }
  }
  /** Current HUD › MIRROR setting (auto|on|off). Prefers the live MirrorPass. */
  function mirrorMode() {
    try {
      const mp = typeof MirrorPass !== "undefined" && MirrorPass.instance && MirrorPass.instance();
      if (mp && typeof mp.mode === "function") return mp.mode();
    } catch (_) { /* fall through */ }
    const v = store ? store.get("hudMirror", "auto") : "auto";
    return v === "off" || v === "on" ? v : "auto";
  }

  /** Write one element's values into set `setName` of style `pn`; returns the stored {x, y, s}.
   *  `live`: paint now, keep it out of storage until commit() (a drag frame).
   *  `paintOnly` (with `live`, while ARRANGE HUD is open): skip fit(); the caller owes one fit() at the gesture's end. */
  function set(id, v, setName, pn, live, paintOnly) {
    if (IDS.indexOf(id) < 0) return null;
    const sn = setArg(setName), p = profArg(pn);
    const st = stored();
    const previous = effective(st, sn, p)[id];
    if (!v || typeof v !== "object" || Array.isArray(v)) return previous;
    const carriesGeometry = Object.keys(v).some(k => (["x", "y", "s"].includes(k) ||
      (cardSizing(id) && Object.hasOwn(cardFields, k))) && Number.isFinite(num(v[k], k, NaN)));
    if (typeof v.edge !== "boolean" && !carriesGeometry) return previous;
    const kept = { ...previous };   // a null card field clears it (#11316)
    for (const k of cardKeys) if (v[k] === null) delete kept[k];
    const e = normEl({ ...kept, ...v }, kept, cardSizing(id));
    st[p][sn][id] = e;
    save(st, live, sn, p);
    apply(!!(live && paintOnly && bodyAttr("data-hud-arrange")));
    // A place on MIRROR (data-hl-user) cures the soft hide — same contract as
    // the touch-cockpit chips / SPEED wheel-LCD rule.
    if (id === "mirror" && !(live && arrangePreview)) {
      const el = doc && doc.querySelector && doc.querySelector("#hud-mirror");
      if (el && el.hasAttribute && el.hasAttribute("data-hl-user")) revealMirror();
    }
    return e;
  }
  // Overlay specific preset entries on the active bank, including sparse placements inherited from Shared.
  function stagePlacements(placements, setName, pn) {
    const sn = setArg(setName), p = profArg(pn), st = stored();
    const before = st[p][sn], entries = normSet(placements, sn, p);
    if (!Object.entries(entries).some(([id, entry]) => !before[id] || !sameEl(before[id], entry))) return false;
    st[p][sn] = { ...before, ...entries };
    save(st, true, sn, p);
    apply();
    return true;
  }
  function resetEl(id, setName, pn, live) {
    if (IDS.indexOf(id) < 0) return null;
    const sn = setArg(setName), p = profArg(pn), st = stored();
    const entry = factorySet(p, sn)[id];
    if (entry) st[p][sn][id] = normEl(entry);
    else delete st[p][sn][id];
    save(st, live, sn, p); apply();
    return entry ? normEl(entry) : shippedEl(id, sn, p);
  }
  function resetSet(setName, pn, live) {
    const st = stored();
    const p = profArg(pn), sn = setArg(setName);
    st[p][sn] = normSet(factorySet(p, sn), sn, p);
    save(st, live, sn, p); apply();
  }

  // Sparse snapshots preserve automatic placement, including on a different handset.
  function arrangeSnapshot(setName, pn, side = islandSlot()) {
    const raw = rawLayout(), sn = setArg(setName), p = profArg(pn);
    if (!side) return migrate(raw)[p][sn];
    const own = raw.byIsland?.[side]?.[p]?.[sn];
    return own && typeof own === "object" && !Array.isArray(own) ? normSet(own, sn, p) : { _inherit: 1 };
  }
  function restoreSnapshot(setName, pn, snapshot) {
    const sn = setArg(setName), p = profArg(pn), side = islandSlot();
    if (snapshot?._inherit === 1 && side) {
      const raw = rawLayout();
      if (!raw.byIsland?.[side]?.[p]?.[sn]) return;
      const prof = { ...raw.byIsland[side][p] }, bank = { ...raw.byIsland[side], [p]: prof };
      const out = { ...raw, byIsland: { ...raw.byIsland, [side]: bank } };
      delete prof[sn];
      if (!Object.keys(prof).length) delete bank[p];
      if (!Object.keys(bank).length) delete out.byIsland[side];
      if (!Object.keys(out.byIsland).length) delete out.byIsland;
      draft = out; draftBase = store ? store.get(KEY, null) : null; apply();
      return;
    }
    const st = stored();
    st[p][sn] = snapshot;
    save(st, true, sn, p);
    apply();
  }
  function endArrangeDraft(accept, setName, pn, original, otherEdits, mirrorBaseline = original?.mirror || DEF, side) {
    const snapshot = arrangeSnapshot(setName, pn, side);
    if (accept && draft && (otherEdits || JSON.stringify(original) !== JSON.stringify(snapshot))) {
      const ok = commit();
      if (snapshot.mirror && !sameEl(snapshot.mirror, mirrorBaseline)) revealMirror();
      return ok;
    }
    draft = null; apply(); return true;
  }

  /** Preset `pid` laid over style `pn` / set `sn`'s shipped layout — the full layout. Pure. */
  function presetLayout(pid, sn, pn) {
    const p = PRESETS.find((q) => q[0] === pid);
    if (!p || !isSet(sn)) return null;
    const pr = isProf(pn) ? pn : "standard";
    const hold = touch() && TOUCH_PRESET_HOLD[sn], factory = factorySet(pr, sn);
    const out = {};
    for (const id of IDS) {
      const over = hold && hold[id] ? null : p[2][id];
      out[id] = normEl({ ...factory[id] || shippedEl(id, sn, pr), ...over });
    }
    return out;
  }
  /** Write preset `pid` into set `setName` of style `pn` (default: on screen). */
  function applyPreset(pid, setName, pn) {
    const sn = setArg(setName), p = profArg(pn);
    if (pid === "shipped") { resetSet(sn, p); return true; }
    if (!presetFits(pid)) return false;
    const lay = presetLayout(pid, sn, p);
    if (!lay) return false;
    const st = stored();
    st[p][sn] = Object.fromEntries(IDS.filter((id) => factorySet(p, sn)[id] || !sameEl(lay[id], shippedEl(id, sn, p))).map((id) => [id, lay[id]]));
    save(st, false, sn, p); apply();
    return true;
  }
  /** The preset id set `setName` of style `pn` matches now, or "custom". */
  function presetOf(setName, pn) {
    const sn = setArg(setName), p = profArg(pn);
    const cur = all(p)[sn];
    for (const [pid] of PRESETS) {
      const lay = presetLayout(pid, sn, p);
      if (IDS.every((id) => sameEl(lay[id], cur[id]))) return pid;
    }
    return "custom";
  }
  /** Shipped? One set of one style; a whole style (set omitted); or, with
   *  `pn` omitted too, the style on screen. `pn` "all" asks every style. */
  function isShipped(setName, pn) {
    const st = stored();
    const ps = pn === "all" ? PROFILES : [profArg(pn)];
    return ps.every(p => (isSet(setName) ? [setName] : SETS).every(sn => matchesFactory(st[p][sn], p, sn)));
  }

  /** js/ui/hud.js: the race camera (CamModes id) or the HUD style changed. */
  function setCam(modeId) {
    const s = camSet(modeId), p = profile();
    if (s === cam && p === prof) return refitBrow();
    cam = s;
    apply();
    if (onModeChange) onModeChange();
  }

  /** body[data-*] presence (mode-switch sets data-helmet-cam). */
  const bodyAttr = (n) => !!(doc && doc.body && doc.body.hasAttribute && doc.body.hasAttribute(n));
  const VIS_ROWS = Object.freeze({
    map: ["pm-hudmap", "hudMapVis", "on"], gaps: ["pm-hudgaps", "hudGapsVis", "on"], mirror: ["pm-hudmirror", "hudMirror", "auto"],
  });
  const VIS_BINARY = Object.freeze([["on", "SHOW"], ["off", "HIDE"]]);
  const VIS_AUTO = Object.freeze([["auto", "AUTO"], ...VIS_BINARY]);
  function visibilityIds(id) {
    const w = WIDGETS.find((x) => x.id === id) || {};   // its body[data-hud-hide~=…] tokens (js/ui/hud-elements.js)
    return w.parts ? w.parts.map((p) => p[0]) : w.toggle ? [w.toggle] : [];
  }
  // Both editors use the same piece-to-preference mapping. Race messages and
  // flags remain event-driven; layout pieces and individual toggles differ.
  function visibility(id) {
    const row = VIS_ROWS[id];
    if (row) {
      const saved = store ? store.get(row[1], row[2]) : row[2], value = store && gameHud()?.visOf?.(store, row[1], saved) || saved;   // MINIMAL: an unpicked ON is AUTO
      return { value: VIS_AUTO.some(([v]) => v === value) ? value : row[2], choices: VIS_AUTO };
    }
    const ids = visibilityIds(id);
    if (!ids.length || typeof HudElements === "undefined") return null;
    const count = ids.filter((key) => HudElements.isOn(key)).length;
    return count && count < ids.length
      ? { value: "mixed", choices: [...VIS_BINARY, ["mixed", "PARTLY SHOWN", true]] }
      : { value: count ? "on" : "off", choices: VIS_BINARY };
  }
  function setVisibility(id, value) {
    const current = visibility(id);
    if (!current || !current.choices.some(([v, , disabled]) => v === value && !disabled)) return false;
    const row = VIS_ROWS[id];
    if (row) {
      // These rows own live game state, mirror resources and their summaries.
      // Use their real change handler instead of only changing stored JSON.
      const select = doc && doc.getElementById(row[0] + "-sel");
      if (!select || select.disabled) return false;
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    } else HudElements.setMany(visibilityIds(id), value === "on");
    return true;
  }
  // The diagnostic only appears inside the editor. Normal races never construct its policy.
  let explainHidden = null;
  function hiddenReason(id) {
    if (typeof HudLayoutEditor === "undefined") return null;
    explainHidden ||= HudLayoutEditor.createHiddenReason({ doc, store, ELEMENTS, hudLive, has, shownProf, shown, mirrorMode, visibilityIds });
    return explainHidden(id);
  }

  let colors = null, editorLoad = null;
  function colorPolicy() {
    if (!colors && typeof HudLayoutEditor !== "undefined") colors = HudLayoutEditor.createColors(ELEMENTS, store, doc);
    return colors;
  }
  function ensureEditor() {
    if (colorPolicy()) return Promise.resolve(true);
    if (typeof ScriptLoader === "undefined") return Promise.resolve(false);
    if (!editorLoad) editorLoad = ScriptLoader.create().load(["js/ui/hud-layout-editor.js"], [],
      { strict: true, ready: () => typeof HudLayoutEditor !== "undefined" })
      .then(() => !!colorPolicy()).catch(() => false).finally(() => { editorLoad = null; });
    return editorLoad;
  }
  function restoreColors() {
    if (!colors && (store?.get("hudColors", null) || store?.get("hudElements", null)?.panelLayouts)) ensureEditor();
  }
  restoreColors();
  store?.subscribe?.(restoreColors);

  function build() {
    const host = doc?.getElementById("pm-hud-details");
    if (!host || doc.getElementById("pm-hudlayout")) return;
    if (typeof HudLayoutEditor === "undefined") {
      ensureEditor().then(ready => {
        if (ready) build();
        else host.addEventListener("toggle", build, { once: true });
      });
      return;
    }
    HudLayoutEditor.build({ host, doc, store, ELEMENTS, IDS, PRESETS, TOUCH_UNFIT, profile, get, set, apply, isShipped,
      presetOf, applyPreset, visibility, setVisibility, presetFits, hiddenReason, resetEl, resetSet,
      relativeSize, factoryEl, camera: () => cam, keptLayoutNotice,
      setPreview: (camera, style) => { preview = camera; previewProf = style; },
      select: id => { selected = id; }, mount: fold => { foldEl = fold; },
      subscribeMode: fn => { onModeChange = fn; } });
  }

  // #4798 gate: build only
  // A rotation swaps the chase seed (PHONE_PORTRAIT): re-paint when the portrait-phone answer flips.
  // iOS can fire resize with the old sizes and nothing once they land (sheet-shape.js SETTLE_MS): ask once more, one timer.
  let wasPortrait = null, rotateTimer = 0;
  const onRotate = () => { const p = portraitPhone(); if (wasPortrait !== null && p !== wasPortrait && phoneStandard()) apply(); wasPortrait = p; };
  const rotated = () => { onRotate(); refitBrow(); clearTimeout(rotateTimer); rotateTimer = setTimeout(() => { onRotate(); refitBrow(); }, 1500); };
  function init(gate) { apply(); onRotate(); if (typeof window !== "undefined" && window.addEventListener) { window.addEventListener("resize", rotated, { passive: true }); UiShape.orientationMedia?.addEventListener?.("change", rotated); } if (gate) gate(build); else build(); watchPackUnhide(); watchReadoutSizes(); watchStrip(); if (typeof Input !== "undefined") Input.onPointerKindChange(() => setTimeout(apply, 0)); }
  apply();
  _pub = true;
  if (doc) {
    const atGate = (fn) => (typeof SettingsNav !== "undefined" && SettingsNav.lazy ? SettingsNav.lazy(fn) : fn());
    if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", () => init(atGate), { once: true });
    else if (doc.readyState === "complete") init();
    else init((fn) => doc.addEventListener("DOMContentLoaded", () => { apply(); atGate(fn); }, { once: true }));
  }

  // Public surface. PACK_AIR, packPhoneRects, presetLayout, originOf: test reads with no
  // public path (#11316). KEY / LIM stay module-local; PACK_SCALE_MIN / PACK_FIXED /
  // PACK_MOVE stay in hud-layout-pack.js. Survey lockstep parses LIM from source.
  return {
    get colors() { return colorPolicy(); }, ensureEditor, WIDGETS, ELEMENTS, SETS, PROFILES, SHIPPED, PRESETS, presetFits,
    PACK_AIR, cardSizing,
    holdArrangePreview: (on) => { arrangePreview = !!on; },
    get, set, commit, resetEl, resetSet, arrangeSnapshot, restoreSnapshot, endArrangeDraft, isShipped, relativeSize, setCam, apply, fit, clearReadouts, build,
    keptLayoutNotice,
    camSet, shown: () => shown(), profile, all, migrate, presetLayout, stagePlacements, applyPreset, presetOf,
    hiddenReason, originOf, packPhoneRects, visibilityIds, visibility, setVisibility, screenBounds,
    keepClear, maxRect, keepUser, ctrlRects, syncBottomStrip: bottomStripEmptySync,
  };
})();
Object.freeze(HudLayout);
