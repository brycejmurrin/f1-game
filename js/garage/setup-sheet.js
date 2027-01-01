/* Apex 26 — the GARAGE screen UI for js/game.js (#carsetup): everything about WHO you are and WHAT you drive. Stat bars, the tab column (TEAM & DRIVER, the 12 par… */
const SetupUI = (function () {
  "use strict";

function create(G, customLiv, menus) {
Log.info("ui", "SetupUI.create");
const tuneExperiments = SetupExperiments.create(G, (team) => renderStatBars($("cs-stats-inner"), team));
let surfaceControls = null;
function clearSurfaceControls() { if (surfaceControls) surfaceControls.dispose(); surfaceControls = null; }
// Stable helpers from the game.js closure.
const { $, els, cssCol, store,
        getTeamParts, saveTeamParts, invalidateDecalTextures } = G;
// The sheet is the only consumer of these, so they arrive as deps, not G members (#9199):
// CustomLiveries (js/car/custom-liveries.js) and the menu hooks game.js defers to Menus / CustomTeam.
const originalPaint = customLiv;
const getLiveryId = id => (customLiv.getLiveryId || G.getLiveryId)(id);
const getLiveries = team => (customLiv.getLiveries || G.getLiveries)(team);
const saveLiveryId = (id, liv) => customLiv.saveLiveryId(id, liv);
const getCustomLiveries = id => customLiv.getCustomLiveries(id);
const { teamSwatch, setTeamPicker, openCustomize } = menus;
// The one hex <-> 0..1 RGB pair (core/store.js; bad hex reads black, #9199).
const { hexToRgb, rgbToHex } = GameStore;

// The panel uses the same stat list and projection as the garage wall.
const CS_STATS = Parts.STAT_KEYS;
function renderStatBars(container, team) {
  const stats = (typeof GarageExperience !== "undefined" ? GarageExperience.statsOf(team) : team.stats) || { speed: 85, accel: 85, cornering: 85, braking: 85 };
  const tune = typeof SetupTune !== "undefined" ? SetupTune.mods(team.id) : null;
  const mods = Parts.playerMods(getTeamParts(team.id), team, tune);   // the bars move with the SETUP sheet too
  container.textContent = "";
  for (const { key, label } of CS_STATS) {
    const base = stats[key] || 75;
    const effective = Parts.roundedStat(base * mods[key]);
    const delta = effective - base;

    const row = mk("div", "cs-stat-row");

    const lbl = mk("span", "cs-stat-label");
    lbl.textContent = label;

    const barWrap = mk("div", "cs-stat-bar-wrap");

    const baseBar = mk("div", "cs-stat-base");
    baseBar.style.width = Math.min(base, 100) + "%";

    const boostBar = mk("div", "cs-stat-boost" + (delta < 0 ? " penalty" : ""));
    if (delta >= 0) {
      const b = Math.min(base, 100);
      boostBar.style.left = b + "%";
      boostBar.style.width = Math.min(delta, 100 - b) + "%";   // fill to the wrap edge; the number carries the exact value
    } else {
      boostBar.style.left = Math.max(0, base + delta) + "%";
      boostBar.style.width = Math.min(-delta, base) + "%";
    }

    barWrap.append(baseBar, boostBar);

    const val = mk("span", "cs-stat-val" + (delta > 0 ? " up" : delta < 0 ? " down" : ""));
    val.textContent = effective;

    row.append(lbl, barWrap, val);
    container.appendChild(row);
  }
}

// Persisted like the settings tab and the circuit filter (the other two
// tab-strips), and defaulting to TEAM: opening on the first PARTS category
// shows a player coming to change their team FRONT WING options, with the
// rail's selected tab not the first one and LIVERY 14th behind a horizontal scroll.
let csVisitGeneration = 0;
let csActiveCat = null;   // id of the tab currently open in the GARAGE
const livSaveIds = new WeakMap();   // draft -> { id, sig }; an unedited retry keeps the id
let csLivCreating = false; // livery creator panel open?
let csLivDraft = null;     // { name, c1, c2, stripe } while editing a new paint job
/** @type {(() => boolean) | null} */ let csLivDirty = null;     // () => unsaved design edits? (set with the editor, cleared with the draft)
let csLivEditId = null;    // id of the custom livery being edited in-place (null = creating new)
let csLivTeamId = null;    // the team the draft belongs to: a team change discards it

const PSEUDO_CATS = ["team", "tune", "model", "livery"];
const SECONDARY_CATS = new Set(["floor", "cockpit", "wheels", "tune", "livery"]);

// ONE DRAFT SHAPE, THREE DOORS INTO THE EDITOR. New, edit-in-place and
// "customize a copy" share one field list, because hand-spelled copies drift
// silently: a copy missing the eight structural fields (finStyle, finBadge,
// spineLogo, finShape, tcam, coverVents, spineHeight, spineSide) fails
// nothing — pillRow falls back to `dflt` when a key is absent, so the editor
// shows STANDARD/NONE, and the save writes a field only when it differs from
// that default — yet hands back a team's own paint job with a shark fin and a
// flat spine (every team sets finShape "none" + spineHeight "dorsal" in
// js/data/teams.js), with the editor agreeing.
// The save's own `if (d.x && d.x !== <default>)` chain and Liveries.forTeam's
// copy list are the other two spellings of these keys; team-livery.test.mjs
// holds all three together.
const LIV_DRAFT_COLORS = ["stripe", "noseStripe", "accent", "nose", "pod", "lower", "upper", "wing", "halo",
                          "rearWing", "cover", "spineTint", "saddleTint",
                          "sideTint", "sunTint",
                          "bandTint2", "plateTint",
                          "fin", "finArt", "logo", "logo2", "logo3", "patternTint", "patternSecond",
                          "mirrorTint", "rimTint", "caliperTint", "sidewallInk", "helmetBase", "helmetAccent", "endplate",
                          "floorTint", "suspTint", "ductTint", "deflectorTint", "cockpitTint", "gripTint", "boardTint", "exhaustTint"];
const LIV_DRAFT_PILLS = { wingCarbon: "paint", finish: "gloss", numFont: "default",
                          sponsors: "default", finStyle: "team", finBadge: "logo",
                          spineLogo: "logo", finShape: "standard", tcam: "team",
                          coverVents: "none", spineHeight: "standard", spineSide: "none",
                          coverBind: "independent", finHandoff: "match", bodySplit: "off", bodyStyle: "team", aeroShape: "fitted", floorShape: "fitted",
                          engineShape: "fitted", suspensionShape: "fitted", brakesShape: "fitted", tyresShape: "fitted", ersShape: "fitted",
                          gearboxShape: "fitted", fuelShape: "fitted", exhaustShape: "fitted", cockpitShape: "fitted", wheelsShape: "fitted",
                          patternPlacement: "crown", patternSide: "both", patternWidth: "70", patternRepeat: "6",
                          patternOffset: "0", patternTaper: "20", patternOpacity: "100",
                          patternRotation: "0", patternStretch: "100", patternWeight: "100", patternKey: "auto",
                          decalNoseTip: "on", decalCockpit: "on", decalPodTop: "on", decalHalo: "on",
                          coverFinish: "inherit", wingFinish: "inherit", haloFinish: "inherit",
                          podFinish: "inherit", finFinish: "inherit", mirrorFinish: "inherit", helmetStyle: "team", crestStyle: "team", crestTone: "team", crestFrame: "none",
                          floorFinish: "inherit", suspFinish: "inherit", rimFinish: "inherit", noseFinish: "inherit",
                          ductFinish: "inherit", deflectorFinish: "inherit", cockpitFinish: "inherit", boardFinish: "inherit" };
// WHAT EACH ROW ACTUALLY PAINTS. Every label named a colour and none of them
// named a SURFACE, so the sheet could not answer its own first question: what
// does this change? Worse, two rows read as a pair and are not one — ACCENT is
// the second BASE colour (`c2`) that a dozen other rows fall back to, while
// DETAIL is a THIRD colour (`accent`) that overrides c2 on six small trim
// pieces. The labels invert the field names, so even the source misleads.
//
// A row that only INHERITS says so, because "already coloured" and "set" look
// identical on the car: leave WINGS alone and it is c2, and the player has no
// way to tell that from having chosen it. Surfaces are read from car3d.js —
// keep them true to the code, not to the label.
const LIV_ROW_HINT = {
  c1: "PRIMARY — the bodywork itself: monocoque, nose, sidepods, engine cover.",
  c2: "ACCENT — the second BASE colour. Unset optional rows fall back to this or PRIMARY — not to each other.",
  accent: "DETAIL — trim only (pinstripe, sidepod flash, nose flank spans, floor-edge lip, fin strip) and the keyline round the race number (nose, SPINE SIDE number / code / lockup). The colour you pick is used as-is. Unset = ACCENT, contrast-checked beside the number. Does not recolour stripe, saddle, sun, plate, or marks.",
  stripe: "BODY STRIPE — full spine, nose tip to engine cover. This row only.",
  noseStripe: "NOSE STRIPE — the nose crown only, tip to bulkhead. Layers on top of BODY STRIPE.",
  nose: "NOSE CAP — a painted nose cone. Unset = the bodywork colour.",
  pod: "SIDEPOD — the whole painted sidepod shell, both sides. Intake voids, carbon and separate trim keep their colours. Unset = the bodywork colour.",
  lower: "LOWER BODY — the bodywork below a line along the sidepods at the sponsor board's top edge, carried forward along the chassis side to the nose (pod flanks and undersides, lower chassis; the nose stays PRIMARY). Only bare PRIMARY paint changes: the accent band, board, stripes and caps keep theirs. Ignored under BODY SPLIT L/R. Unset = PRIMARY.",
  upper: "UPPER BODY — the bodywork ABOVE that same sidepod board line (upper chassis / pod flanks above the board; the nose stays PRIMARY). The W17's silver-over-black split. Only bare PRIMARY paint changes. Ignored under BODY SPLIT L/R. Unset = PRIMARY (today's single-colour body above the line).",
  cover: "ENGINE COVER — airbox, roll hoop, cover loft and snorkel. Unset = the bodywork colour. (AIRBOX had its own row and no longer does: it painted a strict subset of these surfaces.)",
  spineTint: "BAND — the SPINE TOP graphic fill on the cover crown, the tail top, the centreline RIDGE, and the saddle's flank half when SADDLE is unset. The colour you pick is used as-is. Unset = SECONDARY, else PRIMARY, checked against ENGINE COVER — never BODY STRIPE or DETAIL.",
  saddleTint: "SADDLE — the shoulder shelf and upper-flank saddle block, and the SPINE SIDE shoulder / rake fills. The colour you pick is used as-is. Unset = BAND under SADDLE or SADDLE WRAP.",
  sideTint: "FLANK FILL — every SPINE SIDE colour FILL on the cover flank (BAND, SASH, RIBBON strip, SLASH, RAKE, SHOULDER, STARFIELD dots), ALONE. A separate zone from BAND: with SPINE TOP on SADDLE the band paints the flank these sit on, so one colour cannot serve both. The colour you pick is used as-is. Unset = derived against the flank; RAKE and SHOULDER borrow SADDLE first.",
  sunTint: "SUN — the WRAP design's sun disc, over the crown, both cover flanks and the airbox. Its own row because BAND used to paint it too: one field meant a band on most SPINE TOP designs and the sun on WRAP. The colour you pick is used as-is. Unset = the mark's plate / SECONDARY against ENGINE COVER.",
  bandTint2: "2ND BAND — the TRICOLOUR design's second band. Only one of its two bands was ever choosable and the other was derived, which is how a tricolour could come out one colour repeated. The colour you pick is used as-is. Unset = derived against the cover and the first band.",
  plateTint: "PLATE — the board SPINE SIDE's PLATE / TITLE designs paint on. The colour you pick is used as-is. Unset = SECONDARY, contrast-checked against the flank — never BODY STRIPE. Lettering auto-inks.",
  wing: "WINGS — the front and rear FLAPS. Unset = ACCENT.",
  rearWing: "REAR WING — the rear mainplane block. Unset = ACCENT.",
  crestStyle: "CREST — TEAM keeps the team's own mark; the others are original emblems (shield, roundel, wings, arrow, star, bolt, laurel, chevrons, diamond, gear, crown, flag, flame) worn wherever the mark sits: nose, cover, fin and flanks.",
  crestTone: "CREST TONE — the emblem's two colours: TEAM as picked for this paint, SWAP trades them, MONO paints the silhouette in one.",
  crestFrame: "CREST FRAME — a backing behind the emblem: DISC, SHIELD or BADGE plate in the second colour, or a RING keyline. NONE draws it bare.",
  endplate: "ENDPLATES — the front-wing endplates and the rear-wing endplate bodies. Unset = the secondary body colour at the front, dark at the rear.",
  fin: "TAIL FIN — the shark-fin plate. The colour you pick is used as-is (even under FIN HANDOFF CONTRAST). Unset = ACCENT, or a contrast-derived colour when HANDOFF is CONTRAST. Needs a FIN SHAPE other than NONE.",
  finArt: "TAIL GRAPHIC — fin motif / badge ink. The colour you pick is used as-is. Unset = first base colour that clears the fin plate.",
  halo: "HALO — the cockpit halo loop.",
  logo: "TEAM LOGO — the dominant shape of the team mark everywhere it is drawn: crown, fin badge, SPINE SIDE logo/emblem/lockup, the WRAP design's flank bull, the livery tile, garage wall. The colour you pick is used as-is (no contrast override). Lettering (numbers, wordmarks) auto-contrasts; it is not this row.",
  logo2: "LOGO DETAIL — the mark's second shape (shield, disc, traced layer, or island), named per team. One-loop marks have no such row. The colour you pick is used as-is. Authored plates reach the flank logo/emblem too.",
  logo3: "OUTLINE — a rim around the mark only, in the colour you pick. Off by default.",
  patternPlacement: "DESIGN AREA — new spine patterns cover the crown/tail or continue over the shoulders.",
  patternSide: "WRAP SIDES — both cover flanks, or just the chosen side; crown remains painted.",
  patternWidth: "DESIGN WIDTH — coverage across the crown and flank, as a percentage.",
  patternRepeat: "REPEATS — density of repeated shapes or lines on the cover.",
  patternOffset: "SIDE OFFSET — shift the new spine pattern across the cover.",
  patternTaper: "TAIL TAPER — narrow the pattern toward the rear of the cover.",
  patternOpacity: "OPACITY — transparency of the new spine artwork over its base paint.",
  patternRotation: "ROTATION — turn the artwork within its painted area. Wrap sides remain aligned with the crown.",
  patternStretch: "LENGTH STRETCH — compress or extend the artwork along the engine cover.",
  patternWeight: "LINE WEIGHT — thickness of contour, honeycomb, wave, herringbone, circuit and speed-line strokes, and of the keylines on the tartan, bordered-stripe, spearhead, deck-split and keyline-split layouts.",
  decalNoseTip: "NOSE TIP — the cap on the last 280 mm of the nose: the NOSE CAP colour when set, else the accent.",
  decalCockpit: "COCKPIT SIDE — the driver's three-letter code beside the cockpit.",
  decalPodTop: "SIDEPOD TOP — the main sponsor along the top of each sidepod.",
  decalHalo: "HALO TOP — a sponsor along the halo's crown bar (not shown under a faired or fenced halo).",
  patternKey: "KEYLINE — which colour paints the keylines of the tartan, bordered-stripe, spearhead, deck-split and keyline-split layouts, and the tricolour's middle band. AUTO keeps each layout's own pick.",
  patternTint: "DESIGN COLOUR — adjustable artwork on the crown and selected cover flanks. Unset = ACCENT.",
  patternSecond: "SECOND DESIGN COLOUR — two-colour patterns, including gradients, waves, sunbursts, scallops, herringbone, circuits, shards and pixel fade. Unset = PRIMARY.",
  coverFinish: "COVER FINISH — painted engine cover and airbox; INHERIT uses FINISH. Carbon and intake surfaces stay unchanged.",
  wingFinish: "WING FINISH — painted front and rear wing assemblies, including moving flaps. Carbon stays carbon.",
  haloFinish: "HALO FINISH — the painted halo; INHERIT uses FINISH.",
  podFinish: "SIDEPOD FINISH — the painted sidepods; INHERIT uses FINISH. Carbon and intake surfaces stay unchanged.",
  finFinish: "FIN FINISH — the painted shark fin; INHERIT uses FINISH. Needs a FIN SHAPE other than NONE.",
  mirrorFinish: "MIRROR FINISH — the painted mirror housings; INHERIT uses FINISH. Mirror glass is untouched.",
  mirrorTint: "MIRROR HOUSING — the painted mirror stalks and housings. Unset = the stock dark carbon housing.",
  rimTint: "RIM — the wheel rim colour on all four wheels. Unset = the BRAKES part's rim colour.",
  rimFinish: "RIM FINISH — the rim lip, spokes and hub boss on all four wheels: CHROME or GOLD-with-RIM rims. INHERIT = bare metal.",
  floorTint: "FLOOR EDGE — the floor edge rails, floor fences and bargeboard vanes. Unset = bare carbon.",
  floorFinish: "FLOOR FINISH — the floor edge, fences and bargeboards; INHERIT uses FINISH on a painted floor, bare carbon otherwise.",
  suspTint: "SUSPENSION — the wishbones, pushrods and rockers. Unset = the suspension part's dark carbon.",
  suspFinish: "SUSPENSION FINISH — the suspension arms; INHERIT uses FINISH on painted arms, bare carbon otherwise.",
  ductFinish: "BRAKE DUCT FINISH — the duct bodies and scoops; inlet mouths stay dark. INHERIT keeps bare carbon unless BRAKE DUCTS has a colour, then uses FINISH.",
  deflectorFinish: "DEFLECTOR FINISH — over-wheel planes and stalks on wheel parts that fit them. INHERIT keeps bare carbon unless DEFLECTORS has a colour, then uses FINISH.",
  cockpitFinish: "COCKPIT SURROUND FINISH — headrest and painted bolsters. Harness, instruments and metal controls stay unchanged. INHERIT uses FINISH on paint and keeps bare carbon.",
  boardFinish: "NUMBER BOARD FINISH — the rear-wing number board; INHERIT uses FINISH. The number keeps its inked patch.",
  ductTint: "BRAKE DUCTS — the brake duct bodies and scoops; the inlet mouths stay dark. Unset = carbon.",
  deflectorTint: "DEFLECTORS — the over-wheel deflector planes and stalks (when the WHEELS part fits them). Unset = carbon.",
  cockpitTint: "COCKPIT SURROUND — the headrest pad and the cockpit-side bolsters. Unset = dark pad, PRIMARY bolsters.",
  gripTint: "GRIPS — the steering-wheel hand grips, seen from the cockpit camera. Unset = black rubber.",
  noseFinish: "NOSE FINISH — every painted surface ahead of the nose bulkhead (cone, cap, nose stripes); INHERIT uses FINISH.",
  boardTint: "NUMBER BOARD — the rear-wing endplate board behind the race number. Unset = PRIMARY. The number keeps its own inked patch.",
  exhaustTint: "EXHAUST HEAT — the heat-tinted exhaust tip. Unset = the FUEL part's flame colour.",
  caliperTint: "CALIPER — the brake caliper colour on all four wheels. Unset = the BRAKES part's caliper colour.",
  sidewallInk: "SIDEWALL INK — the lettering ink on the tyre sidewall; the compound band keeps its colour. Unset = the stock dark lettering.",
  helmetBase: "HELMET BASE — the helmet shell colour. Unset = the driver's own design.",
  helmetAccent: "HELMET ACCENT — the helmet's stripe and cap colour. Unset = the driver's own design.",
  helmetStyle: "HELMET — TEAM keeps the driver's own design; other styles repaint it from HELMET BASE and ACCENT.",
  finish: "FINISH — the whole-car paint surface. Choose a sheen, texture or colour-shifting effect; regional INHERIT buttons follow this choice.",
  wingCarbon: "WING FLAPS — paint, or exposed carbon on every flap front and rear. Carbon overrides the WINGS and REAR WING colours.",
  numFont: "NUMBER FONT — the race number's typeface, on the nose and wherever a badge carries it.",
  sponsors: "SPONSORS — which set of names the car carries. CLEAN paints none, which also greys every spine design that writes a sponsor name (TOP wordmark, SIDE wordmark/duo/title).",
  aeroShape: "AERO SHAPE — front/rear wing and aero package appearance. FITTED follows your installed AERO part. Looks only; performance and fitted parts stay unchanged.",
  floorShape: "FLOOR SHAPE — floor and diffuser appearance. FITTED follows your installed FLOOR part. Looks only; performance and fitted parts stay unchanged.",
  bodyStyle: "BODY — the chassis silhouette. TEAM keeps this car's own shape; concept bodies reshape the nose, sidepods and engine cover. Looks only — performance stays the same.",
  finShape: "FIN SHAPE — the shark-fin blade. NONE removes it, and with it the fin's paint, graphic, style and badge. Every 2026 team car runs NONE.",
  finStyle: "TAIL STYLE — the motif painted on the fin.",
  finBadge: "FIN BADGE — what the fin carries: the mark, the race number, the driver code, or nothing.",
  spineLogo: "SPINE TOP — what the engine-cover CROWN carries, painted on bare body colour.",
  coverBind: "COVER BIND — how crown and flank zones couple. INDEPENDENT = each zone free; SADDLE WRAP = saddle block spans crown shoulders and upper flanks; SPINE ONLY = crown/ridge accent only, shoulders stay cover.",
  finHandoff: "FIN HANDOFF — how the fin meets the cover block. MATCH = fin uses TAIL FIN (or ACCENT); CONTRAST = when TAIL FIN is unset, derive a colour that clears the crown/saddle block (authored TAIL FIN still wins); HARD CUT = fin ignores crown graphic continuation at the fin root.",
  tcam: "T-CAM — the camera housing colour. AUTO is the real rule: car 1 black, car 2 yellow.",
  coverVents: "COVER VENTS — cooling slits cut into the engine cover. Geometry, not paint.",
  spineHeight: "SPINE HEIGHT — how tall the cover crown runs behind the roll hoop. DORSAL is the fin-less 2026 look every team uses.",
  spineSide: "SPINE SIDE — what the cover FLANK carries, both sides: number, mark, code, number plate, wordmark, duo, ribbon, lockup, title board, emblem, or a colour fill (band, sash, slash, rake, shoulder, starfield — SIDE TINT paints those).",
  bodySplit: "BODY SPLIT — paint the body LEFT (primary) / RIGHT (secondary). Cadillac's black/white launch car.",
};
// `liv` is a saved livery for edit/copy, or a bare {c1,c2} for a new one: an
// absent colour becomes "" (no paint) and an absent pill its own default.
function livDraftFrom(liv, name) {
  const src = (typeof Liveries !== "undefined" && Liveries.migratePaint)
    ? Liveries.migratePaint(Object.assign({}, liv || {})) : (liv || {});
  const d = { name, c1: rgbToHex(src.c1), c2: rgbToHex(src.c2) };
  for (const k of LIV_DRAFT_COLORS) d[k] = src[k] ? rgbToHex(src[k]) : "";
  for (const k in LIV_DRAFT_PILLS) d[k] = src[k] || LIV_DRAFT_PILLS[k];
  return d;
}

// THE PREVIEW IS THE SAVE (livery editor audit 2026-10-18, D1). The editor previews
// a draft under a custom id, as SAVE & FIT stores it, so the team marks on screen are
// the marks you get. A paint job started from the team's OWN scheme (NEW, or a copy of
// Team Livery) would then lose the brand colours that scheme resolves its mark to
// (Ferrari's yellow shield went white on save), so they are written into the mark
// rows instead: visible, editable, saved. mark → logo, plate → logo2 reproduces the
// team's own atlas exactly on every team (livery-design.test.mjs).
function livDraftFromOwn(src, name, teamId) {
  const d = livDraftFrom(src, name);
  const LTn = typeof LiveryTex !== "undefined" ? LiveryTex : null;
  if (!LTn || !LTn.markPalette || !LTn.markSlots) return d;
  const slots = LTn.markSlots(teamId);
  if (slots[0] && slots[0].label === "EMBLEM TINT") return d;   // an uploaded emblem: a tint is not its look
  const own = Object.assign({}, src, { id: "default" });
  const pal = LTn.markPalette(teamId, own, [own.cover || own.c1], false);
  if (!d.logo && pal.mark) d.logo = rgbToHex(pal.mark);
  if (!d.logo2 && pal.plate && slots.some((x) => x.key === "logo2")) d.logo2 = rgbToHex(pal.plate);
  return d;
}

// THE REVERSE, and the ONLY one: the SAVE and livePreviewDraft both build
// through it, so the car you are LOOKING at while dragging a colour and the
// livery you get on SAVE & FIT cannot be assembled by different code.
//
// One rule, two callers. A colour is written when it is set; a pill when it
// differs from its own default — which is what keeps a saved livery sparse
// (and the garage file small). `keepNull` is the only difference: the live
// preview needs every key PRESENT so resolveLivery's draft branch can read a
// null and paint the fallback, while the stored livery omits them.
function livDraftTo(d, keepNull) {
  const out = {};
  for (const k of LIV_DRAFT_COLORS) {
    const v = d[k] ? hexToRgb(d[k]) : null;
    if (v || keepNull) out[k] = v;
  }
  for (const k in LIV_DRAFT_PILLS) {
    const v = d[k] && d[k] !== LIV_DRAFT_PILLS[k] ? d[k] : null;
    if (v || keepNull) out[k] = v;
  }
  return out;
}

function csTabId(id) { return `cs-tab-${String(id).replace(/[^a-z0-9_-]/gi, "-")}`; }

// SHOW THE PART YOU JUST FITTED. Every catalog category changes the mesh
// (js/car/parts.js: each option carries a `visual` recipe), but a turntable
// left at whatever angle it is on makes an airbox swapped on a car facing away,
// or a caliper changed behind a sidepod, read as "nothing happened". One preset per
// category, chosen for where its parts live on the car; the existing camera
// bar presets, so a pick lands on exactly what SIDE or REAR would. Same idiom
// as the LIVERY tab framing FRONT: the preset stops the turntable, and SPIN or
// RESET hands it back. TEAM, SETUP and LIVERY are not parts and have no entry.
const CAT_VIEW = {
  engine: "hero",        // airbox, sidepods, engine cover: rear three-quarter
  aero: "wingRear",      // the flap and DRS, orbiting the rear wing
  suspension: "front",   // arms, pushrods and wishbones read head-on
  brakes: "side",        // calipers, ducts, rotors
  tyres: "side",
  wheels: "side",
  ers: "hero",           // LEDs, pack blister and conduit on the cover
  gearbox: "rear",       // casing strakes, fin, louvres
  fuel: "hero",          // filler, breather and hatch on the spine
  exhaust: "rear",
  floor: "side",         // fences, plank, edge lip
  cockpit: "front",      // halo, screen, mirrors
  model: "hero",         // F2/F3/GT PARTS: wings, bodywork and rims at once
};
// The livery editor's area tabs (AREAS, js/garage/livery-design-editor.js) get the same. There is no close
// helmet view, so HELMET takes the nearest one, FRONT. An area not listed is seen from "hero".
const LIV_VIEW = { body: "side", wings: "wingRear", fin: "rear", cockpit: "front", wheels: "side", running: "side", helmet: "front" };
// One draft's camera: it follows the tabs until the player moves it, then it is theirs, a sheet rebuild included.
let livCam = { draft: null, pose: "" };
function livCamera(draft) {
  if (livCam.draft !== draft) livCam = { draft, pose: "" };
  const c = G.setupCam, pose = () => [c.spin, c.az, c.el, c.dist, c.pan].join();
  return (area) => {
    if (surfaceControls) GarageSurfaceInspection.end();   // a timed INSPECT view is not a manual turn
    if (livCam.pose && pose() !== livCam.pose) return;
    framePreset(LIV_VIEW[area] || "hero");
    livCam.pose = pose();
  };
}
function framePreset(name) {
  // click() rather than a direct camera call: a display:none stack (narrow
  // landscape) still runs the handler, so the preset works on every layout.
  const b = document.querySelector(`#cs-stack [data-cs-view="${name}"]`);
  if (!b) return;
  // But click() replays that button's WHOLE handler, its uiTick included — so
  // fitting a part sounded twice: uiSelect for the fit, then uiTick for the
  // camera that followed it. The camera move is a CONSEQUENCE of the click, not a second
  // click, so it gets no voice of its own. Muting across the synthetic click
  // beats deleting the handler's uiTick: a REAL press of that button still has
  // to sound. click() dispatches synchronously, so the window is one statement.
  const was = G.soundOn;
  try { G.soundOn = false; b.click(); } finally { G.soundOn = was; }
}
// #6508: a tab switch changes no state, so a pane built earlier this visit is
// parked off-DOM and moved back instead of a full buildSetup (LIVERY was 31–45 ms
// per revisit at 852×393). Any other buildSetup is a state change: it drops them all.
// The key is checked again on restore, so in-place edits a build missed still rebuild.
// SETUP is never parked (its sliders change the part panes' tune mods in place), nor
// the paint editor (it owns surface controls and a live preview).
const csPanes = new Map();   // cat id -> { key, grid, nodes }
let csPaneKeep = false, csBuilt = null, csViewGen = 0, modelPane, modelPick = [];
// A resize (rotation, DPR, zoom) re-fits the livery swatches. Counted, not read:
// innerWidth after the park forced a layout (47 ms over 6 clicks at 852x393).
if (typeof addEventListener === "function") addEventListener("resize", () => csViewGen++);
// `cat` scopes the inputs only one pane draws (the livery search, TEAM's look chips), so an
// in-place edit on one pane leaves the others' parked keys valid (#13027 m2).
function csPaneKey(team, cat) {
  return JSON.stringify([team.id, G.driverIdx, getTeamParts(team.id), getLiveryId(team.id), getCustomLiveries(team.id).length,
    typeof SetupTune !== "undefined" && SetupTune.get(team.id), G.careerOwned() && Career.data().money, G.unlimitedBudget,
    cat === "livery" && csLivQuery, Parts.legalityKey && Parts.legalityKey(), csViewGen,
    // TEAM's look chips and peer seats; the swatches' font readiness. (Its race and career
    // locks hold for a whole visit, and every visit opens with a buildSetup.)
    cat === "team" && lookRowSpecs().map((r) => r.cur), G.peerSeats && G.peerSeats(), document.fonts && document.fonts.status]);
}
// An in-place edit (livery search, mood pick) keeps its pane valid: re-key it, or the
// park would store the stale key and the next visit rebuild (#13027 m2).
function csRekey() { if (csBuilt) csBuilt.key = csPaneKey(Teams.LIST[G.teamIdx], csBuilt.cat); }
// Parks `from`'s pane, then moves `id`'s back in if its key still holds: true when it did.
function swapCsPane(from, id) {
  const el = $("cs-options"), nodes = [...el.childNodes || el.children];
  el.replaceChildren();
  if (from === "tune") csPanes.clear();
  else if (csBuilt && csBuilt.cat === from && from !== "model" && !(from === "livery" && csLivCreating)) {
    // A one-shot status line ("Could not fit…") belongs to the click that wrote it.
    csPanes.set(from, { key: csBuilt.key, grid: el.classList.contains("cs-liv-grid"),
      nodes: nodes.filter((n) => n.role !== "status") });
  }
  const p = csPanes.get(id);
  // (No editor check here: opening or closing the paint editor is a buildSetup.)
  if (!p || p.key !== csPaneKey(Teams.LIST[G.teamIdx], id)) { csPanes.delete(id); return false; }
  csPanes.delete(id); csBuilt = { cat: id, key: p.key };
  // buildSetup's head, minus the work a state change needs (the key pins the team the
  // build already captured, and the exit chrome only changes on a garage open).
  clearSurfaceControls();
  if (typeof GarageSurfaceInspection !== "undefined") GarageSurfaceInspection.end();
  let on = null;
  for (const tab of $("cs-tabs").querySelectorAll('[role="tab"]')) {
    const a = tab.dataset.csCat === id;
    if (a) on = tab;
    tab.classList.toggle("active", a); tab.setAttribute("aria-selected", a); tab.tabIndex = a ? 0 : -1;
  }
  el.setAttribute("aria-labelledby", csTabId(id));
  el.classList.toggle("cs-liv-grid", p.grid);
  el.append(...p.nodes);
  // The rebuild path's scroll fix-ups, one frame later: in the click they forced a
  // layout of the moved-back pane that the next frame does anyway.
  (typeof requestAnimationFrame === "function" ? requestAnimationFrame : (f) => f())(() => {
    if (csActiveCat !== id) return;
    el.scrollTop = 0;
    on?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  return true;
}
function syncCsCategoryChooser(tabs) {
  const body = $("cs-body");
  if (!body) return;
  let chooser = body.querySelector("#cs-category");
  if (!chooser) {
    chooser = document.createElement("select");
    chooser.id = "cs-category";
    chooser.setAttribute("aria-label", "Garage category");
    chooser.setAttribute("aria-controls", "cs-options");
    chooser.addEventListener("change", () => activateCsCat(chooser.value, false));
    chooser.addEventListener("keydown", (e) => {
      const options = Array.from(chooser.children), at = options.findIndex((op) => op.value === chooser.value);
      const step = Dom.rovingStep(e, at, options.length);
      const next = step == null ? null : options[step];
      if (!next) return;
      e.preventDefault(); e.stopPropagation();
      activateCsCat(next.value, false);
    });
    body.insertBefore(chooser, tabs);
  }
  chooser.replaceChildren();
  for (const tab of tabs.querySelectorAll('[role="tab"]')) {
    const opt = document.createElement("option");
    opt.value = tab.dataset.csCat;
    opt.textContent = tab.querySelector(".cs-tab-lbl").textContent;
    chooser.appendChild(opt);
  }
  chooser.value = csActiveCat;
}

function activateCsCat(id, focus) {
  if (csActiveCat !== id) {
    const from = csActiveCat;
    csActiveCat = id;
    const chooser = $("cs-body")?.querySelector("#cs-category");
    if (chooser) chooser.value = id;
    // a pending tune's refresh closure must not outlive its pane (#6864)
    if (from === "tune") tuneExperiments.flush();
    if (from === "model") modelPane?.leave();
    // Browse section previews this category, then restores the original tab.
    // A preview must not persist a tab choice or move the player's camera.
    const preview = $("screen-arranger")?.open;
    if (!preview) {
      store.set("garageTab", id);
      if (G.soundOn) GameAudio.uiTick();
      if (id === "livery") livCam.pose = "";   // the other tab framed the car: an open editor frames its area again
    }
    if (!swapCsPane(from, id)) {
      csPaneKeep = true;
      try { buildSetup(); } finally { csPaneKeep = false; }
      const pane = $("cs-options"); if (pane) pane.scrollTop = 0;
    }
    // LIVERY is about the wall crest as much as the paint chips: frame FRONT
    // on the category change only, never again while the tab stays open.
    if (!preview) {
      if (id === "livery") { if (!csLivCreating) framePreset("front"); }
      else if (CAT_VIEW[id]) framePreset(CAT_VIEW[id]);
    }
  }
  if (focus) {
    const tab = document.getElementById(csTabId(id));
    if (tab) {
      tab.focus();
      tab.scrollIntoView({ block: "nearest", inline: "center" });
    }
  }
}

function csTabKey(id, e) {
  const tabs = Array.from($("cs-tabs").querySelectorAll('[role="tab"]'));
  const at = tabs.findIndex((tab) => tab.dataset.csCat === id);
  let next = null;
  if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (at + 1) % tabs.length;
  else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (at - 1 + tabs.length) % tabs.length;
  else if (e.key === "Home") next = 0;
  else if (e.key === "End") next = tabs.length - 1;
  if (next == null || !tabs[next]) return;
  e.preventDefault(); e.stopPropagation();
  activateCsCat(tabs[next].dataset.csCat, true);
}

/* A SIGNATURE part's name is its works (a place) and then the part:
   "Enstone Aero Kit", "Neuburg Brake Pack". Under a tab that already says AERO
   or BRAKES the place is the one word the rail can spare, and a width that
   ellipsises the subtitle kept exactly that word: a full signature build read
   "Kannapolis…" under every tab (layout audit, desktop-narrow / iPad
   landscape, 2026-09-30). The rail shows the part; the tab's aria-label and
   the option list keep the full name. Only a whole works name goes: dropping
   the first word made "Keynes Floor" and "PU" (#16029 R11). */
const WORKS = /^(Milton Keynes|Brackley|Maranello|Woking|Enstone|Viry|Faenza|Kannapolis|Grove|Silverstone|Lagonda|Neuburg|Detroit|Cadillac) /;
function tabSub(opt) {
  if (!opt) return "";
  return opt.tag === "SIGNATURE" ? String(opt.label || "").replace(WORKS, "") : opt.label;
}

function pseudoTab(id, label, sub, flagged, spoken) {
  const tab = mk("button", "cs-tab" + (csActiveCat === id ? " active" : "") + (flagged ? " upgraded" : ""));
  tab.dataset.csCat = id;
  tab.id = csTabId(id);
  tab.setAttribute("role", "tab");
  tab.setAttribute("aria-controls", "cs-options");
  tab.setAttribute("aria-selected", csActiveCat === id ? "true" : "false");
  tab.tabIndex = csActiveCat === id ? 0 : -1;
  const lbl = mk("span", "cs-tab-lbl"); lbl.textContent = label;
  const cur = mk("span", "cs-tab-cur"); cur.textContent = sub || "";
  tab.append(lbl, cur);
  tab.setAttribute("aria-label", (spoken || sub) ? label + " — " + (spoken || sub) : label);
  tab.onclick = () => activateCsCat(id, false);
  tab.onkeydown = (e) => csTabKey(id, e);
  return tab;
}

function csLabel(text) {
  const h = mk("h3", "sel-label");
  h.textContent = text;
  return h;
}

// GARAGE / CREW / LIGHTING — the room around the car. One chip row per look
// table: GaragePrims.LOOKS (room), GarageCrew.LOOKS (crew that meets the car),
// GarageScene.MOODS (light rig). The scene modules apply and save the pick
// (apex26.garageLook / crewLook / garageMood); a row whose module is absent is
// skipped. Crew and mood tables are bare ids, so their names live here.
const CREW_NAMES = { classic: "CLASSIC", sculpted: "SCULPTED", pitstop: "PIT STOP", workshop: "WORKSHOP", welcome: "WELCOME" };
const MOOD_NAMES = { shipped: "STANDARD", broadcast: "BROADCAST", night: "NIGHT", showroom: "SHOWROOM", daylight: "DAYLIGHT",
  inspection: "INSPECTION", goldenhour: "GOLDEN HOUR", endurance: "ENDURANCE", podium: "PODIUM", rain: "RAIN DAY", neon: "NEON NIGHT" };
function lookRowSpecs() {
  const out = [];
  if (typeof GaragePrims !== "undefined" && GaragePrims.LOOK_IDS)
    out.push({ label: "GARAGE", key: "room", ids: GaragePrims.LOOK_IDS, cur: GaragePrims.lookId(),
      name: (id) => (GaragePrims.LOOKS[id] ? GaragePrims.LOOKS[id].label.toUpperCase() : "TEAM BAY"),
      apply: (id) => { GaragePrims.setLook(id); } });
  if (typeof GarageCrew !== "undefined" && GarageCrew.LOOKS)
    out.push({ label: "CREW", key: "crew", ids: GarageCrew.LOOKS, cur: GarageCrew.look(),
      name: (id) => CREW_NAMES[id] || id.toUpperCase(), apply: (id) => { GarageCrew.setLook(id); } });
  if (typeof GarageScene !== "undefined" && GarageScene.MOODS && GarageScene.setMood)
    out.push({ label: "LIGHTING", key: "mood", ids: Object.keys(GarageScene.MOODS), cur: GarageScene.mood(),
      name: (id) => MOOD_NAMES[id] || id.toUpperCase(), apply: (id) => { GarageScene.setMood(id); } });
  return out;
}
function buildLookRows(optsEl) {
  for (const { label, key, ids, cur, name, apply } of lookRowSpecs()) {
    optsEl.appendChild(csLabel(label));
    const row = document.createElement("div");
    row.className = "chip-row"; row.id = "cs-look-" + key;
    row.setAttribute("role", "group"); row.setAttribute("aria-label", "Garage " + label.toLowerCase());
    let selected = cur;
    for (const id of ids) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "sel-chip" + (id === cur ? " active" : "");
      b.setAttribute("aria-pressed", id === cur ? "true" : "false");
      b.dataset.csLook = key + ":" + id;
      b.textContent = name(id);
      b.onclick = () => {
        if (id === selected) return;
        apply(id);
        if (G.soundOn) GameAudio.uiTick();
        // Lighting is read live by the scene. Keep the controls and focused
        // button instead of rebuilding the whole setup sheet for a mood pick.
        if (key === "mood") {
          selected = id;
          for (const peer of row.children) {
            const active = peer === b;
            peer.classList.toggle("active", active);
            Dom.paintPressed(peer, active);
          }
          b.focus({ preventScroll: true });
          csRekey();
          return;
        }
        buildSetup();
        $("cs-options")?.querySelector(`[data-cs-look="${key}:${id}"]`)?.focus({ preventScroll: true });
      };
      row.appendChild(b);
    }
    optsEl.appendChild(row);
  }
}

// WORK ON CAR pauses the running race without changing its state.
function pitLocked() { return G.state === "race"; }

// TEAM & DRIVER — who the car belongs to.
//
// The garage owns this, so the title-screen GARAGE route can say whose car it
// is, not only fit parts and choose a paint job, and "who you are" is not
// buried inside a track picker. Both controls write straight to the store on
// click, as the select screen does — picking here IS picking your entry for
// the next race.
function buildTeamOptions(optsEl, team) {
  const careerLocked = typeof Career !== "undefined" && Career.inCareer && Career.inCareer();
  const identityLocked = () => pitLocked() || careerLocked;
  const lockReason = pitLocked() ? "Race identity is fixed while working on the active car" : "Your team is fixed by your active career contract";
  // The seat has its own reason: the team's line on every driver chip read as noise (#14019 N7).
  const driverLockReason = pitLocked() ? lockReason : "Your seat is fixed by your active career contract";
  optsEl.appendChild(csLabel("TEAM"));

  const card = mk("button", "team-card");
  card.id = "cs-team-card";
  card.setAttribute("aria-haspopup", "dialog");
  card.disabled = !!identityLocked();
  if (identityLocked()) card.title = lockReason;
  const body = mk("span", "tm-body");
  const name = mk("span", "tm-name"); name.textContent = team.name;
  const sub = mk("span", "tm-sub");
  sub.textContent = [team.short, team.engine].filter(Boolean).join(" · ");
  body.append(name, sub);
  const chev = mk("span", "tm-chev");
  chev.textContent = "▾"; chev.setAttribute("aria-hidden", "true");
  card.append(teamSwatch(team), body, chev);
  card.onclick = () => { if (identityLocked()) return; if (G.soundOn) GameAudio.uiSelect(); setTeamPicker(true, () => csLivCreating && csLivDirty?.()); };
  optsEl.appendChild(card);

  optsEl.appendChild(csLabel("DRIVER"));
  const row = mk("div", "chip-row");
  row.id = "cs-driver";
  row.setAttribute("role", "group"); row.setAttribute("aria-label", "Driver");
  const drivers = careerLocked && Career.gridDrivers?.(team) || team.drivers;
  drivers.forEach((d, i) => {
    const b = document.createElement("button");
    const taken = (G.peerSeats ? G.peerSeats() : [])
      .some((s) => s.team === team.id && s.driver === i);
    b.className = "sel-chip" + (i === G.driverIdx ? " active" : "");
    b.disabled = taken || !!identityLocked();
    if (taken) b.title = "Taken by the other player";
    else if (identityLocked()) b.title = driverLockReason;
    b.setAttribute("aria-pressed", i === G.driverIdx ? "true" : "false");
    b.dataset.csDriver = String(i);
    // Legends park an unsourced number at 1 (select-screen driverLabel's rule): no "#1" there.
    const num = team.legends && !(d.num > 1) ? "" : `#${d.num} `;
    // A career driver races in this seat under their own name: the chip says YOU, not the grid driver's.
    const you = careerLocked && i === G.driverIdx;
    b.textContent = you ? (d.num > 0 ? `YOU (car ${d.num} seat)` : "YOU") : `${num}${d.name}${taken ? "  · TAKEN" : ""}`;
    if (you) b.setAttribute("aria-label", `You, in ${d.name}'s car ${d.num > 0 ? d.num + " " : ""}seat`);
    b.onclick = () => {
      if (taken || identityLocked() || i === G.driverIdx) return;
      G.driverIdx = i; store.set("driver", i);
      if (G.soundOn) GameAudio.uiTick();
      buildSetup();
      $("cs-options")?.querySelector(`[data-cs-driver="${i}"]`)?.focus({ preventScroll: true });
    };
    row.appendChild(b);
  });
  optsEl.appendChild(row);

  const editRow = mk("div", "sel-edit-row");
  const edit = mk("button", "sel-edit");
  edit.id = "cs-customize";
  edit.textContent = "✎ EDIT MY TEAM";
  edit.disabled = pitLocked();
  if (pitLocked()) edit.title = lockReason;
  edit.onclick = () => { if (pitLocked()) return; if (G.soundOn) GameAudio.uiSelect(); openCustomize(); };
  editRow.appendChild(edit);
  optsEl.appendChild(editRow);
  buildLookRows(optsEl);

  // THE GARAGE FILE — parts, liveries, setup sheets and an invented team, for
  // every team, saved out and read back in. It lives HERE rather than beside
  // the settings file in SETTINGS because this is where a player manages the
  // things it carries. The row is built fresh on every rebuild of this tab
  // (js/ui/settings-export.js garageRow), which is why nothing is cached.
  if (typeof SettingsExport !== "undefined" && SettingsExport.garageRow) {
    const row = SettingsExport.garageRow();
    if (row) { optsEl.appendChild(csLabel("GARAGE FILE")); optsEl.appendChild(row); }
  }
  // Share-a-code (player-a11y slice 4): pasteable APXS/APXL for this team's
  // setup sheet and active livery. JS-built chips — no new shell nodes.
  if (typeof ShareCode !== "undefined" && ShareCode.encode) {
    const team = Teams.LIST[G.teamIdx];
    if (team) {
      optsEl.appendChild(csLabel("SHARE CODE"));
      const shareRow = mk("div", "sel-edit-row");
      shareRow.id = "cs-share-code-row";
      const sc = (id, label, kind) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "sel-chip"; b.id = id; b.textContent = label;
        b.onclick = () => {
          let payload = null;
          if (kind === "setup" && typeof SetupTune !== "undefined") {
            payload = { team: team.id, tune: SetupTune.get(team.id) };
          } else if (kind === "livery") {
            const idLiv = getLiveryId(team.id);
            const customs = getCustomLiveries(team.id) || [];
            const liv = customs.find((l) => l && l.id === idLiv) || null;
            payload = { team: team.id, id: idLiv, livery: liv || undefined };
          }
          const encoded = ShareCode.encode(kind, payload);
          // A refused copy shows the code in a selectable line after the chip (#14418). GhostChallengeCard rides
          // LAZY_RESULTS_SHEET, which a garage visit may not have loaded; until it has, there is no line to clear.
          const paint = (ok, word) => {
            if (typeof GhostChallengeCard !== "undefined") GhostChallengeCard.copyResult(b, ok, encoded.code, label, word);
            else b.textContent = ok ? word : label;
          };
          if (!encoded.ok) { paint(true, "UNAVAILABLE"); return; }
          const done = (ok) => {
            if (ok) return paint(true, "COPIED");
            return GameResults.ensureLoaded().then((ready) => paint(!ready, "UNAVAILABLE"));
          };
          ApexClipboard.write(encoded.code).then(done, () => done(false));
        };
        return b;
      };
      shareRow.append(sc("cs-share-setup", "COPY SETUP CODE", "setup"),
        sc("cs-share-livery", "COPY LIVERY CODE", "livery"));
      optsEl.appendChild(shareRow);
    }
  }
}

// BACK stays only when DONE is a different door (the #select picker's forward button, whatever it is labelled).
// Title / career / pit / lobby: the labelled dismiss is the one foot action.
function syncGarageExitChrome() {
  const root = $("carsetup"), done = $("cs-done");
  if (!root || !done) return;
  if (done.dataset.door === "select") root.removeAttribute("data-cs-exit");
  else root.setAttribute("data-cs-exit", "one");
}

function buildSetup() {
  syncModel();
  clearSurfaceControls();
  if (typeof GarageSurfaceInspection !== "undefined") GarageSurfaceInspection.end();
  syncGarageExitChrome();
  const team = Teams.LIST[G.teamIdx];
  // A draft is ONE team's paint: after a team pick it would SAVE & FIT onto the new team.
  if (csLivCreating && csLivTeamId !== team.id) discardLivDraft();
  tuneExperiments.capture(team);
  const parts = getTeamParts(team.id);

  // Remap any saved exclusive option this team can't use onto its universal
  // equivalent (Parts._resolve's peer). Deleting fell through to DEFAULTS and
  // made a locked sig_rb_street photograph as medium instead of supersoft.
  // Only the PERMANENT locks (supplier / team) remap: an era ban is read with the
  // legality suspended (CareerAiDev.worksSetup's pattern), so opening the garage
  // under a ban never deletes a fitted part that comes back when the era lapses.
  let partsChanged = false;
  const legalFn = Parts.legality ? Parts.legality() : null, legalKey = legalFn ? Parts.legalityKey() : "";
  if (legalFn) Parts.setLegality(null, "");
  try {
    for (const cat of Parts.CATALOG) {
      const selId = parts[cat.id];
      if (selId) {
        const opt = cat.options.find((o) => o.id === selId);
        if (opt && !Parts.isOptionAvailable(opt, team)) {
          const eq = opt.equivalent
            && cat.options.find((o) => o.id === opt.equivalent
              && Parts.isOptionAvailable(o, team));
          if (eq) parts[cat.id] = eq.id;
          else delete parts[cat.id];
          partsChanged = true;
        }
      }
    }
  } finally { if (legalFn) Parts.setLegality(legalFn, legalKey); }
  if (partsChanged) saveTeamParts(team.id, parts);

  const owned = G.careerOwned();
  const cap = owned ? Career.budget() : Parts.freeBudget(team);
  const unlimited = !owned && G.unlimitedBudget;

  const spent = Parts.getCost(parts, team);
  const remaining = cap - spent;

  const teamEl = $("cs-team");
  teamEl.textContent = team.name.toUpperCase();
  teamEl.title = team.name;

  const budgetEl = $("cs-budget");
  const budgetFill = $("cs-budget-fill");
  const unlimitedBtn = $("cs-unlimited");
  if (budgetEl) {
    if (unlimited) {
      budgetEl.textContent = "FREE BUILD — no budget limit";
      budgetEl.className = "unlimited";
    } else if (owned) {
      // Two nowrap spans so a narrow header wraps between them, never inside "910 / 910 cr" (#14019 N7).
      const part = (text) => { const sp = document.createElement("span"); sp.style.whiteSpace = "nowrap"; sp.textContent = text; return sp; };
      budgetEl.textContent = "";
      budgetEl.append(part(Career.freeMoney?.() ? "BALANCE UNLIMITED" : `BALANCE ${Career.data().money.toLocaleString()} cr`), " · ",
        part(`FITTED ${spent.toLocaleString()} / ${cap.toLocaleString()} cr`));
      budgetEl.className = remaining < 0 ? "over" : remaining < 100 ? "tight" : "";
    } else {
      budgetEl.textContent = `BUDGET: ${remaining} / ${cap} cr remaining`;
      budgetEl.className = remaining < 0 ? "over" : remaining < 100 ? "tight" : "";
    }
  }
  if (budgetFill) {
    budgetFill.style.transform = unlimited ? "scaleX(0)" : `scaleX(${M4.clamp(spent / cap, 0, 1)})`;
  }
  if (unlimitedBtn) {
    unlimitedBtn.hidden = !!owned;
    unlimitedBtn.textContent = unlimited ? "∞ FREE BUILD: ON" : "∞ FREE BUILD";
    unlimitedBtn.className = "cs-unlimited-btn" + (unlimited ? " on" : "");
  }

  if (!csActiveCat) csActiveCat = store.get("garageTab", "team");
  if ((!PSEUDO_CATS.includes(csActiveCat) && !Parts.CATALOG.some((c) => c.id === csActiveCat))
    || (csActiveCat === "model" && !modelPane)) csActiveCat = "team";
  const activeCat = Parts.CATALOG.find((c) => c.id === csActiveCat);

  // Resolve the currently-fitted option for a category (respecting supplier lock).
  // Mirror Parts._resolve: a locked SIGNATURE shows its equivalent's name
  // (what is actually fitted), not the category default and not the foreign
  // signature label.
  const resolveOpt = (cat) => {
    const id = parts[cat.id] || Parts.DEFAULTS[cat.id];
    const sel = cat.options.find((o) => o.id === id);
    if (sel && Parts.isOptionAvailable(sel, team)) return sel;
    if (sel && sel.equivalent) {
      const eq = cat.options.find((o) => o.id === sel.equivalent
        && Parts.isOptionAvailable(o, team));
      if (eq) return eq;
    }
    return cat.options.find((o) => o.id === Parts.DEFAULTS[cat.id]);
  };

  const tabs = $("cs-tabs");
  tabs.replaceChildren();
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "Garage categories");
  // The two tiers are layout only: a tablist owns tabs and nothing else, so a
  // role=group row cut every tab off from its tablist (axe aria-required-parent;
  // Lighthouse a11y 88 on the Garage, UI hunt 3). data-tier names the row for tests.
  const primaryTabs = document.createElement("div");
  primaryTabs.className = "cs-tab-row";
  primaryTabs.setAttribute("role", "none");
  primaryTabs.dataset.tier = "Performance categories";
  const secondaryTabs = document.createElement("div");
  secondaryTabs.className = "cs-tab-row";
  secondaryTabs.setAttribute("role", "none");
  secondaryTabs.dataset.tier = "Finishing and setup categories";
  tabs.append(primaryTabs, secondaryTabs);
  const appendTab = (id, tab) => (SECONDARY_CATS.has(id) ? secondaryTabs : primaryTabs).appendChild(tab);
  {
    const d = team.drivers[G.driverIdx] || team.drivers[0];
    appendTab("team", pseudoTab("team", "TEAM", d ? d.name.split(" ").pop() : team.short));
  }
  for (const cat of Parts.CATALOG) {
    const cur = resolveOpt(cat);
    appendTab(cat.id, pseudoTab(cat.id, cat.tab || cat.label, tabSub(cur),
                                cur && cur.id !== Parts.DEFAULTS[cat.id], cur ? cur.label : ""));
  }
  appendTab("tune", pseudoTab("tune", "SETUP", SetupTune.isDefault(team.id) ? "WORKS" : "TUNED",
                              !SetupTune.isDefault(team.id)));
  if (modelPane) secondaryTabs.appendChild(pseudoTab("model", modelPane.label, modelPane.sub(), modelPane.custom(), modelPane.sub() + " parts"));
  {
    const custom = getLiveryId(team.id) !== "default";
    appendTab("livery", pseudoTab("livery", "LIVERY", custom ? "CUSTOM" : "DEFAULT", custom));
  }
  syncCsCategoryChooser(tabs);
  // Keep the active chip in the stacked strip's scrollport after a rebuild
  // (portrait / short landscape hide most of the 15 categories off-screen).
  {
    const activeTab = tabs.querySelector('[role="tab"][aria-selected="true"]');
    if (activeTab) activeTab.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  if (!csPaneKeep) csPanes.clear();
  csBuilt = { cat: csActiveCat, key: csPaneKey(team, csActiveCat) };
  const optsEl = $("cs-options");
  optsEl.textContent = "";
  optsEl.setAttribute("role", "tabpanel");
  optsEl.setAttribute("aria-labelledby", csTabId(csActiveCat));
  optsEl.tabIndex = 0;
  // LIVERY adds this grid; TEAM and the part cats must not inherit it.
  // Measured 2026-08-18 Playwright MCP: switching LIVERY → TEAM left
  // `cs-liv-grid` on #cs-options, so #cs-team-card painted 91×64 with
  // `.tm-name` at 14px (`McLaren` / `MCL · Mercedes` truncated).
  optsEl.classList.remove("cs-liv-grid");
  if (csActiveCat === "team")   { buildTeamOptions(optsEl, team);   renderStatBars($("cs-stats-inner"), team); return; }
  if (csActiveCat === "livery") { buildLiveryOptions(optsEl, team); renderStatBars($("cs-stats-inner"), team); return; }
  if (csActiveCat === "tune")   { buildTuneOptions(optsEl, team);   renderStatBars($("cs-stats-inner"), team); return; }
  if (csActiveCat === "model")  { modelPane.build(optsEl);          renderStatBars($("cs-stats-inner"), team); return; }
  const curOpt = resolveOpt(activeCat);
  const curCost = curOpt ? (curOpt.cost || 0) : 0;
  // A stop fits the tyre call, never this row, so mid-race the row is read-only (#15387).
  const tyresLocked = activeCat.id === "tyres" && pitLocked();
  if (tyresLocked) {
    const note = document.createElement("p"); note.className = "adv-help";
    note.dataset.csTyreCall = "";
    note.textContent = G.timeTrial ? "Tyres are locked during a run. Tap END SESSION in your box to change them."   // wear is off: no tyre call
      : "Tyres are locked during a stop: the crew fits your tyre call. Make it before you box, in PAUSE → PIT STRATEGY → NEXT TYRES.";
    optsEl.appendChild(note);
  }
  const showComparison = GarageExperience.partSummary(optsEl, team, parts, activeCat, curOpt,
    typeof SetupTune !== "undefined" ? SetupTune.mods(team.id) : null, unlimited ? Infinity : cap,
    () => framePreset(CAT_VIEW[activeCat.id] || "hero"));
  const factorySetup = Parts.getFactorySetup(team);
  // Cheapest first, so a category reads as the ladder it now is. The CATALOG
  // is in authoring order — McLaren's aero tab ran 0, 80, 40, 60, 0, 50 … 110,
  // 95, 185, and its own signature wing was row 18 of 18. Stable within a
  // price: `slice()` first, and ties keep authoring order.
  const shownOpts = activeCat.options.slice()
    .sort((a, b) => (a.cost || 0) - (b.cost || 0));
  // Independent of the option: computed once, and only if a locked row needs a shortfall.
  let fitCost = -1;
  const fitCostNow = () => fitCost >= 0 ? fitCost
    : (fitCost = Parts.getCost(getTeamParts(team.id), team) - (curOpt ? curOpt.cost || 0 : 0));
  for (const opt of shownOpts) {
    if (!Parts.isOptionAvailable(opt, team)) continue;
    const locked = !Parts.isOptionAvailable(opt, team, owned);
    const active = curOpt && curOpt.id === opt.id;
    const costDelta = (opt.cost || 0) - curCost;
    const wouldExceed = !active && !unlimited && (spent + costDelta > cap);

    const row = document.createElement("button");
    const restricted = opt.supplier || opt.suppliers || opt.team || opt.teams;
    row.className = "cs-opt" + (active ? " active" : "") + (wouldExceed ? " over-budget" : "")
                  + (locked ? " locked" : "") + (restricted ? " exclusive" : "");
    row.setAttribute("aria-pressed", active ? "true" : "false");
    row.dataset.csOpt = opt.id;
    row.dataset.csCat = activeCat.id;
    row.disabled = tyresLocked;
    row.addEventListener("focus", () => showComparison(opt));
    row.addEventListener("pointerenter", (ev) => {
      if (ev.pointerType === "touch" || !matchMedia("(hover: hover) and (pointer: fine)").matches) return;
      showComparison(opt);
    });

    const dot = document.createElement("span"); dot.className = "cs-opt-dot"; row.appendChild(dot);

    const main = document.createElement("div"); main.className = "cs-opt-main";
    const nameRow = document.createElement("div"); nameRow.className = "cs-opt-name";
    nameRow.appendChild(document.createTextNode(Parts.optLabel(activeCat.id, opt)));
    const badges = [];
    // Leads the row: on a wet compound it is the only badge that explains why
    // all four stat chips are pointing down.
    if (opt.wetTread) badges.push(opt.wetTread > 1 ? "WET" : "INTER");
    if (opt.tag) badges.push(opt.tag);
    if (opt.supplier || opt.suppliers) badges.push("SUPPLIER");
    if ((opt.team || opt.teams) && opt.tag !== "SIGNATURE") badges.push("SIGNATURE");   // the tag already says it
    if (!restricted && !opt.tag) badges.push("UNIVERSAL");
    if (factorySetup[activeCat.id] === opt.id) badges.push("FACTORY SETUP");
    if (badges.length) {
      const tg = document.createElement("span");
      tg.className = "cs-opt-tag";
      const band = opt.wetTread && opt.visual && opt.visual.band;
      if (band && band.length >= 3) {
        const r = Math.round(band[0] * 255), g = Math.round(band[1] * 255), b = Math.round(band[2] * 255);
        tg.style.color = "rgb(" + r + "," + g + "," + b + ")";
        tg.style.background = "rgba(" + r + "," + g + "," + b + ",0.18)";
      }
      tg.textContent = badges.join(" · ");
      nameRow.appendChild(tg);
    }
    main.appendChild(nameRow);
    const deltas = statDeltaChips(opt, activeCat.id, team);
    if (deltas) main.appendChild(deltas);
    // The description shows before the part is FITTED: once fitted is the one
    // moment the player no longer needs it to decide.
    if (opt.desc) { const d = document.createElement("div"); d.className = "cs-opt-desc"; d.textContent = opt.desc; main.appendChild(d); }
    row.appendChild(main);

    const cost = document.createElement("span");
    cost.className = "cs-opt-cost" + (locked ? " research" : opt.cost > 0 ? "" : " free");
    cost.textContent = locked ? "RESEARCH · " + (Career.freeMoney?.() ? "FREE" : Career.researchCost(opt).toLocaleString() + " cr")
                     : opt.cost > 0 ? opt.cost + " cr" : "FREE";
    row.appendChild(cost);
    const shortfall = locked && !unlimited ? Math.max(0, fitCostNow() + (opt.cost || 0) - cap) : 0;
    if (shortfall > 0) {
      const why = document.createElement("div"); why.className = "cs-opt-desc";
      why.textContent = "Research only — cannot fit within current cap (" + shortfall.toLocaleString() + " cr short).";
      main.appendChild(why);
    }
    // A saved career can exist outside career play; only its active round
    // belongs in this purchase decision. Legacy planning APIs remain optional.
    if (locked && typeof Career.inCareer === "function" && Career.inCareer() && typeof Career.planning === "function") {
      const planning = Career.planning();
      const cash = planning && typeof planning.cash === "function" ? planning.cash(Career.researchCost(opt)) : null;
      if (cash && !cash.unlimited && [cash.afterPurchase, cash.wages, cash.low].every(Number.isFinite)) {
        const advisory = document.createElement("div"); advisory.className = "cs-opt-desc";
        // An unaffordable part is refused on the tap: name the shortfall, never a negative balance (#14944).
        advisory.textContent = cash.afterPurchase < 0
          ? "SHORT " + (-cash.afterPurchase).toLocaleString() + " cr · " + cash.wages.toLocaleString() + " cr upcoming wages. Sponsor income is not guaranteed."
          : cash.afterPurchase.toLocaleString() + " cr after research · " + cash.wages.toLocaleString()
          + " cr upcoming wages · " + (cash.stake ? cash.stake.toLocaleString() + " cr brief stake · " : "") + "conservative next-round balance " + cash.low.toLocaleString() + " cr before income (floors at zero). "
          + (cash.afterPurchase < cash.wages ? "Upcoming wages exceed the remaining cash. " : "")
          + "Sponsor income is not guaranteed; this estimate does not block research.";
        main.appendChild(advisory);
      }
    }

    const reject = (why) => {
      // The reason sits under the refused row: the list scrolls, so an end-of-list line is off screen.
      const list = $("cs-options"), old = list.querySelector("[data-cs-refused]");
      if (old) old.remove();
      const at = list.querySelector('[data-cs-opt="' + opt.id + '"]') || row;   // a rebuild may have replaced `row`
      at.classList.add("budget-reject");
      at.addEventListener("animationend", () => at.classList.remove("budget-reject"), { once: true });
      const note = document.createElement("p"); note.className = "adv-help";
      note.setAttribute("data-cs-refused", "");
      note.setAttribute("role", "status");
      list.insertBefore(note, at.nextSibling);
      note.textContent = why;
      note.scrollIntoView({ block: "nearest" });
      // uiReject, not uiTick: with the blip a successful fit plays, only the
      // shake distinguishes a refused purchase, and only if you are looking
      // at that row.
      if (G.soundOn) GameAudio.uiReject();
    };
    const researchRefusal = () => {
      const short = Career.freeMoney() ? 0 : Career.researchCost(opt) - Career.data().money;
      return short > 0 ? "Not researched — " + short.toLocaleString() + " cr short."
        : "Not researched — the career save could not be updated. Nothing was charged.";
    };

    row.onclick = () => {
      if (active) return;
      if (row.disabled) return;
      // Every rebuild below destroys the focused row; without this a pad/keyboard
      // player's next arrow landed on the category TAB (first .active).
      const refocus = () => {
        const again = $("cs-options") && $("cs-options").querySelector('[data-cs-opt="' + opt.id + '"]');
        if (again) { try { again.focus({ preventScroll: true }); } catch (_) { again.focus(); } }
      };
      // ONE CLICK, ONE SOUND. Researching a locked part then fitting it is two
      // steps of one action, and uiSelect on both is an audible double blip on
      // every locked row. Deleting the first is
      // wrong: the unlock can succeed and the fit still refuse on budget below,
      // which returns early, and that blip is the only feedback that path has.
      let _blipped = false;
      if (locked) {
        if (!Career.research(opt)) { reject(researchRefusal()); return; }
        if (G.soundOn) { GameAudio.uiSelect(); _blipped = true; }
      }
      const p = getTeamParts(team.id);
      // The RESOLVED part's cost — what Parts.getCost counted — not the stored id's
      // (a locked signature costs as its fitted equivalent).
      const co = resolveOpt(activeCat);
      const cc = co ? (co.cost || 0) : 0;
      if (!unlimited && (Parts.getCost(p, team) - cc + (opt.cost || 0)) > cap) {
        if (locked) {
          buildSetup();
          refocus();
          const notice = document.createElement("p"); notice.className = "adv-help";
          notice.setAttribute("role", "status");
          notice.textContent = "Unlocked, not fitted — " + (Parts.getCost(p, team) - cc + (opt.cost || 0) - cap).toLocaleString() + " cr over the fitted cap.";
          $("cs-options").appendChild(notice);
          return;
        }
        reject("Not fitted — " + (Parts.getCost(p, team) - cc + (opt.cost || 0) - cap).toLocaleString() + " cr over the fitted cap.");
        return;
      }
      p[activeCat.id] = opt.id;
      if (saveTeamParts(team.id, p) === false) {
        if (locked) { buildSetup(); refocus(); }   // research charged: redraw as FIT (#6864)
        reject((locked ? "Unlocked, not fitted" : "Not fitted") + " — the career save could not be updated.");
        return;
      }   // a conflicted career save refuses the fit: no blip, nothing shown as fitted (#5044)
      if (G.soundOn && !_blipped) GameAudio.uiSelect();
      buildSetup();
      if (CAT_VIEW[activeCat.id]) framePreset(CAT_VIEW[activeCat.id]);   // show the part
      if (window.GarageScene && GarageScene.pulse) GarageScene.pulse();    // and the bay acknowledges it
      refocus();
    };
    optsEl.appendChild(row);
  }

  renderStatBars($("cs-stats-inner"), team);
}

const CS_DELTA_DEFS = [
  { key: "speed",     label: "TOP" },
  { key: "accel",     label: "ACCEL" },
  { key: "cornering", label: "GRIP" },
  { key: "braking",   label: "BRAKE" },
];
// PaceMath reads fitted cars; the garage row only has a catalog option, so the
// same lerp the race loop uses is duplicated here with PhysicsConsts numbers.
function ersBatteryChipData(opt, team) {
  const { deploy, regen } = Parts.ersProfile({ ers: opt.id }, team);
  const { DRAIN_LO, DRAIN_HI, REGEN_LO, REGEN_HI, OT_TIME_LO, OT_TIME_HI } = PhysicsConsts;
  const drain = M4.lerp(DRAIN_HI, DRAIN_LO, deploy);
  return {
    boostSec: 1 / drain,
    otSec: M4.lerp(OT_TIME_LO, OT_TIME_HI, deploy),
    regenRate: M4.lerp(REGEN_LO, REGEN_HI, regen),
  };
}
function statDeltaChips(opt, catId, team) {
  const wrap = document.createElement("div");
  wrap.className = "cs-opt-deltas";
  let any = false, versus = false;
  if (catId === "ers" && team) {
    const { boostSec, otSec, regenRate } = ersBatteryChipData(opt, team);
    for (const { text, cls } of [
      { text: "BOOST " + boostSec.toFixed(1) + " s", cls: "" },
      { text: "OT " + otSec.toFixed(1) + " s", cls: "" },
      { text: "RECOVERY " + regenRate.toFixed(2) + "/s", cls: "" },
    ]) {
      any = true;
      const chip = document.createElement("span");
      chip.className = "cs-delta" + (cls ? " " + cls : "");
      chip.textContent = text;
      wrap.appendChild(chip);
    }
  }
  for (const d of CS_DELTA_DEFS) {
    const v = opt[d.key];
    if (v == null || v === 1) continue;
    any = versus = true;
    const chip = document.createElement("span");
    chip.className = "cs-delta " + (v > 1 ? "up" : "down");
    // The magnitude, not just the direction. `tyres/branded_wall` (+2% grip,
    // 30 cr) and `tyres/hypersoft` (+36% grip, 200 cr) both rendered one plain
    // "▲GRIP", so the whole ladder read as a flat list of the same upgrade and
    // the only number on the row was its price.
    const pct = Math.round(Math.abs(v - 1) * 100);
    chip.textContent = (v > 1 ? "▲" : "▼") + d.label + " " + (v > 1 ? "+" : "−") + pct + "%";
    wrap.appendChild(chip);
  }
  // Rain grip is the entire reason the wet compounds exist and it is not one of
  // the four stats, so without this chip the garage shows a full wet as four
  // penalties and nothing else — which is exactly how it read while the physics
  // ignored the compound too. Against the slick column of the same table the
  // physics uses, so the number on the row is the number in the model.
  if (opt.wetTread) {
    const rain = PhysicsConsts.WET_GRIP.rain;
    const chip = document.createElement("span");
    chip.className = "cs-delta up";
    chip.textContent = "▲RAIN +" + Math.round((rain[opt.wetTread] / rain[0] - 1) * 100) + "%";
    wrap.appendChild(chip);
    any = versus = true;
  }
  // The percentages are against the stock part; the comparison panel above the list is against the fitted one.
  if (versus) {
    const base = document.createElement("span"); base.className = "cs-delta"; base.textContent = "vs stock"; base.style.color = "var(--dim)";
    wrap.appendChild(base);
  }
  return any ? wrap : null;
}

const mk = (t, c) => { const e = document.createElement(t); e.className = c; return e; };
let livBuild = 0;   // one per buildLiveryOptions: swatchCanvas never hands one canvas to two cards of a build
let csLivQuery = "";           // #3339: filter string sticky across rebuilds
// #3339: factory <details> open state. null = platform default (desktop open so
// End/Home can land past content-visibility; phone collapsed for scroll). Once
// the player toggles, the boolean sticks across rebuilds.
let csLivFactoryOpen = null;
// #4928: sticky across rebuilds WITHIN one visit and one team only; the hide
// observer and a team change reset it. Typing filters in place (#11856), no timer.
let csLivQueryTeam = null;
function resetLivSearch() {
  csLivQuery = ""; csLivFactoryOpen = null; csLivQueryTeam = null;
}
// #5224: a card's bitmap = its shape's CSS box x DPR (was a fixed 112x80).
const livBox = { big: [144, 69], small: [38, 24] };
function livSwatchPx(boxW, boxH, dpr) {
  const d = dpr > 0 ? dpr : 1, w = Math.max(1, boxW || 1), h = Math.max(1, boxH || 1), m = Math.max(w, h);
  const k = Math.max(16 / m, Math.min(d, 384 / m));
  return { w: Math.round(w * k), h: Math.round(h * k) };
}
// #6742: the box is part of LiveryTex's card-cache key (team|WxH|look), and both shapes sit in one 1fr grid,
// so a sub-pixel move of the options pane snaps clientWidth by 1 px for EVERY card: all 113 keys new to both
// caches, 113 repaints and 0 adopted on a pick that changed nothing. The canvas is CSS-scaled to its box, so
// a few % of drift is invisible: hold the painted box unless it moves past 8% (LIV_BOX_HYST) or a resize (csViewGen).
const near = (a, b) => Math.abs(a - b) <= 0.08 * Math.max(a, b);   // LIV_BOX_HYST
const holdLivBox = (p, w, h, same) => same && near(p[0], w) && near(p[1], h) ? p : [w, h];
let livBoxGen = -1;
// #6754: the box only moves with the viewport (csViewGen) or UI SIZE, so a shape already measured under this key
// skips CssZoom.of + clientWidth/Height (forced style + layout on freshly built cards). Inline style: no layout.
let livBoxKey = "", livBoxDone = {};
const livUiKey = () => UiScale.env().ui;   // the inline UI SIZE wish (HudEnv, js/ui/scale.js); 0 = unset
function fitLivSwatches(container, team) {
  if (typeof LiveryTex === "undefined") return;
  const sws = [...container.querySelectorAll(".cs-liv-row .cs-liv-swatch")], livs = getLiveries(team);
  const shape = (sw) => sw.closest(".cs-liv-factory") ? "small" : "big";
  const same = livBoxGen === csViewGen; livBoxGen = csViewGen;
  const key = csViewGen + "|" + livUiKey() + "|" + globalThis.devicePixelRatio;
  if (key !== livBoxKey) { livBoxKey = key; livBoxDone = {}; }
  for (const s in livBox) {   // measure before writes; box x CssZoom
    if (livBoxDone[s]) continue;
    const e = sws.find((sw) => shape(sw) === s && sw.clientWidth), z = e && window.CssZoom ? CssZoom.of(e) : 1;
    if (e && e.clientWidth) livBox[s] = holdLivBox(livBox[s], e.clientWidth * z, e.clientHeight * z, same);
    if (e && e.clientWidth) livBoxDone[s] = true;
  }
  for (const sw of sws) {
    const b = livBox[shape(sw)], px = livSwatchPx(b[0], b[1], globalThis.devicePixelRatio), id = sw.closest("[data-cs-livery]").dataset.csLivery;
    const c = LiveryTex.swatchCanvas(team.id, livs.find((l) => l.id === id), px.w, px.h, livBuild);
    c.ariaHidden = "true"; sw.prepend(c);
  }
}
function livSwatch(team, liv, tags) {
  const sw = mk("span", "cs-liv-swatch");
  if (typeof LiveryTex === "undefined") {
    sw.style.background = "linear-gradient(120deg, " + cssCol(liv.c1) + " 0 56%, " + cssCol(liv.c2) + " 56% 100%)";
    if (liv.stripe) {
      const st = mk("span", "cs-liv-stripe");
      st.style.background = cssCol(liv.stripe);
      sw.appendChild(st);
    }
  }
  if (tags && tags.length) {
    for (const label of tags) {
      const tg = document.createElement("span");
      tg.className = "cs-opt-tag";
      tg.textContent = label;
      sw.appendChild(tg);
    }
  }
  return sw;
}

// SETUP — the mechanical sheet (js/garage/setup-tune.js): five sliders on the
// tuner's .tune-row markup (DOM only, no new classes), a RAKE readout, and a
function buildTuneOptions(container, team) { tuneExperiments.build(container, team); }

function paintStatus(text) {
  const note = mk("p", "cs-opt-desc");
  note.setAttribute("role", "status"); note.textContent = text;
  const list = $("cs-options"); list.insertBefore(note, list.firstChild);
}
function makeLiveryRow(team, liv, cur, isCustom) {
  const active = liv.id === cur;
  const row = document.createElement("button");
  row.type = "button";
  row.className = "cs-opt cs-liv" + (active ? " active" : "") + (isCustom ? " cs-liv-custom" : "");
  row.dataset.csLivery = liv.id;
  row.setAttribute("aria-label", "Select " + liv.name + " livery");
  row.title = liv.name;
  row.setAttribute("aria-pressed", active ? "true" : "false");
  const rowWrap = document.createElement("div");
  rowWrap.className = "cs-liv-row";
  rowWrap.appendChild(row);

  const dot = mk("span", "cs-opt-dot"); row.appendChild(dot);
  const tags = [];
  if (isCustom) tags.push("MINE");
  if (liv.finish && liv.finish !== "gloss") tags.push((typeof GarageLiveryDesignEditor !== "undefined" ? GarageLiveryDesignEditor.label(liv.finish) : liv.finish).toUpperCase());
  row.appendChild(livSwatch(team, liv, tags));

  const main = mk("div", "cs-opt-main");
  const nameRow = mk("div", "cs-opt-name");
  nameRow.textContent = liv.name;
  main.appendChild(nameRow);
  row.appendChild(main);

  if (isCustom) {
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "cs-liv-edit"; edit.textContent = "✎";
    edit.title = "Edit this livery";
    edit.setAttribute("aria-label", "Edit " + liv.name + " livery");
    edit.onclick = () => {
      csLivDraft = livDraftFrom(liv, liv.name || "");
      csLivEditId = liv.id;
      csLivCreating = true; csLivTeamId = team.id;
      if (G.soundOn) GameAudio.uiSelect();
      buildSetup();
    };
    // DELETE is in the editor: beside ✎ on the card, a slip deleted (UI-MATRIX 2026-11-25 row 4).
    rowWrap.appendChild(edit);
  } else {
    const tag = document.createElement("span");
    tag.className = "cs-opt-cost free";
    tag.textContent = active ? "FITTED" : "PAINT";
    row.appendChild(tag);
    const dup = document.createElement("button");
    dup.type = "button";
    dup.className = "cs-liv-edit"; dup.textContent = "⧉";
    dup.title = "Customize a copy of this livery";
    dup.setAttribute("aria-label", "Customize a copy of " + liv.name);
    dup.onclick = () => {
      const copyName = (liv.name || "Custom").slice(0, 14) + " MK2";
      csLivDraft = liv.id === "default" ? livDraftFromOwn(liv, copyName, team.id) : livDraftFrom(liv, copyName);
      csLivEditId = null;   // create-new: never overwrites the stock scheme
      csLivCreating = true; csLivTeamId = team.id;
      if (G.soundOn) GameAudio.uiSelect();
      buildSetup();
    };
    rowWrap.appendChild(dup);
  }

  row.onclick = () => {
    if (active) return;
    const fitted = saveLiveryId(team.id, liv.id) !== false;
    if (G.soundOn) { if (fitted) GameAudio.uiSelect(); else GameAudio.uiReject(); }
    buildSetup();
    if (!fitted) paintStatus("Could not fit this paint job. Your previous selection is still fitted.");
    // IDs can come from imported paint jobs: compare data, never interpolate
    // an untrusted id into a CSS selector.
    const choices = $("cs-options")?.querySelectorAll("[data-cs-livery]") || [];
    for (const choice of choices) if (choice.dataset.csLivery === liv.id) { choice.focus({ preventScroll: true }); break; }
  };
  return rowWrap;
}

function buildLiveryOptions(container, team) {
  if (csLivCreating) {
    container.classList.remove("cs-liv-grid");
    buildLiveryCreator(container, team);
    return;
  }
  container.classList.add("cs-liv-grid");
  livBuild++;
  const cur = getLiveryId(team.id);
  const customIds = new Set(getCustomLiveries(team.id).map((l) => l.id));
  if (csLivQueryTeam !== team.id) { resetLivSearch(); csLivQueryTeam = team.id; }

  // #3339: search + collapse factory finishes so phone scroll is not ~25 screens.
  {
    const tools = document.createElement("div");
    const search = document.createElement("input");
    search.type = "search";
    search.className = "cs-liv-search";
    search.placeholder = "Search paint";
    search.setAttribute("aria-label", "Search liveries");
    search.value = csLivQuery;
    search.autocomplete = "off";
    search.onclick = (e) => e.stopPropagation();
    // #11856: a keystroke filters the built cards in place; it rebuilt the whole Garage.
    search.oninput = () => { csLivQuery = search.value; filterLiveries(container, team, cur); csRekey(); };
    tools.appendChild(search);
    container.appendChild(tools);
  }

  // ＋ CREATE row (top so it's always reachable without scrolling the list)
  {
    const row = document.createElement("button");
    row.className = "cs-opt cs-liv cs-liv-create";
    const dot = mk("span", "cs-opt-dot"); row.appendChild(dot);
    const sw = mk("span", "cs-liv-swatch cs-liv-plus"); sw.textContent = "＋"; row.appendChild(sw);
    const main = mk("div", "cs-opt-main");
    const nameRow = mk("div", "cs-opt-name"); nameRow.textContent = "Create livery";
    main.appendChild(nameRow);
    row.appendChild(main);
    const tag = mk("span", "cs-opt-cost free"); tag.textContent = "NEW"; row.appendChild(tag);
    row.onclick = () => {
      // A blank canvas is blank PAINT, not a different car. Every pill defaults
      // to the plain 2020s shape — a standard shark fin on a standard spine —
      // and no 2026 team runs that: teams.js puts every one of them on
      // finShape "none" + spineHeight "dorsal". So NEW starts on the TEAM'S
      // OWN shape (its livery pills) with none of its detail paint, not a
      // silhouette the player never chose and could only discover by comparing
      // it with the grid: the only thing a new paint job changes is the paint.
      const shape = {};
      if (team.livery) for (const k in LIV_DRAFT_PILLS) if (team.livery[k]) shape[k] = team.livery[k];
      csLivDraft = livDraftFromOwn(Object.assign({ c1: team.color, c2: team.color2 }, shape), "", team.id);
      csLivEditId = null;
      csLivCreating = true; csLivTeamId = team.id;
      if (G.soundOn) GameAudio.uiSelect();
      buildSetup();
    };
    container.appendChild(row);
  }

  const customs = [], factory = [], factoryHidden = [];
  for (const liv of getLiveries(team)) {   // every card is built; filterLiveries hides the misses
    const isCustom = customIds.has(liv.id);
    if (isCustom) customs.push(liv);
    else if (liv.id === cur) factory.push(liv); // fitted stays out of the fold
    else factoryHidden.push(liv);
  }
  for (const liv of customs) container.appendChild(makeLiveryRow(team, liv, cur, true));
  for (const liv of factory) container.appendChild(makeLiveryRow(team, liv, cur, false));

  // Collapse the rest of the factory catalogue when it would dominate the scroll.
  // Desktop defaults OPEN: MenuNav's End uses checkVisibility, which hides closed
  // <details> children, so a closed fold stranded End on the summary and failed
  // menu-keyboard's "last livery card" assertion (#3860 selected-2). Phone keeps
  // the #3339 collapsed default (hover: none). Search still forces open.
  if (factoryHidden.length) {
    const fold = document.createElement("details");
    fold.className = "cs-liv-factory";
    const desktop = typeof matchMedia === "function" &&
      matchMedia("(hover: hover) and (pointer: fine)").matches;
    fold.open = csLivFactoryOpen != null ? !!csLivFactoryOpen : desktop;   // a query opens it (filterLiveries)
    fold.ontoggle = () => { if (fold.dataset.auto) delete fold.dataset.auto; else csLivFactoryOpen = fold.open; };   // a search open is not the player's
    const sum = document.createElement("summary");
    sum.textContent = "Factory finishes (" + factoryHidden.length + ")";
    fold.appendChild(sum);
    const grid = document.createElement("div");
    for (const liv of factoryHidden) grid.appendChild(makeLiveryRow(team, liv, cur, false));
    fold.appendChild(grid);
    container.appendChild(fold);
  }
  const none = mk("div", "cs-opt-desc"); none.setAttribute("aria-live", "polite");   // not role=status: a parked pane drops those
  container.appendChild(none);
  filterLiveries(container, team, cur);
  fitLivSwatches(container, team);
}

// The FITTED row always shows, whatever the query (#4928), but only a real match counts as a hit (#14111); a fold with no hit hides.
const livHit = (liv, q) => !q || ((liv.name || "") + "\n" + liv.id).toLowerCase().includes(q);
function filterLiveries(container, team, cur) {
  const q = String(csLivQuery || "").trim().toLowerCase(), byId = new Map(getLiveries(team).map((l) => [l.id, l]));
  let hits = 0;
  for (const row of container.querySelectorAll(".cs-liv-row")) {
    const card = row.children[0], liv = byId.get(card.dataset.csLivery);
    if (!liv) continue;
    const hit = livHit(liv, q);
    row.hidden = card.hidden = !hit && liv.id !== cur;
    if (hit) hits++;
  }
  const fold = container.querySelector("details.cs-liv-factory"), none = container.querySelector(":scope > div.cs-opt-desc");
  if (fold) {
    const n = [...fold.querySelectorAll(".cs-liv-row")].filter((r) => !r.hidden).length;
    fold.hidden = !n; fold.querySelector("summary").textContent = "Factory finishes (" + n + ")";
    if (q && n && csLivFactoryOpen == null && !fold.open) { fold.dataset.auto = "1"; fold.open = true; }
  }
  if (none) none.textContent = (none.hidden = !q || hits > 0) ? "" : "No paint matches “" + q + "”";
}

function buildLiveryCreator(container, team) {
  const { attrIf, propIf } = GarageLiveryDesignEditor;   // call-time read of the one write-on-change pair
  const d = csLivDraft;   // colours held as hex strings; "" stripe = none
  const wrap = document.createElement("div");
  wrap.className = "cs-liv-editor";

  const head = mk("div", "cs-liv-ed-head"); head.textContent = csLivEditId ? "EDIT PAINT JOB" : "NEW PAINT JOB";
  wrap.appendChild(head);

  // Live swatch preview of the current draft (built from hex strings directly).
  const prev = mk("span", "cs-liv-swatch cs-liv-ed-prev");
  let prevStripe = null;
  wrap.appendChild(prev);

  // CONDITIONAL ROWS. A field that paints onto a part the draft does not have
  // is greyed out, not hidden: FIN SHAPE "none" builds no blade and no fin
  // decal quads (car3d, car-mesh), so TAIL FIN, TAIL GRAPHIC, TAIL STYLE and
  // FIN BADGE all paint nothing until a fin is back. The row keeps its value —
  // choose a fin again and the earlier badge returns — and every control in it
  // is `disabled` for real, so a tap does nothing rather than editing a field
  // the car cannot show. Registered by the row builders; synced on every edit,
  // after refreshPalettes has synced the palette chips it also disables.
  // A dep is a ROW (every control in it) or one PILL (a value that paints
  // nothing under the current draft — SPINE TOP "wordmark" with SPONSORS at
  // "clean" has no name to write). The audit behind the rules, from
  // liverytex.js: TAIL GRAPHIC is the fin motif's wash AND the ink of a number
  // or code badge, so it is dead only when the motif is off and the badge is
  // not a number; NUMBER FONT and the mark colours are always live (the nose
  // number and its crest head paint on every car), so they carry no dep.
  const deps = [];
  let /** @type {ReturnType<typeof GarageLiveryDesignEditor.attach> | null} */ designTools = null;
  const needFin = () => (d.finShape || "standard") !== "none";
  const NO_FIN = "Needs a tail fin — pick a FIN SHAPE other than NONE";
  const wheelParts = Parts.getVisualTiers(getTeamParts(team.id), team);
  // syncDeps runs on every colour-drag tick; only WHEELS STYLE moves appearanceParts' wheels entry (#12477 R7).
  let deflKey = {}, deflOn;
  const needDeflectors = () => {
    if (d.wheelsShape !== deflKey) { deflKey = d.wheelsShape; deflOn = Math.round(Car3D.appearanceParts(wheelParts, d)._visual?.wheels?.deflector || 0) > 0; }
    return deflOn;
  };
  const finArtLive = () => needFin() && ((d.finStyle || "team") !== "none" || d.finBadge === "number" || d.finBadge === "code");
  const NO_ART = "Nothing to colour — TAIL STYLE is NONE and FIN BADGE is not a number or code";
  const haveNames = () => (d.sponsors || "default") !== "clean";
  const NO_NAMES = "Needs sponsor names — SPONSORS is CLEAN";
  const syncDeps = () => {
    markAdvice();   // declared below; every syncDeps call runs after the editor is built
    for (const dep of deps) {
      const off = !dep.when();
      if (dep.pill) { propIf(dep.pill, "disabled", off); propIf(dep.pill, "title", off ? dep.why : ""); continue; }
      attrIf(dep.row, "aria-disabled", String(off));
      propIf(dep.row, "title", off ? dep.why : "");
      const ctl = dep.ctl || (dep.ctl = dep.row.querySelectorAll("button, input"));
      for (let i = 0; i < ctl.length; i++) propIf(ctl[i], "disabled", off);
    }
  };
  const applyPreview = (defer3d, dragKey) => {
    if (designTools) designTools.changed(defer3d);
    prev.style.background = "linear-gradient(120deg, " + d.c1 + " 0 56%, " + d.c2 + " 56% 100%)";
    // One stripe span, recoloured in place: a fresh child per input event was a childList record per drag step.
    if (d.stripe) {
      if (!prevStripe) { prevStripe = document.createElement("span"); prevStripe.className = "cs-liv-stripe"; }
      prevStripe.style.background = d.stripe;
      if (prevStripe.parentNode !== prev) prev.appendChild(prevStripe);
    } else if (prevStripe && prevStripe.parentNode === prev) prev.removeChild(prevStripe);
    const restorePaletteFocus = refreshPalettes(defer3d, dragKey);   // a slot's new colour becomes matchable from every other slot
    syncDeps();
    if (restorePaletteFocus && !restorePaletteFocus.disabled) restorePaletteFocus.focus({ preventScroll: true });
    defer3d ? scheduleLivPreview(team, d) : livePreviewDraft(team, d);
  };

  // MATCHING PALETTE. Twelve slots paint one car, and most paint jobs reuse the
  // same three or four colours across them — but every slot was a bare OS colour
  // dialog, so "the same red as the nose" meant eyeballing hex by hand and
  // getting it nearly right. These chips are the colours already in play: every
  // distinct value in the draft, then the team's own two stock colours. Click
  // one and the slot takes it EXACTLY.
  // The matching chips offer every colour already ON this car, design fills
  // included — from LiveryTex's own list, so a new fill row joins the chips
  // without a second copy of the key names here.
  const PAL_KEYS = ["c1", "c2", "stripe", "noseStripe", "accent", "nose", "pod",
                    "wing", "rearWing", "cover",
                    ...(((typeof LiveryTex !== "undefined" && LiveryTex.FILL_SURFACES) || [])
                      .map((f) => f.key)),   // design fills, from the painters' own list
                    "fin", "finArt", "logo", "logo2", "logo3", "halo", "patternTint", "patternSecond"];
  const paletteColours = () => {
    const sources = new Map();
    const add = (v, label) => {
      if (!/^#[0-9a-fA-F]{6}$/.test(v || "")) return;
      const u = v.toLowerCase();
      if (!sources.has(u)) sources.set(u, label);
    };
    for (const key of PAL_KEYS) {
      const row = palRows.find(pr => pr.key === key);
      add(d[key], row ? row.label : key.replace(/([A-Z])/g, " $1").toLowerCase());
    }
    add(rgbToHex(team.color), "team primary"); add(rgbToHex(team.color2), "team secondary");
    return sources;
  };
  const palRows = [];   // the palette IS the other slots
  let paletteKey = null;
  // `drag`: a colour-picker `input` tick. ~23 rows of chips would be torn down
  // and rebuilt per tick, so a drag only moves the .active marks; the change
  // event (applyPreview without defer3d) rebuilds once. A tick names its slot
  // (`dragKey`): only that row's marks can move, so only its chips are read (#13027 m1).
  const refreshPalettes = (drag, dragKey) => {
    // The picked swatch: a white ring with a black one inside it reads on any colour. Writes only on a change.
    const markChip = (chip, on) => {
      if (on !== chip.classList.contains("active")) {
        chip.classList.toggle("active", on);
        chip.style.boxShadow = on ? "inset 0 0 0 3px #fff, inset 0 0 0 5px #000" : "";
      }
      attrIf(chip, "aria-pressed", String(on));
    };
    const dragRow = drag && paletteKey !== null && dragKey != null && palRows.find((pr) => pr.key === dragKey);
    if (dragRow) {
      dragRow.sync();
      const want = (d[dragRow.key] || "").toLowerCase();
      for (const chip of dragRow.el.children) {
        const on = want === chip.dataset.csColour;
        if (on !== chip.classList.contains("active")) markChip(chip, on);
      }
      return null;
    }
    for (const pr of palRows) pr.sync();
    const sources = paletteColours();
    const cols = [...sources.keys()];
    const chipLabel = (hex, destination) => "Use " + sources.get(hex) + " colour " + hex + " for " + destination;
    const key = cols.slice().sort().join(",");
    if (key === paletteKey || (drag && paletteKey !== null)) {
      for (const pr of palRows) for (const chip of pr.el.children) {
        const hex = chip.dataset.csColour;
        const on = (d[pr.key] || "").toLowerCase() === hex;
        if (drag && on === chip.classList.contains("active")) continue;   // a drag tick moves only the old and new mark (#12477 R7)
        if (!drag) attrIf(chip, "aria-label", chipLabel(hex, pr.label));
        markChip(chip, on);
      }
      return null;   // unchanged chips keep their handlers and keyboard focus
    }
    const focused = document.activeElement;
    let replacement = null;
    for (let i = 0; i < palRows.length; i++) {
      const pr = palRows[i];
      const ownedFocus = focused && pr.el.contains(focused);
      const focusColour = ownedFocus && focused.dataset.csColour;
      pr.el.textContent = "";
      for (let c = 0; c < cols.length; c++) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "cs-liv-ed-none";
        chip.style.background = cols[c];
        chip.dataset.csColour = cols[c];
        chip.title = "Use " + cols[c];
        chip.setAttribute("aria-label", chipLabel(cols[c], pr.label));
        Dom.paintPressed(chip, (d[pr.key] || "").toLowerCase() === cols[c]);
        markChip(chip, chip.getAttribute("aria-pressed") === "true");
        chip.onclick = () => { pr.set(cols[c]); };
        pr.el.appendChild(chip);
        if (ownedFocus && (cols[c] === focusColour || (!cols.includes(focusColour) && cols[c] === (d[pr.key] || "").toLowerCase()))) replacement = chip;
      }
    }
    paletteKey = key;
    for (const dep of deps) dep.ctl = null;
    return replacement;
  };

  surfaceControls = typeof GarageSurfaceInspection !== "undefined" ? GarageSurfaceInspection.controls(wrap) : null;
  const colorRow = (label, key, allowNone) => {
    const r = document.createElement("label"); r.className = "cs-liv-ed-row";
    if (LIV_ROW_HINT[key]) { r.title = LIV_ROW_HINT[key]; r.setAttribute("aria-description", LIV_ROW_HINT[key]); }
    const lb = document.createElement("span"); lb.className = "cs-liv-ed-lbl"; lb.textContent = label; r.appendChild(lb);
    const inp = document.createElement("input"); inp.type = "color";
    inp.dataset.livField = key; inp.setAttribute("aria-label", label);
    inp.value = /^#[0-9a-fA-F]{6}$/.test(d[key]) ? d[key] : "#000000";
    if (allowNone && !d[key]) inp.classList.add("cs-liv-off");
    inp.oninput = () => { d[key] = inp.value; inp.classList.remove("cs-liv-off"); applyPreview(true, key); };
    inp.onchange = () => { applyPreview(); flushLivPreview(); };
    r.appendChild(inp);
    let off = null;
    if (allowNone) {
      off = document.createElement("button"); off.type = "button"; off.className = "cs-liv-ed-none"; off.textContent = "NONE";
      off.setAttribute("aria-label", "Use inherited colour for " + label);
      off.onclick = () => { d[key] = ""; inp.classList.add("cs-liv-off"); applyPreview(); };
      r.appendChild(off);
    }
    const pal = document.createElement("span"); pal.className = "cs-liv-pal";
    const sync = () => {
      const inherited = allowNone && !d[key];
      attrIf(inp, "aria-description", inherited ? "Inherited colour" : "Custom colour " + inp.value);
      if (off) { off.classList.toggle("active", inherited); attrIf(off, "aria-pressed", String(inherited)); }
    };
    sync();
    palRows.push({ el: pal, key, label, sync,
      set: (hex) => { d[key] = hex; inp.value = hex; inp.classList.remove("cs-liv-off"); applyPreview(); } });
    r.appendChild(pal);
    if (surfaceControls) surfaceControls.row(r, label, key);
    return r;
  };
  // GROUPED BY THE ZONE EACH ROW PAINTS. The sheet is twenty-three colour rows
  // now, and a flat list that long stops being a list — "which of these is the
  // one on the cover crown?" is a question the order should answer, not the
  // hover text. The headings are inert labels, so nothing about focus order,
  // the draft or the save changes; only the reading does.
  const section = (label) => {
    const r = document.createElement("div"); r.className = "cs-liv-ed-sec";
    r.textContent = label; r.setAttribute("role", "presentation");
    return r;
  };
  wrap.appendChild(section("BODY"));
  const bodyRow = colorRow("PRIMARY", "c1", false); wrap.appendChild(bodyRow);
  wrap.appendChild(colorRow("ACCENT", "c2", false));
  wrap.appendChild(colorRow("BODY STRIPE", "stripe", true));      // full spine: nose → engine cover
  wrap.appendChild(colorRow("NOSE STRIPE", "noseStripe", true));  // nose crown only: tip → bulkhead
  wrap.appendChild(colorRow("DETAIL", "accent", true));   // tertiary paint on flashes/trim/pinstripe
  wrap.appendChild(colorRow("NOSE CAP", "nose", true));
  wrap.appendChild(colorRow("SIDEPOD", "pod", true));
  wrap.appendChild(colorRow("LOWER BODY", "lower", true));   // below the sidepod board's top edge: the two-tone body
  wrap.appendChild(colorRow("UPPER BODY", "upper", true));   // above that line: W17 silver chassis band
  wrap.appendChild(section("ENGINE COVER"));
  wrap.appendChild(colorRow("ENGINE COVER", "cover", true));   // the airbox, roll hoop and cover top
  // Design fills — greyed until the current TOP/SIDE/BIND paints that surface.
  // DESIGN FILLS — the rows that only exist while a design paints their
  // surface. WHICH design paints WHICH fill is LiveryTex's to say (it owns the
  // painters, see FILL_SURFACES): the sheet asks, so a design added to
  // SPINE_LOGO_IDS cannot leave a colour row nobody can spend, and a row
  // cannot go on offering a colour the atlas throws away. The labels and the
  // greyed-out reason come from the same table.
  // `LT` is declared further down (the pill rows), so name the global here.
  const LTX = typeof LiveryTex !== "undefined" ? LiveryTex : null;
  const LT_FILLS = (LTX && LTX.FILL_SURFACES) || [];
  const fillRows = LT_FILLS.map((f) => ({ f, row: colorRow(f.label, f.key, true) }));
  for (const { row } of fillRows) wrap.appendChild(row);
  const designNow = () => ({ spineLogo: d.spineLogo, spineSide: d.spineSide, coverBind: d.coverBind });
  for (const { f, row } of fillRows) {
    deps.push({ row, when: () => !LTX || !LTX.fillInert(f.key, designNow()), why: f.why });
  }
  // WINGS is the flap colour, front and rear; REAR WING is the rear mainplane
  // block (the SF-26's IBM blue). Both paint nothing when the flaps are carbon.
  wrap.appendChild(section("WINGS & TAIL"));
  const wingRow = colorRow("WINGS", "wing", true), rearWingRow = colorRow("REAR WING", "rearWing", true);
  wrap.appendChild(wingRow); wrap.appendChild(rearWingRow);
  wrap.appendChild(colorRow("ENDPLATES", "endplate", true));   // plates are paint whatever WING FLAPS is
  const flapsPainted = () => (d.wingCarbon || "paint") !== "carbon";
  const NO_PAINT = "Nothing to colour — WING FLAPS is CARBON";
  deps.push({ row: wingRow, when: flapsPainted, why: NO_PAINT }, { row: rearWingRow, when: flapsPainted, why: NO_PAINT });
  const finRow = colorRow("TAIL FIN", "fin", true), finArtRow = colorRow("TAIL GRAPHIC", "finArt", true);
  wrap.appendChild(finRow); wrap.appendChild(finArtRow);
  deps.push({ row: finRow, when: needFin, why: NO_FIN }, { row: finArtRow, when: finArtLive, why: NO_ART });
  // Per-team mark rows: LiveryTex.markSlots names the shape each picker paints
  // on THIS mark, so a player choosing Racing Bulls sees RB LETTERS, BULL and
  // OUTLINE rather than rows that could mean anything. The LENGTH is the mark's
  // to decide — two rows for a single-loop silhouette that has no second shape,
  // three for a mark that does — so this loops rather than indexing.
  const mSlots = (window.LiveryTex && LiveryTex.markSlots)
    ? LiveryTex.markSlots(team.id)
    : [{ key: "logo", label: "TEAM LOGO" }, { key: "logo2", label: "LOGO DETAIL" },
       { key: "logo3", label: "OUTLINE" }];
  wrap.appendChild(section("TEAM MARK"));
  for (const slot of mSlots) wrap.appendChild(colorRow(slot.label, slot.key, true));
  // ADVISE, NEVER OVERRIDE. The colour you pick for the mark is painted as
  // picked, with no hidden re-pick to a readable colour, so this note is the
  // only thing between a pale pick on a
  // pale cover and a car with no visible mark. It names the row, the surface
  // and the fix (an OUTLINE, the same row team data uses for the same job).
  const markNote = document.createElement("div");
  markNote.className = "cs-opt-desc";   // the sheet's existing small-text style (no new class)
  markNote.setAttribute("aria-live", "polite");
  markNote.hidden = true;
  wrap.appendChild(markNote);
  const markAdvice = () => {
    const LTn = typeof LiveryTex !== "undefined" ? LiveryTex : null;
    if (!LTn || !LTn.contrast || !d.logo) { propIf(markNote, "hidden", true); return; }
    const logo = hexToRgb(d.logo);
    const field = hexToRgb(d.cover || d.c1);
    const ratio = LTn.contrast(logo, field);
    const rim = d.logo3 ? LTn.contrast(hexToRgb(d.logo3), field) : 0;
    const weak = ratio < (LTn.MARK_FLOOR || 4.2) && rim < (LTn.MARK_FLOOR || 4.2);
    propIf(markNote, "hidden", !weak);
    if (weak) {
      propIf(markNote, "textContent", "Hard to see on ENGINE COVER: " + mSlots[0].label + ". Painted as picked. "
        + (d.logo3 ? "The OUTLINE is hard to see there too; pick a darker or lighter one."
                   : "Add an OUTLINE to make it stand out."));
    }
  };
  wrap.appendChild(section("COCKPIT"));
  wrap.appendChild(colorRow("HALO", "halo", true));
  wrap.appendChild(colorRow("RIM", "rimTint", true)); wrap.appendChild(colorRow("CALIPER", "caliperTint", true)); wrap.appendChild(colorRow("SIDEWALL INK", "sidewallInk", true));   // WHEELS & BRAKES section (livery-design-editor.js)
  wrap.appendChild(colorRow("MIRROR HOUSING", "mirrorTint", true));
  for (const [label, key] of [["COCKPIT SURROUND", "cockpitTint"], ["GRIPS", "gripTint"], ["FLOOR EDGE", "floorTint"], ["SUSPENSION", "suspTint"],
    ["BRAKE DUCTS", "ductTint"], ["DEFLECTORS", "deflectorTint"], ["NUMBER BOARD", "boardTint"], ["EXHAUST HEAT", "exhaustTint"]])
    wrap.appendChild(colorRow(label, key, true));   // PAINT ZONES (CarMaterials.PAINT_ZONES); the editor files each into its section
  // HELMET section rows: appended like every other row (the editor only collects rows that are on the page)
  const lidStyled = () => (d.helmetStyle || "team") !== "team";
  const NO_LID = "Needs a HELMET style other than TEAM";
  const lidBaseRow = colorRow("HELMET BASE", "helmetBase", true), lidAccentRow = colorRow("HELMET ACCENT", "helmetAccent", true);
  wrap.appendChild(lidBaseRow); wrap.appendChild(lidAccentRow);
  deps.push({ row: lidBaseRow, when: lidStyled, why: NO_LID });
  deps.push({ row: lidAccentRow, when: () => lidStyled() && d.helmetStyle !== "solid", why: "Needs a HELMET style other than TEAM or SOLID" });
  // One pill row per single-choice field: FINISH (Car3D's surface set — this
  // array and FINISH_SURFACE were two copies and the specs held a third),
  // NUMBER FONT and SPONSORS (LiveryTex's id lists). Same nodes and classes.
  const pillRow = (label, key, values, dflt) => {
    const r = document.createElement("div"); r.className = "cs-liv-ed-row";
    if (LIV_ROW_HINT[key]) { r.title = LIV_ROW_HINT[key]; r.setAttribute("aria-description", LIV_ROW_HINT[key]); }
    const lb = document.createElement("span"); lb.className = "cs-liv-ed-lbl"; lb.textContent = label; r.appendChild(lb);
    const group = document.createElement("span"); group.className = "cs-liv-ed-finish";
    group.setAttribute("role", "group"); group.setAttribute("aria-label", label);
    const btns = [];
    for (const f of values) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "cs-liv-ed-none" + ((d[key] || dflt) === f ? " active" : "");
      if (key === "finish") b.dataset.csFinish = f; else b.dataset.csPill = key + ":" + f;
      b.textContent = (typeof GarageLiveryDesignEditor !== "undefined" ? GarageLiveryDesignEditor.label(f) : f).toUpperCase();
      Dom.paintPressed(b, (d[key] || dflt) === f);
      b.onclick = () => {
        d[key] = f;
        for (const other of btns) {
          const on = other === b;
          other.classList.toggle("active", on);
          Dom.paintPressed(other, on);
        }
        applyPreview();
      };
      btns.push(b);
      group.appendChild(b);
    }
    r.appendChild(group);
    wrap.appendChild(r);
    return r;
  };
  pillRow("FINISH", "finish", ["gloss", ...Object.keys(Car3D.FINISH_SURFACE)], "gloss");
  for (const [label, key] of [["COVER FINISH", "coverFinish"], ["WING FINISH", "wingFinish"], ["HALO FINISH", "haloFinish"],
    ["SIDEPOD FINISH", "podFinish"], ["FIN FINISH", "finFinish"], ["MIRROR FINISH", "mirrorFinish"],
    ["NOSE FINISH", "noseFinish"], ["FLOOR FINISH", "floorFinish"], ["SUSPENSION FINISH", "suspFinish"], ["RIM FINISH", "rimFinish"],
    ["BRAKE DUCT FINISH", "ductFinish"], ["DEFLECTOR FINISH", "deflectorFinish"],
    ["COCKPIT SURROUND FINISH", "cockpitFinish"], ["NUMBER BOARD FINISH", "boardFinish"]]) {
    const r = pillRow(label, key, ["inherit", "gloss", ...Object.keys(Car3D.FINISH_SURFACE)], "inherit");
    if (key === "finFinish") deps.push({ row: r, when: needFin, why: NO_FIN });
    if (key === "deflectorFinish") deps.push({ row: r, when: needDeflectors, why: "Needs wheel deflectors — use FITTED in WHEELS STYLE with a WHEELS part that includes them" });
  }
  pillRow("WING FLAPS", "wingCarbon", ["paint", "carbon"], "paint");
  const LT = typeof LiveryTex !== "undefined" ? LiveryTex : null;
  pillRow("NUMBER FONT", "numFont", LT && LT.NUM_FONT_IDS || ["default"], "default");
  pillRow("SPONSORS", "sponsors", LT && LT.SPONSOR_PACK_IDS || ["default"], "default");
  pillRow("CREST", "crestStyle", LT && LT.CREST_STYLE_IDS || ["team"], "team");
  const emblemOn = () => (d.crestStyle || "team") !== "team", NO_EMBLEM = "Needs a CREST other than TEAM";
  deps.push({ row: pillRow("CREST TONE", "crestTone", LT && LT.CREST_TONE_IDS || ["team"], "team"), when: emblemOn, why: NO_EMBLEM });
  deps.push({ row: pillRow("CREST FRAME", "crestFrame", LT && LT.CREST_FRAME_IDS || ["none"], "none"), when: emblemOn, why: NO_EMBLEM });
  // The tail DESIGN: what the fin is shaped like, what is painted on it, what it
  // carries, and whether the crest also repeats on the spine. Four single-choice
  // fields, so four pill rows — the same node shape as FINISH above.
  pillRow("BODY", "bodyStyle", ["team", ...(Car3D.BODY_STYLE_IDS || [])], "team");
  // Use the catalog's current STYLE labels and ids; no second shape catalog.
  for (const [key, category] of Object.entries(Car3D.PART_STYLE_FIELDS)) {
    const cat = Parts.CATALOG.find((c) => c.id === category);
    const label = category === "aero" ? "AERO SHAPE" : category === "floor" ? "FLOOR SHAPE" : cat.label + " STYLE";
    const styles = cat.options.filter((o) => o.tag === "STYLE");
    const row = pillRow(label, key, ["fitted", ...styles.map((o) => o.id)], "fitted");
    row.title = "FITTED follows the installed " + cat.label + " part. Styles change appearance only; performance and fitted parts stay unchanged.";
    row.setAttribute("aria-description", row.title);
    Array.from(row.querySelectorAll("button")).slice(1).forEach((b, i) => {
      const opt = styles[i];
      b.textContent = opt.label.toUpperCase(); b.title = opt.desc.replace(/^[^—]+— /, "") + " — appearance only";
    });
  }
  pillRow("FIN SHAPE", "finShape", Car3D.FIN_SHAPE_IDS || ["standard"], "standard");
  deps.push({ row: pillRow("TAIL STYLE", "finStyle", LT && LT.TAIL_STYLE_IDS || ["team"], "team"), when: needFin, why: NO_FIN });
  deps.push({ row: pillRow("FIN BADGE", "finBadge", LT && LT.FIN_BADGE_IDS || ["logo"], "logo"), when: needFin, why: NO_FIN });
  const spineRow = pillRow("SPINE TOP", "spineLogo", LT && LT.SPINE_LOGO_IDS || ["logo"], "logo");
  pillRow("COVER BIND", "coverBind", ["independent", "saddleWrap", "spineOnly"], "independent");
  pillRow("FIN HANDOFF", "finHandoff", ["match", "contrast", "hardCut"], "match");
  // Body details: the T-cam housing colour (the real car-1 / car-2 code) and
  // the engine-cover cooling vents. Both are mesh, so their id lists are Car3D's.
  pillRow("T-CAM", "tcam", Car3D.TCAM_IDS || ["team"], "team");
  pillRow("COVER VENTS", "coverVents", Car3D.COVER_VENT_IDS || ["none"], "none");
  // How tall the engine-cover crown runs behind the hoop — the no-fin dorsal look.
  pillRow("SPINE HEIGHT", "spineHeight", Car3D.SPINE_HEIGHT_IDS || ["standard"], "standard");
  // What the cover's FLANK carries — the number, the mark or the driver code.
  pillRow("SPINE SIDE", "spineSide", LT && LT.SPINE_SIDE_IDS || ["none"], "none");
  pillRow("BODY SPLIT", "bodySplit", ["off", "lr"], "off");
  pillRow("HELMET", "helmetStyle", (typeof Helmets !== "undefined" && Helmets.STYLES) || ["team"], "team");
  // The pills that write a sponsor name: dead under the CLEAN pack.
  for (const k of ["spineLogo:wordmark", "spineSide:wordmark", "spineSide:duo", "spineSide:title"]) {
    const b = wrap.querySelector('[data-cs-pill="' + k + '"]');
    if (b) deps.push({ pill: b, when: haveNames, why: NO_NAMES });
  }

  const nameRow = document.createElement("label"); nameRow.className = "cs-liv-ed-row";
  const nlb = document.createElement("span"); nlb.className = "cs-liv-ed-lbl"; nlb.textContent = "NAME"; nameRow.appendChild(nlb);
  const name = document.createElement("input"); name.type = "text"; name.className = "cs-liv-ed-name";
  name.maxLength = 18; name.placeholder = "My Livery"; name.value = d.name;
  name.dataset.livField = "name";
  name.oninput = () => { d.name = name.value; if (designTools) designTools.changed(true); };
  name.onchange = () => { if (designTools) designTools.changed(false); };
  nameRow.appendChild(name);
  wrap.appendChild(nameRow);

  const btns = document.createElement("div"); btns.className = "cs-liv-ed-btns";
  const focusFitted = () => {
    const id = getLiveryId(team.id);
    const fitted = Array.from(container.querySelectorAll("[data-cs-livery]")).find((b) => b.dataset.csLivery === id);
    (fitted || container.querySelector(".cs-liv-create"))?.focus();
  };
  const cancel = document.createElement("button"); cancel.type = "button"; cancel.className = "cs-liv-ed-cancel"; cancel.textContent = "CANCEL";
  // Both exits end through discardLivDraft: it alone cleared csLivDirty and csLivTeamId (#10168 G3).
  const discard = () => { discardLivDraft(); if (G.soundOn) GameAudio.uiTick(); buildSetup(); focusFitted(); };
  // An edited design is never one press from gone: CANCEL (and Escape, below) arms first.
  cancel.onclick = () => { if (designTools && designTools.dirty()) G.armConfirm(cancel, "DISCARD EDITS?", discard); else discard(); };
  const save = document.createElement("button"); save.type = "button"; save.className = "cs-liv-ed-save"; save.textContent = "SAVE & FIT";
  const saveStatus = document.createElement("p"); saveStatus.className = "cs-opt-desc"; saveStatus.setAttribute("role", "status"); saveStatus.hidden = true;
  const retrySave = () => {
    saveStatus.hidden = false;
    saveStatus.textContent = "Could not finish saving and fitting. Your draft is still open. Retry SAVE & FIT.";
    save.textContent = "RETRY SAVE & FIT";
    if (G.soundOn) GameAudio.uiReject();
  };
  const serialize = id => Object.assign({ id, name: (d.name || "").trim() || "Custom",
    c1: hexToRgb(d.c1), c2: hexToRgb(d.c2) }, livDraftTo(d, false));
  save.onclick = () => {
    const now = Teams.LIST[G.teamIdx];
    if (team.id !== csLivTeamId || !now || now.id !== csLivTeamId) { discardLivDraft(); buildSetup(); return; }   // the team changed under the editor
    // ALWAYS a fresh id per paint, edits and edited retries included (#11330 H6):
    // body-mesh and decal-atlas caches key on the id, so a reused id served
    // stale meshes with the new atlas. saveLiveryId re-points the selection.
    const liv = serialize("");
    const sig = JSON.stringify(liv);
    let cand = livSaveIds.get(d);
    if (cand?.sig !== sig) {
      const ids = new Set(getLiveries(team).map(row => row.id));
      if (cand) ids.add(cand.id);
      do { liv.id = "custom_" + livIdCounter(); } while (ids.has(liv.id));
      livSaveIds.set(d, cand = { id: liv.id, sig });
    }
    liv.id = cand.id;
    const result = customLiv.saveAndFitLivery(team.id, csLivEditId, liv);
    if (!result.ok) { retrySave(); return; }
    discardLivDraft();
    if (G.soundOn) GameAudio.uiSelect();
    buildSetup();
    if (result.keptCopy) paintStatus("New paint fitted. The previous copy was kept. Open it with ✎ and press DELETE to remove it.");
    focusFitted();
  };
  if (csLivEditId) {
    // Arm-then-confirm (the career DELETE? idiom): one-of-a-kind paint, no undo.
    const id = csLivEditId, del = document.createElement("button"); del.type = "button"; del.className = "cs-liv-del"; del.textContent = "DELETE";
    del.setAttribute("aria-label", "Delete " + (d.name || "this") + " livery");
    del.onclick = () => G.armConfirm(del, "DELETE?", () => {
      if (customLiv.removeCustomLivery(team.id, id)) return discard();
      saveStatus.hidden = false; saveStatus.textContent = "Could not delete this paint job. It is still in your library.";
    });
    btns.append(del);
  }
  btns.append(cancel, save);
  wrap.appendChild(btns);

  if (typeof GarageLiveryDesignEditor !== "undefined") designTools = GarageLiveryDesignEditor.attach(wrap, d, {
    serialize, changed: applyPreview, flush: flushLivPreview, preview: (value) => livePreviewDraft(team, value),
    pillRow, spineRow, bodyRow, nameRow, markNote, saveRow: btns, teamId: team.id, scrollRoot: container, view: livCamera(d),
  });
  else framePreset("hero");
  wrap.insertBefore(saveStatus, btns);
  csLivDirty = designTools ? designTools.dirty : null;
  container.appendChild(wrap);
  applyPreview();
  container.scrollTop = 0;
  (wrap.querySelector('[role="tab"][aria-selected="true"]') || name).focus();
}

let _livSeq = 0;
function livIdCounter() { _livSeq = (_livSeq + 1) % 1000; return String(Date.now()) + _livSeq; }

let _livPreviewKey = "";
let _livPrevDraft = null;
// These never land in Car3D.build. A drag still invalidates the decal atlas;
// it must not also throw away the preview mesh (a full car rebuild on a phone).
const MESH_FREE_DRAFT = { logo: 1, logo2: 1, logo3: 1, sponsors: 1, numFont: 1, finStyle: 1, finBadge: 1, name: 1, patternTint: 1, patternSecond: 1, patternPlacement: 1, patternSide: 1,
  patternWidth: 1, patternRepeat: 1, patternOffset: 1, patternTaper: 1, patternOpacity: 1, patternRotation: 1, patternStretch: 1, patternWeight: 1, patternKey: 1,
  decalNoseTip: 1, decalCockpit: 1, decalPodTop: 1, decalHalo: 1,
  // Atlas-only too (wave 1/2 crest + tail art, the grips colour): each crest pill tap paid a whole Car3D.build
  // (B·L24, docs/notes/garage-perf-2026-10-20.md); tests/unit/garage-perf-mesh-free.test.mjs builds the car both ways.
  // finHandoff and coverBind stay out. resolveFinPaint bakes them into the fin's vertex colours.
  crestStyle: 1, crestTone: 1, crestFrame: 1, finArt: 1, gripTint: 1 };
function draftSkipsMesh(prev, next) {
  if (!prev) return false;
  const seen = Object.create(null);
  const keys = Object.keys(prev).concat(Object.keys(next));
  let any = false;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (seen[k]) continue;
    seen[k] = 1;
    if (prev[k] === next[k]) continue;
    any = true;
    if (!MESH_FREE_DRAFT[k]) return false;
  }
  return any;
}
let _livPreviewTimer = null, _livPreviewPending = null;
function cancelLivPreview() {
  if (_livPreviewTimer != null) clearTimeout(_livPreviewTimer);
  _livPreviewTimer = null;
  _livPreviewPending = null;
}
function scheduleLivPreview(team, d) {
  if (_livPreviewTimer != null) clearTimeout(_livPreviewTimer);
  _livPreviewPending = { team, d };
  _livPreviewTimer = setTimeout(() => {
    const p = _livPreviewPending;
    _livPreviewTimer = null;
    _livPreviewPending = null;
    if (p) livePreviewDraft(p.team, p.d);
  }, 75);
}
function flushLivPreview() {
  const p = _livPreviewPending;
  cancelLivPreview();
  if (p) livePreviewDraft(p.team, p.d);
}
function livePreviewDraft(team, d) {
  // A paint/design edit invalidates the transient contour's source atlas.
  if (typeof GarageSurfaceInspection !== "undefined" && GarageSurfaceInspection.field()) GarageSurfaceInspection.end();
  const key = team.id + "|" + JSON.stringify(d);
  if (key === _livPreviewKey) return;
  const skipMesh = draftSkipsMesh(_livPrevDraft, d);
  _livPreviewKey = key;
  _livPrevDraft = Object.assign({}, d);
  dropDraftAtlases(team);
  // A custom id, as SAVE & FIT writes: "default" gave the draft the team's brand
  // mark palette, which the saved paint job then lost (audit D1; livDraftFromOwn
  // seeds those colours into the draft instead).
  G.livDraftOverride = { teamId: team.id,
    liv: Object.assign({ id: "custom_draft", c1: hexToRgb(d.c1), c2: hexToRgb(d.c2) }, livDraftTo(d, true)) };
  if (!skipMesh) G.setupCam.meshKey = "";   // bust the setup-preview mesh cache so it repaints
}

// A draft paints under its own decal keys (car-draw draftTag): drop only those, so the saved livery's
// atlas survives opening the editor and CANCEL. SAVE mints a fresh id, so its atlas misses by itself.
function dropDraftAtlases(team) {
  const cd = typeof CarDraw !== "undefined" && CarDraw.instance && CarDraw.instance();
  if (cd && cd.invalidateDecalTextures) cd.invalidateDecalTextures(team.id, true);
  else if (invalidateDecalTextures) invalidateDecalTextures(team.id);
}

function endLivPreview(team) {
  if (typeof GarageSurfaceInspection !== "undefined") GarageSurfaceInspection.end();
  cancelLivPreview();
  _livPreviewKey = "";
  _livPrevDraft = null;
  G.livDraftOverride = null;
  dropDraftAtlases(team);
  // The race body caches key on the SAVED livery id: one built while the draft
  // was live (a garage opened mid-race) holds the draft's paint (#2796 item 4).
  const cd = typeof CarDraw !== "undefined" && CarDraw.instance && CarDraw.instance();
  if (cd && cd.invalidateCustomMeshCaches) cd.invalidateCustomMeshCaches(team.id);
  G.setupCam.meshKey = "";
}

function openSetup() {
  Log.info("ui", "SetupUI.openSetup");
  // A picker left from an earlier garage visit must not sit over pit work.
  if (G.state === "race") setTeamPicker(false);
  // Show the garage sheet first, then build its DOM off the click stack.
  // Change Car used to call buildSetup() before unhiding #carsetup, so the
  // select/season screen froze with no sheet (and Back stopped responding).
  for (const id of ["select", "overlay", "vsfriend"]) Screens.go(id, true);
  const cs = $("carsetup");
  const generation = ++csVisitGeneration;
  tuneExperiments.visit(Teams.LIST[G.teamIdx]);
  // Exit chrome (hide BACK, stretch DONE) must match the label openGarage set
  // BEFORE the sheet paints. Waiting for buildSetup() let the two-button foot
  // show first and jump when syncGarageExitChrome ran — the CLOSE tap missed.
  syncGarageExitChrome();
  Screens.go("carsetup");
  G.setupPreviewOn = true;
  cs.setAttribute("aria-busy", "true");
  const finish = () => {
    if (generation !== csVisitGeneration || cs.hidden) return;
    try { buildSetup(); }
    finally { if (generation === csVisitGeneration) cs.removeAttribute("aria-busy"); }
  };
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => requestAnimationFrame(finish));
  } else {
    finish();
  }
}

