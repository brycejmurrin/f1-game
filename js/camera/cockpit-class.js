"use strict";
/* Apex 26 — PER-CLASS COCKPIT (#12898; LAZY_CAM_EDITOR, loaded beside the class picker by js/garage/setup-camera.js).
   F2, F3 and GT (car-studio/) draw their own wheel, body and cabin, so WHEEL, BODY, SEAT, HALO, PRESET and the
   cockpit preview dress only the F1 car, and GT's closed cabin has no INTERIOR either (css/settings.css hides those
   rows under body[data-car-class]). INTERIOR, HELMET EYE POSITION and TURN CHASING keep one value per class under
   "<F1 key>.<class>", and CamTune's CAR scope keys a class car "<team>.<class>"; the F1 keys never move. The class is
   the car on track in a race (its class drive; null = F1 in Time Trial, championships, daily and netplay), else the
   Garage / Race Settings pick. */
const CockpitClass = (function () {
"use strict";
const CLASSES = ["F2", "F3", "GT"];
const SCOPED = { interior: true, helmetEye: true, lead: true };
const F1_ONLY = { wheel: true, body: true, seat: true, halo: true, pillar: true, preset: true };
const DEFAULTS = { F2: { interior: "carbon" }, F3: { interior: "team", lead: 0.45 }, GT: { helmetEye: "upright", lead: 0.3 } };
/** @type {() => string} */
let read = () => "";
let shown = "", dressed = false;
let notify = /** @type {(name: string, v: string) => void} */ (() => {});
/** @type {Record<string, number>} */
const leads = {};
/** @type {Record<string, string>} */
const carKeys = {};   // "<class><team>" -> "<team>.<class>", built once (CamTune reads it a dozen times a frame)

function cls() {
  let c = "";
  try { c = read(); } catch (_) { /* a reader mid-boot: F1 */ }
  return CLASSES.includes(c) ? c : "";
}
// Does this option change the active (or the named) class's car? "" is F1.
function applies(name, c = cls()) { return !c || (!F1_ONLY[name] && !(name === "interior" && c === "GT")); }

// CockpitOpts' key suffix for an option ("" = the F1 key) and the active class's own default (undefined = F1's).
function scope(name) { const c = SCOPED[name] ? cls() : ""; return c && "." + c; }
function def(name) { const d = DEFAULTS[cls()]; return d && d[name]; }
// TURN CHASING for a class car (undefined for F1, which CockpitOpts keeps); `n` stores a new value.
function lead(n) {
  const c = cls();
  if (!c) return undefined;
  if (n !== undefined) leads[c] = n;
  return leads[c] ??= CockpitOpts.parseLead(null, urlLead()) ?? CockpitOpts.parseLead(GameStore.store.raw(CockpitOpts.KEY_LEAD + "." + c), null) ?? DEFAULTS[c].lead ?? CockpitOpts.LEAD_DEFAULT;
}
// ?turnchase= overrides every car's TURN CHASING for the session, as it does F1's (CockpitOpts.readLead).
function urlLead() {
  try { const q = /[?&]turnchase=([^&]*)/i.exec(location.search); return q ? decodeURIComponent(q[1]) : null; } catch (_) { return null; }
}
function carKey(team) { const c = cls(); return c ? carKeys[c + team] ??= team + "." + c : team; }

// SETTINGS › COCKPIT (built lazily by CockpitOpts): the summary and a status line name the class car whose rows show.
function dress() {
  const content = document.getElementById("pm-cockpit-body"), sum = document.getElementById("pm-cockpit-sum");
  if (dressed || !content || !sum) return;
  dressed = true;
  const note = document.createElement("p");
  note.id = "pm-ckclass";
  note.className = "adv-help";
  note.setAttribute("role", "status");
  content.prepend(note);
  const paint = () => {
    const c = cls(), cab = applies("interior", c);
    note.hidden = !c;
    note.textContent = c ? "Showing settings for the " + c + " car. Its wheel, body" + (cab ? " and halo are" : ", halo and closed cabin are") + " its own; " + (cab ? "interior, " : "") + "helmet eye position and turn chasing are saved for each car." : "";
    if (c) sum.textContent = "COCKPIT · " + c + " CAR";
  };
  paint();
  CockpitOpts.onWheel(paint);   // after CockpitOpts' own summary painter, so a class name wins
}

// The class changed (a pick, a menu click, a race start): stamp the body attribute css/settings.css reads, dress
// SETTINGS › COCKPIT once it exists, and repaint every row when the class moved.
function changed() {
  const c = cls();
  if (c) document.body.setAttribute("data-car-class", c); else document.body.removeAttribute("data-car-class");
  dress();
  if (c !== shown) { shown = c; notify("class", c); }
  return c;
}

// handling: car-studio/handling.mjs's class drives; G: the game façade (player, state, els.hud).
function bind(G, handling) {
  const ids = Object.keys(handling), onTrack = { race: 1, count: 1, results: 1 };
  read = () => {
    if (G.player && onTrack[G.state]) { const d = G.player.tyreBaseMods?.drive; return d ? ids.find(k => handling[k] === d) || "" : ""; }
    return document.getElementById("cs-model")?.value || "";
  };
  notify = CockpitOpts.useClass({ cls, scope, def, lead });
  CamTune.classCar(carKey);
  const reread = () => queueMicrotask(changed);
  for (const type of ["change", "click"]) document.addEventListener(type, reread, true);
  if (G.els?.hud) new MutationObserver(reread).observe(G.els.hud, { attributeFilter: ["data-powertrain"] });
  return changed();
}

// F2/F3 cockpit wheel (#12955) moved off the boot wall (#12725). CockpitRig.bindClass hands the
// rig's gfx, glove builder and material stamp; this owns the lazy car-studio import and the meshes.
function classWheelApi() {
  const CLASS_IDS = { f2: "F2", f3: "F3" };
  let deps = null, _classMod = null, _classWheel = null, _classKey = "", _handsMesh = null;
  const _classHub = new Float32Array(16), _classRead = { rpm: 0, v: 0, gear: 10, mph: false };
  function _dropClass(hands) {
    const gfx = deps && deps.gfx();
    try { if (_classWheel && gfx && gfx.freeMesh) _classWheel.release(); } catch (e) { Log.warn("game", "F2/F3 wheel release failed", e); }
    _classWheel = null; _classKey = "";
    if (!hands) return;
    try { if (_handsMesh && gfx && gfx.freeMesh) gfx.freeMesh(_handsMesh); } catch (e) { Log.warn("game", "F2/F3 gloves release failed", e); }
    _handsMesh = null;
  }
  return {
    boot(gfx, hands, mats) { deps = { gfx, hands, mats }; },
    use(m) { _classMod = m; _dropClass(false); },
    reset(hands) { _dropClass(hands); if (_classMod && !_classMod.cockpitWheel) _classMod = null; },
    wheel(style, profile) {
      const id = CLASS_IDS[style];
      if (!id) return null;
      if (_classMod === null) {
        _classMod = false;
        const fail = (e) => { _classMod = {}; Log.warn("game", "F2/F3 cockpit wheel unavailable", e); };
        try { import(new URL("car-studio/race.mjs", document.baseURI).href).then((m) => { if (_classMod === false) _classMod = m; }, fail); }
        catch (e) { fail(e); }
      }
      if (!_classMod || !_classMod.cockpitWheel) return null;
      const key = id + "|" + (profile && profile.key);
      if (key !== _classKey) {
        _dropClass(false); _classKey = key;
        try { _classWheel = _classMod.cockpitWheel(id, { surfaces: CarMaterials.SURFACES, profile }); }
        catch (e) { Log.warn("game", "F2/F3 cockpit wheel build failed", e); }
      }
      return _classWheel;
    },
    hands() {
      const gfx = deps && deps.gfx();
      if (!_handsMesh && gfx) { const out = { pos: [], nrm: [], col: [], idx: [] }; deps.hands(out); _handsMesh = gfx.createMesh(deps.mats(out)); }
      return _handsMesh;
    },
    draw(w, mat, paint, display, c, v, mph) {
      const gfx = deps.gfx();
      for (let i = 0; i < 16; i++) _classHub[i] = i < 12 ? mat[i] * CockpitRig.CLASS_SCALE : mat[i];
      const R = _classRead;
      R.rpm = ((c.rpm || PhysicsConsts.IDLE_RPM) - PhysicsConsts.IDLE_RPM) / (PhysicsConsts.MAX_RPM - PhysicsConsts.IDLE_RPM);
      R.v = v; R.gear = c.gear || 10; R.mph = !!mph;
      w.draw(gfx, _classHub, paint, display, M4.mulTo, R);
    },
  };
}
try { CockpitRig.bindClass(classWheelApi()); } catch (e) { /* class-opts VM has no rig */ }

return { CLASSES, DEFAULTS, cls, applies, scope, def, lead, carKey, changed, bind };
})();
Object.freeze(CockpitClass);
