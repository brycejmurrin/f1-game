/* Apex 26 — LobbyRoster: the stateless leaves of the VS FRIEND room's roster DOM (team lookup, css colour, span/replace/summaryRow
   helpers, driver/team labels, the seat row). Pure move out of lobby.js (#1655). rosterSeatRow takes a `decorate(li, peerId)`
   so the lobby's verify + host-remove wrappers stay with the lobby. */
const LobbyRoster = (function () {
  "use strict";

  const TEAM_OF = (p) => (p && p.team && Teams.LIST.find((t) => t.id === p.team)) || null;

  function css(rgb) {
    if (!Array.isArray(rgb)) return "#888";
    const b = rgb.map((v) => Math.max(0, Math.min(255, Math.round(v * 255))));
    return `rgb(${b[0]},${b[1]},${b[2]})`;
  }

  function span(className, text) {
    const el = document.createElement("span");
    el.className = className;
    el.textContent = text;
    return el;
  }

  function rosterDriverName(profile) {
    const team = TEAM_OF(profile);
    if (!team) return "Choosing…";
    const seat = profile ? (profile.driver || 0) : 0;
    const d = team.drivers ? team.drivers[seat] : null;
    return d ? (d.name || d.code || "—") : "—";
  }

  function rosterTeamShort(profile) {
    const team = TEAM_OF(profile);
    return team ? team.short : "—";
  }

  function rosterSeatRow(profile, ready, peerId, decorate) {
    const team = TEAM_OF(profile);
    const full = team
      ? `${team.name}${profile && team.drivers
        ? " · " + ((team.drivers[profile.driver || 0] && team.drivers[profile.driver || 0].name) || "")
        : ""}`
      : "Still choosing a car";
    const li = document.createElement("li");
    li.className = "vs-driver vs-roster-seat";
    const dot = document.createElement("span");
    dot.className = "vs-roster-dot" + (ready ? " on" : "");
    dot.setAttribute("role", "img");
    dot.setAttribute("aria-label", ready ? "Ready" : "Not ready");
    dot.title = ready ? "Ready" : "Not ready";
    const who = span("vs-who", peerId == null ? "You" : rosterTeamShort(profile));
    const frag = document.createDocumentFragment();
    frag.appendChild(dot);
    frag.appendChild(who);
    if (team) {
      const swatch = span("vs-swatch", "");
      swatch.style.background = css(Teams.ink(team));
      frag.appendChild(swatch);
    }
    const car = span("vs-car", rosterDriverName(profile));
    car.title = full;
    frag.appendChild(car);
    li.appendChild(frag);
    const row = peerId != null ? decorate(li, peerId) : li;
    if (team && overBudget(profile.parts, team)) {   // said before the start, on every phone in the room (#16672)
      const note = span("vs-hint", peerId == null ? "Over the parts budget: you race a factory car" : "Over the parts budget: races a factory car");
      note.style.flex = "1 0 100%";   // its own line, after the row's buttons
      note.dataset.factoryCar = "";
      row.appendChild(note);
    }
    return row;
  }

  function replace(el, node) {
    while (el.firstChild) el.removeChild(el.firstChild);
    if (node) el.appendChild(node);
  }

  // A repaint destroys the focused CODES MATCH / Remove button (#14762). Call before it;
  // the returned restore() focuses the SAME PLAYER's same button, else the first usable
  // fallback. By player, never by index: that could land on another player's Remove.
  function holdFocus(list) {
    const a = document.activeElement;
    if (!a || !list.contains || !list.contains(a)) return () => {};
    const kind = a.dataset.rosterRemove != null ? "rosterRemove" : "verifyConfirm", id = a.dataset[kind];
    return (fallbacks) => {
      const same = [...list.querySelectorAll("button")].filter((b) => id != null && b.dataset[kind] === id);
      const t = same.concat(fallbacks).find(Dom.focusUsable);
      if (t) Dom.focusQuiet(t);
    };
  }

  function summaryRow(label, value) {
    const row = document.createElement("div");
    const dt = document.createElement("dt");
    const dd = document.createElement("dd");
    dt.textContent = label;
    dd.textContent = String(value);
    row.appendChild(dt); row.appendChild(dd);
    return row;
  }

  // ── A PEER'S PAINT (#5037) ─────────────────────────────────────────────────
  // A friend's car used to be painted from MY store (my livery id for their team),
  // because no payload carried a livery. HELLO now carries `liv`: the sender's
  // fitted paint job, sparse (set fields only, colours to 3 decimals), and only
  // when it is not the team's factory one. It is a peer's word, so it is checked
  // whole on receipt and REFUSED WHOLE on any violation (the car then races in
  // factory colours): the two base colours are required; every other key must be
  // one Liveries.FIELDS names; every value must be an rgb triple of finite
  // numbers (clamped to 0..1) or a short string Teams.liveryEnumOk accepts.
  const LIV_STR_MAX = 64;
  const rgb3 = (a) => Array.isArray(a) && a.length === 3 && a.every((n) => typeof n === "number" && isFinite(n));
  const col3 = (a) => a.map((n) => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000);
  const livFields = () => (typeof Liveries !== "undefined" && Liveries.FIELDS) || [];
  const livEnumOk = (k, v) => (typeof Teams !== "undefined" && Teams.liveryEnumOk
    ? Teams.liveryEnumOk(k, v) : !(v in Object.prototype));
  function cleanLivery(l) {
    if (!l || typeof l !== "object" || Array.isArray(l) || !rgb3(l.c1) || !rgb3(l.c2)) return null;
    const fields = livFields(), keys = Object.keys(l);
    if (keys.length > fields.length + 2) return null;
    const out = { c1: col3(l.c1), c2: col3(l.c2) };
    for (const k of keys) {
      if (k === "c1" || k === "c2") continue;
      const v = l[k];
      if (!fields.includes(k)) return null;
      if (rgb3(v)) out[k] = col3(v);
      else if (typeof v === "string" && v && v.length <= LIV_STR_MAX && livEnumOk(k, v)) out[k] = v;
      else return null;
    }
    return out;
  }
  // What a sender puts on the wire: null for the factory paint job (nothing to
  // send); else the set colour / pill fields of the fitted one, through the same check.
  function packLivery(resolved) {
    if (!resolved || resolved.id === "default") return null;
    const m = typeof Liveries !== "undefined" && Liveries.migratePaint ? Liveries.migratePaint(Object.assign({}, resolved)) : resolved;
    const sparse = { c1: m.c1, c2: m.c2 };
    for (const k of livFields()) if (rgb3(m[k]) || (typeof m[k] === "string" && m[k])) sparse[k] = m[k];
    return cleanLivery(sparse);
  }
  // localProfile() + `liv`, for HELLO only: a custom livery cannot be built from
  // an id, so the fitted paint job's fields travel (read like resolveLivery reads
  // them: the stored id in the team's list), and only when it is not the factory one.
  function withLivery(p, G) {
    let liv = null;
    try {
      const team = Teams.LIST[G.teamIdx] || Teams.LIST[0], id = G.getLiveryId(team.id);
      liv = id === "default" ? null : packLivery(G.getLiveries(team).find((l) => l && l.id === id));
    } catch (e) { liv = null; }
    if (liv) p.liv = liv;
    return p;
  }
  // The full resolved shape car-draw paints from (every field present, null when unset).
  function fullLivery(l, id) {
    const m = typeof Liveries !== "undefined" && Liveries.migratePaint ? Liveries.migratePaint(Object.assign({}, l)) : l;
    const v = { id, c1: m.c1, c2: m.c2 };
    for (const k of livFields()) v[k] = m[k] || null;
    return v;
  }
  // FNV-1a over the cleaned payload: the cache tag, so two peers in one paint job share a build.
  function livHash(l) {
    const s = JSON.stringify(l);
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(36);
  }
  // A friend's car's paint for this race: { livery, tag } from what they sent
  // (`tag` stands where the local livery id stands in car-draw's cache keys,
  // "~" lead like its DRAFT_TAG), else { factory: true }: no livery sent, or the
  // one sent was refused. Never this phone's stored paint for that team.
  const FACTORY_PAINT = Object.freeze({ factory: true });
  function peerPaint(profile) {
    const liv = profile && cleanLivery(profile.liv);
    return liv ? { livery: fullLivery(liv, "peer"), tag: "~p" + livHash(liv) } : FACTORY_PAINT;
  }
  // Stamp each friend's car (car.netPaint) for CarDraw.paintTeam. Only human
  // rivals: an AI car's paint is car-draw's policy. A remote with no profile yet
  // (a late HELLO, the loopback) is left alone; stamps from an earlier race clear.
  // Their fitted parts are stamped with it (CarDraw.carVisual's four fields, #16097).
  const _fitted = new WeakSet();   // cars wearing a friend's parts: only these are cleared, never my own build
  const fit = (c, ids) => Object.assign(c, CarDraw.carVisual(c.team, c.num, true, () => ids));   // null = the factory shape
  function paintField(cars, remotes) {
    for (const c of cars) if (c) {
      c.netPaint = undefined;
      if (_fitted.delete(c)) fit(c, null);
    }
    for (const { car, profile } of remotes) if (car && car.team && profile) {
      car.netPaint = peerPaint(profile);
      fit(car, peerParts(profile, car.team));   // null too: a MY TEAM teammate seat was built with MY parts
      _fitted.add(car);
    }
  }
  // The parts a friend sent, or null = the works car: an over-budget set, or one naming an option this build does
  // not have (resolveSetup would fit the catalog DEFAULT, not the works part). A locked id resolves to its equivalent.
  // THE ROOM'S BUDGET RULE, one answer for every phone and for the car's own driver (game.js raceParts, #16672). Over the
  // free-play cap the whole setup is the factory one: a partial trim would have to pick which upgrade to keep.
  const overBudget = (parts, team) => !!parts && Parts.getCost(parts, team) > Parts.freeBudget(team);
  const budgetParts = (parts, team) => (!parts || overBudget(parts, team) ? Parts.getFactorySetup(team) : parts);
  const known = (parts) => Parts.CATALOG.every((c) => parts[c.id] == null || c.options.some((o) => o.id === parts[c.id]));
  function peerParts({ parts, team: id }, team) {
    try {
      return parts && id === team.id && known(parts) && !overBudget(parts, team) ? Parts.resolveSetup(parts, team).ids : null;
    } catch (e) { return null; }
  }

  // CODES MATCH on a roster row (#5313): `onConfirm(id)` ticks that connection's code.
  function verifyButton(id, code, onConfirm) {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.verifyConfirm = id;
    b.textContent = "CODES MATCH";
    b.setAttribute("aria-label", "Their screen shows " + code + " too");
    b.addEventListener("click", () => onConfirm(id));
    return b;
  }

  // HELLO is stored and relayed to guests: keep only localProfile() fields (+ from/rank).
  // DRIVER_MAX is the wire cap (LEGENDS, the longest roster, seats 0..11). A REAL team bounds
  // the index by its roster: a seat past it counted as a phantom in heldSeat/peerSeats and
  // named "—" (#12887). MY TEAM and LEGENDS are the sender's own (local-only) roster, and an
  // unknown team is not ours to judge: those keep only the cap.
  const TEAM_MAX = 40, DRIVER_MAX = 15, PART_MAX = 64;
  const seatsOf = (team) => {
    const t = TEAM_OF({ team });
    return t && !t.custom && !t.legends && Array.isArray(t.drivers) ? t.drivers.length : DRIVER_MAX + 1;
  };
  function cleanHello(p) {
    if (!p || typeof p !== "object") return null;
    // Type and length caps (#9204 N3): a peer-written profile is stored and
    // relayed, and a non-integer driver missed its seat (netplay `c.seat ===`).
    const team = typeof p.team === "string" && p.team.length <= TEAM_MAX ? p.team : null;
    const driver = Number.isInteger(p.driver) && p.driver >= 0 && p.driver <= DRIVER_MAX
      && (team === null || p.driver < seatsOf(team)) ? p.driver : null;
    const out = { team, driver, parts: null };
    const liv = cleanLivery(p.liv);
    if (liv) out.liv = liv;
    // The host's relay tag: `from` is a minted "gN" id (lobby.js mintGuestId),
    // `rank` its N. Anything else is dropped — a string rank failed every seat
    // comparison and an object `from` became a _peers key (#7311).
    if (typeof p.from === "string" && /^g\d{1,6}$/.test(p.from)) out.from = p.from;
    if (Number.isInteger(p.rank) && p.rank >= 0 && p.rank <= 1e6) out.rank = p.rank;
    if (p.parts && typeof p.parts === "object") {
      out.parts = {};
      for (const k of Object.keys(p.parts).slice(0, 24)) {
        const v = p.parts[k];
        if (k.length > PART_MAX) continue;
        if ((typeof v === "string" && v.length <= PART_MAX) || (typeof v === "number" && Number.isFinite(v))) out.parts[k] = v;
      }
    }
    return out;
  }
  // The profile inside an invite or answer CODE is the same peer-written object
  // as a HELLO, and the host relays stored entries to every new arrival: it is
  // cleaned the same way. It never carries a relay tag — `from`/`rank` are the
  // host's word on a HELLO, and a code has no host to speak for it.
  function cleanCodeProfile(p) {
    const out = cleanHello(p);
    if (out) { delete out.from; delete out.rank; delete out.liv; }   // a code is typed or scanned: no paint in it
    return out;
  }

  // THE SEAT A HOST-SIDE CONNECTION MAY SPEAK FOR, as "team:driver" (the
  // driverId QUALI carries), or null. A seat two guests both claim is settled
  // after the fact by join rank (the lobby's resolveSeatClash: the earlier keeps
  // it), and until the later one moves both HELLOs sit in `peers`. Keyed on the
  // seat alone, the later claimant's QUALI overwrote the holder's time: so only
  // the earliest-ranked claimant holds it, and never the host's own seat.
  function heldSeat(peers, id, mySeat, rankOf) {
    const p = peers.get(id);
    if (!p || !p.team) return null;
    const driver = p.driver || 0, seat = p.team + ":" + driver;
    if (seat === mySeat) return null;
    for (const [k, o] of peers) {
      if (k !== id && o && o.team === p.team && (o.driver || 0) === driver && rankOf(k) < rankOf(id)) return null;
    }
    return seat;
  }

  // SEAT ALLOCATION — pure (the lobby supplies _peers, Teams.LIST and Teams.isReal).
  // Seats a live room's peers occupy, as {team, driver}; `keep(id)` filters. Empty off-line:
  // finishStart() keeps _peers and after a 3+ player race they marked SOLO seats TAKEN.
  function peerSeats(peers, live, keep) {
    const out = [];
    if (!live) return out;
    for (const [k, p] of peers) {
      if (p && p.team && (!keep || keep(k))) out.push({ team: p.team, driver: p.driver || 0 });
    }
    return out;
  }
  const heldBy = (list, teamId, seat) => list.some((s) => s.team === teamId && s.driver === seat);
  // First seat not in `blocked`: the preferred team's drivers first, then any REAL team (never a
  // custom/legends one: makeCars() builds those for the local pick alone, so no other screen can pose them).
  function firstFreeSeat(teams, isReal, preferTeamId, blocked) {
    const pref = teams.find((t) => t.id === preferTeamId);
    if (pref && pref.drivers) {
      for (let i = 0; i < pref.drivers.length; i++) if (!heldBy(blocked, pref.id, i)) return { team: pref.id, driver: i };
    }
    for (const t of teams) {
      if (!isReal(t) || !t.drivers) continue;
      for (let i = 0; i < t.drivers.length; i++) if (!heldBy(blocked, t.id, i)) return { team: t.id, driver: i };
    }
    return null;
  }
  // Where `mine` must move, as { move } (move null: every seat taken), or null when it keeps its seat.
  // `blocked` is what the caller yields to: every peer on a custom car, else the earlier-ranked ones.
  function seatMove(teams, isReal, mine, blocked, onCustom) {
    if (!blocked.length && !onCustom) return null;
    if (!onCustom && !heldBy(blocked, mine.team, mine.driver)) return null;
    return { move: firstFreeSeat(teams, isReal, onCustom ? null : mine.team, blocked) };
  }

  return { TEAM_OF, span, replace, holdFocus, summaryRow, rosterSeatRow,
    cleanHello, cleanCodeProfile, heldSeat, peerSeats, firstFreeSeat, seatMove, withLivery, paintField, verifyButton, budgetParts,
    _test: Object.freeze({ packLivery, peerPaint }) };
})();
Object.freeze(LobbyRoster);
