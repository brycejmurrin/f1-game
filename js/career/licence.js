/* Apex 26 — DRIVER RATING and SUPER LICENCE (#13595).
   Rating 0–99 and the ROOKIE → LEGEND ladder are computed from facts the game
   already stores (TT medals, clean races, daily streaks, drill mastery, race
   badges). Cosmetic unlocks only: nothing here gates a race, a part, or a
   circuit. The optional stamp blob `apex26.licence.v1` records when a tier
   was first reached; SaveMigrate.migrateLicence owns its shape. LAZY_CAREER. */
const DriverLicence = (function () {
  "use strict";

  const KEY = "licence.v1";
  const TIERS = Object.freeze(["rookie", "club", "national", "super", "legend"]);
  const TIER_LABEL = Object.freeze({
    rookie: "ROOKIE", club: "CLUB", national: "NATIONAL", super: "SUPER LICENCE", legend: "LEGEND",
  });
  const MEDAL_RANK = Object.freeze({ bronze: 1, silver: 2, gold: 3, platinum: 4 });
  const MEDAL_PTS = Object.freeze({ bronze: 2, silver: 4, gold: 6, platinum: 8 });
  const COSMETICS = Object.freeze({
    club: Object.freeze({ id: "profile_frame", label: "CLUB PROFILE FRAME", kind: "cosmetic" }),
    national: Object.freeze({ id: "classic_spotlight", label: "CLASSIC CIRCUIT SPOTLIGHT", kind: "cosmetic" }),
    super: Object.freeze({ id: "cabinet_trophy", label: "SUPER LICENCE CABINET TROPHY", kind: "cosmetic" }),
    legend: Object.freeze({ id: "legends_tribute", label: "LEGENDS TRIBUTE LIVERY AND HELMET", kind: "cosmetic" }),
  });

  const clamp = M4.clamp;                     // shared scalar helper (js/core/mat4.js)
  const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  // Classic-script globals are lexical, not window properties. A missing
  // binding throws; catch keeps this lazy module free of typeof-guard growth.
  function live(read) {
    try { const v = read(); return v == null ? null : v; } catch (_) { return null; }
  }

  function storeOf(store) {
    if (store) return store;
    const GS = live(() => GameStore);
    return GS && GS.store ? GS.store : null;
  }

  function readKey(store, key, fallback) {
    if (!store) return fallback;
    try {
      const v = store.get(key, fallback);
      return v == null ? fallback : v;
    } catch (_) { return fallback; }
  }

  /** Best medal rank per circuit from apex26.ttMedals.v1. */
  function medalFacts(raw) {
    const all = isObj(raw) ? raw : {};
    let circuits = 0, points = 0, gold = 0;
    for (const row of Object.values(all)) {
      if (!isObj(row)) continue;
      let top = 0, medal = null;
      for (const m of Object.values(row)) {
        const r = MEDAL_RANK[m] || 0;
        if (r > top) { top = r; medal = m; }
      }
      if (!top) continue;
      circuits++;
      points += MEDAL_PTS[medal] || 0;
      if (top >= 3) gold++;
    }
    return { circuits, points: Math.min(32, points), gold };
  }

  function drillFacts(learn, mastery) {
    const medals = isObj(learn) ? learn : {};
    // One drill counts once: its per-class bests ("<drill>|<variant>@<class>") fold into the best medal.
    const best = new Map();
    for (const [key, row] of Object.entries(medals)) {
      const m = row && row.medal, id = key.replace(/@[^@|]*$/, "");
      if ((MEDAL_RANK[m] || 0) > (MEDAL_RANK[best.get(id)] || 0)) best.set(id, m);
    }
    let gold = 0, silver = 0, bronze = 0, n = 0;
    for (const m of best.values()) {
      if (m === "gold") gold++;
      else if (m === "silver") silver++;
      else if (m === "bronze") bronze++;
      else continue;
      n++;
    }
    const entries = mastery && mastery.version === 1 && Array.isArray(mastery.entries) ? mastery.entries : [];
    let mastered = 0;
    for (const e of entries) if (e && (e.completed | 0) > 0) mastered++;
    const points = Math.min(20, gold * 3 + silver * 2 + bronze + Math.min(8, mastered));
    return { gold, silver, bronze, n, mastered, points };
  }

  function badgeFacts(raw) {
    const got = raw && isObj(raw.got) ? raw.got : (isObj(raw) && isObj(raw.got) ? raw.got : {});
    const src = isObj(got) ? got : {};
    const has = (id) => !!(src[id] && Number.isFinite(src[id]) && src[id] > 0);
    let venues = 0;
    for (const id of Object.keys(src)) if (id.indexOf("win_") === 0 && has(id)) venues++;
    return {
      firstWin: has("first_win"), podium: has("podium"), pole: has("pole"),
      fastest: has("fastest_lap"), clean: has("clean_race"), streakBadge: has("daily_streak"),
      tour: has("tour_2026"), venues, got: src,
    };
  }

  // Closed seasons live in `career.tally`; rollover empties `career.results` (#16090). Wins and podiums go by
  // place, a classified DNF included, as archiveSeason counts them: the points cannot move at the rollover.
  // `finishes` is this season's only (the tally keeps no such count).
  function raceFacts(career) {
    const rows = career && Array.isArray(career.results) ? career.results : [];
    const tally = career && (isObj(career.tally) ? career.tally : live(() => SaveMigrate.tallyOf(career.history)));
    const past = (k) => (tally && Number.isFinite(tally[k]) ? tally[k] : 0);
    let wins = past("wins"), podiums = past("podiums"), finishes = 0;
    for (const r of rows) {
      if (!r) continue;
      if (!r.dnf) finishes++;
      if (r.p === 1) wins++;
      if (r.p >= 1 && r.p <= 3) podiums++;
    }
    return { wins, podiums, finishes, points: Math.min(8, wins) + Math.min(6, podiums) };
  }

  /** Collect the live facts. Pure over the objects handed in; missing stores read as empty. */
  function collect(store, extras) {
    const s = storeOf(store);
    extras = extras || {};
    const B = live(() => Badges);
    const badges = extras.badges || (B && B.read ? B.read() : readKey(s, "badges", null));
    const daily = extras.daily || readKey(s, "daily.v1", null);
    const streak = daily && isObj(daily.streak) && Number.isInteger(daily.streak.count) ? daily.streak.count : 0;
    const medals = medalFacts(extras.ttMedals || readKey(s, "ttMedals.v1", null));
    const drills = drillFacts(extras.learnMedals || readKey(s, "learnMedals.v1", null),
      extras.mastery || readKey(s, "circuitMastery", null));
    const b = badgeFacts(badges);
    const C = live(() => Career);
    const career = extras.career !== undefined ? extras.career
      : (C && C.data ? C.data() : null);
    const races = raceFacts(career);
    return { medals, drills, badges: b, streak, races, career: !!career };
  }

  /** DRIVER RATING 0–99 from collected facts. */
  function ratingOf(facts) {
    facts = facts || collect();
    const medals = facts.medals || { points: 0 };
    const drills = facts.drills || { points: 0 };
    const badges = facts.badges || {};
    const races = facts.races || { points: 0 };
    const streak = Number.isInteger(facts.streak) ? facts.streak : 0;
    let n = 0;
    n += medals.points | 0;
    n += drills.points | 0;
    n += badges.clean ? 8 : 0;
    n += Math.min(12, Math.round(streak * 1.5));
    n += badges.firstWin ? 6 : 0;
    n += badges.podium ? 4 : 0;
    n += badges.pole ? 3 : 0;
    n += badges.fastest ? 3 : 0;
    n += Math.min(12, badges.venues | 0);
    n += badges.tour ? 6 : 0;
    n += races.points | 0;
    return clamp(n | 0, 0, 99);
  }

  function checksFor(tier, facts, rating) {
    const b = facts.badges || {};
    const m = facts.medals || {};
    const d = facts.drills || {};
    const streak = facts.streak | 0;
    if (tier === "club") return [
      { id: "rating", label: "Driver rating 10 or higher", ok: rating >= 10 },
      { id: "start", label: "A race win, two circuit medals, or a drill medal", ok: !!(b.firstWin || (m.circuits | 0) >= 2 || (d.n | 0) >= 1) },
    ];
    if (tier === "national") return [
      { id: "rating", label: "Driver rating 25 or higher", ok: rating >= 25 },
      { id: "clean", label: "A clean race or a 3-day daily streak", ok: !!(b.clean || streak >= 3) },
      { id: "pace", label: "A podium or four circuit medals", ok: !!(b.podium || (m.circuits | 0) >= 4) },
    ];
    if (tier === "super") return [
      { id: "rating", label: "Driver rating 45 or higher", ok: rating >= 45 },
      { id: "devotion", label: "DAILY DEVOTION (7-day daily streak)", ok: !!b.streakBadge },
      { id: "venues", label: "Wins at three 2026 venues", ok: (b.venues | 0) >= 3 },
    ];
    if (tier === "legend") return [
      { id: "rating", label: "Driver rating 70 or higher", ok: rating >= 70 },
      { id: "tour", label: "2026 WORLD TOUR or eight venue wins", ok: !!(b.tour || (b.venues | 0) >= 8) },
      { id: "drill", label: "A gold LEARN drill medal", ok: (d.gold | 0) >= 1 },
    ];
    return [{ id: "start", label: "Start Apex 26", ok: true }];
  }

  function tierOf(facts, rating) {
    facts = facts || collect();
    rating = rating == null ? ratingOf(facts) : rating;
    let held = "rookie";
    for (const tier of TIERS) {
      if (tier === "rookie") continue;
      if (checksFor(tier, facts, rating).every((c) => c.ok)) held = tier;
      else break;
    }
    return held;
  }

  function cosmeticsOf(tier) {
    const rank = TIERS.indexOf(tier);
    const out = [];
    for (const id of TIERS) {
      if (id === "rookie" || TIERS.indexOf(id) > rank) continue;
      if (COSMETICS[id]) out.push(COSMETICS[id]);
    }
    return out;
  }

  function classicSpotlight() {
    const T = live(() => Tracks);
    const list = T && T.LIST ? T.LIST : [];
    const hit = list.find((t) => t && t.classic);
    return hit ? { id: hit.id, name: hit.name || hit.id } : { id: "imola", name: "Imola" };
  }

  function tributeLegend() {
    const Lgnd = live(() => Legends);
    const list = Lgnd && Lgnd.LIST ? Lgnd.LIST : [];
    const hit = list[0];
    return hit ? { id: hit.id, name: hit.name, livery: hit.livery && hit.livery.name } : { id: "senna", name: "Ayrton Senna", livery: "Interlagos '88" };
  }

  function snapshot(store, extras) {
    const facts = collect(store, extras);
    const rating = ratingOf(facts);
    const tier = tierOf(facts, rating);
    const cosmetics = cosmeticsOf(tier);
    return {
      rating, tier, tierLabel: TIER_LABEL[tier], facts, cosmetics,
      extraTrophies: cosmetics.some((c) => c.id === "cabinet_trophy") ? 1 : 0,
      frame: cosmetics.some((c) => c.id === "profile_frame") ? tier : "rookie",
      spotlight: cosmetics.some((c) => c.id === "classic_spotlight") ? classicSpotlight() : null,
      tribute: cosmetics.some((c) => c.id === "legends_tribute") ? tributeLegend() : null,
      checklist: TIERS.filter((t) => t !== "rookie").map((t) => ({
        id: t, label: TIER_LABEL[t], items: checksFor(t, facts, rating),
        held: TIERS.indexOf(tier) >= TIERS.indexOf(t),
        reward: COSMETICS[t] || null,
      })),
    };
  }

  function migrateBlob(raw) {
    const SM = live(() => SaveMigrate);
    if (SM && SM.migrateLicence) return SM.migrateLicence(raw);
    if (!isObj(raw)) return { v: 1, stamped: {} };
    const stamped = {};
    const src = isObj(raw.stamped) ? raw.stamped : {};
    for (const id of TIERS) {
      if (id === "rookie") continue;
      const ts = src[id];
      if (Number.isFinite(ts) && ts > 0) stamped[id] = ts;
    }
    return { v: 1, stamped };
  }

  function readSave(store) {
    return migrateBlob(readKey(storeOf(store), KEY, null));
  }

  function stamp(store, snap, now) {
    const s = storeOf(store);
    if (!s) return readSave(s);
    const blob = readSave(s);
    const raw = readKey(s, KEY, null);
    const ts = Number.isFinite(now) && now > 0 ? now : Date.now();
    // No blob and nothing earned: write nothing. A rookie's title paint must not bump G.store.rev (the HUD's
    // team-colour memo key; tests/unit/car-fields-lifetimes-vm.test.mjs pins every car field) or seed a save row.
    let dirty = !!raw && raw.v !== 1;
    const rank = TIERS.indexOf(snap.tier);
    for (const id of TIERS) {
      if (id === "rookie") continue;
      if (TIERS.indexOf(id) <= rank && !blob.stamped[id]) { blob.stamped[id] = ts; dirty = true; }
    }
    if (dirty && !(raw && Number(raw.v) > 1)) {   // a newer build's record is read, never rewritten as v1 (#16165)
      try { s.set(KEY, blob); } catch (e) {
        const Lg = live(() => Log);
        if (Lg) Lg.warn("game", "DriverLicence.stamp write failed: " + e);
      }
    }
    return blob;
  }

  function cabinetList(store, extras) {
    const snap = snapshot(store, extras);
    const blob = stamp(store, snap);
    const items = [];
    const b = snap.facts.badges;
    const B = live(() => Badges);
    const labels = B && B.labelOf ? B.labelOf : (id) => String(id).toUpperCase();
    for (const [id, ts] of Object.entries(b.got || {})) {
      items.push({ id: "badge:" + id, kind: "badge", label: labels(id), earnedAt: ts });
    }
    for (const c of snap.cosmetics) {
      const tierId = c.id === "profile_frame" ? "club" : c.id === "classic_spotlight" ? "national"
        : c.id === "cabinet_trophy" ? "super" : "legend";
      items.push({ id: "tier:" + c.id, kind: "trophy", label: c.label, earnedAt: blob.stamped[tierId] || null });
    }
    if (snap.facts.medals.circuits) {
      items.push({ id: "tt-medals", kind: "medal", label: snap.facts.medals.circuits + " CIRCUIT MEDALS", earnedAt: null });
    }
    if (snap.facts.drills.n) {
      items.push({ id: "drill-medals", kind: "medal", label: snap.facts.drills.n + " DRILL MEDALS", earnedAt: null });
    }
    items.sort((a, b) => String(a.label).localeCompare(String(b.label)));
    return { snap, items, stamped: blob.stamped };
  }

  function extraTrophies(store) {
    return snapshot(store).extraTrophies;
  }

  // ---- UI (no-ops without a document) ----
  let dialog = null, opener = null;

  // The one-line rating chip lives in the CAREER MODES header, after #cr-titlebar
  // (#13892: Bryce wanted it off the title screen). `after` is that titlebar;
  // without it only an existing chip repaints.
  function paintChip(doc, after) {
    doc = doc || (typeof document !== "undefined" ? document : null);
    if (!doc) return;
    let chip = doc.getElementById("cr-licence");
    if (!chip) {
      if (!after || !after.parentNode) return;
      chip = doc.createElement("button");
      chip.id = "cr-licence";
      chip.type = "button";
      chip.className = "minibtn";
      chip.addEventListener("click", () => openCabinet(doc));
      after.parentNode.insertBefore(chip, after.nextSibling);
    }
    const snap = snapshot();
    stamp(null, snap);
    chip.dataset.tier = snap.frame;
    chip.textContent = "RATING " + snap.rating + " · " + snap.tierLabel;
    chip.setAttribute("aria-label", "Driver rating " + snap.rating + ", " + snap.tierLabel + ". Open trophy cabinet.");
  }

  // `reset` is the garage's own RESET button (js/garage/setup-camera.js picks
  // it): TROPHIES joins its row in the camera panel, never a new #cs-stack row —
  // the stack is bottom-anchored, so an extra row lifted the camera drawer 30 px
  // past the top of a short phone (garage-aero drawer spec, run 50431596489).
  function paintGarage(doc, reset) {
    doc = doc || (typeof document !== "undefined" ? document : null);
    const grp = reset && reset.parentNode;
    if (!doc || !grp || !grp.parentNode || doc.getElementById("cs-cabinet")) return;
    const wrap = doc.createElement("span");
    wrap.className = "cs-view-grp";
    const btn = doc.createElement("button");
    btn.id = "cs-cabinet";
    btn.type = "button";
    btn.className = "cs-view-btn";
    btn.textContent = "TROPHIES";
    btn.setAttribute("aria-label", "Open trophy cabinet");
    btn.addEventListener("click", () => openCabinet(doc));
    wrap.appendChild(btn);
    grp.parentNode.insertBefore(wrap, grp.nextSibling);
  }

  function fillCabinet(doc, body) {
    const list = cabinetList();
    body.textContent = "";
    const sum = doc.createElement("p");
    sum.id = "trophy-cabinet-summary";
    sum.textContent = "RATING " + list.snap.rating + " · " + list.snap.tierLabel
      + ". Cosmetic rewards only — every race, part and circuit stays open.";
    body.appendChild(sum);
    if (list.snap.spotlight) {
      const spot = doc.createElement("p");
      spot.id = "trophy-cabinet-spotlight";
      spot.textContent = "CLASSIC SPOTLIGHT · " + String(list.snap.spotlight.name).toUpperCase();
      body.appendChild(spot);
    }
    if (list.snap.tribute) {
      const trib = doc.createElement("p");
      trib.id = "trophy-cabinet-tribute";
      trib.textContent = "LEGENDS TRIBUTE · " + String(list.snap.tribute.name).toUpperCase()
        + (list.snap.tribute.livery ? " · " + list.snap.tribute.livery : "");
      body.appendChild(trib);
    }
    const ladder = doc.createElement("ol");
    ladder.id = "trophy-cabinet-ladder";
    for (const step of list.snap.checklist) {
      const li = doc.createElement("li");
      li.textContent = (step.held ? "✓ " : "") + step.label
        + (step.reward ? " — " + step.reward.label : "");
      const ul = doc.createElement("ul");
      for (const item of step.items) {
        const row = doc.createElement("li");
        row.textContent = (item.ok ? "✓ " : "") + item.label;
        ul.appendChild(row);
      }
      li.appendChild(ul);
      ladder.appendChild(li);
    }
    body.appendChild(ladder);
    if (!list.items.length) {
      const empty = doc.createElement("p");
      empty.id = "trophy-cabinet-empty";
      empty.textContent = "No trophies yet. Race, chase medals, and keep a daily streak to fill the cabinet.";
      body.appendChild(empty);
    } else {
      const earned = doc.createElement("ol");
      earned.id = "trophy-cabinet-list";
      for (const item of list.items) {
        const li = doc.createElement("li");
        li.textContent = item.label;
        earned.appendChild(li);
      }
      body.appendChild(earned);
    }
  }

  async function shareCabinet() {
    const GR = live(() => GameResults);
    if (GR && GR.ensureLoaded) await GR.ensureLoaded();
    const SCD = live(() => ShareCardData);
    const SC = live(() => ShareCard);
    if (!SCD || !SC) throw new Error("Share cards are unavailable");
    const list = cabinetList();
    const model = SCD.fromCabinet(list.snap, list.items);
    const blob = await SC.render(model, "portrait");
    return SC.deliver(blob, "apex26-trophy-cabinet" + SC.extension(blob),
      { title: "APEX 26 TROPHY CABINET", text: "Driver rating " + list.snap.rating + " · " + list.snap.tierLabel, url: model.link, retry: true });
  }

  function openCabinet(doc) {
    doc = doc || (typeof document !== "undefined" ? document : null);
    if (!doc) return;
    if (!dialog) {
      const D = live(() => Dom);
      if (!D || !D.el) return;
      const el = D.el;
      dialog = el("dialog", "screen dim");
      dialog.id = "trophy-cabinet";
      dialog.hidden = true;
      dialog.setAttribute("aria-labelledby", "trophy-cabinet-title");
      dialog.setAttribute("data-esc-close", "trophy-cabinet-close");
      const sheet = el("div", "sheet");
      const head = el("div", "sheet-head");
      const heading = el("h2", "", "TROPHY CABINET");
      heading.id = "trophy-cabinet-title";
      heading.tabIndex = -1;
      head.appendChild(heading);
      const body = el("div", "sheet-body pane");
      body.id = "trophy-cabinet-body";
      const foot = el("div", "sheet-foot");
      const share = el("button", "bigbtn", "SHARE CARD");
      share.id = "trophy-cabinet-share";
      share.type = "button";
      share.addEventListener("click", async () => {
        share.disabled = true;
        share.textContent = "DRAWING…";
        try {
          const outcome = await shareCabinet();
          share.textContent = outcome === "shared" ? "SHARED" : outcome === "downloaded" ? "DOWNLOADED"
            : outcome === "saved" ? "SAVED" : "SHARE CARD";
        } catch (e) {
          const Lg = live(() => Log);
          if (Lg) Lg.warn("ui", "cabinet share failed: " + (e && e.message));
          share.textContent = "UNAVAILABLE";
        } finally { share.disabled = false; }
      });
      const close = el("button", "bigbtn alt", "BACK");
      close.id = "trophy-cabinet-close";
      close.type = "button";
      close.autofocus = true;
      close.addEventListener("click", () => {
        dialog.hidden = true;
        // Back to the door that opened it (career chip or garage TROPHIES).
        const back = opener && opener.isConnected ? opener : doc.getElementById("cr-licence");
        opener = null;
        if (back) back.focus();
      });
      foot.append(share, close);
      sheet.append(head, body, foot);
      dialog.appendChild(sheet);
      doc.body.appendChild(dialog);
      const TM = live(() => TopModal);
      if (TM && TM.wire) TM.wire(dialog);
    }
    fillCabinet(doc, doc.getElementById("trophy-cabinet-body"));
    const was = doc.activeElement;
    if (dialog.hidden && was && was !== doc.body && !dialog.contains(was)) opener = was;
    dialog.hidden = false;
    const heading = doc.getElementById("trophy-cabinet-title");
    if (heading) heading.focus();
  }

  function mount(doc) {
    paintChip(doc);
  }

  if (typeof document !== "undefined") {
    try { mount(document); } catch (e) {
      const Lg = live(() => Log);
      if (Lg) Lg.warn("ui", "DriverLicence.mount failed: " + e);
    }
  }

  return {
    TIERS, TIER_LABEL, COSMETICS, KEY,
    collect, ratingOf, tierOf, checksFor, cosmeticsOf, snapshot, cabinetList,
    extraTrophies, readSave, stamp, migrateBlob,
    paintChip, paintGarage, openCabinet, mount,
  };
})();
Object.freeze(DriverLicence);
