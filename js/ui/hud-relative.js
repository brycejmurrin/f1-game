/* Opt-in RELATIVE HUD. Road position selects two neighbours each side of the player,
 * including lapped cars; in a friend race one more row keeps the nearest friend. Signed gaps use arc distance over max(speed, 0.26 * vTop),
 * smoothed per row until its car changes. Lap markers carry both text and colour.
 * The 10 Hz HUD tick builds rows inside #hud-rel the first time they can be shown. */
const HudRelative = (function () {
  "use strict";
  /** HudReadouts.inPit (loads first, tools/manifest.cjs); false in a bare unit load without it. */
  const inPit = (c) => typeof HudReadouts !== "undefined" && HudReadouts.inPit(c);

  const AHEAD = 2, BEHIND = 2, FRIEND = AHEAD + 1 + BEHIND, ROWS = FRIEND + 1, SELF = AHEAD;
  const EMA = 0.3;

  /** Metres car `os` is in FRONT of `ps` on a lap of `total`, in (-total/2, total/2]. */
  function relDist(ps, os, total) {
    let d = (os || 0) - (ps || 0);
    if (!(total > 0)) return d;
    d %= total;
    if (d > total / 2) d -= total;
    else if (d <= -total / 2) d += total;
    return d;
  }
  /** Whole laps between two cars' race distances, beyond what the road shows:
   *  +1 = `o` is a lap UP on `p` (lapping it), -1 = a lap down. */
  function lapsApart(pProg, oProg, rel, total) {
    if (!(total > 0)) return 0;
    const n = Math.round(((oProg || 0) - (pProg || 0) - rel) / total);
    return n === 0 ? 0 : n;   // never -0
  }

  // The row slots: allocated once, rewritten every tick.
  const rows = [];
  // Rows fitRows() dropped to clear a control stay dropped between fits: tick()
  // used to un-hide every occupied row, and fitRows runs only on a key change
  // or every 10th tick, so a half-row painted over BRAKE 9 ticks in 10 and
  // flickered at 1 Hz (bug hunt 2026-10-14 N1). fitRows resets the mask.
  const dropped = new Array(ROWS).fill(false);
  for (let i = 0; i < ROWS; i++) rows.push({ car: null, rel: 0, laps: 0, self: i === SELF });
  const _ac = [null, null], _ad = [0, 0], _bc = [null, null], _bd = [0, 0];

  let friendAt = -1;   // the slot showing the nearest friend (car.human), FRIEND for the extra row, -1 for none
  /** Fill `out` (ROWS slots, default the module's own) with the road
   *  neighbours of `player`: [ahead 2, ahead 1, player, behind 1, behind 2], then the nearest
   *  friend when no slot on show has them (`nearest`: only the direct neighbours are on show).
   *  Retired cars are skipped. Returns how many neighbours were found. */
  function select(cars, player, total, out, nearest) {
    out = out || rows;
    let friend = null, fd = 0;
    _ac[0] = _ac[1] = _bc[0] = _bc[1] = null;
    const n = cars ? cars.length : 0;
    for (let i = 0; i < n; i++) {
      const o = cars[i];
      if (!o || o === player || o.retired) continue;
      const d = relDist(player.s, o.s, total);
      if (o.human && !o.local && (!friend || Math.abs(d) < Math.abs(fd))) { friend = o; fd = d; }
      if (d > 0) {
        if (!_ac[0] || d < _ad[0]) { _ac[1] = _ac[0]; _ad[1] = _ad[0]; _ac[0] = o; _ad[0] = d; }
        else if (!_ac[1] || d < _ad[1]) { _ac[1] = o; _ad[1] = d; }
      } else {
        if (!_bc[0] || d > _bd[0]) { _bc[1] = _bc[0]; _bd[1] = _bd[0]; _bc[0] = o; _bd[0] = d; }
        else if (!_bc[1] || d > _bd[1]) { _bc[1] = o; _bd[1] = d; }
      }
    }
    put(out[0], _ac[1], _ad[1], player, total);
    put(out[1], _ac[0], _ad[0], player, total);
    put(out[SELF], player, 0, player, total);
    put(out[3], _bc[0], _bd[0], player, total);
    put(out[4], _bc[1], _bd[1], player, total);
    friendAt = friend ? FRIEND : -1;
    for (let i = 0; friend && i < FRIEND; i++) if (out[i].car === friend && inDetail(i, nearest)) friendAt = i;
    put(out[FRIEND], friendAt === FRIEND ? friend : null, fd, player, total);
    return (_ac[0] ? 1 : 0) + (_ac[1] ? 1 : 0) + (_bc[0] ? 1 : 0) + (_bc[1] ? 1 : 0);
  }
  function put(r, car, d, player, total) {
    r.car = car; r.rel = car ? d : 0;
    r.laps = car && car !== player ? lapsApart(player.prog, car.prog, d, total) : 0;
  }

  /** "-0.94" for a car 0.94 s in front, "+0.80" behind: HudReadouts.fmtGap, the
   *  chip's own spelling (hundredths under ~10 s, tenths above), then "99+".
   *  The sign is the meaning, never a colour. */
  function fmtGap(sec, ahead, profile) {
    if (typeof HudReadouts !== "undefined" && typeof HudReadouts.fmtGap === "function") return HudReadouts.fmtGap(sec, ahead, profile);
    const a = Math.abs(sec);   // boots without HudReadouts: the same rule, inline
    return (ahead ? "-" : "+") + (!Number.isFinite(a) ? "--" : a >= 99.5 ? "99+" : a.toFixed(profile === "broadcast" || a < 9.995 ? 2 : 1));
  }
  const lapText = (n) => (n > 0 ? "+" + n + "L" : n < 0 ? n + "L" : "");

  // ---- the DOM (only when the readout is on) ------------------------------
  const doc = typeof document !== "undefined" ? document : null;
  let root = null, built = null, hText;   // #hud-rel, and per row {el, pos, code, ers, gap, tyre, lap}
  // hText is Dom.writer's: a changed cell keeps its text node, so no page-wide :empty / :has() re-run (#16647 m2)
  const sm = new Array(ROWS).fill(NaN), smWho = new Array(ROWS).fill(null);
  const last = [];                 // per row: the write cache
  for (let i = 0; i < ROWS; i++) last.push({ who: null, rank: -1, pos: "", gap: "", tyre: "", lap: 0, team: "", ers: "", ersState: "" });

  function build() {
    root = doc && doc.getElementById("hud-rel");
    if (!root) return false;
    built = []; hText = Dom.writer().hText;
    for (let i = 0; i < ROWS; i++) {
      const el = doc.createElement("div");
      el.setAttribute("role", "listitem");
      if (i === SELF) el.setAttribute("data-self", "");
      const mk = (k) => { const s = doc.createElement("span"); s.setAttribute("data-k", k); el.appendChild(s); return s; };
      const r = { el, pos: mk("pos"), code: mk("code"), ers: mk("ers"), gap: mk("gap"), tyre: mk("tyre"), lap: mk("lap") };
      el.hidden = true;
      root.appendChild(el);
      built.push(r);
    }
    return true;
  }
  const isOn = () => typeof HudElements === "undefined" || HudElements.isOn("rel");
  const compact = () => typeof HudElements !== "undefined" && !!HudElements.compactRelative?.();
  // A detail preference is separate from the rows temporarily dropped to clear a control.
  const inDetail = (i, nearest) => !nearest || i === FRIEND || (i > 0 && i < FRIEND - 1);
  /** The same team-colour memo js/ui/hud.js teamCss keeps on the team entry. */
  function teamCss(G, t) {
    if (!t || !G.cssCol) return "";
    const rev = G.store ? G.store.rev : 0;
    if (t._cssColor == null || t._cssRev !== rev) { t._cssColor = G.cssCol(Teams.ink(t)); t._cssRev = rev; }
    return t._cssColor;
  }
  let friendTop = false;   // the extra row leads the card while the friend is ahead, and closes it while behind
  /** The extra row's place, and the friend's row as the one a compact card (HudLayout) keeps. */
  function placeFriend() {
    if (friendAt < 0) return;
    const el = built[friendAt].el, top = rows[FRIEND].rel > 0;
    if (friendAt === FRIEND && top !== friendTop) { friendTop = top; if (top) root.prepend(el); else root.append(el); }
    if (root.hasAttribute?.("data-col-compact") && !el.hasAttribute("data-col-row")) {
      for (const r of built) r.el.removeAttribute("data-col-row");
      el.setAttribute("data-col-row", "");
    }
  }
  function hideAll() { if (root && !root.hidden) root.hidden = true; }

  /** js/ui/hud.js, once per HUD tick (10 Hz). Reads G; never writes a car. */
  function tick(G, player) {
    if (!doc || !player) return;
    const cars = G.cars, track = G.track;
    if (!isOn() || G.timeTrial || !track || !cars || cars.length < 2) { hideAll(); return; }
    const b = doc.body;
    // MINIMAL and the broadcast cameras hide it in CSS — skip the work too.
    if (b && (b.classList.contains("hud-prof-minimal") || b.classList.contains("hud-bcam") || b.classList.contains("bc-on"))) return;
    if (!root && !build()) return;
    if (root.hidden) root.hidden = false;
    const nearest = compact();
    select(cars, player, track.total, rows, nearest);
    placeFriend();
    const energyMode = typeof HudRelEnergy !== "undefined" && G.rivalEnergyIntel != null
      ? HudRelEnergy.cleanMode(G.rivalEnergyIntel) : "coarse";
    // The host never sends a battery level: on any other phone in a friend race car.energy is only the starting value (#16476).
    const np = G.netPlay, unknown = !!np?.active?.() && np.role() !== "host";
    const paintEnergy = energyMode !== "off" && !unknown && typeof HudRelEnergy !== "undefined";
    const vFloor = Math.max(player.speed || 0, (G.vTop ? G.vTop() : PaceMath.V_FALLBACK) * 0.26);
    for (let i = 0; i < ROWS; i++) {
      const r = rows[i], dom = built[i], c = last[i], car = inDetail(i, nearest) ? r.car : null;
      if (!car) { if (!dom.el.hidden) dom.el.hidden = true; c.who = null; smWho[i] = null; continue; }
      if (dom.el.hidden && !dropped[i]) dom.el.hidden = false;
      // Write only when the displayed value changes: gap spelling includes
      // profile and precision boundaries, the rest compare their source values.
      let dirty = false;
      if (i !== SELF) {
        // Time at a line on the shared clock (#5678), the lapped car at the same track point; distance ÷ speed until both cross one.
        const gc = typeof HudReadouts !== "undefined" && HudReadouts.gaps, fb = Math.abs(r.rel) / vFloor;
        const raw = !gc ? fb : r.rel > 0 ? gc.gapOr(car, player, fb, r.laps) : gc.gapOr(player, car, fb, -r.laps);
        if (smWho[i] !== car || !Number.isFinite(sm[i])) { smWho[i] = car; sm[i] = raw; }
        else sm[i] += (raw - sm[i]) * EMA;
        const gap = fmtGap(sm[i], r.rel > 0, G.hudPrefs?.hudProfile);
        if (c.gap !== gap) { c.gap = gap; hText(dom.gap, gap); dirty = true; }
      }
      if (c.rank !== (car.rank || 0)) { c.rank = car.rank || 0; c.pos = c.rank ? "P" + c.rank : "-"; hText(dom.pos, c.pos); dirty = true; }
      if (c.who !== car || c.code !== car.code) { c.who = car; c.code = car.code; hText(dom.code, car.code || "---"); dirty = true; }
      const team = teamCss(G, car.team);
      if (c.team !== team) { c.team = team; dom.el.style.setProperty("--rel-team", team || "transparent"); }
      const tyre = inPit(car) ? "PIT" : (car.tyre && car.tyre.code) || "-";
      if (c.tyre !== tyre) { c.tyre = tyre; hText(dom.tyre, tyre); dirty = true; }
      if (paintEnergy && (i === HudRelEnergy.DIRECT_AHEAD || i === HudRelEnergy.DIRECT_BEHIND) && !car.human) {
        HudRelEnergy.track(car);
        const st = HudRelEnergy.classify(car);
        const pip = HudRelEnergy.pip(st, energyMode, car.energy);
        const ersTxt = pip ? pip.text : "";
        const ersKey = st || "";
        if (c.ers !== ersTxt || c.ersState !== ersKey) {
          c.ers = ersTxt; c.ersState = ersKey; dirty = true;
          hText(dom.ers, ersTxt);
          if (pip) {
            dom.ers.setAttribute("data-energy", pip.state);
            dom.ers.setAttribute("data-energy-letter", pip.letter);
          } else {
            dom.ers.removeAttribute("data-energy");
            dom.ers.removeAttribute("data-energy-letter");
          }
        }
      } else if (c.ers) {
        c.ers = ""; c.ersState = ""; hText(dom.ers, ""); dom.ers.removeAttribute("data-energy"); dom.ers.removeAttribute("data-energy-letter"); dirty = true;
      }
      if (c.lap !== r.laps) {
        c.lap = r.laps; dirty = true;
        hText(dom.lap, lapText(r.laps));
        if (r.laps > 0) dom.el.setAttribute("data-lap", "up");
        else if (r.laps < 0) dom.el.setAttribute("data-lap", "down");
        else dom.el.removeAttribute("data-lap");
      }
      if (dirty) dom.el.setAttribute("aria-label", rowLabel(c.pos, car.code, i === SELF, c.gap, r.rel > 0, tyre, r.laps, c.ersState));
    }
    // TOUCH clearance: css/hud.css caps #hud-rel above the left dock at high
    // HUD SIZE. When that max-height clips, drop the farthest road neighbours
    // first (never the player's row) so we never paint a half-row over BRAKE.
    // fitRows forces layout (getBoundingClientRect x passes); the tick is 10 Hz, so
    // run it only when something that decides the fit moved (bug-hunt 2 P9).
    const key = fitKey(nearest);
    if (key !== fitSeen) fitRows();
    // The age is a 1 Hz net for layout the key cannot see. It is READ-ONLY (audit4
    // UB6): compare the boxes fitRows decides from with the ones the last fit left;
    // only a moved box pays fitRows' reset-then-measure passes.
    else if (++fitAge >= FIT_REFRESH) { fitAge = 0; if (geoKey() !== geoSeen) fitRows(); }
  }
  let fitSeen = null, fitAge = 0, geoSeen = null;
  const FIT_REFRESH = 10;
  /** The card's box and every visible clearance control's box, rounded: reads only. */
  function geoKey() {
    if (!root || !root.getBoundingClientRect || !doc.getElementById) return "";
    // fitRows measures nothing for an edited card or on desktop: neither does the net.
    if (root.hasAttribute?.("data-hl-user")) return "user";
    if (Dom.isDesktop(doc)) return "desktop";
    const r = (b) => Math.round(b.left) + "," + Math.round(b.top) + "," + Math.round(b.width) + "," + Math.round(b.height);
    let k = r(root.getBoundingClientRect());
    for (let i = 0; i < CLEAR_IDS.length; i++) {
      const el = doc.getElementById(CLEAR_IDS[i]);
      k += "|" + (el && !el.hidden && el.getBoundingClientRect ? r(el.getBoundingClientRect()) : "-");
    }
    return k;
  }
  // ot-*/ax-* flip with overtake/aero state and never change a clearance box, so they stay out of the key.
  const VOLATILE_CLS = /(^|\s)(ot|ax)-\S*/g;
  /** Everything fitRows reads that is not layout itself: occupied rows, viewport,
   *  HUD scale, the body's mode classes and each clearance control's hidden/class. */
  // Each clearance control's hidden/class. hud.js's phone stamp keys on it too (aero or the
  // radio card toggling must re-probe), so the string stays live while REL itself is off.
  // The node, not the string: re-resolve only when it is missing or detached.
  // The stripped class per id, kept beside the className it came from: the regex runs only when
  // a class string changes, not on every phone-tick fitKey (#10620 W3).
  const ce = [], ceCls = [], ceSig = [];
  function clearSig() {
    let k = "";
    if (doc.getElementById) for (let i = 0; i < CLEAR_IDS.length; i++) {
      let c = ce[i];
      if (!c || c.isConnected === false) ce[i] = c = doc.getElementById(CLEAR_IDS[i]);
      if (!c) { k += "|-"; continue; }
      const cls = c.className;
      if (cls !== ceCls[i] || ceSig[i] === undefined) { ceCls[i] = cls; ceSig[i] = String(cls || "").replace(VOLATILE_CLS, ""); }
      k += "|" + (c.hidden ? "h" : "v") + ceSig[i];
    }
    return k;
  }
  const topZoom = () => doc.documentElement?.style?.getPropertyValue?.("--hud-z-top") || "";
  function fitKey(nearest) {
    // Off (the default) the card is hidden and fits nothing: the rows, viewport, scale and body
    // class are skipped, and refit() no longer adds a second pass per phone tick (perf hunt 6).
    if (!isOn()) return "off" + clearSig();
    let k = (nearest ?? compact()) ? "near" : "full";
    for (let i = 0; i < ROWS; i++) k += rows[i].car ? "1" : "0";
    if (friendAt >= 0) k += "f" + friendAt;   // the row fitRows never drops
    const w = doc.defaultView || (typeof window !== "undefined" ? window : null);
    // GameHud's cached viewport: a live innerWidth read after the tick's writes
    // forces a layout on mobile Chrome (#1395, #2151).
    k += "|" + (typeof GameHud !== "undefined" && GameHud.vpKey ? GameHud.vpKey() : w ? w.innerWidth + "x" + w.innerHeight : "");
    k += "|" + topZoom();
    k += "|" + (doc.body ? doc.body.className : "");
    // The MOVE & SIZE set is an attribute (body[data-hl-set]): HELMET → chase moves GEAR / SPEED
    // without a class change, and the 1 Hz net alone left REL slid for the helmet's chips.
    k += "|" + (doc.body && doc.body.getAttribute ? doc.body.getAttribute("data-hl-set") || "" : "");
    return k + clearSig();
  }
  // Also clear the bottom cluster / radio card: at HUD 150% REL sat on GEAR /
  // OT / announce (phoneL broadcast survey) while only the pedals were cleared.
  const CLEAR_IDS = Object.freeze(["dock-left", "btn-brake", "btn-throttle", "btn-steer-left", "btn-steer-right",
    "hud-gearbox", "hud-ot", "hud-aero", "hud-speed", "announce"]);
  // Only these use the TILT/left-column slide heuristic; centre widgets (gear/OT/aero)
  // sitting just right of a prior slide must not re-trigger it (phoneL 150%: aero
  // left≈REL left → slide past aero onto THROTTLE).
  const LEFT_SLIDE_IDS = Object.freeze(["dock-left", "btn-brake", "btn-steer-left", "btn-steer-right"]);
  // Gearbox/speed/announce sit in the centre cluster: sliding past them shoved
  // REL from the left column onto aero/THROTTLE (phoneL 150%). Only OT/aero —
  // which can fully contain REL's top — may centre-slide, and only when the
  // dock still has room.
  const CENTRE_SLIDE_IDS = Object.freeze(["hud-ot", "hud-aero"]);
  function phoneStackMap() {
    const body = doc?.body;
    const side = doc?.documentElement?.getAttribute?.("data-hud-island");
    if ((side !== "shared" && side !== "left" && side !== "right") || body?.getAttribute?.("data-hl-set") !== "helmet"
      || body.hasAttribute("data-hud-arrange") || body.classList.contains("hud-prof-broadcast")) return null;
    const map = doc.getElementById("minimap");
    return map && !map.hidden && map.hasAttribute("data-hl-edge") ? map : null;
  }
  /** Cap the card above any overlapping left-column control, then hide the
   *  outermost occupied rows until it fits. CSS max-height can miss TILT
   *  (no steer-* class; BRAKE sits in the map column). */
  function fitRows() {
    // A measured fit stripped HudLayout's clearance (below): re-place the readouts from
    // this slide, so STRATEGY never keeps a spot chosen around a stale REL (HUD SIZE 150 → 100 swap).
    if (fitRowsNow() && typeof HudLayout !== "undefined") {
      HudLayout.clearReadouts?.();
      // No room for six rows (a radio call on a phone): the farther outer neighbour goes, not the whole card but the friend.
      for (let n = 0; n < 2 && friendAt === FRIEND && root.hasAttribute?.("data-col-compact"); n++) {
        const i = [0, 4].filter((k) => !built[k].el.hidden).sort((a, b) => Math.abs(rows[b].rel) - Math.abs(rows[a].rel))[0];
        if (i == null) break;
        built[i].el.hidden = dropped[i] = true;
        root.removeAttribute("data-col-compact");   // a compact card looks the same with or without row i: HudLayout would skip the pass
        HudLayout.clearReadouts?.();
      }
    }
    geoSeen = built ? geoKey() : null;   // the fitted geometry the 1 Hz net compares against
  }
  function fitRowsNow() {
    if (!root || !built) return;
    const nearest = compact();
    fitSeen = fitKey(nearest); fitAge = 0;
    // Phone clearance is an output, never the next layout's input. Restore
    // natural rows and CSS positioning before either pointer-kind path.
    for (let i = 0; i < ROWS; i++) {
      const hidden = !rows[i].car || !inDetail(i, nearest);
      dropped[i] = false;
      if (built[i].el.hidden !== hidden) built[i].el.hidden = hidden;
    }
    const st = root.style;
    if (st?.removeProperty) {
      st.removeProperty("left"); st.removeProperty("max-height");
      // HudLayout.clearReadouts' translate and compact rows are its output too: measuring
      // through them made the slide depend on the previous fit's scale (UI-HUNT-2-HUD).
      st.removeProperty("--hud-clear-x"); st.removeProperty("--hud-clear-y");
    }
    if (root.removeAttribute) for (const a of ["data-col-compact", "data-col-drop", "data-fit-drop"]) root.removeAttribute(a);
    // An edited card keeps all occupied rows and the geometry the player chose.
    // Restore any rows a previous automatic fit hid before handing ownership back.
    if (root.hasAttribute?.("data-hl-user")) {
      // Factory positions carry the user marker too. After removing their
      // offsets, re-run clearance or REL returns to its home over manual UP.
      return root.hasAttribute("data-hl-seed") && !doc.body?.hasAttribute?.("data-hud-arrange");
    }
    if (Dom.isDesktop(doc)) return;
    // The phone stack allocator can place the full card beside the map when
    // the space below the messages is too short. Give it the original rows.
    if (phoneStackMap()) return true;
    let measured = false;
    if (root.getBoundingClientRect && doc.getElementById && root.style) {
      measured = true;
      // The zoom the card paints at: var(--hud-z-top, var(--hud-scale))
      // (css/hud.css). fitHud REMOVES --hud-z-top whenever the cap fits, so
      // fall back to --hud-scale (inline, else the stylesheet's) — dividing by
      // 1 there painted the cap --hud-scale times too tall, over BRAKE.
      let zPub = parseFloat(topZoom());
      if (!(zPub > 0)) zPub = UiScale.env().hud || UiScale.env(true).hud || 1;   // HudEnv: inline, else the stylesheet's
      const live = root.currentCSSZoom > 0 ? root.currentCSSZoom : zPub;
      const z = Math.min(zPub, live);
      for (let pass = 0; pass < 3; pass++) {
        const rr = root.getBoundingClientRect();
        if (!(rr.width && rr.height)) break;
        let cap = Infinity, slide = 0, hit = false, inSteer = false;
        for (let i = 0; i < CLEAR_IDS.length; i++) {
          const el = doc.getElementById(CLEAR_IDS[i]);
          if (!el || el.hidden) continue;
          const box = el.getBoundingClientRect();
          if (!(box.width && box.height)) continue;
          if (!HudLayoutPack.rectsHit(box, rr)) continue;
          hit = true;
          // TILT parks BRAKE in the map column: slide past the pedal, else cap height.
          // Centre controls (OT/gear) that already contain REL's top: slide only
          // while the card stays on-screen (unbounded slide put REL at x≈793).
          const id = CLEAR_IDS[i];
          const doCap = rr.top < box.top - 4;
          const leftish = LEFT_SLIDE_IDS.indexOf(id) >= 0
            && (box.left <= rr.left + 24 || box.right - rr.left < rr.width * 0.7);
          const centreSlide = CENTRE_SLIDE_IDS.indexOf(id) >= 0;
          if (doCap) cap = Math.min(cap, (box.top - rr.top - 6) / z);
          if (!doCap && id.indexOf("btn-steer") === 0) inSteer = true;
          if (leftish) slide = Math.max(slide, (box.right + 8) / z);
          else if (centreSlide && !doCap) {
            // Slide past OT/aero only while the card stays left of the right dock
            // (unbounded slide landed REL on THROTTLE at phoneL 150%).
            const next = (box.right + 8) / z;
            const w = (doc.defaultView || (typeof window !== "undefined" ? window : null));
            const vw = typeof GameHud !== "undefined" && GameHud.vp ? GameHud.vp()[0] : w ? w.innerWidth || 0 : 0;
            let limit = w ? (vw - rr.width - 8) / z : next;
            const dockIds = ["btn-throttle", "btn-brake", "btn-ot", "btn-aero", "btn-boost"];
            for (let d = 0; d < dockIds.length; d++) {
              const de = doc.getElementById(dockIds[d]);
              if (!de || de.hidden || !de.getBoundingClientRect) continue;
              const db = de.getBoundingClientRect();
              if (db.width && db.height) limit = Math.min(limit, (db.left - rr.width - 8) / z);
            }
            if (next <= limit) slide = Math.max(slide, next);
          }
        }
        if (!hit) break;
        // A home that STARTS inside the steer arrows (a taller top band, #5256 D) goes to the allocator, which lifts it
        // above the pad: the slide parked it mid-screen in INPUTS' column (hud-layout.spec, HUD / BUTTON 150 %).
        if (inSteer && typeof HudLayout !== "undefined" && HudLayout.clearReadouts) break;
        if (slide > 0) root.style.left = slide.toFixed(1) + "px";
        // Apply any positive doCap (phoneL 150%: OT/aero room is ~6–15px — the
        // old >28 gate left the full card painted on OT after the leftish slide).
        if (Number.isFinite(cap) && cap > 0) root.style.maxHeight = cap.toFixed(1) + "px";
      }
    }
    if (!(root.clientHeight > 0)) return measured;
    // Never down to the player's row alone: it carries no gap (HUD 150 % / TEXT LARGER in
    // HELMET). When one neighbour + self still clip here, undo this slide and cap and hand
    // the whole card to HudLayout.clearReadouts (a free slot, else one row, else none);
    // with no allocator the card stands down (css/hud.css data-fit-drop).
    const order = [0, 4, 1, 3];
    let shown = 0;
    for (let i = 0; i < ROWS; i++) if (!built[i].el.hidden) shown++;
    for (let k = 0; k < order.length && shown > 2 && root.scrollHeight > root.clientHeight + 1; k++) {
      if (order[k] === friendAt) continue;
      const dom = built[order[k]];
      if (dom && !dom.el.hidden) { dom.el.hidden = true; dropped[order[k]] = true; shown--; }
    }
    if (root.scrollHeight > root.clientHeight + 1) {
      if (typeof HudLayout !== "undefined" && HudLayout.clearReadouts && measured) {
        for (let i = 0; i < ROWS; i++) if (dropped[i]) { dropped[i] = false; built[i].el.hidden = false; }
        if (root.style?.removeProperty) { root.style.removeProperty("left"); root.style.removeProperty("max-height"); }
      } else if (root.setAttribute) root.setAttribute("data-fit-drop", "");
    }
    return measured;
  }
  /** The words a screen reader says for one row. */
  function rowLabel(pos, code, self, gap, ahead, tyre, laps, ersState) {
    const g = gap.slice(1);
    // Literal keys, so gen-locales puts each one in en.json (#12436 M1).
    const dist = g === "--" ? I18n.t("hud.rel.gapUnknown", null, "gap unknown")
      : g === "99+" ? (ahead ? I18n.t("hud.rel.over99.ahead", null, "over 99 seconds ahead") : I18n.t("hud.rel.over99.behind", null, "over 99 seconds behind"))
      : ahead ? I18n.t("hud.rel.gap.ahead", { s: g }, "{s} seconds ahead") : I18n.t("hud.rel.gap.behind", { s: g }, "{s} seconds behind");
    const lapWord = (n) => I18n.t("hud.rel.laps", { n }, "{n, plural, one {# lap} other {# laps}}");
    const erg = !self && ersState && typeof HudRelEnergy !== "undefined"
      ? ", " + HudRelEnergy.stateLabel(ersState) : "";
    return pos + " " + (code || "") + (self ? ", " + I18n.t("hud.rel.you", null, "you") : ", " + dist)
      + ", " + I18n.t("hud.rel.tyre", { tyre }, "tyre {tyre}") + erg
      + (laps > 0 ? ", " + I18n.t("hud.rel.up", { laps: lapWord(laps) }, "{laps} up") : laps < 0 ? ", " + I18n.t("hud.rel.down", { laps: lapWord(-laps) }, "{laps} down") : "");
  }

  /** Re-fit only when something fitKey sees moved since the last fit (or when forced). Returns the live fitKey; undefined while off. */
  function refit(force) {
    if (!isOn()) return undefined;
    const key = fitKey();
    if (!force && key === fitSeen) return key;
    fitRows();
    return fitKey();   // the re-fit's clearance pass can change what the key reads
  }
  // Test seams (read only by tests/unit): ROWS, relDist, lapsApart, lapText, rowLabel.
  return Object.freeze({ ROWS, SELF, FRIEND, relDist, lapsApart, select, fmtGap, lapText, rowLabel, tick, fitRows, refit, fitKey, rows, phoneStackMap });
})();