// THE PAINT EDITOR DOES NOT OUTLIVE THE GARAGE. Only CANCEL and SAVE & FIT
// cleared the draft, so BACK/DONE (game.js leaveGarage) — or the race start
// hiding every .screen under a VS FRIEND guest — left csLivCreating set and
// G.livDraftOverride live. resolveLivery() reads that override for the
// player's team, so the next race painted the UNSAVED draft on the car, and the
// next garage visit re-opened the editor on it. Watching the screen's own
// `hidden` attribute (the js/ui/sheet-shape.js idiom) needs no new hook in game.js
// and catches every exit, including the ones that never call this module.
// The Photo Studio door marks its temporary cover until it restores the Garage
// or tears down without returning, in which case the hidden Garage is an exit.
function discardLivDraft() {
  if (!csLivCreating) return;
  // The DRAFT's team, not the current one: after a team pick the current one
  // is the new team, and the old team's draft atlas stayed cached (car-draw).
  const team = Teams.LIST.find((t) => t.id === csLivTeamId) || Teams.LIST[G.teamIdx];
  csLivCreating = false; csLivDraft = null; csLivEditId = null; csLivDirty = null; csLivTeamId = null;
  if (team) endLivPreview(team);
}
if (typeof MutationObserver === "function") {
  const cs = $("carsetup");
  if (cs) new MutationObserver(() => {
    if (!cs.hidden) return;
    if (cs.hasAttribute("data-photo-cover")) { flushLivPreview(); return; }
    ++csVisitGeneration;
    cs.removeAttribute("aria-busy");
    clearSurfaceControls();
    if (typeof GarageSurfaceInspection !== "undefined") GarageSurfaceInspection.end();
    modelPane?.leave();
    discardLivDraft();
    resetLivSearch();
    tuneExperiments.close();
  }).observe(cs, { attributes: true, attributeFilter: ["hidden", "data-photo-cover"] });
}
// ESCAPE IS ONE LEVEL. With the paint editor open, Escape pressed the garage's
// door (data-esc-close="cs-back"): the GARAGE closed and discardLivDraft() threw
// the unsaved design away. The editor claims the key first, as the camera panel
// does. It registers after setup-camera.js's (SetupUI is lazy, #13680); order is moot:
// it stands down while that panel is open, the only time that one acts (#5045).
// So does a garage Photo Studio covers: that Escape is the studio's (#16436).
// Escape is the editor's CANCEL, which arms before discarding edits. Leave repeats to TopModal's guard.
window.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !csLivCreating || e.repeat || !G.setupPreviewOn || $("carsetup")?.hidden || $("cs-cam-panel")?.hidden === false
      || document.querySelector("dialog[open], dialog.screen:not([hidden])")) return;
  // On another tab the editor is off screen: bring it forward, or the door asks on a hidden BACK
  // and the next back swipe throws the paint away (#16436).
  if (csActiveCat !== "livery" && csLivDirty?.()) activateCsCat("livery", false);
  const control = document.querySelector("#carsetup .cs-liv-ed-cancel");
  if (!control) return;
  e.preventDefault();
  e.stopPropagation();
  control.click();
}, true);
// Both footer routes hide #carsetup: DONE is the visible exit for ordinary visits,
// while RACE SETUP also offers BACK. Guard before either navigation handler runs.
{
  for (const [id, button] of [["cs-back", $("cs-back")], ["cs-done", $("cs-done")]]) {
    let armedDraft = null;
    const disarm = () => {
      G.armConfirm(button, "", () => {});
      if (button.textContent === "DISCARD EDITS?") button.textContent = button.dataset.label || (id === "cs-back" ? "BACK" : "DONE");
      delete button.dataset.label; armedDraft = null;
    };
    if (button) button.addEventListener("click", (e) => {
      if (button.dataset.armed && armedDraft !== csLivDraft) disarm();
      if (!button.dataset.armed && csLivCreating && csLivDirty && csLivDirty()) {
        e.stopImmediatePropagation();
        armedDraft = csLivDraft;
        button.dataset.label = button.textContent;
        G.armConfirm(button, "DISCARD EDITS?", () => {});
        activateCsCat("livery", false);   // the question is about the paint: show it
      } else if (button.dataset.armed) disarm();
    }, true);
  }
}
// lookRowSpecs: Photo Studio's garage visit offers the same rows (js/ui/photo-studio.js deps.garage.looks).
// livDraft: [editor open, unsaved edits, draft team] for the garage-followups test.
// The picked class's liveries and PARTS tab show only where that class races (js/game.js classOn);
// anywhere else the sheet is the F1 car's, and the pick waits for free play (#14592).
function syncModel() {
  const [paint = originalPaint, pane] = menus.classOn?.() === false ? [] : modelPick;
  if (pane === modelPane && paint === customLiv) return;
  discardLivDraft();   // a draft belongs to the catalogue it was opened from
  modelPane?.leave();
  modelPane = pane; customLiv = paint;
  csPanes.clear(); resetLivSearch();
}
// The same editor, draft and save flow serve every car. Never move a draft
// between catalogues or resurrect a parked pane from the previous model.
// `pane` is car-studio's PARTS tab ({label, sub, custom, build, leave}; #12952), beside LIVERY.
function setModelPaint(paint, id = "", pane = null) {
  if (csLivCreating) return false;
  menus.modelChanged(id);
  modelPick = id ? [paint, pane] : [];
  syncModel();
  if (!$("carsetup").hidden) buildSetup();
  return true;
}
return { buildSetup, openSetup, lookRowSpecs, setModelPaint, openPaint: () => activateCsCat("livery", true), livDraft: () => [csLivCreating, !!csLivDirty?.(), csLivTeamId] };
}

return { create };
})();
