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
    loading: "ANNOUNCER",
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

  // The results read: the loading card is gone by then, and #results is a modal <dialog>, so only its own child
  // shows. Made on first use (index.html gains no node) and painted in the strip's look.
  let resEl = null, resWho = null, resText = null;
  /** @param {HTMLElement} host */
  function resultsStrip(host) {
    if (!resEl) {
      const el = resEl = Dom.el("div", "cap-strip");
      el.id = "res-caption";
      el.setAttribute("aria-hidden", "true");   // pixels only, like the strip: the sheet already holds the result as text
      el.append(resWho = Dom.el("span", "cap-who"), resText = Dom.el("span", "cap-text"));
      host.appendChild(el);
      // The sheet slides in, and a turned phone re-lays it: measure again once the button row has settled.
      const settle = () => { if (!el.hidden) clearButtons(host, el); };
      host.addEventListener("animationend", settle);
      window.addEventListener("resize", settle);
      // HIGHLIGHTS folds the sheet down to its buttons, at the bottom (js/camera/results-cam.js).
      if (typeof MutationObserver === "function") new MutationObserver(settle).observe(host, { attributes: true, attributeFilter: ["data-results-playback"] });
    }
    return resEl;
  }
  // MENU / NEXT are the bottom row of a tall sheet and the title row of a phone's: stand above them when below.
  function clearButtons(host, el) {
    const foot = host.querySelector(".sheet-foot"), box = foot && foot.getBoundingClientRect();
    const low = box && box.height > 0 && box.top > window.innerHeight / 2;
    el.style.bottom = low ? Math.round(window.innerHeight - box.top + 8) + "px" : "";
  }
  function paintResults(host, who, text) {
    const el = resultsStrip(host);
    resWho.textContent = who;
    resText.textContent = text;
    el.hidden = false;
    clearButtons(host, el);
    // The first line can land in the task that opens the sheet, before it has a box.
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => clearButtons(host, el));
  }

  /** Hide the spotter strip and announcer caption (race reset, quit to menu). */
  function clear() {
    paintStrip("", "");
    clearLoading();
  }

  function paintLoading(who, text) {
    const el = byId("ld-caption");
    if (!el) return;
    if (!stripVisible() || !text) {
      el.hidden = true;
      return;
    }
    const w = el.querySelector(".ld-caption-who");
    const t = el.querySelector(".ld-caption-text");
    if (w) w.textContent = who || WHO.announcer;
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
    if (results && !results.hidden) paintResults(results, WHO.announcer, line);
    else paintLoading(WHO.announcer, line);
  }

  function announcerDone() {
    clearLoading();
  }

  function setMode(v) {
    mode = Dom.oneOf(v, MODES, "on");
    const s = store();
    if (s) s.set(K_MODE, mode);
    applyDom();
    return mode;
  }
  function setSize(v) {
    size = Dom.oneOf(v, SIZES, "medium");
    const s = store();
    if (s) s.set(K_SIZE, size);
    applyDom();
    return size;
  }
  function setPos(v) {
    pos = Dom.oneOf(v, POSITIONS, "auto");
    const s = store();
    if (s) s.set(K_POS, pos);
    applyDom();
    return pos;
  }
  function setBg(v) {
    const n = Math.round(+v);
    bg = Number.isFinite(n) ? Math.max(40, Math.min(100, n)) : 82;
    const s = store();
    if (s) s.set(K_BG, bg);
    applyDom();
    return bg;
  }
  function setSpeakerInk(v) {
    speakerInk = Dom.oneOf(v, SPEAKER_INK, "on");
    const s = store();
    if (s) s.set(K_SPEAKER_INK, speakerInk);
    applyDom();
    return speakerInk;
  }

  function initAppearanceRows() {
    if (typeof SettingRow === "undefined" || typeof SettingRow.build !== "function") return;
    const anchor = byId("pm-cvd-help") || byId("pm-cvd");
    if (!anchor || !anchor.parentNode) return;
    const parent = anchor.parentNode;
    const insertAfter = (node, after) => {
      parent.insertBefore(node, after ? after.nextSibling : null);
    };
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
      ["pm-caption-bg", "CAPTION BACKGROUND", BG_OPTS, () => String(bg), (v) => setBg(v)],
      ["pm-caption-speaker", "SPEAKER COLOUR", SPEAKER_INK, () => speakerInk, setSpeakerInk],
    ];
    for (const [id, label, values, read, write] of rows) {
      if (byId(id)) continue;
      const built = SettingRow.build(id, label, values);
      insertAfter(built.row, last);
      last = built.row;
      SettingRow.wire(id, { values, read, write });
    }
    if (byId("pm-captions")) {
      SettingRow.wire("pm-captions", { values: MODES, read: () => mode, write: setMode });
    }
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
    onRadio, onSpotter, onAnnouncerLine, announcerDone, clear,
    setMode, setSize, setPos, setBg, setSpeakerInk,
    initAppearanceRows,
    _test: Object.freeze({ onEmit(fn) { emitHook = typeof fn === "function" ? fn : null; } }),
  };
})();
Object.freeze(Captions);
