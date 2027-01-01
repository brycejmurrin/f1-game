/* Apex 26 — Captions: on-screen text for radio, spotter, and pre-race announcer.
   Presentation only — no physics, no circuit arc reads. Radio lines keep using #announce;
   non-radio sources use #captions. Speaker labels live here (moved from announce-banner).
   Plan slice 4: docs/archive/plans/2026-10-04-colourblind-captions.md */
const Captions = (function () {
  "use strict";

  const K_MODE = "captions";
  const K_SIZE = "captionSize";
  const K_POS = "captionPos";
  const K_BG = "captionBg";
  const K_SPEAKER_INK = "captionSpeakerInk";

  const MODES = Object.freeze([["on", "ON"], ["off", "OFF"], ["spoken", "SPOKEN ONLY"]]);
  const SIZES = Object.freeze([["small", "SMALL"], ["medium", "MEDIUM"], ["large", "LARGE"]]);
  const POSITIONS = Object.freeze([["auto", "AUTO"], ["top", "TOP"], ["bottom", "BOTTOM"], ["mirror", "BESIDE MIRROR"]]);
  const SPEAKER_INK = Object.freeze([["on", "ON"], ["off", "OFF"]]);
  const BG_OPTS = Object.freeze([
    ["40", "40%"], ["55", "55%"], ["70", "70%"], ["82", "DEFAULT"], ["90", "90%"], ["100", "100%"],
  ]);

  const TEXT_CH_MAX = 38;
  const WHO = Object.freeze({
    spotter: "SPOTTER",
    announcer: "ANNOUNCER",
  });

  const store = () => (typeof GameStore !== "undefined" ? GameStore.store : null);
  const root = () => (typeof document !== "undefined" ? document.documentElement : null);
  const byId = (id) => (typeof document !== "undefined" ? document.getElementById(id) : null);

  let mode = "on";
  let size = "medium";
  let pos = "auto";
  let bg = 82;
  let speakerInk = "on";
  // Test seam only (#12511): production keeps no caption history, so nothing is
  // allocated per line unless a unit test installs a hook.
  /** @type {null | ((rec: { who: string, text: string, kind: string }) => void)} */
  let emitHook = null;

  function readStore() {
    const s = store();
    if (!s || typeof s.get !== "function") return;
    mode = Dom.oneOf(s.get(K_MODE, "on"), MODES, "on");
    size = Dom.oneOf(s.get(K_SIZE, "medium"), SIZES, "medium");
    pos = Dom.oneOf(s.get(K_POS, "auto"), POSITIONS, "auto");
    const b = +s.get(K_BG, 82);
    bg = Number.isFinite(b) ? Math.max(40, Math.min(100, Math.round(b))) : 82;
    speakerInk = Dom.oneOf(s.get(K_SPEAKER_INK, "on"), SPEAKER_INK, "on");
  }
  readStore();

  /** WHO line for a radio `kind` (announce-banner calls this). */
  function radioWho(kind, player) {
    const speakers = (typeof RadioVoice !== "undefined" && RadioVoice.SPEAKERS) || {};
    const label = { control: "RACE CONTROL", coach: "COACH", announcer: "COMMENTARY" }[speakers[kind]];
    if (label) return label;
    const p = player;
    const who = p && p.name ? String(p.name).split(" ").pop().toUpperCase() : (p && p.code) || "";
    return (who ? who + " · " : "") + "RADIO";
  }

  function push(rec) {
    if (!emitHook || !rec || !rec.text) return;
    emitHook({ who: rec.who || "", text: String(rec.text), kind: rec.kind || "" });
  }

  function stripVisible() {
    return mode !== "off";
  }
  // SPOKEN ONLY (#5946): only a line the source voiced (`heard`), never with SOUND off or VOICE VOLUME 0.
  function captioned(heard) {
    const s = store();
    return mode === "on" || (mode === "spoken" && heard === true && (!s || (s.get("sound", false) !== false && +s.get("volRadio", 0.8) > 0)));
  }

  function spotterSide(key) {
    if (key === "car left") return "left";
    if (key === "car right") return "right";
    if (key === "three wide") return "both";
    return "";
  }

  // The strip sits outside #hud, so nothing else hides it: each paint re-arms
  // a hold timer, and clear() drops it on race reset / quit to menu.
  const STRIP_HOLD_MS = 2500;
  let stripTimer = 0;

  function paintStrip(who, text, side) {
    if (stripTimer) { clearTimeout(stripTimer); stripTimer = 0; }
    const el = byId("captions");
    if (!el || !stripVisible()) {
      if (el) el.hidden = true;
      return;
    }
    // Pixels only (index.html: aria-hidden, live off): onSpotter speaks through
    // LiveRegion, so the strip is never read twice.
    const w = el.querySelector(".cap-who");
    const t = el.querySelector(".cap-text");
    const chev = el.querySelector(".cap-side");
    if (w) w.textContent = who || "";
    if (t) t.textContent = text || "";
    if (chev) {
      chev.textContent = side === "left" ? "‹" : side === "right" ? "›" : side === "both" ? "‹ ›" : "";
      chev.hidden = !side;
    }
    el.hidden = !(text && String(text).trim());
    if (!el.hidden && typeof setTimeout === "function") {
      stripTimer = setTimeout(() => { stripTimer = 0; paintStrip("", ""); }, STRIP_HOLD_MS);
    }
  }

  // The results read: the loading card is gone by then, so the line goes where the player is looking. That is the
  // ceremony beat (stage()), then #results: a modal <dialog>, so only its own child shows. One strip, made on first
  // use (index.html gains no node), moves between them in the strip's look.
  let resEl = null, resText = null;
  /** @type {HTMLElement | null} */ let stageHost = null;
  /** @type {HTMLElement | null | undefined} */ let stageBy = null;
  const wired = new Set();
  const settle = () => { if (resEl && !resEl.hidden) clearButtons(); };
  /** @param {HTMLElement} host */
  function moveTo(host) {
    if (!resEl) {
      resEl = Dom.el("div", "cap-strip");
      resEl.id = "res-caption";
      resEl.setAttribute("aria-hidden", "true");   // pixels only, like the strip: the sheet already holds the result as text
      resEl.append(Dom.el("span", "cap-who", WHO.announcer), resText = Dom.el("span", "cap-text"));
      window.addEventListener("resize", settle);
    }
    if (resEl.parentNode !== host) host.appendChild(resEl);
    if (wired.has(host)) return;
    wired.add(host);
    // The sheet slides in, and a turned phone re-lays it: measure again once the button row has settled.
    host.addEventListener("animationend", settle);
    // HIGHLIGHTS folds the sheet down to its buttons, at the bottom (js/camera/results-cam.js).
    new MutationObserver(settle).observe(host, { attributes: true, attributeFilter: ["data-results-playback"] });
  }
  // MENU / NEXT are the bottom row of a tall sheet and the title row of a phone's: stand above them when below.
  // A beat's own block (`by`) is cleared below only when it ends in the top half (SKIP on touch): buttons follow the rest.
  function clearButtons() {
    const host = resEl.parentNode, by = host === stageHost && stageBy;
    const block = by || host.querySelector(".sheet-foot"), box = block && block.getBoundingClientRect();
    const shown = box && box.height > 0, low = shown && (by ? box.bottom : box.top) * 2 > window.innerHeight;
    // A block that fills the screen leaves no room above it: the strip then stays on the screen, over its top edge.
    const room = window.innerHeight - resEl.offsetHeight - 8;
    resEl.style.bottom = low ? Math.round(Math.min(window.innerHeight - box.top + 8, room)) + "px" : by && shown ? "auto" : "";
    resEl.style.top = by && shown && !low ? Math.round(box.bottom + 8) + "px" : "";
  }
  /** @param {HTMLElement} host  @param {string} [line] omitted: the line that is up */
  function showLine(host, line) {
    moveTo(host);
    if (line) resText.textContent = line;
    resEl.hidden = false;
    clearButtons();
    // The first line can land in the task that opens the sheet, before it has a box.
    requestAnimationFrame(settle);
  }
  /** The ceremony's beat on screen (js/race/ceremony.js): `by` is its block to keep clear. A line that is up moves
   *  with it, to the results sheet too; null ends the ceremony.
   *  @param {HTMLElement | null} host  @param {HTMLElement} [by] */
  function stage(host, by) {
    stageHost = host; stageBy = by;
    if (!resEl || resEl.hidden) return;
    if (stageHost) showLine(stageHost); else resEl.hidden = true;
  }

  /** Hide the spotter strip and announcer caption (race reset, quit to menu). */
  function clear() {
    paintStrip("", "");
    clearLoading();
  }

  function paintLoading(text) {
    const el = byId("ld-caption");
    if (!el) return;
    const w = el.querySelector(".ld-caption-who");
    const t = el.querySelector(".ld-caption-text");
    if (w) w.textContent = WHO.announcer;
    if (t) t.textContent = text;
    el.hidden = false;
    refitCard();
  }

  function clearLoading() {
    for (const el of [byId("ld-caption"), resEl]) if (el) el.hidden = true;
    refitCard();
  }
  /** The caption is the loading card's tallest late arrival: the card re-fits
   *  the window around it (LoadingScreen.fitCard, UI scaling contract gap 22). */
  function refitCard() {
    if (typeof LoadingScreen !== "undefined") LoadingScreen.fitCard(byId);
  }

  function applyDom() {
    const r = root();
    if (!r) return;
    r.dataset.captions = mode;
    if (pos === "auto") r.removeAttribute("data-caption-pos");
    else r.dataset.captionPos = pos;
    r.style.setProperty("--caption-scale", String(size === "large" ? 1.14 : size === "small" ? 0.92 : 1));
    r.style.setProperty("--caption-bg-a", String(bg / 100));
    r.dataset.captionSpeakerInk = speakerInk === "off" ? "off" : "on";
    r.style.setProperty("--caption-ch", String(TEXT_CH_MAX));
    if (!stripVisible()) clear();
  }

  // TEST SEAM ONLY (#15390 U17): push() records nothing without a unit test's hook, so in the shipped game a
  // radio line paints and speaks nothing here; its caption is the #announce card (js/race/announce-banner.js).
  function onRadio(meta) {
    if (!meta || meta.quiet) return;
    push({ who: meta.who, text: meta.text, kind: meta.kind || "radio" });
  }

  function onSpotter(text, key, heard) {
    if (!captioned(heard)) return;
    const who = WHO.spotter;
    push({ who, text, kind: "spotter" });
    paintStrip(who, text, spotterSide(key));
    // A call is state: only a newer call replaces it, and a late one is dropped.
    LiveRegion.say(who + ": " + text, "spotter");
  }

  // `results` is the announcer's G.els.results: this file never reaches into the sheet itself.
  function onAnnouncerLine(text, heard, results) {
    if (!captioned(heard)) return;
    const line = String(text || "").trim();
    if (!line) return;
    push({ who: WHO.announcer, text: line, kind: "announcer" });
    const host = [results, stageHost].find((h) => h && !h.hidden);
    if (host) showLine(host, line); else paintLoading(line);
  }

  /** Store one preference, show it, and hand it back. */
  function save(key, v) {
    const s = store();
    if (s) s.set(key, v);
    applyDom();
    return v;
  }
  const setMode = (v) => save(K_MODE, mode = Dom.oneOf(v, MODES, "on"));
  const setSize = (v) => save(K_SIZE, size = Dom.oneOf(v, SIZES, "medium"));
  const setPos = (v) => save(K_POS, pos = Dom.oneOf(v, POSITIONS, "auto"));
  const setSpeakerInk = (v) => save(K_SPEAKER_INK, speakerInk = Dom.oneOf(v, SPEAKER_INK, "on"));
  function setBg(v) {
    const n = Math.round(+v);
    return save(K_BG, bg = Number.isFinite(n) ? Math.max(40, Math.min(100, n)) : 82);
  }

  function initAppearanceRows() {
    if (typeof SettingRow === "undefined" || typeof SettingRow.build !== "function") return;
    const anchor = byId("pm-cvd-help") || byId("pm-cvd");
    if (!anchor || !anchor.parentNode) return;
    const parent = anchor.parentNode;
    const insertAfter = (node, after) => parent.insertBefore(node, after.nextSibling);
    let last = anchor;
    if (!byId("pm-captions")) {
      const built = SettingRow.build("pm-captions", "CAPTIONS", MODES);
      const help = document.createElement("p");
      help.className = "adv-help";
      help.id = "pm-captions-help";
      help.textContent = "On-screen text for spotter calls and the announcer. Radio messages still use the radio card.";
      insertAfter(built.row, last);
      insertAfter(help, built.row);
      last = help;
    }
    const rows = [
      ["pm-caption-size", "CAPTION SIZE", SIZES, () => size, setSize],
      ["pm-caption-pos", "CAPTION POSITION", POSITIONS, () => pos, setPos],
      ["pm-caption-bg", "CAPTION BACKGROUND", BG_OPTS, () => String(bg), setBg],
      ["pm-caption-speaker", "SPEAKER COLOUR", SPEAKER_INK, () => speakerInk, setSpeakerInk],
    ];
    for (const [id, label, values, read, write] of rows) {
      if (byId(id)) continue;
      const built = SettingRow.build(id, label, values);
      insertAfter(built.row, last);
      last = built.row;
      SettingRow.wire(id, { values, read, write });
    }
    SettingRow.wire("pm-captions", { values: MODES, read: () => mode, write: setMode });
  }

  const FOREIGN_KEYS = new Set([K_MODE, K_SIZE, K_POS, K_BG, K_SPEAKER_INK]);
  const s0 = store();
  if (s0 && s0.subscribe) {
    s0.subscribe((change) => {
      if (!change || !change.foreign) return;
      if (change.clear || (change.key && FOREIGN_KEYS.has(change.key))) {
        readStore();
        applyDom();
      }
    });
  }

  applyDom();
  if (typeof document !== "undefined") {
    // #4798 gate
    if (document.readyState !== "complete") {
      document.addEventListener("DOMContentLoaded", () => { applyDom(); typeof SettingsNav !== "undefined" && SettingsNav.lazy ? SettingsNav.lazy(initAppearanceRows) : initAppearanceRows(); }, { once: true });
    } else initAppearanceRows();
  }

  // Store keys, option tables, WHO, applyDom, and mode getters stay
  // module-local — only the live/test surface is public.
  return {
    TEXT_CH_MAX,
    radioWho,
    onRadio, onSpotter, onAnnouncerLine, announcerDone: clearLoading, stage, clear,
    setMode, setSize, setPos, setBg, setSpeakerInk,
    initAppearanceRows,
    _test: Object.freeze({ onEmit(fn) { emitHook = typeof fn === "function" ? fn : null; } }),
  };
})();
Object.freeze(Captions);
