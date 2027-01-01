/* Apex 26 — GarageDress: the team dress of the garage bay. The 1024 atlas painters (paintDress, paintBoards), the board data (boardInfo,
   boardKey, seatDriverAt) and the wall-quad geometry that places the atlas (buildDress). Pure move out of scene.js (#1667). */
const GarageDress = (function () {
  "use strict";
  const { HALF_W, Z_BACK, Z_DOOR, scale, rgb, css } = GaragePrims;

// ── team dress ─────────────────────────────────────────────────────────────
// One canvas atlas, one texture, one texMesh, one drawDecal: the same shape as
// the car's own decal path (js/car/car-mesh.js carDecalData), which is what
// keeps this to a single extra draw call however many branded surfaces there
// are. The crest is the real team PNG where LiveryTex has one and its
// hand-drawn vector crest where it does not — which is also the permanent path
// for a custom MY TEAM entry, since those never have a PNG.
// Everything the boards report, gathered in one place from the SAME calls the
// 2D panel makes. getParts is passed in rather than read from the store because
// career mode substitutes its own fitted set (js/game.js getTeamParts), and a
// direct store read would quietly show the wrong car.
// The race paints Career.driverOverride (MY TEAM seat 0 is you, seat 1 is
// the hire). The turntable, the wall board and the pit board have to name
// the same person, not the shipped team.drivers row.
function seatDriverAt(team, idx) {
  if (!team) return null;
  const i = idx | 0;
  const over = (typeof Career !== "undefined" && Career.driverOverride)
    ? Career.driverOverride(team.id, i) : null;
  if (over) return over;
  const seats = (typeof Career !== "undefined" && Career.gridDrivers)
    ? (Career.gridDrivers(team) || team.drivers) : team.drivers;
  return (seats && seats[i]) || (seats && seats[0]) || null;
}
// boardInfo used to run Parts.resolveSetup + two .map()s on EVERY garage draw
// (rebuild early-returns after the key check, but the key needs boardInfo first).
// Cache on a cheap stamp: team, seat, store.rev (parts/livery), career budget.
let _boardInfo = null, _boardInfoKey = "";
function boardInfo(team, getParts, driverIdx, ctx) {
  if (typeof Parts === "undefined" || typeof getParts !== "function") return null;
  const rev = (typeof GameStore !== "undefined" && GameStore.store) ? GameStore.store.rev : 0;
  const owned = typeof Career !== "undefined" && Career.owned && team && Career.owned(team.id);
  const unlimited = !owned && !!(ctx && ctx.unlimited);
  // tdev folds into the stat bars (Career.teamStats), so a development winter repaints the board.
  const tdev = owned && Career.data ? ((Career.data().tdev || {})[team.id] || 0) : 0;
  const capStamp = owned ? ("C" + Career.budget() + ":" + tdev) : unlimited ? "U" : "F";
  const stamp = (team && team.id) + "|" + (driverIdx | 0) + "|" + rev + "|" + capStamp;
  if (_boardInfo && stamp === _boardInfoKey) return _boardInfo;
  try {
    // ONE resolveSetup call carries everything: it already returns the stat
    // `mods`, the total `cost`, and `options` (the RESOLVED option per category,
    // which is what a supplier-locked fallback actually fitted — not the id the
    // save asked for). Pass SetupTune.mods the same way the DOM bars do
    // (setup-sheet.js renderStatBars → Parts.getMods(..., tune)), so a mechanical
    // set-up change cannot leave the wall quoting different numbers.
    const tune = typeof SetupTune !== "undefined" ? SetupTune.mods(team.id) : null;
    const r = Parts.resolveSetup(getParts(team.id), team, tune), pm = Parts.playerMods(getParts(team.id), team, tune);
    const base = GarageExperience.statsOf(team) || { speed: 85, accel: 85, cornering: 85, braking: 85 };
    const stats = Parts.STAT_KEYS.map((k) => {
      const b = base[k.key] || 75;
      const value = Parts.roundedStat(b * pm[k.key]);
      return { value, delta: value - b };
    });
    const spec = Parts.CATALOG.map((cat) => {
      const opt = r.options[cat.id];
      return { cat: String(cat.label || cat.id).toUpperCase(), label: (opt && opt.label) || "Stock" };
    });
    const drv = seatDriverAt(team, driverIdx) || {};
    // THE CAREER CAP, not the free-play constant. js/garage/setup-sheet.js resolves this the
    // same way and enforces against it, but the BUDGET board on the garage wall
    // read Parts.BUDGET (780) unconditionally — so a career at any team whose
    // factory build costs more than that showed "0 cr OF 780 REMAINING" with an
    // empty bar, two metres from a DOM panel reading the true figure, and it
    // stayed at 0 however much was unfitted. Four of the seven starter teams are
    // over 780 on the factory build alone, and MY TEAM is 900.
    const cap = owned ? Career.budget() : Parts.freeBudget(team);
    // FREE BUILD has no cap to spend against (the DOM sheet says so): the board
    // prints it instead of "0 cr OF 780 REMAINING" over an empty bar.
    _boardInfo = { stats, spec, driver: drv, budget: cap, unlimited,
             left: unlimited ? 0 : Math.max(0, cap - (r.cost || 0)) };
    _boardInfoKey = stamp;
    return _boardInfo;
  } catch (e) {
    Log.warn("game", `GarageScene boardInfo failed: ${e && e.message}`);
    _boardInfo = null; _boardInfoKey = "";
    return null;
  }
}
// A signature of everything the boards render, for the dress cache key. Without
// the parts and the seat in here the numbers freeze the instant you fit a part
// — the texture would never be repainted.
function boardKey(info) {
  if (!info) return "-";
  // The boards also paint the driver's name and code and the budget: a seat change that keeps the number
  // must still repaint (#12477 R4).
  const d = info.driver;
  let k = `${info.unlimited ? "U" : info.left}/${info.budget}|${d.num == null ? "-" : d.num}|${d.code || ""}|${d.name || ""}`;
  for (let i = 0; i < info.stats.length; i++) k += `|${info.stats[i].value}`;
  for (let i = 0; i < info.spec.length; i++) k += `|${info.spec[i].label}`;
  return k;
}

const DRESS = 1024;
const D_CREST = { x: 0, y: 0, w: 512, h: 512 };
const D_WORD  = { x: 512, y: 0, w: 512, h: 128 };
const D_BOARD = { x: 512, y: 160, w: 256, h: 352 };
const D_SCREEN = { x: 0, y: 512, w: 512, h: 256 };
// The information boards. Everything a player is deciding on lived only in the
// 2D panel; these put it in the room, on the wall you are already looking at.
const D_STATS  = { x: 512, y: 512, w: 512, h: 256 };
const D_DRIVER = { x: 768, y: 128, w: 256, h: 256 };
const D_SPEC   = { x: 0, y: 768, w: 512, h: 256 };
const D_BUDGET = { x: 512, y: 768, w: 512, h: 128 };
// BUDGET on -X (x set by buildDress). At z -5.4..-2.4 the parts tabs' HERO and
// SIDE presets put it behind the docked sheet (#13408); the door end lands it
// left of the sheet. y 1.75 clears the chest, rack and tyre stacks; z 2.3 clears
// D_SCREEN. Pinned by tests/unit/garage-panel-side + garage-sign-occlusion.
const BUDGET_QUAD = Object.freeze([[0, 1.75, 5.30], [0, 1.75, 2.30], [0, 2.50, 2.30], [0, 2.50, 5.30]]);
// The free 256x128 block below DRIVER: a wide team wordmark for the floor and
// the lit sign over the door, drawn light-on-dark so it works on both.
const D_SIGN = { x: 768, y: 384, w: 256, h: 128 };
// The last free block, 512x128 under BUDGET. The -X pit board has existed since
// the back wall was mirrored but no dress quad was ever placed on it, so a
// team-branded panel rendered as a blank dark box in 41% of the FRONT frame.
// It gets its OWN graphic rather than a second copy of the driver board: two
// identical boards on one wall read as a copy-paste, and a real garage's second
// board is the strategy call, not the drivers again.
const D_STRAT = { x: 512, y: 896, w: 512, h: 128 };

// The decal shader sees sun + ambient + uGlow only — never the point lights. So
// rather than fight that, everything here is painted as SIGNAGE and lit by
// glow: a modern garage's crest wall IS a lightbox, the pit board IS an LED
// panel and the monitors ARE emissive. Relative brightness between surfaces is
// baked into the canvas, because glow is per-draw and there is only one draw.
function paintDress(team, liv, info) {
  const cv = document.createElement("canvas");
  cv.width = cv.height = DRESS;
  const ctx = cv.getContext("2d");
  ctx.clearRect(0, 0, DRESS, DRESS);
  const c1 = rgb(liv && liv.c1, [0.30, 0.32, 0.36]);
  const c2 = rgb(liv && (liv.accent || liv.stripe || liv.c2), [0.6, 0.62, 0.66]);
  // ONE team signature, shared by everything on this atlas that must differ
  // between bays but has no data of its own to differ by — the strategy board's
  // stint plan and the engineers' trace shapes. team.id is already in the dress
  // cache key, so nothing extra has to be folded in.
  let sig = 0;
  for (let i = 0; i < String(team && team.id || "").length; i++)
    sig = (sig * 31 + String(team.id).charCodeAt(i)) & 0xffff;
  // Crest lightbox. The FIELD is chosen for contrast against the mark, and a
  // halo is added ONLY when the mark still lacks separation — the same rule
  // buildAtlas applies on the car. The first version passed the team's own c1
  // as the halo unconditionally, which put a same-hue glow behind a mark
  // sitting on a c1-derived field and softened it instead of separating it.
  const img = LiveryTex.LOGOS && LiveryTex.LOGOS[team.id];
  // What LANDS on this field, whichever path draws the mark: the uploaded PNG's
  // average for the custom team, else LiveryTex.markOnField — which answers
  // with the BACKING when the mark has one. Asking markBase (the horse, the
  // bulls) was the older question and the wrong one for a plated mark: Ferrari
  // returned a near-black horse, the flip below chose a white lightbox, and a
  // white field then rejected Ferrari's own yellow shield at 1.07 against the
  // 1.6 plate floor — so the wall showed a white horse on a RED shield while
  // the car showed the real black-on-yellow.
  // Keying this on img._avg ALONE is what made the flip below dead code the
  // moment the roster stopped shipping logo PNGs — it would be null for every
  // team, the ternary would always take `tinted`, and every crest would land on
  // a dark field whether or not that is the readable choice.
  const onField = (img && img._avg) ? [img._avg]
    : (LiveryTex.markOnField ? LiveryTex.markOnField(team.id, liv) : null);
  const tinted = scale(c1, 0.30);
  // A dark team field reads best, unless what sits on it is dark against it.
  // WORST-case over the list: a disc-backed mark hands back both the sun and
  // the bulls, because the bulls hang off the sun and land here too.
  const worstOn = (f) => onField.reduce(
    (m, c) => Math.min(m, LiveryTex.contrast(c, f)), Infinity);
  const field = (onField && onField.length && LiveryTex.contrast && worstOn(tinted) < 2.2)
    ? (LiveryTex.inkOn ? LiveryTex.inkOn(onField) : [0.93, 0.94, 0.96]) : tinted;
  ctx.fillStyle = css(field); ctx.fillRect(D_CREST.x, D_CREST.y, D_CREST.w, D_CREST.h);
  ctx.strokeStyle = css(c2); ctx.lineWidth = 9;
  ctx.strokeRect(D_CREST.x + 12, D_CREST.y + 12, D_CREST.w - 24, D_CREST.h - 24);
  const inner = { x: D_CREST.x + 40, y: D_CREST.y + 40, w: D_CREST.w - 80, h: D_CREST.h - 80 };
  if (LiveryTex.paintTeamMark) {
    const halo = (img && img._avg && LiveryTex.contrast && LiveryTex.contrast(img._avg, field) < 2.6 && LiveryTex.inkOn)
      ? LiveryTex.inkOn([img._avg]) : null;
    // ONE mark path for the lightbox — same logo / logo2 / logo3 routing as the
    // parts tile and fin badge, scored against the field the crest lands on.
    LiveryTex.paintTeamMark(ctx, team.id, liv, inner, field, { fullLockup: true, halo });
  }
  // Team wordmark strip — the same lockup as the lightbox, left of the name.
  ctx.fillStyle = css(scale(c1, 0.55)); ctx.fillRect(D_WORD.x, D_WORD.y, D_WORD.w, D_WORD.h);
  ctx.fillStyle = css(c2); ctx.fillRect(D_WORD.x, D_WORD.y + D_WORD.h - 9, D_WORD.w, 9);
  const wordMark = { x: D_WORD.x + 12, y: D_WORD.y + 16, w: 96, h: 96 };
  if (LiveryTex.paintTeamMark) {
    LiveryTex.paintTeamMark(ctx, team.id, liv, wordMark, [c1, c2], {});
  }
  ctx.fillStyle = "#f2f3f5";
  ctx.font = "700 48px system-ui, sans-serif";
  ctx.textAlign = "left"; ctx.textBaseline = "middle";
  ctx.fillText(String(team.name || team.short || "").toUpperCase(),
    D_WORD.x + 120, D_WORD.y + D_WORD.h / 2 - 4, D_WORD.w - 136);
  // Pit board: team header, then the two drivers' numbers and codes.
  ctx.fillStyle = "#0a0b0d"; ctx.fillRect(D_BOARD.x, D_BOARD.y, D_BOARD.w, D_BOARD.h);
  ctx.fillStyle = css(c1); ctx.fillRect(D_BOARD.x, D_BOARD.y, D_BOARD.w, 56);
  ctx.fillStyle = "#f4f5f7"; ctx.font = "700 34px system-ui, sans-serif";
  // Every board line is placed at the board's centre x: the wordmark above
  // left textAlign "left", which ran each line off the board's right half.
  ctx.textAlign = "center";
  ctx.fillText(String(team.short || ""), D_BOARD.x + D_BOARD.w / 2, D_BOARD.y + 29);
  const drv = [seatDriverAt(team, 0), seatDriverAt(team, 1)];
  for (let i = 0; i < 2; i++) {
    const d = drv[i] || {}, top = D_BOARD.y + 78 + i * 140;
    ctx.fillStyle = "#f4f5f7"; ctx.font = "700 88px system-ui, sans-serif";
    ctx.fillText(d.num == null ? "--" : String(d.num), D_BOARD.x + D_BOARD.w / 2, top + 46);
    ctx.fillStyle = css(c2); ctx.font = "700 30px system-ui, sans-serif";
    ctx.fillText(String(d.code || ""), D_BOARD.x + D_BOARD.w / 2, top + 108);
  }
  // Engineer screens: six tiles of plausible telemetry.
  ctx.fillStyle = "#05070a"; ctx.fillRect(D_SCREEN.x, D_SCREEN.y, D_SCREEN.w, D_SCREEN.h);
  for (let t = 0; t < 6; t++) {
    const tx = D_SCREEN.x + (t % 3) * (D_SCREEN.w / 3), ty = D_SCREEN.y + ((t / 3) | 0) * (D_SCREEN.h / 2);
    const tw = D_SCREEN.w / 3 - 6, th = D_SCREEN.h / 2 - 6;
    ctx.fillStyle = "#0b1016"; ctx.fillRect(tx + 3, ty + 3, tw, th);
    // Six identical sine traces in two fixed colours, for eleven teams. The
    // engineers' bank is the -X wall's centrepiece and the SIDE preset looks
    // straight at it, so every bay was quoting the same telemetry. One trace
    // colour now comes from the livery accent, and the waveform is seeded off
    // the team id: same idiom as the strategy board above, and the reason is
    // the same — a shared graphic is a bay that could belong to anyone.
    const tSeed = (sig + t * 7) % 32;
    ctx.strokeStyle = t % 2 ? css(c2) : "#e2a33c"; ctx.lineWidth = 2;
    ctx.beginPath();
    for (let k = 0; k <= 22; k++) {
      const px = tx + 8 + (tw - 16) * (k / 22);
      const py = ty + th * 0.55
        - Math.sin(k * (0.55 + tSeed * 0.035) + t + tSeed) * th * 0.20
        - Math.sin(k * 0.31 + tSeed) * th * 0.07
        - (k % (3 + (tSeed % 4))) * 1.4;
      if (k) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
    ctx.stroke();
    ctx.strokeStyle = "rgba(120,150,175,0.22)"; ctx.lineWidth = 1;
    for (let gl = 1; gl < 4; gl++) {
      ctx.beginPath(); ctx.moveTo(tx + 6, ty + th * (gl / 4)); ctx.lineTo(tx + tw, ty + th * (gl / 4)); ctx.stroke();
    }
  }
  // Strategy strip: the stint plan, in the team's own colours. Three rows of
  // compound + laps, which is what the second board in a real bay shows.
  {
    const R = D_STRAT;
    ctx.fillStyle = "#07090c"; ctx.fillRect(R.x, R.y, R.w, R.h);
    ctx.fillStyle = css(c1); ctx.fillRect(R.x, R.y, R.w, 26);
    // Light-on-dark or dark-on-light by luminance. The older boards here pin a
    // fixed near-white, which disappears on a pale livery (Haas is white).
    const hi = c1[0] * 0.30 + c1[1] * 0.59 + c1[2] * 0.11 > 0.55;
    ctx.fillStyle = hi ? "#0a0b0d" : "#f4f5f7";
    ctx.font = "700 18px system-ui, sans-serif";
    ctx.textAlign = "left"; ctx.textBaseline = "middle";
    ctx.fillText("RACE PLAN", R.x + 12, R.y + 13);
    ctx.textAlign = "right";
    ctx.fillText(String(team.short || team.name || "").toUpperCase(), R.x + R.w - 12, R.y + 13);
    const h = sig;
    const COMP = [["SOFT", "#d8443c"], ["MED", "#d8b23c"], ["HARD", "#d8d8d8"]];
    for (let r = 0; r < 3; r++) {
      const y = R.y + 44 + r * 28, c = COMP[(h + r * 2 + (r === 1 ? 1 : 0)) % 3];
      ctx.fillStyle = "#101720"; ctx.fillRect(R.x + 10, y - 11, R.w - 20, 22);
      ctx.fillStyle = c[1]; ctx.beginPath(); ctx.arc(R.x + 28, y, 8, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#c8d4de"; ctx.font = "600 15px system-ui, sans-serif";
      ctx.textAlign = "left";
      ctx.fillText(`STINT ${r + 1}   ${c[0]}`, R.x + 46, y);
      ctx.textAlign = "right"; ctx.fillStyle = css(c2);
      ctx.fillText(`${12 + ((h >> (r * 3)) & 7) * 3} LAPS`, R.x + R.w - 18, y);
    }
  }
  // SIGN — the team wordmark on its own, for the floor mark and the lit sign
  // over the door. Transparent field so it reads on whatever it is laid on.
  ctx.clearRect(D_SIGN.x, D_SIGN.y, D_SIGN.w, D_SIGN.h);
  ctx.fillStyle = "#e9ecef"; ctx.font = "700 30px system-ui, sans-serif";
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(String(team.name || team.short || "").toUpperCase(),
    D_SIGN.x + D_SIGN.w / 2, D_SIGN.y + D_SIGN.h / 2, D_SIGN.w - 16);
  return { canvas: cv };
}
// ── information boards ─────────────────────────────────────────────────────
// `info` is what the player is actually deciding on. Null (no parts handle
// yet, or Parts absent) leaves these regions transparent, and the quads then
// paint nothing rather than showing a board full of zeroes.
//
// A SEPARATE PASS over the SAME canvas, because these four regions are the only
// part of the atlas a part pick changes. One paintDress keyed on everything
// would repaint the crest lightbox, the wordmarks, the pit board, six
// telemetry screens and the strategy strip on every brake-duct fit to arrive
// at the same pixels — and rebuild() would throw the whole bay's geometry away
// with it. The boards repaint over their own opaque panels, so no clear
// is needed between passes.
function paintBoards(cv, team, liv, info) {
  if (!info) return;
  const ctx = cv.getContext("2d");
  const c1 = rgb(liv && liv.c1, [0.30, 0.32, 0.36]);
  const c2 = rgb(liv && (liv.accent || liv.stripe || liv.c2), [0.6, 0.62, 0.66]);
  const panel = (R, title) => {
    ctx.fillStyle = "#0a0c10"; ctx.fillRect(R.x, R.y, R.w, R.h);
    ctx.fillStyle = css(scale(c1, 0.75)); ctx.fillRect(R.x, R.y, R.w, 44);
    ctx.fillStyle = "#f2f3f5"; ctx.font = "700 27px system-ui, sans-serif";
    ctx.textAlign = "left"; ctx.textBaseline = "middle";
    ctx.fillText(title, R.x + 18, R.y + 23);
    ctx.textAlign = "center";
  };
  // STATS — the same four figures the panel projects with Parts.roundedStat.
  panel(D_STATS, "CAR PERFORMANCE");
  const keys = Parts.STAT_KEYS;
  for (let i = 0; i < keys.length; i++) {
    const st = info.stats[i], y = D_STATS.y + 74 + i * 46;
    ctx.textAlign = "left"; ctx.fillStyle = "#9aa4b2"; ctx.font = "700 21px system-ui, sans-serif";
    ctx.fillText(keys[i].label, D_STATS.x + 18, y);
    const bx = D_STATS.x + 168, bw = 250;
    ctx.fillStyle = "#191d24"; ctx.fillRect(bx, y - 11, bw, 22);
    ctx.fillStyle = css(c2);
    ctx.fillRect(bx, y - 11, Math.max(2, bw * Math.min(1, st.value / 120)), 22);
    ctx.textAlign = "right"; ctx.fillStyle = "#f2f3f5"; ctx.font = "700 24px system-ui, sans-serif";
    ctx.fillText(String(st.value), D_STATS.x + D_STATS.w - 66, y);
    // The delta against the bare chassis is the whole point of a parts screen.
    ctx.font = "700 18px system-ui, sans-serif";
    ctx.fillStyle = st.delta > 0 ? "#4ad07a" : st.delta < 0 ? "#e2645a" : "#6b7480";
    ctx.fillText(st.delta > 0 ? "+" + st.delta : String(st.delta), D_STATS.x + D_STATS.w - 14, y);
    ctx.textAlign = "center";
  }
  // BUDGET — spent against the cap, with a bar that empties as you spend.
  panel(D_BUDGET, "BUDGET");
  ctx.textAlign = "left"; ctx.fillStyle = "#f2f3f5"; ctx.font = "700 40px system-ui, sans-serif";
  if (info.unlimited) {
    ctx.fillText("FREE BUILD", D_BUDGET.x + 18, D_BUDGET.y + 84);
    ctx.fillStyle = "#8f98a6"; ctx.font = "700 20px system-ui, sans-serif";
    ctx.fillText("NO BUDGET LIMIT", D_BUDGET.x + 18, D_BUDGET.y + 118);
  } else {
    ctx.fillText(`${I18n.n(info.left)} cr`, D_BUDGET.x + 18, D_BUDGET.y + 84, 164);
    ctx.fillStyle = "#8f98a6"; ctx.font = "700 20px system-ui, sans-serif";
    ctx.fillText(`OF ${I18n.n(info.budget)} REMAINING`, D_BUDGET.x + 190, D_BUDGET.y + 88);
    const rw = D_BUDGET.w - 36;
    ctx.fillStyle = "#191d24"; ctx.fillRect(D_BUDGET.x + 18, D_BUDGET.y + 104, rw, 12);
    ctx.fillStyle = css(c2);
    ctx.fillRect(D_BUDGET.x + 18, D_BUDGET.y + 104, rw * Math.max(0, Math.min(1, info.left / info.budget)), 12);
  }
  ctx.textAlign = "center";
  // DRIVER — the SELECTED seat, not simply the first one on the entry list.
  panel(D_DRIVER, "DRIVER");
  ctx.fillStyle = css(c2); ctx.font = "700 96px system-ui, sans-serif";
  ctx.fillText(info.driver.num == null ? "--" : String(info.driver.num),
    D_DRIVER.x + D_DRIVER.w / 2, D_DRIVER.y + 122);
  ctx.fillStyle = "#f2f3f5"; ctx.font = "700 30px system-ui, sans-serif";
  ctx.fillText(String(info.driver.code || ""), D_DRIVER.x + D_DRIVER.w / 2, D_DRIVER.y + 180);
  ctx.fillStyle = "#9aa4b2"; ctx.font = "600 19px system-ui, sans-serif";
  ctx.fillText(String(info.driver.name || ""), D_DRIVER.x + D_DRIVER.w / 2, D_DRIVER.y + 218, D_DRIVER.w - 20);
  // SPEC — every fitted component, two columns of six. The row that CHANGED
  // since the last paint carries the accent, so the wall answers "what did I
  // just fit" without a glance back at the panel; the marker fades with the
  // next pick because a board full of highlights marks nothing.
  panel(D_SPEC, "FITTED SPEC");
  for (let i = 0; i < info.spec.length && i < 12; i++) {
    const col = i < 6 ? 0 : 1, row = i % 6;
    const sx = D_SPEC.x + 16 + col * (D_SPEC.w / 2), sy = D_SPEC.y + 74 + row * 30;
    const changed = lastSpec && lastSpec[i] !== undefined && lastSpec[i] !== info.spec[i].label;
    ctx.textAlign = "left";
    if (changed) { ctx.fillStyle = css(c2); ctx.fillRect(sx - 8, sy - 11, 4, 22); }
    ctx.fillStyle = changed ? css(c2) : "#79828f"; ctx.font = "700 15px system-ui, sans-serif";
    ctx.fillText(info.spec[i].cat, sx, sy);
    ctx.fillStyle = "#e8eaee"; ctx.font = "600 17px system-ui, sans-serif";
    ctx.fillText(info.spec[i].label, sx + 92, sy, D_SPEC.w / 2 - 112);
    ctx.textAlign = "center";
  }
  lastSpec = info.spec.map((s) => s.label);
}
let lastSpec = null;

// UV rect for an atlas region. v is flipped because createTexture uploads with
// FLIP_Y, exactly as carDecalData's uvOf does — but U is NOT pre-flipped here:
// that flip exists to un-mirror the car, which draws through MAT_REFLECT_X
// (det -1). These quads are world-space on the identity, so flipping U would
// mirror every logo in the bay.
function uvOf(r) {
  return { uL: r.x / DRESS, uR: (r.x + r.w) / DRESS, vT: 1 - r.y / DRESS, vB: 1 - (r.y + r.h) / DRESS };
}
// corners in [BL, BR, TR, TL] as seen from the front of the quad.
function dquad(out, c, n, region) {
  const u = uvOf(region), i = out.pos.length / 3;
  const uvs = [[u.uL, u.vB], [u.uR, u.vB], [u.uR, u.vT], [u.uL, u.vT]];
  for (let k = 0; k < 4; k++) {
    out.pos.push(c[k][0], c[k][1], c[k][2]);
    out.nrm.push(n[0], n[1], n[2]);
    out.uv.push(uvs[k][0], uvs[k][1]);
  }
  out.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
}
// Grouped by wall, exactly like the props and for a sharper reason: drawDecal
// calls setCull(false), so a decal is DOUBLE-SIDED and does NOT cull with the
// wall it is painted on. Without this split, standing outside the bay you read
// the near wall's wordmark through the culled-away wall, mirrored.
function buildDress(SIDES) {
  const g = {};
  for (let i = 0; i < SIDES.length; i++) g[SIDES[i]] = { pos: [], nrm: [], uv: [], idx: [] };
  const zb = Z_BACK + 0.03, zd = Z_DOOR - 0.03, xw = HALF_W - 0.03;
  // Back wall: the crest lightbox, the wordmark under it, and the pit board.
  // Height is framing, not decoration, and the ceiling here is MEASURED, not
  // guessed. The FRONT preset puts the eye at (0, 2.08, 8.28) looking at
  // SP_CAR_CTR through a 36 deg vertical fov; solving NDC.y = 1 on the plane
  // z = Z_BACK gives y = 3.76 as the exact top of the frame. A crest topped at
  // 3.75 is therefore touching the edge — its border reads as cut off — which
  // is what three successive "lower it a bit" passes kept rediscovering.
  // 3.40 is the same mark with a visible margin above it, and a fully visible
  // crest reads BIGGER than a taller one whose frame is sliced.
  // Raised 1.20-3.40 -> 1.30-3.50 to open a gap for the lightbox sill. The
  // wordmark below tops out at 1.15 and the FRONT frame tops out at 3.76, so
  // this is the whole budget: 15 cm under the crest, 26 cm over it.
  dquad(g.back, [[-1.45, 1.30, zb], [1.45, 1.30, zb], [1.45, 3.50, zb], [-1.45, 3.50, zb]], [0, 0, 1], D_CREST);
  dquad(g.back, [[-2.6, 0.42, zb], [2.6, 0.42, zb], [2.6, 1.15, zb], [-2.6, 1.15, zb]], [0, 0, 1], D_WORD);
  // ON the pit-board panel (x 4.25..5.15, y 1.68..2.92, front face z -6.09).
  // The panel moved from x 3.3 to x 4.70 and this quad did not follow it, so the
  // graphic hung 0.29 m proud of the wall in open air AND covered the right
  // third of the driver board next to it.
  dquad(g.back, [[4.30, 1.74, -6.085], [5.10, 1.74, -6.085], [5.10, 2.86, -6.085], [4.30, 2.86, -6.085]], [0, 0, 1], D_BOARD);
  // The -X board, which carried no graphic at all until now. Inset inside the
  // 0.52 x 0.20 half-extent panel above, front face at z -6.09.
  dquad(g.back, [[-5.16, 2.26, -6.085], [-4.24, 2.26, -6.085], [-4.24, 2.58, -6.085], [-5.16, 2.58, -6.085]], [0, 0, 1], D_STRAT);
  // Side walls: the wordmark repeated. Corner order is built per side so the
  // text reads the right way round from inside each wall.
  // Side-wall wordmarks, in the y 3.10-3.60 band that both walls have free.
  // At y 2.42-2.92 the -X one would sit behind the monitor bank (0.19 m
  // proud). The deep bay (z -5.40..-2.40) is left to the data boards, so the
  // wordmarks only take the two bays forward of that.
  const wordZ = [[-4.6, -2.4], [-1.1, 1.1], [2.4, 4.6]];
  for (let i = 0; i < wordZ.length; i++) {
    const z0 = wordZ[i][0], z1 = wordZ[i][1];
    // i 0 is the deep bay, which now carries a data board on EACH wall.
    if (i > 0) dquad(g.nx, [[-xw, 3.10, z1], [-xw, 3.10, z0], [-xw, 3.60, z0], [-xw, 3.60, z1]], [1, 0, 0], D_WORD);
    if (i > 0) dquad(g.px, [[xw, 3.10, z0], [xw, 3.10, z1], [xw, 3.60, z1], [xw, 3.60, z0]], [-1, 0, 0], D_WORD);
  }
  // The information boards. Back-wall boards sit in the SAME y 1.3-3.8 band as
  // the crest for the same reason it does: the preview's vertical half-FOV is
  // 18 deg about an aim point at y 0.45 and the back wall is ~14 m out, so a
  // board above ~y 4 is already cropped by the top of the frame.
  // PERFORMANCE DATA ON THE SIDE WALL, IDENTITY ON THE BACK WALL: boards
  // flanking the crest leave the mark ~100 px tall on a 1000 px canvas with a
  // board hard against each side of it.
  // STATS goes on the -X wall, not stacked above SPEC on +X. Solving the FRONT
  // preset's frustum on the plane x = HALF_W puts NDC.y = 1 at about y 3.2
  // there, so a board at y 3.28..4.78 shows nothing but its bottom edge; and
  // the two walls are not symmetric in this framing either, because the docked
  // sheet shifts the visible centre to the LEFT, which pulls -X content toward
  // the middle of the frame and pushes +X content off its right edge. The SIDE
  // preset also looks straight at this wall (the eye is outside +X, which culls
  // it), so the live stats get the one dead-on reading in the whole set.
  dquad(g.nx, [[-xw, 1.60, -2.40], [-xw, 1.60, -5.40], [-xw, 3.10, -5.40], [-xw, 3.10, -2.40]], [1, 0, 0], D_STATS);
  // BUDGET and FITTED SPEC stay off +X, which NO camera preset frames: `side`
  // puts the eye at x +11.1 and back-face culls +X entirely, `front` projects
  // that wall to NDC.x ~ +0.43 which is behind the docked setup sheet, and
  // `hero` is ~84 deg off axis — boards a player reads while spending money
  // would be reachable only by spinning the turntable. BUDGET goes on -X (the
  // wall `side` looks straight at), FITTED SPEC onto the bare left half of the
  // back wall, which is 41% of the `front` frame and already carries the crest
  // and driver boards. BUDGET_QUAD says where on -X and why (#13408).
  dquad(g.nx, BUDGET_QUAD.map((p) => [-xw, p[1], p[2]]), [1, 0, 0], D_BUDGET);
  // Square, because D_DRIVER is a square atlas region and a stretched quad would
  // squash the number.
  dquad(g.back, [[1.70, 1.75, zb], [3.70, 1.75, zb], [3.70, 3.75, zb], [1.70, 3.75, zb]], [0, 0, 1], D_DRIVER);
  dquad(g.back, [[-4.10, 2.15, zb], [-1.70, 2.15, zb], [-1.70, 3.35, zb], [-4.10, 3.35, zb]], [0, 0, 1], D_SPEC);
  // FLOOR WORDMARK at the deep end — the TOP framing is a bare grey expanse and
  // it is the one view where every wall mark is edge-on. D_SIGN, not D_CREST:
  // the crest carries a dark team-colour FIELD, and a dark field on a dark
  // floor lit only by sun+ambient+glow (drawDecal never sees the lamps) is
  // invisible, which is exactly how it rendered. D_SIGN is bright letters on
  // transparent, so it reads as paint on concrete the way a real bay does.
  // y 0.004 clears the floor (0) and the expansion joints (0.002).
  dquad(g.mid, [[-2.30, 0.004, -4.15], [2.30, 0.004, -4.15], [2.30, 0.004, -5.95], [-2.30, 0.004, -5.95]],
    [0, 1, 0], D_SIGN);
  // A SECOND floor mark at the door end. The deep-end one reads in the FRONT
  // framing (NDC.y about +0.14, on the floor behind the car) but not in the TOP
  // one: there the camera's right axis is -Z, so negative z lands on the RIGHT
  // of the canvas, under the docked sheet. z +4.1..+5.9 maps to NDC.x about
  // -0.57 — the open floor to the left of the car, which is the one part of the
  // TOP framing that was still bare grey. Corner order keeps U along +X and V
  // along -Z exactly as above, so the winding stays +Y-facing and the letters
  // run the same way; naively translating the first quad forward flips both.
  dquad(g.mid, [[-2.30, 0.004, 5.90], [2.30, 0.004, 5.90], [2.30, 0.004, 4.10], [-2.30, 0.004, 4.10]],
    [0, 1, 0], D_SIGN);
  // Lit team sign over the garage door, above the shutter travel (slats top at
  // y 4.77) — the first thing the REAR and door-side framings see.
  // 5 mm in front of the lit fascia's face (z 6.21; the block runs 6.21-6.31,
  // and at z 6.30 this quad was INSIDE it, drawn to nothing), inside the guide
  // rails (x 2.70-2.88) and above the lintel soffit (y 4.78-4.82).
  dquad(g.door, [[2.66, 4.83, 6.205], [-2.66, 4.83, 6.205], [-2.66, 4.99, 6.205], [2.66, 4.99, 6.205]], [0, 0, -1], D_SIGN);
  // Engineer screens above the desk, and the notice board by the door.
  dquad(g.nx, [[-5.18, 1.10, 2.15], [-5.18, 1.10, -0.95], [-5.18, 2.65, -0.95], [-5.18, 2.65, 2.15]], [1, 0, 0], D_SCREEN);
  // Clear of the shelving (x -4.87..-2.51, up to y 2.06) and the shutter rail.
  dquad(g.door, [[4.20, 1.40, zd], [5.20, 1.40, zd], [5.20, 2.75, zd], [4.20, 2.75, zd]], [0, 0, -1], D_BOARD);
  // A wordmark ON THE SHUTTER, not on the wall behind it. The REAR preset puts
  // the eye behind the back wall (which culls), so the door wall is the whole
  // backdrop from there — but the shutter slats stand at z 6.25..6.35 and the
  // dress plane is z 6.37, so a quad on the wall is depth-tested away by the
  // slats and was never visible. z 6.24 puts it on the roller door's face,
  // which is where a real garage brands it anyway.
  // y 2.60..3.20, not 3.30..3.90: the REAR preset's eye is (0, 2.28, -7.95) and
  // the same frustum solve on the plane z = Z_DOOR tops the frame out at y 3.62,
  // so the taller band lost its upper third off the top of the canvas.
  dquad(g.shutter, [[2.3, 2.60, 6.24], [-2.3, 2.60, 6.24], [-2.3, 3.20, 6.24], [2.3, 3.20, 6.24]], [0, 0, -1], D_WORD);
  return g;
}

// ── room LOOKS (B·G1; table in GaragePrims.LOOKS) ─────────────────────────────
// What a look changes, by surface. The shell (walls, ceiling) and the floor
// stay vertex colour in their own meshes; anything mounted ON a wall goes in
// that wall's per-side group so it culls with it, and lit parts go in the LED
// groups (emissive) exactly like the stock fixtures. Nothing here moves a
// light record: the rig is the lighting lane's.
const { block, cyl, tube, tile, lookCol, CEIL_Y, STEEL, MAT } = GaragePrims;
const livCols = (liv) => [rgb(liv && liv.c1, [0.30, 0.32, 0.36]), rgb(liv && (liv.accent || liv.stripe || liv.c2), [0.55, 0.57, 0.62])];
// The shell's wall bands and colours under a look: { bands, wallAt(y, back), seamed, ceil }.
function lookWall(L, liv) {
  const [c1, c2] = livCols(liv), W = L.wall;
  const dado = lookCol(W.dado, c1, c2), stripe = lookCol(W.stripe, c1, c2), panel = lookCol(W.panel, c1, c2);
  const back = W.back ? lookCol(W.back, c1, c2) : null;
  const bands = [[0, 0.12, 1, W.skirt], [0.12, 1.50, 2], [1.50, 1.62, 1]];
  if (W.seam === "block") {
    // Block courses as real bands: a 2 cm mortar line every 20 cm, so the
    // course reads as a line at any distance instead of a vertex-colour ramp.
    const mortar = scale(panel, 0.62);
    for (let y = 1.62; y < CEIL_Y - 0.01; y += 0.20) {
      const y1 = Math.min(CEIL_Y, y + 0.18);
      bands.push([y, y1, 1]);
      if (y1 < CEIL_Y) bands.push([y1, Math.min(CEIL_Y, y1 + 0.02), 1, mortar]);
    }
  } else bands.push([1.62, CEIL_Y, 4]);
  const wallAt = (y, isBack) => (isBack && back ? (y < 0.12 ? W.skirt : back) : y < 1.4995 ? dado : y < 1.6205 ? stripe : panel);
  // Stock battens only on the stock room; a look draws its own joints.
  const seamed = (col) => col;
  // FLAT, not CONCRETE: the pack's concrete layer multiplies albedo by a dark
  // texel (albedo * tex * 2), which pinned every look's walls to the same
  // ~7% grey whatever colour they were given (round 1 captures, all ~18/255).
  return { bands, wallAt, seamed, ceil: L.ceil, mat: L.wall.mat != null ? L.wall.mat : MAT.FLAT };
}
// Floor colour overrides for buildBayFloor: { SLAB, IN, PAINT, WALK, band, key }.
function lookFloorCols(L, liv) {
  const [c1, c2] = livCols(liv), F = L.floor;
  return { SLAB: lookCol(F.slab, c1, c2), IN: lookCol(F.inner, c1, c2), PAINT: lookCol(F.paint, c1, c2),
           WALK: lookCol(F.walk, c1, c2), band: lookCol(F.band, c1, c2), key: lookCol(F.key, c1, c2) };
}
// Floor extras: the car's own outline and its four wheel stations, painted
// where the crew stand — real geometry at +3 mm (the joints are +2 mm, the
// keyline +1 mm), clear of the floor wordmarks at |z| > 4.1.
function lookFloor(out, liv, L) {
  const [c1, c2] = livCols(liv), F = L.floor;
  const oc = F.outline ? lookCol(F.outline, c1, c2) : null;
  const Y = 0.003, M = MAT.ASPHALT, T = 0.05;
  if (oc) {
    const X0 = -1.15, X1 = 1.15, Z0 = -3.05, Z1 = 3.55;
    tile(out, X0, X1, Z0, Z0 + T, oc, Y, M); tile(out, X0, X1, Z1 - T, Z1, oc, Y, M);
    tile(out, X0, X0 + T, Z0, Z1, oc, Y, M); tile(out, X1 - T, X1, Z0, Z1, oc, Y, M);
    // Wheel stations: an L at each corner, outboard of the tyre.
    for (const [wx, wz] of [[1.62, 1.7], [-1.62, 1.7], [1.62, -1.6], [-1.62, -1.6]]) {
      tile(out, wx - 0.30, wx + 0.30, wz - 0.03, wz + 0.03, oc, Y, M);
      tile(out, wx - 0.03, wx + 0.03, wz - 0.30, wz + 0.30, oc, Y, M);
    }
  }
  if (L.ceilLed === "pendants") {
    // Hazard chevrons along the door threshold: the bare-workshop tell.
    const yel = [0.85, 0.66, 0.06], blk = [0.05, 0.05, 0.05];
    for (let i = 0; i < 18; i++) {
      const x = -2.7 + i * 0.30;
      tile(out, x, x + 0.30, Z_DOOR - 0.75, Z_DOOR - 0.30, i % 2 ? yel : blk, Y, M);
    }
  }
  // Rain-ready: wet-look puddle bands along the car box (cool specular lanes).
  if (L.floor && L.floor.wetBands) {
    const wet = [0.55, 0.60, 0.66];
    for (const z of [-2.2, 0.2, 2.4])
      tile(out, -0.95, 0.95, z - 0.08, z + 0.08, wet, Y + 0.001, M);
  }
}
function truss(out, L, bay) {
  if (lookTruss(out, L)) return;
  for (let s = -1; s <= 1; s += 2)
    block(out, s * 2.6, CEIL_Y - 0.42, 0, 0.06, 0.06, (Z_DOOR - Z_BACK) / 2, STEEL, MAT.METAL);
  for (let i = 0; i <= 4; i++) {
    const z = Z_BACK + (Z_DOOR - Z_BACK) * (i / 4);
    block(out, 0, CEIL_Y - 0.42, z, 2.7, 0.05, 0.06, STEEL, MAT.METAL);
    // Hanger rods to the roof: the truss hung 0.42 m under the ceiling held by
    // nothing. Setup-screen bay only (`bay`); the trackside rows keep their tri budget.
    if (bay) for (let s = -1; s <= 1; s += 2) block(out, s * 2.6, CEIL_Y - 0.185, z, 0.015, 0.185, 0.015, STEEL, MAT.METAL);
  }
}

// The roof structure under a look. Returns false for "stock" (the caller
// builds the shipped truss).
function lookTruss(out, L) {
  if (!L || L.truss === "stock") return false;
  if (L.truss === "rails") {
    // Slim anodised light rails only: the studio ceiling is the panels.
    for (const s of [-1, 1]) {
      block(out, s * 2.6, CEIL_Y - 0.12, 0, 0.035, 0.035, (Z_DOOR - Z_BACK) / 2 - 0.3, GREY_RAIL);
      // Hangers, so a rail is hung from the ceiling rather than floating under it.
      for (let z = -5.0; z <= 5.01; z += 2.5) block(out, s * 2.6, CEIL_Y - 0.0425, z, 0.008, 0.0425, 0.008, GREY_RAIL);
    }
    return true;
  }
  // "heavy": four deep Warren trusses spanning the bay plus purlins.
  const ST = [0.20, 0.21, 0.23], lo = CEIL_Y - 0.95, hi = CEIL_Y - 0.12;
  for (const z of [-4.8, -1.6, 1.6, 4.8]) {
    // Chords run wall to wall (they bear on the walls), the top chord to the
    // ceiling's underside: hi + 0.05 = CEIL_Y - 0.07, closed by the purlins.
    block(out, 0, lo, z, HALF_W, 0.05, 0.07, ST, MAT.METAL);
    block(out, 0, hi, z, HALF_W, 0.05, 0.07, ST, MAT.METAL);
    for (let i = 0; i < 10; i++) {
      const xa = -HALF_W + 0.05 + i * ((HALF_W * 2 - 0.1) / 10), xb = xa + (HALF_W * 2 - 0.1) / 10;
      tube(out, [xa, i % 2 ? hi : lo, z], [xb, i % 2 ? lo : hi, z], 0.035, ST, 6, MAT.METAL);
    }
  }
  // Purlins sit on the top chords and carry the roof: wall to wall in z, top face at CEIL_Y.
  for (const x of [-3.6, -1.2, 1.2, 3.6]) block(out, x, (hi + 0.05 + CEIL_Y) / 2, 0, 0.05, (CEIL_Y - hi - 0.05) / 2, (Z_DOOR - Z_BACK) / 2, ST, MAT.METAL);
  return true;
}
const GREY_RAIL = [0.55, 0.56, 0.60];
// Wall-mounted, LIT geometry: panel joints (studio). Per-side groups.
function lookProps(g, liv, L) {
  if (L.wall.seam !== "joint") return;
  const J = [0.10, 0.105, 0.115], p = L.wall.jointPitch || 1.35;
  const d = 0.006, h = (CEIL_Y - 0.12) / 2, cy = 0.12 + h;
  for (let z = Z_BACK + p; z < Z_DOOR - 0.2; z += p)
    for (const s of [-1, 1]) block(s < 0 ? g.nx : g.px, s * (HALF_W - d), cy, z, d, h, 0.008, J);
  for (let x = -HALF_W + p; x < HALF_W - 0.2; x += p) block(g.back, x, cy, Z_BACK + d, 0.008, h, d, J);
  // A horizontal joint at 2 m panel height, and the shadow-gap over the dado.
  for (const y of [1.66, 2.70]) {
    for (const s of [-1, 1]) block(s < 0 ? g.nx : g.px, s * (HALF_W - d), y, 0, d, 0.008, HALF_W + 1.0, J);
    block(g.back, 0, y, Z_BACK + d, HALF_W, 0.008, d, J);
  }
}
// Emissive geometry: ceiling lighting, lit wall slats, back-wall frames and header bands.
function lookLed(g, liv, L) {
  const [c1, c2] = livCols(liv), zb = Z_BACK + 0.008;   // half-depth 0.008: back face on the wall
  if (L.ceilLed === "grid") {
    for (const x of [-2.0, 2.0]) for (let i = -2; i <= 2; i++) {
      const z = i * 2.4;
      block(g.mid, x, CEIL_Y - 0.02, z, 0.34, 0.02, 0.34, GREY(0.30));     // trim, top at CEIL_Y
      block(g.mid, x, CEIL_Y - 0.045, z, 0.30, 0.005, 0.30, [1.12, 1.12, 1.16]);   // lens, against the trim
    }
  } else if (L.ceilLed === "strips") {
    for (const x of [-1.4, 1.4]) {
      block(g.mid, x, CEIL_Y - 0.02, 0, 0.07, 0.02, (Z_DOOR - Z_BACK) / 2, GREY(0.03));    // channel, wall to wall
      const lens = L.hotStrips ? [1.15, 1.20, 1.35] : [0.95, 1.05, 1.20];
      block(g.mid, x, CEIL_Y - 0.045, 0, 0.035, 0.005, (Z_DOOR - Z_BACK) / 2 - 0.05, lens);
    }
  } else if (L.ceilLed === "pendants") {
    for (const x of [-2.2, 2.2]) for (const z of [-4.0, 0, 4.0]) {
      cyl(g.mid, x, 3.95, z, 0.012, CEIL_Y - 3.95, GREY(0.05), 4);           // drop cable
      cyl(g.mid, x, 3.80, z, 0.30, 0.16, [0.10, 0.16, 0.12], 12);             // enamel shade
      block(g.mid, x, 3.79, z, 0.20, 0.01, 0.20, [1.18, 1.05, 0.80]);         // lamp face
    }
  }
  if (L.wall.seam === "slat") {
    // Lit accent slats up the side walls, in the gaps between the boards.
    for (const s of [-1, 1]) for (const z of [-6.0, -1.7, 3.0, 5.9])
      block(s < 0 ? g.nx : g.px, s * (HALF_W - 0.015), 1.55, z, 0.015, 1.40, 0.035, scale(c2, 1.3));   // back face on the wall
  }
  if (L.backWall === "frame") {
    const fc = scale(c2, 1.25), X = HALF_W - 0.25;
    for (const y of [0.18, 4.55]) block(g.back, 0, y, zb, X, 0.03, 0.008, fc);
    for (const sx of [-1, 1]) block(g.back, sx * X, 2.365, zb, 0.03, 2.215, 0.008, fc);
  } else if (L.backWall === "header") {
    // Wall to wall: a header band that stops 2 cm short of each corner reads as a stuck-on strip.
    block(g.back, 0, 3.92, zb, HALF_W, 0.20, 0.008, scale(c1, 1.05));
    block(g.back, 0, 3.70, zb, HALF_W, 0.015, 0.008, scale(c2, 1.2));
  }
}
const GREY = (v) => [v, v * 1.01, v * 1.05];

  // The boards repaint a changed spec line in a highlight: scene.js forgets the previous spec on a rebuild (resetSpec) and
  // drops the stamped boardInfo cache too when the room is released.
  function resetSpec() { lastSpec = null; }
  function releaseDress() { lastSpec = null; _boardInfo = null; _boardInfoKey = ""; }

  return { seatDriverAt, boardInfo, boardKey, paintDress, paintBoards, buildDress, resetSpec, releaseDress,
    lookWall, lookFloorCols, lookFloor, truss, lookProps, lookLed, BUDGET_QUAD };
})();

Object.freeze(GarageDress);
