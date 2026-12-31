/* Apex 26 — GhostChallengeCard (#13569): the BEAT THIS GHOST start card a #ghost= link opens over the staged time
   trial, and the result strip + CHALLENGE BACK after the lap. Rides LAZY_RESULTS_SHEET: DeepLink.stageChallenge
   loads that bundle before show(), and the strip lives on the results sheet the same bundle paints.
   Pure helpers (cardData, stripData, fmt) carry the numbers; show/strip only assemble DOM. */
const GhostChallengeCard = (function () {
"use strict";
const CARD_ID = "ghost-challenge-card", STRIP_ID = "res-challenge-strip";
const MINUS = "\u2212";   // a typographic minus, as the issue's "−0.243"
// m:ss.mmm, the results sheet's lap format; a non-finite time is "-".
function fmt(t) {
  if (!Number.isFinite(t) || t < 0) return "-";
  if (t === 0) return "0:00.000";
  if (typeof Dom !== "undefined" && typeof Dom.fmtLap === "function") return Dom.fmtLap(t, "-", 3, true);
  const ms = Math.round(t * 1000), m = Math.floor(ms / 60000);
  return m + ":" + ((ms % 60000) / 1000).toFixed(3).padStart(6, "0");
}
const COND_WORD = { dry: "DRY", wet: "WET", rain: "RAIN", overcast: "OVERCAST", fog: "FOG", storm: "STORM", snow: "SNOW" };
const TOD_WORD = { dawn: "DAWN", day: "DAY", dusk: "DUSK", night: "NIGHT" };
// The start card's model from a GhostShare.decode result: circuit, conditions, target and sender on one screen.
function cardData(decoded, tracks) {
  if (!decoded || !decoded.ok || !decoded.ghost) return null;
  const list = tracks || Tracks.LIST;
  const def = (list || []).find((e) => e && e.id === decoded.track);
  const cond = decoded.cond;
  const conditions = cond ? [COND_WORD[cond.weather] || "DRY", TOD_WORD[cond.tod]].filter(Boolean).join(" · ") : "AS RECORDED";
  const sender = typeof decoded.name === "string" && decoded.name ? decoded.name : null;
  return {
    track: decoded.track,
    trackName: String((def && def.name) || decoded.track).toUpperCase(),
    conditions,
    target: decoded.ghost.time,
    targetText: fmt(decoded.ghost.time),
    sender,
    senderText: sender ? sender.toUpperCase() : "A RIVAL",
    daily: !!decoded.day,
  };
}
// "YOU 1:21.102 · RIVAL 1:21.345 · −0.243": negative = the receiver was faster.
function stripData(you, rival) {
  if (!Number.isFinite(you) || !Number.isFinite(rival)) return null;
  const delta = Math.round((you - rival) * 1000) / 1000;
  const sign = delta < 0 ? "faster" : delta > 0 ? "slower" : "tied";
  const deltaText = sign === "tied" ? "±0.000" : (delta < 0 ? MINUS : "+") + Math.abs(delta).toFixed(3);
  return { you, rival, delta, sign, deltaText,
    text: "YOU " + fmt(you) + " · RIVAL " + fmt(rival) + " · " + deltaText,
    verdict: sign === "faster" ? "YOU BEAT THE GHOST" : sign === "slower" ? "THE GHOST WINS" : "DEAD HEAT" };
}
// CHALLENGE BACK's link: the receiver's own lap as a fresh APXG1 envelope, signed with their name.
function challengeBack(ghost, opts) {
  if (!ghost) return Promise.resolve({ ok: false, reason: "invalid" });
  return Promise.resolve().then(() => GhostShare.encode(ghost, opts)).catch(() => ({ ok: false, reason: "error" }));
}

// Moved from GhostShare (#13569, the boot-wall budget); GhostShare.contextNotice delegates here.
// Context is optional on older links. Compare only recorded values with
// settings actually available now; the menu has no built car/layout yet.
function contextNotice(recorded, current) {
  const unavailable = "Rival settings are unavailable to compare.";
  try {
    const parse = v => typeof v === "string" ? JSON.parse(v) : v;
    const a = parse(recorded), b = parse(current);
    if (!a || !b || typeof a !== "object" || typeof b !== "object") return unavailable;
    const stable = (v, depth = 0) => {
      if (depth > 16) throw new Error("context depth");
      return Array.isArray(v) ? v.map(x => stable(x, depth + 1)) : v && typeof v === "object"
        ? Object.fromEntries(Object.keys(v).sort().map(k => [k, stable(v[k], depth + 1)])) : v;
    };
    const groups = [
      ["weather", ["weather", "weatherPlan", "tod", "wind"]],
      ["car setup", ["car", "vehicle"]],
      ["driving model", ["physics", "wetPhysics", "tune", "difficulty", "tyreWear", "damage"]],
      ["controls", ["controls"]],
      ["circuit version", ["layout"]],
    ];
    const differences = [], unknown = [];
    let compared = 0;
    for (const [label, keys] of groups) {
      let missing = false, differs = false;
      for (const k of keys) {
        // SessionRecords omits REAL wind, disabled damage, the default F1 car and, in the dry, wetPhysics.
        if (k === "wind" || k === "damage" || k === "vehicle" || k === "wetPhysics") {
          if (a[k] !== b[k]) differs = true;
          continue;
        }
        if (a[k] === undefined || b[k] === undefined || (k !== "weatherPlan" && (a[k] === null || b[k] === null))) {
          missing = true; continue;
        }
        compared++;
        if (JSON.stringify(stable(a[k])) !== JSON.stringify(stable(b[k]))) differs = true;
      }
      if (differs) differences.push(label);
      else if (missing) unknown.push(label);
    }
    if (!compared) return unavailable;
    const message = differences.length ? "Rival settings differ: " + differences.join(", ") + "."
      : unknown.length ? "Compared rival settings match." : "Rival settings match this session.";
    return message + (unknown.length ? " Not yet compared: " + unknown.join(", ") + "." : "");
  } catch (_) { return unavailable; }
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
let cardEl = null, armed = false;   // the held card node (built here, never in the shell); armed = a link opened it
function close() { if (cardEl) cardEl.remove(); cardEl = null; }
function disarm() { armed = false; }
// The card sits inside the staged picker (G.els.select), so it needs no layer of its own: BACK leaves the picker as
// before, and an observer drops the card the moment the picker hides, so a later visit never shows it stale. START
// taps RACE SETUP (G.els.selGo), then RaceSettings.startStaged taps START RACE, so the staged draft, conditions and
// haptics prime exactly as a player's two taps would. The picker's ids stay their owners' (dom-ownership).
function show(G, decoded) {
  const data = cardData(decoded);
  const host = G && G.els && G.els.select;
  if (!data || !host) return null;
  close();
  const card = el("section");
  card.id = CARD_ID;
  card.setAttribute("role", "region");
  card.setAttribute("aria-labelledby", "gc-title");
  const title = el("h2", null, "BEAT THIS GHOST");
  title.id = "gc-title";
  const rows = el("dl");
  for (const [k, v] of [["FROM", data.senderText], ["CIRCUIT", data.trackName], ["CONDITIONS", data.conditions], ["TARGET", data.targetText]]) {
    const row = el("div");
    row.append(el("dt", null, k), el("dd", null, v));
    rows.appendChild(row);
  }
  const go = el("button", "bigbtn", "START");
  go.type = "button"; go.id = "gc-go";
  go.setAttribute("aria-label", "Start the time trial against " + data.senderText + ", target " + data.targetText);
  const later = el("button", "bigbtn alt", "NOT NOW");
  later.type = "button"; later.id = "gc-later";
  const selGo = () => { const b = G.els.selGo; return b && !b.hidden && !b.disabled ? b : null; };
  later.onclick = () => { close(); const b = selGo(); if (b) b.focus(); };
  go.onclick = () => { close(); const b = selGo(); if (b) { b.click(); RaceSettings.startStaged(); } };
  const foot = el("div");
  foot.append(later, go);
  card.append(title, rows, foot);
  host.appendChild(card);
  cardEl = card;
  {
    const gone = new MutationObserver(() => { if (host.hidden || !card.isConnected) { gone.disconnect(); if (cardEl === card) close(); else card.remove(); } });
    gone.observe(host, { attributes: true, attributeFilter: ["hidden"] });
  }
  armed = true;   // an opened link only: a pasted code stays stage-only (no card, no strip), as #13569 scopes it
  try { go.focus({ preventScroll: true }); } catch (_) { /* detached */ }
  return data;
}

function share(url, btn) {
  const done = (text) => { copyResult(btn, true, url, text, text); btn.disabled = false; };   // clears an earlier refusal's line
  if (navigator.share) {
    return navigator.share({ title: "Apex 26 ghost challenge", url }).then(() => done("SENT"), (e) => {
      if (e && e.name === "AbortError") return done("CHALLENGE BACK");
      return copy(url, btn);
    });
  }
  return copy(url, btn);
}
// One copy tap's result (#14412). A refused copy keeps the button's label and shows the text in a line after it:
// text in a button cannot be selected (css/overlays.css [data-copy-refused]). results-sheet.js, daily-grid.js,
// the garage SHARE CODE row (setup-sheet.js) and the Beat the Steward chip (select-daily.js) use it too.
const refusedLines = new WeakMap();   // button -> its line, so a second tap reuses it
function copyResult(btn, ok, text, label, done) {
  btn.textContent = ok ? done : label;
  let line = refusedLines.get(btn);
  if (ok) { if (line) { line.remove(); refusedLines.delete(btn); } return; }
  if (!btn.parentNode) return;   // the sheet was rebuilt while the clipboard answered
  if (!line) {
    line = el("p");
    line.dataset.copyRefused = "";
    line.setAttribute("role", "status");
    refusedLines.set(btn, line);
    btn.parentNode.insertBefore(line, btn.nextSibling);
  }
  line.textContent = text;
  if (document.getSelection) document.getSelection().selectAllChildren(line);   // ready for the player's own Copy
  if (line.scrollIntoView) line.scrollIntoView({ block: "nearest" });
}
function copy(url, btn) {
  const settle = (ok) => { copyResult(btn, ok, url, "CHALLENGE BACK", "LINK COPIED"); btn.disabled = false; };
  return Promise.resolve().then(() => ApexClipboard.write(url)).then(settle, () => settle(false));
}
// The results strip: results-sheet.js calls this while it builds a time trial's table and leads the table with it.
function strip(G) {
  if (!armed || !G || !G.timeTrial || !GhostShare.hasGuest()) return null;
  const best = G.records && G.records.acceptedBest ? G.records.acceptedBest() : G.player && G.player.best;
  const data = stripData(best, GhostShare.bestTime());
  if (!data) return null;
  // Laps set under other settings do not compare: both times, no winner and no gap, as the results table does (#14887).
  const recorded = GhostShare.guest().context;
  if (G.records?.matchesContext?.(recorded) === false) {
    data.sign = "unmatched";
    data.verdict = recorded ? "DIFFERENT SETTINGS" : "SETTINGS NOT COMPARED";
    data.text = "YOU " + fmt(data.you) + " · RIVAL " + fmt(data.rival);
  }
  const box = el("div");
  box.dataset.sign = data.sign;
  box.id = STRIP_ID;
  box.setAttribute("role", "status");
  box.append(el("strong", null, data.verdict), el("span", null, data.text));
  const snap = Ghost.snapshot();
  if (snap && G.track && G.track.def) {
    const btn = el("button", "bigbtn", "CHALLENGE BACK");
    btn.type = "button"; btn.id = "gc-back";
    const daily = G.daily?.current?.();
    const opts = { track: G.track.def.id, context: Ghost.context(),
      day: daily && !daily.evening && !daily.weekly ? daily.day : null,   // results-sheet.js shareOpts' rule (#8664)
      class: daily?.class,   // open or standard, as shareOpts sends it (#14994)
      cond: { weather: G.weatherArc ? G.weatherArc.from : G.raceWeather, tod: G.raceTimeOfDay },
      name: G.player && G.player.name };
    btn.onclick = () => {
      if (btn.disabled) return;
      btn.disabled = true; btn.textContent = "BUILDING LINK…";
      challengeBack(snap, opts).then((r) => {
        if (!r.ok || !r.url) { btn.textContent = r.reason === "too-large" ? "TOO LARGE TO LINK" : "UNAVAILABLE"; btn.disabled = false; return; }
        return share(r.url, btn);
      });
    };
    // YOU is this session's best; the link carries the stored ghost, the only lap with a trace. Name it when they differ.
    if (fmt(snap.time) !== fmt(best)) {
      const lap = el("span", null, "SENDS YOUR SAVED LAP " + fmt(snap.time));
      lap.id = "gc-back-lap";
      btn.setAttribute("aria-describedby", lap.id);
      box.appendChild(lap);
    }
    box.appendChild(btn);
  }
  return box;
}
return { cardData, stripData, challengeBack, contextNotice, fmt, show, close, disarm, strip, copyResult, CARD_ID, STRIP_ID };
})();
Object.freeze(GhostChallengeCard);
