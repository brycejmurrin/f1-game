/* Apex 26 — first-person finish preferences. Exterior liveries stay untouched. */
const CockpitFinishes = (function () {
  "use strict";
  const SURFACES = ["livery", "gloss", "matte", "satin", "carbon", "brushed", "chrome"];
  const CHOICES = {
    wheel: { key: "apex26.cockpitWheelFinish", values: ["carbon", "livery", "anodised", "suede", "stock"], label: "WHEEL FINISH" },
    grip: { key: "apex26.cockpitGripColour", values: ["livery", "black", "orange", "red", "blue", "green", "yellow", "white", "team"], label: "GRIP COLOUR" },
    body: { key: "apex26.cockpitBodyFinish", values: SURFACES, label: "BODY FINISH" },
    halo: { key: "apex26.cockpitHaloFinish", values: SURFACES, label: "HALO FINISH" },
  };
  // Display-range grip paint; the rig lands it at ~55% like the livery's gripTint. TEAM = the livery's c1.
  const GRIPS = { black: [0.10, 0.10, 0.105], orange: [1, 0.45, 0.05], red: [0.9, 0.08, 0.08], blue: [0.1, 0.3, 0.95],
    green: [0.1, 0.75, 0.25], yellow: [1, 0.85, 0.1], white: [0.95, 0.95, 0.95] };
  const LABELS = { livery: "FOLLOW LIVERY", gloss: "GLOSS", matte: "MATTE", satin: "SATIN", carbon: "CARBON", brushed: "BRUSHED ALLOY", chrome: "CHROME", anodised: "ANODISED", suede: "SUEDE", stock: "STOCK", black: "BLACK", orange: "ORANGE", red: "RED", blue: "BLUE", green: "GREEN", yellow: "YELLOW", white: "WHITE", team: "TEAM" };
  const picked = {}, listeners = [];
  let revision = 0, cache = new WeakMap();
  function get(name) {
    const c = CHOICES[name];
    if (picked[name] === undefined) {
      const raw = GameStore.store.raw(c.key);
      picked[name] = c.values.includes(raw) ? raw : c.values[0];
    }
    return picked[name];
  }
  function set(name, value) {
    const c = CHOICES[name], next = c.values.includes(value) ? value : c.values[0];
    if (get(name) === next) return next;
    picked[name] = next;
    if (name === "wheel") GameStore.store.rawSet("apex26.cockpitWheelFinish", next);
    else if (name === "body") GameStore.store.rawSet("apex26.cockpitBodyFinish", next);
    else if (name === "grip") GameStore.store.rawSet("apex26.cockpitGripColour", next);
    else GameStore.store.rawSet("apex26.cockpitHaloFinish", next);
    if (name !== "wheel" && name !== "grip") revision++;   // wheel and grip re-key the wheel rig, not the body mesh
    cache = new WeakMap();
    for (const fn of listeners) fn(name, next);
    return next;
  }
  function onChange(fn) { listeners.push(fn); }
  function view(livery) {
    let v = cache.get(livery);
    if (v) return v;
    const mode = get("body"), haloMode = get("halo");
    let body = livery;
    if (mode !== "livery") {
      body = Object.assign({}, livery);
      for (const key of CarMaterials.FINISH_FIELDS) if (key !== "haloFinish" && key !== "rimFinish") body[key] = mode;
    }
    // FOLLOW LIVERY is the garage hoop exactly (#14005): titanium grey when the livery has no halo tint.
    const look = CarMaterials.haloLook(livery);
    const halo = { surface: haloMode === "livery" ? look.surface : CarMaterials.FINISH_SURFACE[haloMode] || CarMaterials.SURFACES.paint,
      color: look.color };
    const gripMode = get("grip");
    v = { livery: body, halo, wheel: get("wheel"), grip: gripMode === "livery" ? null : gripMode === "team" ? CarMaterials.zoneColour(livery.c1) : GRIPS[gripMode] };
    cache.set(livery, v);
    return v;
  }
  function stamp() { return revision; }
  function initUI() {
    const host = document.getElementById("pm-cockpit-body");
    if (!host || document.getElementById("pm-ckfinish-wheel")) return;
    const group = document.createElement("div");
    for (const name of Object.keys(CHOICES)) {
      const c = CHOICES[name], labels = Object.assign({}, LABELS, name === "wheel" ? {carbon:"CARBON + ALLOY"} : {});
      const row = SettingRow.build("pm-ckfinish-" + name, c.label, c.values.map(v => [v, labels[v]]));
      SettingRow.wire(row.row, { read: () => get(name), write: v => set(name, v) });
      group.appendChild(row.row);
      onChange(() => SettingRow.paint(row.row, get(name)));
    }
    const help = document.createElement("p"); help.className = "adv-help";
    help.textContent = "First-person views only. FOLLOW LIVERY uses your fitted paint and finish. BODY and HALO can override it separately. Wheel finishes preserve the gloves and screen. GRIP COLOUR paints the wheel's hand grips (F2 and F3 class wheels keep their own); FOLLOW LIVERY keeps your livery's grip tint, TEAM uses your primary colour. A hidden wheel or halo keeps its choice for when you turn it back on. Changes apply immediately and are saved.";
    group.appendChild(help);
    const preview = document.getElementById("ckpreview");
    host.insertBefore(group, preview && preview.parentNode === host ? preview : null);
  }
  if (typeof document !== "undefined") {
    // Only "loading" waits: the lazy race group can run at "interactive", after DCL has fired (#12559).
    // #4798: wired at the first Settings enter / tap / idle, not in the DCL task.
    const boot = () => { if (typeof SettingsNav !== "undefined" && SettingsNav.lazy) SettingsNav.lazy(initUI); else initUI(); };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true });
    else boot();
  }
  return { CHOICES, get, set, onChange, view, stamp };
})();
Object.freeze(CockpitFinishes);
