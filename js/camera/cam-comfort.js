/* Apex 26 — AUTO COMFORT camera preset. On first boot, when a touch screen
 * is detected and nothing is stored, turn comfort ON (shake / kerb shiver /
 * onboard buzz off via the existing camComfort() path). The CAMERA COMFORT
 * switches (mountSwitch, touch only) write the key: a stored "off" always wins,
 * and a non-touch boot drops a stored "on" (#10155). */
const CamComfort = (function () {
  "use strict";

  // Bare string on the raw lane (same pattern as CockpitOpts flags).
  const KEY = "camComfortPref";   // "on" | "off" | unset
  const FX_DEFS = Object.freeze([
    // Drives the speed blur (blurAmount); default OFF (#5990). A NEW key: the old
    // `motionBlur` notch drew nothing and old exports carry its def 5, so it stays inert.
    Object.freeze({ id: "blurNotch", label: "MOTION BLUR", min: 1, max: 10, step: 1, def: 1, unit: "",
      help: "Radial blur toward the screen edges at speed. Notch 1 is OFF." }),
    // Not built on any backend: hidden; the key and export row stay.
    Object.freeze({ id: "speedLines", label: "SPEED LINES", min: 1, max: 10, step: 1, def: 5, unit: "", hidden: true,
      help: "Speed-line amount. Notch 1 is OFF. Not drawn yet." }),
  ]);
  const FX_BY_ID = {};
  for (const d of FX_DEFS) FX_BY_ID[d.id] = d;

  function resolveStore(store) {
    return store || (typeof GameStore !== "undefined" ? GameStore.store : null);
  }

  function detectTouch(nav, win) {
    const n = nav || (typeof navigator !== "undefined" ? navigator : null);
    const w = win || (typeof window !== "undefined" ? window : null);
    if (!n) return false;
    if ((n.maxTouchPoints | 0) > 0) return true;
    return !!(w && "ontouchstart" in w);
  }

  /** True when comfort should silence shake / buzz (after the boot auto pick).
   *  An explicit SETTINGS › ACCESSIBILITY › REDUCE MOTION: OFF (apex26.motion
   *  = "off") is the player asking for full motion, and wins over the touch
   *  auto-pick. Legacy MOTION: ON stored as "on" is treated as AUTO (not OFF). */
  // Per frame, and raw() reads localStorage: memoised on `rev` (set, foreign tab,
  // restore) and `rawRev` (rawSet / rawDel). A devtools edit shows on the next write.
  let _mS = null, _mRev = -1, _mRaw = -1, _mVal = false;
  function active(store) {
    const s = resolveStore(store);
    if (!s || typeof s.raw !== "function") return false;
    const memo = typeof s.rev === "number" && typeof s.rawRev === "number";
    if (memo && s === _mS && s.rev === _mRev && s.rawRev === _mRaw) return _mVal;
    const v = !(typeof s.get === "function" && s.get("motion", null) === "off") && s.raw(KEY) === "on";
    if (memo) { _mS = s; _mRev = s.rev; _mRaw = s.rawRev; _mVal = v; }
    return v;
  }

  function reducedMotion(win) {
    const w = win || (typeof window !== "undefined" ? window : null);
    try { return !!(w && w.matchMedia && w.matchMedia("(prefers-reduced-motion: reduce)").matches); }
    catch (_) { return false; }
  }

  function fxGet(store, id) {
    const d = FX_BY_ID[id];
    const s = resolveStore(store);
    if (!d || !s || typeof s.get !== "function") return d ? d.def : 1;
    const v = s.get(id, d.def);
    return M4.isNum(v) ? M4.clamp(Math.round(v), d.min, d.max) : d.def;
  }

  function fxSet(store, id, value) {
    const d = FX_BY_ID[id];
    const s = resolveStore(store);
    if (!d || !s || typeof s.set !== "function" || !M4.isNum(value)) return false;
    return s.set(id, M4.clamp(Math.round(value), d.min, d.max)) !== false;
  }

  function fxValues(store) {
    const out = {};
    for (const d of FX_DEFS) out[d.id] = fxGet(store, d.id);
    return out;
  }

  // MOTION BLUR as a SPEED BLUR amount (notch 1 → 0, 5 → 1); per frame, so memoised.
  let _bS = null, _bRev = -1, _bVal = 0;
  function blurAmount(store) {
    const s = resolveStore(store);
    if (s && s === _bS && s.rev === _bRev) return _bVal;
    _bS = s; _bRev = s && typeof s.rev === "number" ? s.rev : -1;
    return (_bVal = (fxGet(s, "blurNotch") - 1) / 4);
  }

  // Optional renderer hook for FX not drawn yet (speed lines): setComfortFx(opts).
  function applyFx(G, store) {
    const opts = fxValues(store || (G && G.store));
    if (G && G.gfx && typeof G.gfx.setComfortFx === "function") G.gfx.setComfortFx(opts);
    return opts;
  }

  /**
   * First-run auto pick. No-op when the key is already set (a stored "off", or a
   * previous auto write). Returns the applied value, or null when untouched.
   */
  function boot(store, nav, win) {
    const s = resolveStore(store);
    if (!s || typeof s.raw !== "function") return null;
    if (reducedMotion(win) && typeof s.get === "function" && typeof s.set === "function") {
      for (const d of FX_DEFS) if (s.get(d.id, null) == null) s.set(d.id, d.min);
    }
    const touch = detectTouch(nav, win);
    // navigator.xr exists on headset-less desktop Chromium, so the old touch-OR-XR
    // auto value is dropped off non-touch boots (a headset uses XrBoot.camComfort).
    if (s.raw(KEY) === "on" && !touch && typeof s.rawDel === "function") { s.rawDel(KEY); return null; }
    if (s.raw(KEY) != null) return null;          // already chose / already auto'd
    if (touch) {
      if (typeof s.rawSet === "function") s.rawSet(KEY, "on");
      if (typeof Log !== "undefined" && Log.info) Log.info("game", "CamComfort.boot auto on (touch)");
      return "on";
    }
    return null;
  }

  // CAMERA COMFORT, beside the rows it silences (#16069): SettingDeps greys those while active(). COCKPIT and CAMERA
  // FEEL leave a slot where they build those rows. REDUCE MOTION ON / OFF decides instead of the switch, so it then
  // shows the result, greyed. Touch only (boot()).
  const HELP = "ON calms the cameras: no shake, kerb or speed vibration, speed vignette, head lean, turn chasing or impact hold. "
    + "Touch screens start with it ON. Your slider settings are kept.";
  const rows = [];
  const shown = () => (active() || (typeof TitleFx !== "undefined" && TitleFx.mode?.() === "reduce") ? "on" : "off");
  const paint = () => { for (const row of rows) SettingRow.paint(row, shown()); };
  function mountSwitch(id, slot, s) {
    if (!slot) return;
    const { row } = SettingRow.build(id, "CAMERA COMFORT", [["on", "ON"], ["off", "OFF"]]);
    const help = document.createElement("p");
    help.className = "adv-help";
    help.textContent = row.title = HELP;
    slot.appendChild(row);
    slot.appendChild(help);
    SettingRow.wire(row, { read: shown, write: (v) => { s.rawSet(KEY, v === "off" ? "off" : "on"); paint(); } });
    rows.push(row);
  }
  function mountUi() {
    const s = resolveStore();
    if (!s) return;
    boot(s);   // Settings can open before a race boots it: the switch must not paint OFF and then be picked ON
    if (!detectTouch() && !active(s)) return;
    mountSwitch("pm-camcomfort", document.getElementById("pm-camcomfort-cockpit"), s);
    mountSwitch("pm-camcomfort-feel", document.getElementById("pm-camcomfort-camfeel"), s);
    // Another tab's pick, or REDUCE MOTION changed here, there or by a loaded settings file.
    if (rows.length && s.subscribe) s.subscribe((c) => { if (!c?.key || c.key === "motion" || c.key === KEY) paint(); });
  }
  // Queued after both folds (manifest order), so the slots exist even when an early tap flushed the queue between them.
  if (typeof document !== "undefined") {
    if (typeof SettingsNav !== "undefined" && SettingsNav.lazy) SettingsNav.lazy(mountUi); else mountUi();
  }

  return Object.freeze({
    KEY, FX_DEFS, detectTouch, reducedMotion, active, boot,
    fxGet, fxSet, fxValues, applyFx, blurAmount,
  });
})();
