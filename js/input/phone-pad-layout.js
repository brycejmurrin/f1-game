/* PhonePadLayout — the phone WHEEL LAYOUT data and its pure helpers: which thumb
   each wheel-face key sits under, the presets, the ARRANGE place table, and the
   touch floor. Carved out of PhonePadPage (#9203 row 13, Gardener plan #9195);
   PhonePadPage re-exports every name and keeps the editor sheet (layout()).
   Elements arrive as arguments; this file never looks an id up. */
"use strict";

const PhonePadLayout = (function () {
  // ── phone: WHEEL LAYOUT (#5801) ───────────────────────────────────────────
  // Which thumb each wheel-face key sits under: L (the grip on the left of the
  // screen), C (the face, under the dash) or R. `swap` mirrors the grips, so
  // paddles go right and pedals left. `pedals` "side" stands BRAKE and GAS up
  // as two tall bars side by side (a phone racer's dock) instead of stacked;
  // `strip` "column" stacks the keys moved to a grip in a column beside it
  // instead of a row above it. Saved on the phone as apex26.padLayout;
  // everything else about the wheel is unchanged, and a moved button is the
  // same element (its listeners move with it).
  const LAYOUT_KEYS = Object.freeze(["overtake", "boost", "aero", "camera", "radio", "look", "recover", "pause"]);
  const LAYOUT_LABEL = Object.freeze({ overtake: "OT", boost: "BOOST", aero: "AERO", camera: "CAM", radio: "RADIO", look: "LOOK", recover: "RESET", pause: "PAUSE" });
  const UTILITY_KEYS = ["camera", "look", "radio"];
  const zonesWith = (side, keys) => Object.fromEntries(LAYOUT_KEYS.map((k) => [k, keys.includes(k) ? side : "C"]));
  const TRIO = ["overtake", "boost", "aero"];
  const preset = (zone, more) => Object.assign({ zone, swap: false, pedals: "stack", strip: "row", shifts: "paddles", place: {} }, more);
  // ARRANGE (MOVE & SIZE, like the game's ARRANGE HUD): any control can be dragged
  // off its slot and sized. place[id] = { x, y } offset in % of the screen's
  // width / height, and s, the size in %. The grid stays the base, so a preset
  // or RESET puts every control back.
  const BUTTON_SHAPES = ["square", "rounded", "capsule", "arch", "shield", "paddle-left", "paddle-right", "leaf"];
  const ARRANGE_MIN_PX = 44;   // the touch floor: no control sizes below it
  const clampN = (v, lo, hi, d) => (typeof v === "number" && isFinite(v)) ? Math.min(hi, Math.max(lo, v)) : d;
  const PLACE_IDS = new Set([...LAYOUT_KEYS, "screen", "utility", "shiftFlick", "shiftUp", "shiftDown", "otBig", "boostBig", "brake", "gas", "steering"]);
  function normalisePlace(raw) {
    const out = {};
    if (!raw || typeof raw !== "object") return out;
    for (const id of Object.keys(raw).slice(0, 40)) {
      const p = raw[id];
      if (!PLACE_IDS.has(id) || !p || typeof p !== "object") continue;
      const r1 = (v) => Math.round(v * 10) / 10;
      const q = { x: r1(PhonePadCodec.num(p.x, -90, 90)), y: r1(PhonePadCodec.num(p.y, -90, 90)), s: Math.round(clampN(p.s, 40, 250, 100)) };
      for (const axis of ["w", "h"]) {
        if (Number.isFinite(p[axis])) q[axis] = r1(PhonePadCodec.num(p[axis], 1, 90));
      }
      // Earlier wheel files used "pill" for the same capsule silhouette.
      const shape = p.shape === "pill" ? "capsule" : p.shape;
      if (BUTTON_SHAPES.includes(shape) && id !== "screen" && id !== "steering") q.shape = shape;
      if (q.x || q.y || q.s !== 100 || q.w || q.h || q.shape) out[id] = q;
    }
    return out;
  }
  const LAYOUT_PRESETS = Object.freeze({
    classic: preset(zonesWith("C", [])),
    right: preset(zonesWith("R", TRIO)),   // OT/BOOST/AERO above the pedals
    left: preset(zonesWith("L", TRIO)),    // ... above the paddles
    split: preset({ ...zonesWith("L", ["overtake", "aero"]), boost: "R" }, { pedals: "side" }),
    views: preset({ ...zonesWith("L", ["look", "camera"]), radio: "R" }),
    mirror: preset(zonesWith("C", []), { swap: true }),
    phone: preset(zonesWith("R", TRIO), { pedals: "side", strip: "column" }),   // tall BRAKE | GAS, OT/BOOST/AERO in a column beside them
  });
  function normaliseLayout(raw) {
    const r = raw && typeof raw === "object" ? raw : {}, z = r.zone && typeof r.zone === "object" ? r.zone : {};
    return { zone: Object.fromEntries(LAYOUT_KEYS.map((k) => [k, z[k] === "L" || z[k] === "R" ? z[k] : "C"])), swap: r.swap === true,
      pedals: r.pedals === "side" ? "side" : "stack", strip: r.strip === "column" ? "column" : "row", shifts: r.shifts === "flick" ? "flick" : "paddles", place: normalisePlace(r.place), ...(r.utility === "wheel" ? { utility: "wheel" } : {}) };
  }
  function readWheelBackup(file) {
    const layout = file?.layout;
    if (file?.format !== "apex26-wheel" || file.v !== 1 || !layout || typeof layout !== "object" ||
        !layout.zone || typeof layout.zone !== "object" || Array.isArray(layout.zone) ||
        !layout.place || typeof layout.place !== "object" || Array.isArray(layout.place)) throw new Error("Invalid wheel layout");
    return normaliseLayout(layout);
  }
  /** The preset a layout equals, or "custom". */
  function layoutPreset(lay) {
    const n = normaliseLayout(lay);
    return Object.keys(LAYOUT_PRESETS).find((id) => JSON.stringify(LAYOUT_PRESETS[id]) === JSON.stringify(n)) || "custom";
  }
  /** Moves the keys into their zones. dom: { body, keys: {name: el}, home (#keys), grips: { L, R } (the
   *  key strips of the paddle grip and the pedal grip, in that order) }. */
  function applyLayout(dom, lay) {
    const n = normaliseLayout(lay), g = dom.grips || {};
    const box = { C: dom.home, L: n.swap ? g.R : g.L, R: n.swap ? g.L : g.R };
    for (const k of LAYOUT_KEYS) {
      const el = dom.keys && dom.keys[k];
      const to = n.utility && UTILITY_KEYS.includes(k) && dom.utilityStore ? dom.utilityStore : box[n.zone[k]];
      if (el && to && to.appendChild) to.appendChild(el);   // canonical order: appended in LAYOUT_KEYS order
    }
    if (dom.utilityTrigger) dom.utilityTrigger.hidden = !n.utility;
    dom.closeUtilities?.();
    const b = dom.body && dom.body.dataset;
    if (b) { if (n.swap) b.swap = "1"; else delete b.swap; b.pedals = n.pedals; b.strip = n.strip; b.shifts = n.shifts; }
    for (const [id, el] of Object.entries(dom.arrange || {})) placeEl(el, n.place[id]);   // gears AUTO keeps its big OT/BOOST tiles on the paddle grip wherever the small keys went
    return n;
  }
  function placeEl(el, p) {
    if (!el || !el.style) return;
    el.style.translate = p && (p.x || p.y) ? p.x + "vw " + p.y + "vh" : "";
    el.style.scale = p && p.s !== 100 ? String(p.s / 100) : "";
    // Equal bounds also resize controls that normally stretch in a flex or grid slot.
    const floor = ARRANGE_MIN_PX / ((p?.s || 100) / 100);
    for (const [key, axis, unit] of [["w", "Width", "vw"], ["h", "Height", "vh"]]) {
      const size = p?.[key] ? "max(" + floor + "px," + p[key] + unit + ")" : "";
      el.style["min" + axis] = size;
      el.style["max" + axis] = size;
    }
    if (p?.shape) el.setAttribute("data-wheel-shape", p.shape);
    else el.removeAttribute?.("data-wheel-shape");
    if (el.classList) el.classList.toggle("placed", !!p && !!(p.x || p.y || p.s !== 100));
  }
  /** The smallest size (%) that keeps an element's shorter side at the touch floor. */
  function minScale(w, h, s) {
    const base = Math.min(w, h) / ((s || 100) / 100);
    return base > 0 ? Math.max(40, Math.ceil(ARRANGE_MIN_PX / base * 100)) : 40;
  }
  return {
    LAYOUT_KEYS, LAYOUT_LABEL, LAYOUT_PRESETS, ARRANGE_MIN_PX, clampN,
    normalisePlace, normaliseLayout, readWheelBackup, layoutPreset, applyLayout, placeEl, minScale,
  };
})();
Object.freeze(PhonePadLayout);
