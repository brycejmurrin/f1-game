/* Apex 26 — GarageScene: the room the setup preview happens in. Bay shell, roof truss, LED fixtures, pit equipment, the floor and the light rig — everything in the garage that is not the car. */
const GarageScene = (function () {
  "use strict";

let _gfx = null;            // renderer handle, set once by init()
function init(gfx) { Log.info("game", "GarageScene.init"); if (_gfx && _gfx !== gfx) release(); _gfx = gfx; if (typeof GarageCrew !== "undefined") GarageCrew.init(gfx); }

// The frame clear colour (gfx reads fogColor as the clear) — the "outside" the
// bay is silhouetted against, and what the apron disc's rim fades into.
const BACKDROP = [0.035, 0.038, 0.046];   // MUTATED per ctx.night in rebuild() — game.js reads this array each frame

// SKYLIGHT replaces the preview's old sunColor:[1,1,1]. It has to come down for
// this room to work at all: a lamp's shading is att = win^2/(distC^2+1) with
// distC = max(dist, uLampNearClamp) and the clamp defaulting to 4, so NO lamp
// can ever contribute more than 1/17 = 0.059 of albedo. The preview's old rig
// (energy 0.88) was therefore delivering ~5% of the picture and the sun was
// delivering the rest — which is exactly why it read as a product shot on a
// seamless rather than a room. Ten fixtures at ~10x that energy, against a sun
// dimmed to a roof-light fill, is what puts the lighting back in the lamps.
const SKYLIGHT = [0.55, 0.55, 0.58];
const AMB_SKY = [0.200, 0.215, 0.250], AMB_GROUND = [0.130, 0.125, 0.118];

// Mesh primitives, room dimensions and the shared colours live in
// js/garage/scene-prims.js (GaragePrims); the pit equipment in scene-equipment.js
// (GarageEquipment); the live atlas in scene-live.js (GarageLive).
const { HALF_W, Z_BACK, Z_DOOR, CEIL_Y, PANEL, STEEL, DARK, panelGrid, block, cyl, tube, hose, MAT, smooth, scale, rgb, pushMat, tile, ex } = GaragePrims;

// ── the bay shell ──────────────────────────────────────────────────────────
// A CLOSED six-sided room whose every face is wound to be seen from INSIDE.
// That one decision is what lets the preview camera keep its full range: it
// orbits to SP_DIST_MAX (15 m) and to SP_EL_MAX (1.30 rad, eye y ~ 14.9 m), so
// it spends real time outside any room small enough to read as a pit bay. With
// inward faces, a wall the eye has passed is simply back-facing and culls, and
// what you get is a doll's-house cutaway rather than a black screen. The
// transition costs nothing and cannot pop, because the eye crosses a face's
// plane exactly when that face is edge-on and covers zero pixels.
let shellMesh = null;
function buildShell(out, liv, L) {
  const c1 = rgb(liv && liv.c1, [0.30, 0.32, 0.36]);
  const c2 = rgb(liv && (liv.accent || liv.stripe || liv.c2), [0.55, 0.57, 0.62]);
  const dado = scale(c1, 0.45), stripe = scale(c2, 0.8);
  // Wall colour by ABSOLUTE height. The walls are three stacked grids whose
  // seams ARE the band edges, so a vertex row exists at each by construction:
  // one uniform grid (nv 6 over a 5 m wall, rows at 0, 0.833, 1.667, 2.5,
  // 3.333, 4.167, 5.0) puts no row in the 1.50-1.62 accent band, and the team
  // dado reads as an 83 cm wash instead of a line.
  // The upper band is the LARGEST surface in the room — 3.38 m of every wall,
  // ~143 m2 across four — so it takes the team tint too, not one frozen grey
  // above a livery dado. A bay should read as the
  // team's from any camera, not only below waist height. Held to 12% of c1 over
  // the grey: it has to stay a BACKDROP for a car that is itself team-coloured,
  // and a saturated wall would fight the thing it is behind.
  const panelC = [PANEL[0] + (c1[0] - PANEL[0]) * 0.12,
                  PANEL[1] + (c1[1] - PANEL[1]) * 0.12,
                  PANEL[2] + (c1[2] - PANEL[2]) * 0.12];
  const wallAt = (y) => (y < 1.4995 ? dado : y < 1.6205 ? stripe : panelC);
  // Battens are BAKED INTO THE WALL's vertex colour rather than modelled as
  // solid posts. A solid post is a prop, and props do not cull with the shell:
  // stood outside the bay you would see a row of dark bars hanging in front of
  // the room whose wall had already culled away. Shading them into the wall
  // means they are the wall, and they come and go exactly when it does.
  // Battens are BAKED INTO THE WALL's vertex colour rather than modelled as
  // solid posts, so they come and go exactly when the wall does.
  //
  // This never worked. It was keyed on `u * n` where n was the grid's OWN
  // column count, and panelGrid samples u at i/nu — so `u * n` was always an
  // integer, `(u*n)%1` always 0, and `|0 - 0.5| > 0.42` TRUE at every vertex of
  // every wall. The bright branch was unreachable: all four walls rendered as
  // one flat 62%-scaled tint with no battens at all. Key it off the column
  // INDEX instead, which is what it meant to say.
  const seamed = (col, u, n) => (Math.round(u * n) % 2 ? scale(col, 0.62) : col);
  // walls: [origin, uVec, vVec, inward normal, u-divisions]
  const W = HALF_W;
  const walls = [
    [[-W, 0, Z_BACK], [W * 2, 0, 0], [0, CEIL_Y, 0], [0, 0, 1], 8],
    [[-W, 0, Z_DOOR], [W * 2, 0, 0], [0, CEIL_Y, 0], [0, 0, -1], 8],
    [[-W, 0, Z_BACK], [0, 0, Z_DOOR - Z_BACK], [0, CEIL_Y, 0], [1, 0, 0], 9],
    [[W, 0, Z_BACK], [0, 0, Z_DOOR - Z_BACK], [0, CEIL_Y, 0], [-1, 0, 0], 9],
  ];
  // Three stacked bands per wall — dado / accent / panel — instead of one grid
  // with a colour ramp. The seams ARE the band edges, so the accent line is a
  // line rather than an 83 cm gradient between whichever rows happened to fall
  // either side of it. Column count doubled so a batten is a batten and not a
  // half-wall-wide stripe: with 8 columns the alternation reads as panelling.
  const BANDS = [[0, 1.50, 2], [1.50, 1.62, 1], [1.62, CEIL_Y, 4]];
  // A design-preview LOOK (GaragePrims.look) swaps the bands and colours only.
  const LW = L ? GarageDress.lookWall(L, liv) : null;
  const wallBands = (o0, uVec, nu, nrm, y0Lo, y1Hi) => {
    for (const [y0, y1, nv, fixed] of LW ? LW.bands : BANDS) {
      if (y1 <= y0Lo || y0 >= y1Hi) continue;
      const a = Math.max(y0, y0Lo), b = Math.min(y1, y1Hi);
      panelGrid(out, [o0[0], o0[1] + a, o0[2]], uVec, [0, b - a, 0], nu, nv, nrm,
        LW ? () => fixed || LW.wallAt((a + b) / 2, nrm[2] > 0.5)
          : (u, v) => seamed(wallAt(a + (b - a) * v), u, nu), LW ? LW.mat : MAT.CONCRETE);
    }
  };
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    if (i === 1) continue;                       // the door wall, below
    wallBands(w[0], w[1], w[4] * 2, w[3], 0, CEIL_Y);
  }
  // THE DOOR IS A HOLE. The roller shutter is modelled parked half open; as a
  // full-height opaque grid the "opening" under the slats would be interior
  // wall paint — on the REAR preset, whose entire backdrop is this wall, 23%
  // of the frame.
  //
  // The aperture edges sit on COLUMN BOUNDARIES (pitch 10.8/16 = 0.675 m) and
  // each jamb is an EVEN number of columns, so the batten alternation keeps its
  // phase across the split instead of stepping at the seam. y stops at 4.80,
  // just under the parked slats' 4.77, so the shutter reads as filling the top
  // of its own opening.
  const APX = TrackPit.BAY.doorW / 2, APY = TrackPit.BAY.doorH;   // the model's door: 5.4 x 4.8 m of clear air
  for (const sx of [-1, 1])
    wallBands([sx > 0 ? APX : -W, 0, Z_DOOR], [W - APX, 0, 0], 4, walls[1][3], 0, CEIL_Y);
  wallBands([-APX, 0, Z_DOOR], [APX * 2, 0, 0], 8, walls[1][3], APY, CEIL_Y);
  // THE OPENING HAD NO THICKNESS. The wall is a zero-thickness grid, so the
  // aperture edge was a bare polygon boundary — no reveal, no lintel, no jamb
  // return, no threshold — and it is the backdrop of the REAR preset, seen
  // through 5.4 x 4.8 m of clear air. A door in a real building is a hole in
  // something 30 cm thick, and that returned edge is the single strongest "this
  // is a building" cue in the room. 0.30 m of reveal, in the shell so it culls
  // with its own wall.
  const RV = 0.30, revC = scale(PANEL, 0.72);
  for (const sx of [-1, 1])                                  // jamb returns
    block(out, sx * APX, APY / 2, Z_DOOR - RV / 2, 0.02, APY / 2, RV / 2, revC);
  block(out, 0, APY, Z_DOOR - RV / 2, APX, 0.02, RV / 2, revC);   // lintel soffit
  // Threshold: a raised sill across the opening, the join between the resin bay
  // floor and the pit apron 4 cm below it.
  block(out, 0, 0.022, Z_DOOR - 0.10, APX, 0.022, 0.10, scale(STEEL, 0.62), MAT.METAL);
  // No material id: the ceiling is HORIZONTAL, and every wall-like id (CONCRETE
  // included) keys its UV off world Y, which is constant here — see the note in
  // buildBayFloor. It is also dark, culled from `top` and above the frame in
  // `front`/`rear`, so there is nothing to gain by finding it a flat-keyed one.
  panelGrid(out, [-W, CEIL_Y, Z_BACK], [W * 2, 0, 0], [0, 0, Z_DOOR - Z_BACK], 4, 4,
    [0, -1, 0], () => (LW ? LW.ceil : DARK));
  // Roof truss is its own mesh (buildTruss): the TOP preset looks down through
  // the ceiling, and the cross-members laid over the car have to hide there.
}
function buildTruss(out, L, bay) {
  if (GarageDress.lookTruss(out, L)) return;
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

// ── props ──────────────────────────────────────────────────────────────────
// Grouped BY WALL, and each group is drawn only while the eye is on the inside
// of its wall. The shell gets this for free from back-face culling; a solid
// prop does not, so without the grouping a tyre stack would hang in mid-air in
// front of a wall that had already culled away. The test is one sign compare.
//
// Everything at FLOOR level sits outboard of x +/-3.6: SP_FIT_HALF_W (3.10) is
// the framing radius the auto-turntable holds, so anything inside that band
// crops into the car's frame at the default distance. It is a floor rule, not
// an absolute one — the ceiling LED housings reach x 2.70 and are fine, because
// they sit at y 4.3, above the top of the frame.
const SIDES = ["nx", "px", "back", "door", "mid", "shutter", "barrier"];
// Trackside keeps a cheap chest recipe; the full bay uses GarageEquipment.
// Both bays share the tyre-stack recipe.
const COMPOUND = [[0.85, 0.12, 0.12], [0.92, 0.80, 0.10], [0.88, 0.88, 0.90]];
function tyreStack(out, x, z, seed) {
  for (let t = 0; t < 4; t++) {
    const y = t * 0.345, c = COMPOUND[(seed + t) % 3];
    if (ex("stack", out, x, y, z, c)) continue;   // EXTREME: a lathed slick
    cyl(out, x, y, z, 0.36, 0.33, [0.045, 0.045, 0.050], 14);
    cyl(out, x, y + 0.30, z, 0.305, 0.025, c, 14);
  }
}
function toolChest(out, x, z, c1) {
  const sgn = x > 0 ? -1 : 1;
  block(out, x, 0.62, z, 0.36, 0.52, 0.80, scale(c1, 0.55));
  block(out, x, 1.16, z, 0.38, 0.03, 0.82, STEEL);
  for (let d = 0; d < 4; d++) {
    block(out, x + sgn * 0.37, 0.26 + d * 0.24, z, 0.012, 0.09, 0.72, scale(STEEL, 0.8));
    block(out, x + sgn * 0.39, 0.26 + d * 0.24, z, 0.010, 0.02, 0.20, scale(STEEL, 1.15));   // drawer pull
  }
  for (let w = 0; w < 4; w++)
    cyl(out, x + (w % 2 ? 0.26 : -0.26), 0, z + (w < 2 ? 0.6 : -0.6), 0.05, 0.10, DARK, 6);
}
// THE TRACKSIDE BAY'S FURNITURE — what reads from the lane at twenty metres:
// tyre stacks in both door corners and two more OUT on the apron in front of
// the jambs (the set going on, the set that came off), a wheel trolley beside
// them, a tool chest each side, the front jack. A subset of buildProps on
// purpose: twelve of these ride every circuit's static buffer, and
// tests/unit/pit-complex pins a bay's vertex count.
function buildPropsLite(g, liv) {
  const c1 = rgb(liv && liv.c1, [0.30, 0.32, 0.36]);
  tyreStack(g.nx, -4.55, 5.30, 0); tyreStack(g.px, 4.55, 4.6, 2);
  toolChest(g.nx, -4.92, 3.6, c1); toolChest(g.px, 4.92, -1.5, c1);
  tyreStack(g.door, -4.3, Z_DOOR + 0.55, 1); tyreStack(g.door, 4.3, Z_DOOR + 0.55, 0);
  block(g.door, -3.15, 0.30, Z_DOOR + 0.62, 0.55, 0.03, 0.34, STEEL);   // the wheel trolley
  for (let w = 0; w < 4; w++)
    cyl(g.door, -3.15 + (w % 2 ? 0.42 : -0.42), 0, Z_DOOR + 0.62 + (w < 2 ? 0.24 : -0.24), 0.05, 0.27, scale(STEEL, 0.7), 6);
  block(g.mid, 1.55, 0.12, 4.35, 0.55, 0.05, 0.12, scale(STEEL, 0.8));   // the front jack, beside the nose
  cyl(g.mid, 1.55, 0.12, 4.55, 0.03, 0.85, STEEL, 6);
}
function buildProps(g, liv) {
  const c1 = rgb(liv && liv.c1, [0.30, 0.32, 0.36]);
  const stack = tyreStack;
  const toolbox = (out, x, z) => GarageEquipment.toolChest(out, x, z, c1);
  // -X wall: the engineers' monitor bank and desk, plus a tyre stack.
  // Blender look-dev (monitor-desk-nx / monitor-gantry-nx): desk under a hung gantry.
  toolbox(g.nx, -4.92, 3.6);
  // The charging rack sits on the actual chest top (1.16 + 0.03 m).
  GarageEquipment.radioRack(g.nx, -4.92, 3.6, c1, 1.19);
  // The -X stacks stand in the DOOR corner, not the deep bay: at z -5.4 and
  // -3.1 they were 0.46 m in front of the BUDGET board (y 0.69-1.44, z
  // -5.4..-2.4) at exactly its height, and the SIDE preset read the board
  // with a tyre stack over each end. tests/unit/garage-sign-occlusion holds it.
  stack(g.nx, -4.55, 5.30, 0); stack(g.nx, -4.55, 6.02, 2);
  block(g.nx, -5.30, 1.90, 0.6, 0.05, 0.80, 1.60, DARK);
  for (let m = 0; m < 6; m++)
    block(g.nx, -5.22, 1.45 + (m < 3 ? 0 : 0.90), 0.6 + ((m % 3) - 1) * 0.98, 0.03, 0.36, 0.46, scale(STEEL, 0.55));
  block(g.nx, -5.02, 0.86, 0.6, 0.30, 0.03, 1.30, scale(STEEL, 0.9));
  for (let s = -1; s <= 1; s += 2) cyl(g.nx, -5.02, 0, 0.6 + s * 1.15, 0.04, 0.86, STEEL, 6);
  // Monitor gantry over the laptop bench (z -1.85), clear of the −X wordmark / board band.
  GarageEquipment.monitorGantry(g.nx, -4.70, -1.85, c1);
  // +X wall: the tool trolleys.
  // Trade repeated storage for distinct service stations within the same budget.
  GarageEquipment.wheelGunDock(g.px, 4.85, -1.5, c1);
  GarageEquipment.noseTrolley(g.px, 4.65, 0.4, c1);
  stack(g.px, 4.55, -5.4, 1); stack(g.px, 4.55, 4.6, 2);
  // Back wall: the pit board.
  cyl(g.back, 4.70, 0, -6.15, 0.03, 1.80, STEEL, 6);
  block(g.back, 4.70, 2.30, -6.12, 0.45, 0.62, 0.03, DARK);
  // The back wall is 41% of the FRONT preset's frame and carried 56 triangles:
  // one pit board and a radio post, both on +X, with the whole -X half bare.
  // Mirror the board, then run a cable ladder across at truss height with a
  // junction box under each hanger — the two things every real garage wall has
  // and the cheapest way to give 41% of a frame something to look at.
  cyl(g.back, -4.70, 0, -6.15, 0.03, 1.80, STEEL, 6);
  // Landscape, not a mirror of the +X board: this one carries the strategy
  // strip (D_STRAT), which is 4:1, and a portrait panel would letterbox it.
  block(g.back, -4.70, 2.42, -6.12, 0.52, 0.20, 0.03, DARK);
  block(g.back, -4.70, 1.92, -6.12, 0.44, 0.16, 0.025, scale(STEEL, 0.45));
  block(g.back, 0, 4.22, -6.20, 5.10, 0.035, 0.10, scale(STEEL, 0.8));
  block(g.back, 0, 4.34, -6.20, 5.10, 0.030, 0.08, scale(STEEL, 0.65));
  for (let i = -4; i <= 4; i++) {
    block(g.back, i * 1.15, 4.28, -6.20, 0.025, 0.10, 0.085, scale(STEEL, 0.55));
    if (i % 2) block(g.back, i * 1.15, 3.92, -6.17, 0.16, 0.20, 0.09, scale(STEEL, 0.45));
  }
  // Door wall: the roller shutter, parked half open. 22 m2, and the entire
  // backdrop of the REAR preset — it was grey steel for every team with one
  // wordmark decal floating on it. The slats now alternate steel and a dark
  // team tint, which is what a sponsored roller door actually looks like and
  // costs nothing but a colour.
  const shutA = scale(STEEL, 0.75), shutB = [
    STEEL[0] * 0.42 + c1[0] * 0.34, STEEL[1] * 0.42 + c1[1] * 0.34, STEEL[2] * 0.42 + c1[2] * 0.34];
  for (let i = 0; i < 11; i++)
    block(g.shutter, 0, 2.05 + i * 0.26, Z_DOOR - 0.10, HALF_W * 0.72, 0.12,
          (i % 2) ? 0.035 : 0.05, (i % 3) ? shutA : shutB, MAT.METAL);
  block(g.shutter, 0, 1.98, Z_DOOR - 0.10, HALF_W * 0.74, 0.07, 0.07, scale(STEEL, 1.1));
  // Guide rails up both jambs, so the shutter runs in something. In g.door with
  // the wall, not in g.mid: a rail left standing after its wall culled is the
  // floating-strip defect this file already fixed once for the dado lights.
  for (const sx of [-1, 1]) {
    block(g.door, sx * 2.79, 2.50, Z_DOOR - 0.10, 0.09, 5.00, 0.13, scale(STEEL, 0.9));
    block(g.door, sx * 2.79, 0.10, Z_DOOR - 0.16, 0.13, 0.20, 0.26, scale(STEEL, 0.6));
  }
  // The upper side walls carry 2.2 m2 of wordmark over 29 m2 of wall, and that
  // band is 22% of the SIDE preset — the one view that looks straight at them.
  // A service gantry per side: a shelf, its brackets, and a rail. ABOVE the
  // wordmark band (y 3.10-3.60): a shelf at 3.42 with clips at z 0 hides every
  // wordmark's top third from the SIDE preset and notches the middle one with
  // a clip. Brackets from 3.62, shelf
  // at 3.84, rail and clips to 4.24 — under the fill fixtures' 4.32 housings.
  for (const sd of [-1, 1]) {
    const w = sd < 0 ? g.nx : g.px, x = sd * 5.20;
    block(w, x, 3.84, 0, 0.20, 0.04, 5.00, scale(STEEL, 0.7));
    block(w, x - sd * 0.20, 4.02, 0, 0.03, 0.16, 5.00, scale(STEEL, 0.5));
    for (let i = -2; i <= 2; i++) {
      block(w, x - sd * 0.09, 3.71, i * 2.30, 0.11, 0.09, 0.05, scale(STEEL, 0.45));
      if (i % 2 === 0)
        block(w, x - sd * 0.06, 4.06, i * 2.30, 0.14, 0.18, 0.34, scale(STEEL, 0.55));
      // Blender lighting-rig-*: LED puck on alternate brackets (full boom exceeds bay tri budget).
      if (i % 2 === 0) block(w, x - sd * 0.12, 3.70, i * 2.30, 0.04, 0.02, 0.12, [1.06, 1.09, 1.16]);
    }
  }

  // Spare front wings on a rack — the most recognisable thing in a real bay
  // after the tyres, and the reason a garage reads as a WORKSHOP.
  // One rack retains spare-wing storage; its former duplicate pays for career trophies.
  GarageEquipment.wingRack(g.px, 4.30, 2.6, -1, c1);
  // Wall kit shares the floor guns/reels, mounted clear of the chest worktops.
  for (let i = 0; i < 1; i++) {
    const z = -1.9 + i * 0.55;
    GarageEquipment.wheelGun(g.px, 5.16, z, 1, -1, c1, 1.34);
    block(g.px, 5.28, 1.52, z, 0.03, 0.15, 0.06, STEEL, MAT.METAL);
    tube(g.px, [5.28, 1.46, z], [5.16, 1.46, z], 0.015, STEEL, 6, MAT.METAL);
  }
  block(g.px, 5.20, 1.62, -1.35, 0.06, 0.03, 1.15, STEEL);
  for (let i = 0; i < 2; i++) {
    const z = 0.9 + i * 0.8;
    GarageEquipment.hoseReel(g.px, 5.14, 2.35, z, c1);
    tube(g.px, [5.38, 2.62, z], [5.14, 2.62, z], 0.02, STEEL, 6, MAT.METAL);
    hose(g.px, [[5.14, 2.17, z], [5.10, 1.98, z + 0.10], [5.10, 1.90, z]], 0.016, DARK, 6);
    block(g.px, 5.10, 1.87, z, 0.025, 0.035, 0.025, STEEL, MAT.METAL);
  }
  // Shelving of parts crates and a workbench. These live on the DOOR wall, not
  // the back wall: the back wall is where the information boards go, and a
  // prop stood 0.3 m proud of a board is a prop that hides it.
  // Two shelves (was three): the third shelf's tris pay for monitor gantry + light booms.
  for (let sh = 0; sh < 2; sh++) {
    const y = 0.95 + sh * 0.72;
    block(g.door, -4.02, y, 6.15, 1.25, 0.025, 0.22, STEEL);
    for (let bx = 0; bx < 3; bx++)
      block(g.door, -5.07 + bx * 0.86, y + 0.17, 6.15, 0.32, 0.15, 0.17,
        scale(bx % 2 ? c1 : STEEL, bx % 2 ? 0.5 : 0.75));
  }
  block(g.door, -4.02, 0.42, 6.05, 1.30, 0.04, 0.32, scale(STEEL, 0.85));
  for (let lg = -1; lg <= 1; lg += 2) cyl(g.door, -4.02 + lg * 1.15, 0, 6.05, 0.035, 0.42, DARK, 6);
  // Wall-mounted safety gear, with brackets and hoses below the budget board.
  for (let f = 0; f < 2; f++) GarageEquipment.extinguisher(g.nx, -5.22, -4.4 + f * 0.42, 1);
  cyl(g.nx, -4.75, 0, 4.7, 0.20, 0.52, scale(STEEL, 0.5), 8); // desk bin
  GarageEquipment.rollingStool(g.nx, -4.10, 3.0, c1);
  // Barrier stanchions across the pit-lane opening, chain height only.
  for (let i = -1; i <= 1; i += 2) {
    cyl(g.barrier, i * 2.2, 0, Z_DOOR - 0.55, 0.05, 0.95, scale(STEEL, 0.8), 8);
    cyl(g.barrier, i * 2.2, 0.95, Z_DOOR - 0.55, 0.075, 0.05, [0.80, 0.70, 0.12], 8);
  }
  block(g.barrier, 0, 0.92, Z_DOOR - 0.55, 2.2, 0.02, 0.02, [0.80, 0.70, 0.12]);
  // Overhead cable tray running the length of the bay, under the truss.
  for (let sd = -1; sd <= 1; sd += 2)
    block(g.mid, sd * 4.6, 3.62, 0, 0.16, 0.05, 6.2, scale(STEEL, 0.6));
  // Fluid-service cart and inspection dolly in the door corner. The dolly
  // parks between the wing rack (ends z 3.57) and tyre stack (starts 4.24).
  GarageEquipment.serviceRig(g.px, 4.55, 5.55, c1);
  GarageEquipment.wheelDolly(g.px, 4.30, 3.90, c1);
  // Laptop bench beside the engineers' desk, in the -X mid-wall gap.
  block(g.nx, -5.00, 0.74, -1.85, 0.32, 0.04, 0.62, scale(STEEL, 0.9));
  for (let l = -1; l <= 1; l += 2) cyl(g.nx, -5.00, 0, -1.85 + l * 0.5, 0.035, 0.74, DARK, 6);
  for (let l = 0; l < 2; l++) {
    block(g.nx, -4.94, 0.78, -2.10 + l * 0.5, 0.16, 0.012, 0.14, scale(STEEL, 1.05));
    block(g.nx, -4.80, 0.90, -2.10 + l * 0.5, 0.015, 0.11, 0.14, DARK);
  }
  // Jack stands and a floor fan in the extinguisher run.
  for (let j = 0; j < 2; j++) {
    cyl(g.nx, -4.60, 0, -4.6 + j * 0.7, 0.16, 0.09, scale(STEEL, 0.65), 6);
    cyl(g.nx, -4.60, 0.09, -4.6 + j * 0.7, 0.05, 0.40, STEEL, 6);
  }
  // Vertical fan cage; top stays under the budget board's 0.69 m sill.
  GarageEquipment.floorFan(g.nx, -4.35, -3.05, c1);
  // Radio post at the deep end, and ceiling ducting above the truss.
  cyl(g.back, -4.60, 0, -5.95, 0.04, 1.45, STEEL, 6);
  block(g.back, -4.60, 1.45, -5.95, 0.18, 0.12, 0.10, DARK);
  // OUTBOARD, at x +/-4.4 beside the cable trays. At x +/-1.55 these ran
  // straight between an overhead camera and the car, and g.mid is drawn
  // unconditionally (unlike the per-wall groups), so the TOP preset had two
  // grey bars laid across the bay. Ceiling clutter has to live outside the
  // framing radius for the same reason floor clutter does.
  for (let d = -1; d <= 1; d += 2)
    block(g.mid, d * 4.40, 4.80, 0, 0.26, 0.18, 6.10, scale(STEEL, 0.5));
  // Floor level, inboard of every wall, so it is never on the wrong side of one.
  for (let s = -1; s <= 1; s += 2) {
    block(g.mid, s * 3.9, 0.035, 0.5, 0.09, 0.035, 5.4, DARK);
    block(g.mid, s * 4.6, 0.035, -5.9, 0.75, 0.035, 0.09, DARK);
  }
  // Front jack, parked outboard of the FRONT corridor. At x 1.55 the pole
  // still sat in the FRONT preset as a thin frame beside the nose.
  block(g.mid, 2.85, 0.12, 4.55, 0.55, 0.05, 0.12, scale(STEEL, 0.8));
  cyl(g.mid, 2.85, 0.12, 4.75, 0.03, 0.85, STEEL, 6);
}

// ── pit equipment around the car ───────────────────────────────────────────
// Everything in buildProps lives against a wall; the car's own footprint was
// bare resin. A working bay has its kit AROUND the car — jacks, guns on their
// hoses, the starter, the tyres it will go out on — and that is what reads in
// every preset, because the camera always looks at the car. Kept OUTSIDE the
// car's x +/-0.95 and off the FRONT / REAR sight lines (the front jack rule).
// The car's wheels: x +/-0.79 front at z 1.7, x +/-0.76 rear at z -1.6, r 0.34
// (js/car/car3d.js AXLES) — the floor boxes and the guns are placed off those.
const { RUBBER, FAN } = GarageEquipment;   // the fan anchor (the blades) and the tyre rubber
// ── LED ceiling fixtures ───────────────────────────────────────────────────
// The VISIBLE source for every lamp in the rig that has a glare weight. A halo
// painted where there is no lamp reads as a smudge on the lens, which is what
// drawGlow's per-record glareW field exists to prevent — so fixture geometry
// and light record are built from ONE table.
const KEY_TINT = [1.16, 1.00, 0.78];    // ~3200 K
const FILL_TINT = [0.86, 0.95, 1.14];   // ~5600 K
const WASH_TINT = [0.90, 0.97, 1.10];
// [x, y, z, tint, energy, radius, aimX, aimY, aimZ, cosIn, cosOut, bleed, glareW, wide]
const FIXTURES = [
  [ 0.00, 4.30,  1.60, KEY_TINT, 15.0, 11, 0, -1, 0,      0.72, 0.28, 0.10, 0.45, 1],
  [ 0.00, 4.30, -1.10, KEY_TINT, 15.0, 11, 0, -1, 0,      0.72, 0.28, 0.10, 0.45, 1],
  [-3.90, 4.25,  3.40, FILL_TINT, 9.5, 12, 0.62, -0.62, -0.48, 0.80, 0.42, 0.14, 0.35, 1],
  [ 3.90, 4.25,  3.40, FILL_TINT, 9.5, 12, -0.62, -0.62, -0.48, 0.80, 0.42, 0.14, 0.35, 1],
  [-3.90, 4.25, -3.40, FILL_TINT, 9.5, 12, 0.62, -0.62, 0.48, 0.80, 0.42, 0.14, 0.35, 1],
  [ 3.90, 4.25, -3.40, FILL_TINT, 9.5, 12, -0.62, -0.62, 0.48, 0.80, 0.42, 0.14, 0.35, 1],
  // Back-wall washers. Pulled forward to z -5.20 on purpose: at -6.05 the N.L
  // on the wall (normal +Z) is ~0.10, a dead graze; here it is ~0.31, which is
  // what gives the branded wall a top-down gradient instead of flat fill.
  [-2.60, 4.60, -5.20, WASH_TINT, 8.0,  9, -0.10, -0.72, -0.69, 0.86, 0.50, 0.06, 0, 0],
  [ 2.60, 4.60, -5.20, WASH_TINT, 8.0,  9, 0.10, -0.72, -0.69, 0.86, 0.50, 0.06, 0, 0],
  // Door-end pair. Everything past z +4 — shutter, shelving, workbench, jack,
  // stanchions and the new lit sign — sat on spill only: the fills are at
  // z 3.40 and aim AWAY from the door, and the keys are 5 m off against a
  // 1/d^2 falloff.
  [-2.60, 4.55,  5.10, WASH_TINT, 7.5,  9, -0.08, -0.70, 0.71, 0.86, 0.50, 0.08, 0, 0],
  [ 2.60, 4.55,  5.10, WASH_TINT, 7.5,  9, 0.08, -0.70, 0.71, 0.86, 0.50, 0.08, 0, 0],
];
const E = 0.55;   // the same physical energy factor the track lamps use
const LED_DROP = 0.06;   // light record sits under its panel so the halo clears the housing

// [bottom, top] of a ceiling fixture's hanger rod: from the housing's top face
// (lit face y, housing centred 6 cm above it, 5 cm half-height) to the ceiling.
function hangerSpan(y) { return [y + 0.11, CEIL_Y]; }
const ledMesh = {};
// PER SIDE, like the props and the dress, and for the same reason: a wall the
// eye is outside of is not drawn, and anything mounted ON that wall must go
// with it: as one unculled blob, stepping the camera outside a side wall would
// leave its dado strip hanging in mid-air across the frame, in front of the
// car — a glowing bar attached to nothing. Ceiling fixtures
// stay in `mid`: they hang from the truss, not from a wall.
function buildLed(g, liv) {
  const out = g.mid;
  // THE CREST LIGHTBOX. The comment by the dress atlas says a modern garage's
  // crest wall IS a lightbox; it was one flat quad flush to the wall. The bezel
  // belongs HERE, in the LED group, not in the shell: dress quads draw through
  // drawDecal at glow 0.62 while this mesh draws emissive 1.0, so a bezel built
  // as ordinary lit geometry would be shaded by the back-wall washers and read
  // as a different material from the crest sitting inside it.
  //
  // Depth is the trap. The dress plane is only 3 cm proud of the wall, and
  // drawDecal depth-TESTS without depth-writing, so anything in front of the
  // crest quad deletes it silently — the shutter slats did exactly that to a
  // door-wall quad once. The frame is therefore built at the WALL, stopping
  // short of the crest's own z.
  {
    const c1 = rgb(liv && liv.c1, [0.30, 0.32, 0.36]);
    const zf = Z_BACK + 0.015;                 // behind the dress plane at +0.03
    const X = 1.60, Y0 = 1.24, Y1 = 3.56, T = 0.06;
    const FRAME = scale(c1, 1.15), WELL = [0.03, 0.032, 0.038];
    // Recessed well first, so the crest reads as sitting IN something.
    block(g.back, 0, (Y0 + Y1) / 2, Z_BACK + 0.008, X, (Y1 - Y0) / 2, 0.008, WELL);
    // Sill 1.21-1.27, clear of the wordmark's 1.15 top; head 3.53-3.59, under
    // the 3.76 frame edge. Measured, not eyeballed — the first pass put the
    // sill at 1.05 and it landed inside the wordmark band.
    for (const sy of [-1, 1])                  // head and sill
      block(g.back, 0, sy > 0 ? Y1 : Y0, zf, X + T, T / 2, 0.05, FRAME);
    for (const sx of [-1, 1])                  // jambs
      block(g.back, sx * X, (Y0 + Y1) / 2, zf, T / 2, (Y1 - Y0) / 2 + T, 0.05, FRAME);
  }
  for (let i = 0; i < FIXTURES.length; i++) {
    const F = FIXTURES[i], x = F[0], y = F[1] + LED_DROP, z = F[2];
    const hw = F[13] ? 1.20 : 0.26, hd = F[13] ? 0.17 : 0.12;
    block(out, x, y + 0.06, z, hw, 0.05, hd, scale(STEEL, 0.55));   // housing
    // The lit face must be brighter than 1.0 or the shader's glow gate
    // (smoothstep(0.50, 0.95, max(albedo)) plus an HDR push on max(bright-1,0))
    // never fires and it reads as white plastic instead of a light.
    block(out, x, y, z, hw * 0.95, 0.02, hd * 0.8, scale(F[3], 1.14));
    // Hangers run from the housing's top face to the ceiling. The old fixed 52 cm rod stopped 8 cm short of
    // the ceiling over the keys and fills (a lamp hanging from nothing) and
    // ran 22 cm through the roof over the washers.
    for (let s = -1; s <= 1; s += 2) {
      const hx = x + s * hw * 0.8, h = hangerSpan(y);
      block(out, hx, (h[0] + h[1]) / 2, z, 0.02, (h[1] - h[0]) / 2, 0.02, STEEL);
    }
  }
  // Team-colour dado uplights: cans grazing up the side walls. These are what
  // make the bay read as THIS team's garage before you notice any logo. Three
  // per side now — one pair at z 0 left the walls past |z| 3 on spill only.
  const c1 = rgb(liv && liv.c1, [0.4, 0.45, 0.55]);
  for (let s = -1; s <= 1; s += 2) {
    const w = s < 0 ? g.nx : g.px;          // mounted on THAT wall, culled with it
    for (let i = -1; i <= 1; i++) {
      cyl(w, s * 5.05, 0.02, i * 3.5, 0.11, 0.22, scale(STEEL, 0.6), 8);
      cyl(w, s * 5.05, 0.24, i * 3.5, 0.09, 0.02, scale(c1, 1.5), 8);
    }
    // The dado line. This was ONE bare emissive bar 12.6 m long standing 0.07
    // proud of a near-black wall, and it read as a floating line rather than as
    // a light — there was no fixture around it and nothing to give it a length.
    // Now it is four segments in a recessed channel, which is what a real bay
    // has: the housing is dark enough that the shader's glow gate
    // (smoothstep(0.50, 0.95, max(albedo))) never fires on it, so it can share
    // this emissive mesh with the lit face, exactly as the ceiling fixtures do.
    for (let k = 0; k < 4; k++) {
      const cz = -4.65 + k * 3.10;
      block(w, s * 5.37, 1.56, cz, 0.05, 0.085, 1.475, scale(STEEL, 0.5));   // channel
      block(w, s * 5.34, 1.56, cz, 0.03, 0.038, 1.44, scale(c1, 1.35));      // lit face
      // End caps, so a segment terminates in a fitting instead of just stopping.
      for (let e = -1; e <= 1; e += 2)
        block(w, s * 5.36, 1.56, cz + e * 1.50, 0.045, 0.075, 0.035, scale(STEEL, 0.7));
    }
  }
  // Lit fascia over the door, behind the D_SIGN wordmark (the quad sits 5 mm
  // in front of this block's face — keep that order or the sign vanishes).
  block(g.door, 0, 4.89, Z_DOOR - 0.14, 3.05, 0.13, 0.05, scale(c1, 0.55));
}
const LED_OPTS = { emissive: 0.62, roughness: 1.0, specular: 0, noAlphaWrite: true };

// ── light rig ──────────────────────────────────────────────────────────────
// Stride-15 records: [x,y,z, r,g,b, rad, dirX,dirY,dirZ, cosInner, cosOuter,
// bleed, volW, glareW] — see js/render/gfx.js. volW stays 0 (godrays are off).
const _rig = [];
let _rigK0 = NaN, _rigK1 = NaN, _rigK2 = NaN, _rigMood = "";
function lights(liv) {
  const c1 = rgb(liv && liv.c1, [0.4, 0.45, 0.55]);
  // Numeric key — avoid c1.join(",") string alloc every live() frame.
  if (_rig.length && c1[0] === _rigK0 && c1[1] === _rigK1 && c1[2] === _rigK2 && _rigMood === moodId) return _rig;
  _rig.length = 0;
  _rigK0 = c1[0]; _rigK1 = c1[1]; _rigK2 = c1[2]; _rigMood = moodId;
  for (let i = 0; i < FIXTURES.length; i++) {
    const F = FIXTURES[i], e = F[4] * E * fixGain(i), t = fixTint(i, F[3]);
    _rig.push(F[0], F[1], F[2], t[0] * e, t[1] * e, t[2] * e, F[5],
              F[6], F[7], F[8], F[9], F[10], F[11], 0, F[12]);
  }
  const m = Math.max(c1[0], c1[1], c1[2]) || 1, ue = (3.0 / m) * E * MD.up;
  for (let s = -1; s <= 1; s += 2)
    _rig.push(s * 5.05, 0.25, 0, c1[0] * ue, c1[1] * ue, c1[2] * ue, 6,
              -s * 0.26, 0.97, 0, 0.90, 0.55, 0.05, 0, 0.12);
  // The pit-lane GANTRY outside: four masts along the far wall. Their energy
  // and halo are set per frame from the hour (live() below) — at night they
  // are what you see through the door, by day they are unlit steel.
  for (const gx of [-9, -3, 3, 9])
    _rig.push(gx, 3.6, PIT_Z1 + 0.2, 0, 0, 0, 9, 0, -0.85, -0.53, 0.80, 0.45, 0.10, 0, 0);
  // The inspection LAMP, aimed by spot(); off until a preset asks for it.
  _rig.push(0, 1.7, 0, 0, 0, 0, 7, 0, -1, 0, 0.92, 0.70, 0.05, 0, 0);
  return _rig;
}
// ── the animated layer ─────────────────────────────────────────────────────
// Everything here is per FRAME and costs no rebuild: the light records are
// written in place, the moving props are static meshes under a matrix.
const GANTRY_AT = FIXTURES.length + 2, LAMP_AT = GANTRY_AT + 4;   // record indices in _rig
const GANTRY_TINT = [1.0, 0.93, 0.78];
let liveNow = 0, pulseAt = -1e9, spotName = null, nightNow = false;
function pulse() { pulseAt = liveNow; }
function spot(name) { spotName = name || null; }
// Where the work lamp stands for each preset, and what it looks at. Each
// stand is OUTSIDE that preset's frame (the fit is +/-3.1 m across the view
// axis at the car) and never on the eye-to-car line — the first pass put the
// SIDE lamp at x 2.9, z 0.4, which is a tripod planted in front of the car
// in the one view that exists to show its flank.
const SPOTS = {
  hero: [-2.6, -3.6, 0, 0.7, -1.4], bay: [-2.5, -3.8, 0, 0.7, -1.2],
  bayFront: [2.8, 4.2, 0.4, 0.6, 1.2],
  wingRear: [-2.2, -4.2, 0, 0.9, -2.7], rear: [-3.4, -4.6, 0, 0.6, -2.6],
  side: [2.6, 4.3, 0.8, 0.4, 0.6], front: [-3.4, 4.6, 0, 0.5, 2.4], wingFront: [-2.6, 4.4, 0, 0.5, 2.9],
};
const PARK = [-4.0, 2.2];
const lampAim = [PARK[0], PARK[1], 0, 0, PARK[0], 0, PARK[1]];   // x, z, yaw, on, ax, ay, az
const _chase = [];   // pulse chase reuses this; never allocate a fresh copy of the rig
const LIVE_DECAL_SIDES = ["mid", "nx", "px", "door"];
const _inside = { nx: true, px: true, back: true, door: true, mid: true, shutter: true, barrier: true };
// The live records: gantry by hour, the lamp by preset, one washer that
// flickers, and the truss chase that runs the length of the bay for two
// seconds after a part is fitted. Returns the rig, plus the chase while it runs.
function live(liv, now, ctx) {
  const rig = lights(liv);
  liveNow = now;
  nightNow = !!(ctx && ctx.night);
  for (let k = 0; k < 3; k++) BACKDROP[k] = MD.bd ? MD.bd[k] : _bdBase[k] * MD.backdrop;
  const ge = nightNow && !(ctx && ctx.realExterior) ? 6.5 * E * MD.gantry : 0;
  for (let i = 0; i < 4; i++) {
    const o = (GANTRY_AT + i) * 15;
    rig[o + 3] = GANTRY_TINT[0] * ge; rig[o + 4] = GANTRY_TINT[1] * ge; rig[o + 5] = GANTRY_TINT[2] * ge;
    rig[o + 14] = ge ? 1.2 : 0;
  }
  // THE SHUTTER SWELL: the two team-colour dado uplights rise to ~3x and fall
  // back as the door lifts on an arrival or the RACE! drive-out (ctx.door, 0..1;
  // absent or 1 on every other frame), so the team's colour floods the bay at
  // the moment it opens. Written in place: the rig is rebuilt only on a new c1.
  {
    const c1 = rgb(liv && liv.c1, [0.4, 0.45, 0.55]), m = Math.max(c1[0], c1[1], c1[2]) || 1;
    const d = ctx && Number.isFinite(ctx.door) ? Math.max(0, Math.min(1, ctx.door)) : 1;
    const sw = ctx && Number.isFinite(ctx.swell) ? ctx.swell : 1;   // GARAGE ENTER & LEAVE's DOOR GLOW
    const ue = (3.0 / m) * E * MD.up * (1 + 2.2 * sw * Math.sin(d * Math.PI));
    for (let k = 0; k < 2; k++) {
      const o = (FIXTURES.length + k) * 15;
      rig[o + 3] = c1[0] * ue; rig[o + 4] = c1[1] * ue; rig[o + 5] = c1[2] * ue;
    }
  }
  // TOP hides the ceiling housings, so their glare orbs must go with them.
  for (let i = 0; i < FIXTURES.length; i++)
    rig[i * 15 + 14] = spotName === "top" ? 0 : FIXTURES[i][12];
  // Lamp: parked and dark while the turntable runs, else beside the preset's subject.
  const sp = (!ctx || !ctx.spin) && spotName && SPOTS[spotName];
  const lx = sp ? sp[0] : PARK[0], lz = sp ? sp[1] : PARK[1];
  const ax = sp ? sp[2] : lx, ay = sp ? sp[3] : 0, az = sp ? sp[4] : lz;
  const yaw = Math.atan2(ax - lx, az - lz);
  lampAim[0] = lx; lampAim[1] = lz; lampAim[2] = yaw; lampAim[3] = sp ? 1 : 0;
  lampAim[4] = ax; lampAim[5] = ay; lampAim[6] = az;
  {
    const o = LAMP_AT * 15, hx = lx + Math.sin(yaw) * 0.18, hz = lz + Math.cos(yaw) * 0.18, hy = 1.72;
    const dx = ax - hx, dy = ay - hy, dz = az - hz, dl = Math.hypot(dx, dy, dz) || 1;
    const le = sp ? 7.0 * E : 0;
    rig[o] = hx; rig[o + 1] = hy; rig[o + 2] = hz;
    rig[o + 3] = 1.10 * le; rig[o + 4] = 1.00 * le; rig[o + 5] = 0.82 * le;
    rig[o + 7] = dx / dl; rig[o + 8] = dy / dl; rig[o + 9] = dz / dl;
    rig[o + 14] = sp ? 0.6 : 0;
  }
  // One door-end washer with a tired ballast: three incommensurate sines, and
  // a drop only when they line up, so it flickers rarely rather than strobes.
  {
    const t = now / 1000, f = (Math.sin(t * 23.1) + Math.sin(t * 7.3) + Math.sin(t * 41.7)) / 3;
    const on = ctx && ctx.ambient === false ? 1 : f > 0.62 ? 0.30 : f > 0.50 ? 0.72 : 1, F = FIXTURES[8], e = F[4] * E * fixGain(8) * on, o = 8 * 15, t8 = fixTint(8, F[3]);
    rig[o + 3] = t8[0] * e; rig[o + 4] = t8[1] * e; rig[o + 5] = t8[2] * e;
  }
  // A sequence's LIGHT CUE rides on a copy (the cached rig is never scaled).
  const lit = ctx && ctx.cue && hasCue(ctx.cue.id) ? cueRig(rig, ctx.cue) : rig;
  const u = (now - pulseAt) / 2200;
  if ((ctx && ctx.ambient === false) || u < 0 || u >= 1) return litRig(lit);
  const c2 = rgb(liv && (liv.accent || liv.stripe || liv.c2), [0.6, 0.62, 0.66]);
  const m = Math.max(c2[0], c2[1], c2[2]) || 1, ce = (2.6 / m) * E * Math.sin(u * Math.PI);
  const z = Z_BACK + (Z_DOOR - Z_BACK) * u;
  const chase = _chase;
  for (let i = 0; i < lit.length; i++) chase[i] = lit[i];
  chase.length = lit.length;
  chase.push(-4.6, 4.55, z, c2[0] * ce, c2[1] * ce, c2[2] * ce, 5, 0, -1, 0, 0.92, 0.55, 0.06, 0, 0.9);
  chase.push(4.6, 4.55, z, c2[0] * ce, c2[1] * ce, c2[2] * ce, 5, 0, -1, 0, 0.92, 0.55, 0.06, 0, 0.9);
  return litRig(chase);
}
// ── LIGHT CUES (Blender-authored: tools/gen/blender/garage-light-cues.py) ───
// Keyed light curves a sequence plays ON TOP of the mood. GarageArrival's poses
// hand ctx.cue = { id, t }: id a CUES id, t cue SECONDS since the cue started
// (not a 0..1 fraction) — a loop cue repeats every len s, a one-shot holds its
// last key, which is the identity. Absent, live() never reaches cueRig() and the
// rig is the mood's, bit for bit. The block below is generated (SINE ease-in-out
// keys, the curve Blender plays; the beacon heading and spot pan LINEAR): rerun the script.
// @blender-cues:start
// Blender 5.2.3 LTS; tools/gen/blender/garage-light-cues.py; SINE ease-in-out keys (angle, spotx LINEAR).
const CUE_SHA256 = "e8b353793828f76cfa69b678b4e99fccae9fb67de48b5cf35aeeccb796f5a7a9";
const CUE_DATA = {"lightsup":{"label":"LIGHTS UP","len":2.4,"loop":false,"lin":[],"ch":{"key":[0.0,0.02,1.45,0.02,1.51,0.75,1.57,0.35,1.67,1.0,2.4,1.0],"fill":[0.0,0.04,0.85,0.04,0.91,0.75,0.97,0.35,1.07,1.0],"wash":[0.0,0.04,0.3,0.04,0.36,0.75,0.42,0.35,0.52,1.0],"up":[0.0,0.6,1.45,0.6,2.4,1.0]}},"flashes":{"label":"PHOTO FLASHES","len":4.0,"loop":true,"lin":[],"ch":{"key":[0.0,1.1,4.0,1.1],"up":[0.0,1.6,4.0,1.6],"flash":[0.0,0.0,0.179,0.0,0.2,1.0,0.31,0.0,0.519,0.0,0.54,0.7,0.605,0.0,0.609,0.0,0.63,0.9,0.74,0.0,1.239,0.0,1.26,1.0,1.37,0.0,1.709,0.0,1.73,0.55,1.795,0.0,1.799,0.0,1.82,0.8,1.93,0.0,2.459,0.0,2.48,1.0,2.59,0.0,2.979,0.0,3.0,0.65,3.065,0.0,3.069,0.0,3.09,0.9,3.145,0.0,3.149,0.0,3.17,0.5,3.28,0.0,3.619,0.0,3.64,1.0,3.75,0.0,4.0,0.0]}},"beacon":{"label":"AMBER BEACON","len":1.2,"loop":true,"lin":["angle"],"ch":{"key":[0.0,0.55,1.2,0.55],"fill":[0.0,0.5,1.2,0.5],"wash":[0.0,0.45,1.2,0.45],"up":[0.0,0.35,1.2,0.35],"tr":[0.0,1.06,1.2,1.06],"tg":[0.0,0.94,1.2,0.94],"tb":[0.0,0.8,1.2,0.8],"beacon":[0.0,1.0,1.2,1.0],"angle":[0.0,0.0,1.2,6.2832]}},"pulse":{"label":"PULSE","len":3.2,"loop":true,"lin":[],"ch":{"key":[0.0,1.0,1.6,0.86,3.2,1.0],"fill":[0.0,1.0,1.6,0.9,3.2,1.0],"up":[0.0,1.0,1.6,2.6,3.2,1.0]}},"lightsout":{"label":"LIGHTS OUT","len":6.0,"loop":false,"lin":[],"ch":{"key":[0.0,1.0,1.0,0.9,1.9,0.8,2.8,0.7,3.7,0.6,4.6,0.5,4.95,0.5,5.05,0.03,5.25,0.03,5.33,1.25,6.0,1.0],"fill":[0.0,1.0,1.0,0.86,1.9,0.72,2.8,0.58,3.7,0.44,4.6,0.3,4.95,0.3,5.05,0.02,5.25,0.02,5.33,1.2,6.0,1.0],"wash":[0.0,1.0,1.0,0.85,1.9,0.7,2.8,0.55,3.7,0.4,4.6,0.25,4.95,0.25,5.05,0.02,5.25,0.02,5.33,1.2,6.0,1.0],"up":[0.0,1.0,4.95,1.4,5.05,0.0,5.25,0.0,5.33,2.4,6.0,1.0],"tr":[0.0,1.0,1.0,1.08,1.9,1.16,2.8,1.24,3.7,1.32,4.6,1.4,5.25,1.4,5.33,1.0],"tg":[0.0,1.0,1.0,0.87,1.9,0.74,2.8,0.61,3.7,0.48,4.6,0.35,5.25,0.35,5.33,1.0],"tb":[0.0,1.0,1.0,0.87,1.9,0.74,2.8,0.61,3.7,0.48,4.6,0.35,5.25,0.35,5.33,1.0]}},"spotsweep":{"label":"SPOTLIGHT","len":4.0,"loop":false,"lin":["angle","spotx"],"ch":{"key":[0.0,1.0,0.4,0.25,3.0,0.25,4.0,0.6],"fill":[0.0,1.0,0.4,0.25,3.0,0.25,4.0,0.6],"wash":[0.0,1.0,0.4,0.25,3.0,0.25,4.0,0.6],"up":[0.0,1.0,0.4,0.4,3.0,0.4,4.0,1.0],"angle":[0.0,0.85,1.2,0.5,2.4,0.12,3.0,0.0],"spot":[0.0,0.0,0.25,1.0,4.0,1.0],"spotx":[0.0,-3.0,1.2,2.2,2.4,-0.6,3.0,0.0]}}};
// @blender-cues:end
const CUES = Object.freeze(Object.keys(CUE_DATA));
const CUE_GAINS = ["key", "fill", "wash", "up", "gantry"];
const CUE_DEF = { key: 1, fill: 1, wash: 1, up: 1, gantry: 1, tr: 1, tg: 1, tb: 1, flash: 0, beacon: 0, angle: 0, spot: 0, spotx: 0 };
const hasCue = (id) => typeof id === "string" && Object.prototype.hasOwnProperty.call(CUE_DATA, id);
const cueLabel = (id) => hasCue(id) ? CUE_DATA[id].label : "";
const cueLen = (id) => hasCue(id) ? CUE_DATA[id].len : 0;
// One channel at t, flat [t0, v0, t1, v1, …]: SINE ease-in-out between keys (or
// linear), held before the first key and after the last.
function cueValue(k, t, lin) {
  const n = k.length;
  if (!(t > k[0])) return k[1];
  if (t >= k[n - 2]) return k[n - 1];
  let i = 2;
  while (k[i] < t) i += 2;
  const f = (t - k[i - 2]) / (k[i] - k[i - 2]), e = lin ? f : (1 - Math.cos(Math.PI * f)) / 2;
  return k[i - 1] + (k[i + 1] - k[i - 1]) * e;
}
const cueGains = () => ({ key: 1, fill: 1, wash: 1, up: 1, gantry: 1, tint: null, flash: 0, beacon: null, spot: 0, spotx: 0, _tint: [1, 1, 1], _beacon: { angle: 0, gain: 0 } });
const cueClamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
function cueChan(c, name, t) { const k = c.ch[name]; return k ? cueValue(k, t, c.lin.indexOf(name) >= 0) : CUE_DEF[name]; }
/** Cue `id` at cue seconds t into `out` (cueGains(); reused, nothing allocated):
 *  gains key/fill/wash/up/gantry multiply the mood's (1 = unchanged, 0..4);
 *  tint is an rgb multiplier on the ceiling fixtures or null; flash 0..1 is the
 *  photographers' strobe; beacon { angle rad, gain 0..1 } or null; spot 0..1 is the
 *  ceiling follow-spot, aimed at floor (spotx, 0, SPOT_Y * tan(angle)). Unknown id → identity. */
function cueSample(id, t, out = cueGains()) {
  const c = hasCue(id) ? CUE_DATA[id] : null;
  let s = Number.isFinite(t) ? t : 0;
  if (c && c.loop && c.len > 0) s = ((s % c.len) + c.len) % c.len;
  for (const g of CUE_GAINS) out[g] = c ? cueClamp(cueChan(c, g, s), 0, 4) : 1;
  const tr = c ? cueClamp(cueChan(c, "tr", s), 0, 2) : 1, tg = c ? cueClamp(cueChan(c, "tg", s), 0, 2) : 1, tb = c ? cueClamp(cueChan(c, "tb", s), 0, 2) : 1;
  out._tint[0] = tr; out._tint[1] = tg; out._tint[2] = tb;
  out.tint = Math.abs(tr - 1) + Math.abs(tg - 1) + Math.abs(tb - 1) > 1e-6 ? out._tint : null;
  out.flash = c ? cueClamp(cueChan(c, "flash", s), 0, 1) : 0;
  const bg = c ? cueClamp(cueChan(c, "beacon", s), 0, 1) : 0;
  out._beacon.gain = bg; out._beacon.angle = c ? cueChan(c, "angle", s) : 0;
  out.beacon = bg > 0 ? out._beacon : null;
  out.spot = c ? cueClamp(cueChan(c, "spot", s), 0, 1) : 0;
  out.spotx = c ? cueChan(c, "spotx", s) : 0;
  return out;
}
// cueRig: the cue's gains multiply the mood's per bank (key 0-1, fill 2-5, wash
// 6-9), the dado uplights and the gantry; its tint multiplies the ceiling
// fixtures. Two records exist only while a cue lights them: the photographers'
// STROBE at head height in the door, aimed into the bay (a speedlight pool,
// white, with a glare pop), and the amber recovery BEACON on the lintel, a
// narrow beam turning at the cue's angle (the pit-lane rotating-beacon look).
// A third, the SPOTLIGHT follow-spot, hangs on the truss over the car and aims
// at the floor point the cue's spotx / angle pick: a hard, narrow white pool.
const _cueRig = [];
let _cueG = null;
const STROBE_TINT = [1.0, 1.0, 1.04], BEACON_TINT = [1.0, 0.52, 0.06], SPOT_Y = 4.4;
function cueRig(rig, cue) {
  const g = cueSample(cue.id, cue.t, _cueG || (_cueG = cueGains())), out = _cueRig, t = g.tint;
  for (let i = 0; i < rig.length; i++) out[i] = rig[i];
  out.length = rig.length;
  for (let i = 0; i < FIXTURES.length; i++) {
    const o = i * 15, gn = i < 2 ? g.key : i < 6 ? g.fill : g.wash;
    for (let k = 0; k < 3; k++) out[o + 3 + k] *= gn * (t ? t[k] : 1);
  }
  for (let k = 0; k < 2; k++) for (let c = 3; c < 6; c++) out[(FIXTURES.length + k) * 15 + c] *= g.up;
  for (let i = 0; i < 4; i++) for (let c = 3; c < 6; c++) out[(GANTRY_AT + i) * 15 + c] *= g.gantry;
  if (g.flash > 0) {
    const fe = 34 * E * g.flash;
    out.push(0.7, 1.85, Z_DOOR + 0.8, STROBE_TINT[0] * fe, STROBE_TINT[1] * fe, STROBE_TINT[2] * fe, 14,
             -0.06, -0.16, -0.985, 0.55, 0.12, 0.20, 0, 1.6 * g.flash);
  }
  if (g.beacon) {
    const a = g.beacon.angle, be = 9 * E * g.beacon.gain, dx = 0.86 * Math.sin(a), dz = -0.86 * Math.cos(a);
    out.push(0, 4.55, Z_DOOR - 0.5, BEACON_TINT[0] * be, BEACON_TINT[1] * be, BEACON_TINT[2] * be, 10,
             dx, -0.51, dz, 0.93, 0.78, 0.10, 0, g.beacon.gain * (0.35 + 0.65 * (0.5 - 0.5 * Math.cos(a))));
  }
  if (g.spot > 0) {
    const se = 16 * E * g.spot, px = g.spotx, pz = SPOT_Y * Math.tan(g._beacon.angle), dl = Math.hypot(px, SPOT_Y, pz);
    out.push(0, SPOT_Y, 0, se, se, 0.98 * se, 10, px / dl, -SPOT_Y / dl, pz / dl, 0.97, 0.90, 0.04, 0, 0.5 * g.spot);
  }
  return out;
}
// Daytime gantries and the parked lamp stay at energy 0. The lit shader still
// loops every record, so hand present only the ones that actually emit.
const _lit = [];
function litRig(src) {
  _lit.length = 0;
  const n = (src.length / 15) | 0;
  for (let i = 0; i < n; i++) {
    const o = i * 15;
    if (src[o + 3] + src[o + 4] + src[o + 5] <= 1e-4 && src[o + 14] <= 1e-4) continue;
    for (let k = 0; k < 15; k++) _lit.push(src[o + k]);
  }
  return _lit;
}
// ── lighting MOODS (the setup sheet's LIGHTING row) ─────────────────────────
// "shipped" is the identity — every factor 1, nothing overridden — so the
// default and base rig; Showroom stays selectable: GarageScene.setMood(id) (the
// picker; saves apex26.garageMood), mood(id), or the URL ?garageMood=<id>. Gains scale the rig
// GROUPS of FIXTURES (key 0-1, fill 2-5, wash 6-9), the team dado uplights
// and the night gantry; sky/amb/ambG (a number or per-channel rgb) scale the skylight and hemisphere ambient
// IN PLACE (setup-camera reads the arrays per frame); exposure, bloom and
// glare are read by setup-camera's presentOpts / drawGlow; sheen scales the
// floor mirror; night forces the hour outside (pit lane, gantry, backdrop).
// Real-garage references for each mood are cited in the design gallery.
const MOOD_DEF = { key: 1, fill: 1, wash: 1, up: 1, gantry: 1, keyTint: null, fillTint: null, washTint: null,
  sky: 1, amb: 1, ambG: null, sun: null, bd: null, backdrop: 1, exposure: 1, bloom: 1, glare: 1, sheen: 1, night: null };
const MOODS = {
  shipped: {},
  // Race-weekend TV look: every light box on, ~5600 K, flat even fill, a
  // bright epoxy floor; low contrast so the livery reads at a glance.
  broadcast: { key: 2.2, fill: 3.0, wash: 2.5, up: 0.4, keyTint: [1.04, 1.0, 0.94], fillTint: [0.96, 1.0, 1.06],
    washTint: [0.97, 1.0, 1.04], sky: [2.0, 2.05, 2.15], amb: [2.3, 2.4, 2.5], exposure: 1.22, bloom: 0.5, glare: 0.6, sheen: 1.6, backdrop: 4 },
  // Singapore / Bahrain under lights: a warm bright bay against a blue-black
  // pit lane, gantries lit outside, the uplights carrying the team colour.
  night: { night: true, key: 3.4, fill: 0.5, wash: 0.4, up: 3.2, gantry: 2.0, keyTint: [1.25, 0.95, 0.60],
    fillTint: [0.75, 0.90, 1.25], sky: [0.08, 0.12, 0.30], amb: [0.28, 0.38, 0.85], bd: [0.010, 0.020, 0.070],
    exposure: 1.08, bloom: 2.2, glare: 2.2, sheen: 2.2 },
  // A launch reveal: warm keys straight down on the car, fills nearly off,
  // the room falls to black and the floor turns into a mirror.
  showroom: { key: 4.0, fill: 0.10, wash: 0.05, up: 3.0, keyTint: [1.14, 1.0, 0.84], fillTint: [0.70, 0.84, 1.25],
    sky: 0.05, amb: 0.12, sun: [0, 0.97, 0.24], bd: [0.004, 0.004, 0.006], exposure: 1.15, bloom: 1.6, glare: 1.8, sheen: 3.0 },
  // Door up on a sunny pit lane: daylight is the key, low and from the
  // door; the ceiling rig is secondary and the outside is bright.
  // The roof shadows the sun everywhere but the door, so daylight has to
  // arrive as AMBIENT: blue sky fill from above, warm sun bounce off the
  // apron from below (ambG). That split, not brightness, is what tells it
  // from broadcast. The rig drops to a cool 6500 K fill; the outside is bright.
  daylight: { night: false, key: 0.35, fill: 0.45, wash: 0.6, up: 0.25, keyTint: [0.92, 0.98, 1.10], fillTint: [0.90, 0.97, 1.12],
    sky: [3.4, 2.75, 1.85], amb: [1.25, 1.65, 2.6], ambG: [3.0, 2.3, 1.4], sun: [0, 0.42, 0.9075], bd: [0.62, 0.70, 0.82],
    exposure: 1.08, bloom: 0.7, glare: 0.25, sheen: 1.3 },
  // Inspection bench: cool, broad fill reveals hands, tooling and panel gaps.
  // Suppressed glare and floor sheen keep bright fixtures off the work surface.
  inspection: { key: 1.2, fill: 3.6, wash: 3.4, up: 0.25, keyTint: [0.92, 0.98, 1.12], fillTint: [0.90, 1.0, 1.16],
    washTint: [0.94, 1.0, 1.10], sky: [1.8, 2.15, 2.8], amb: [2.0, 2.25, 2.65], ambG: [1.5, 1.7, 1.95],
    exposure: 1.08, bloom: 0.15, glare: 0.15, sheen: 0.45, backdrop: 2.5 },
  // Low sun at the open door: amber apron bounce under cool ceiling fill.
  // The warm/cool split lives in the hemisphere and rig, not an orange filter.
  goldenhour: { night: false, key: 1.1, fill: 1.2, wash: 1.0, up: 0.35, keyTint: [1.24, 0.90, 0.62], fillTint: [0.82, 0.94, 1.18],
    washTint: [1.10, 0.96, 0.82], sky: [2.3, 1.55, 0.9], amb: [1.1, 1.35, 1.9], ambG: [3.8, 1.8, 0.65],
    sun: [0, 0.18, 0.9837], bd: [0.68, 0.42, 0.22], exposure: 1.08, bloom: 0.45, glare: 0.35, sheen: 1.1 },
  // Overnight service: blue-white keys and a warm working fill, with the pit
  // lane dark. Keep shelves and crew readable instead of the showroom blackout.
  endurance: { night: true, key: 2.5, fill: 1.4, wash: 1.7, up: 1.8, gantry: 1.4, keyTint: [0.86, 0.95, 1.16],
    fillTint: [1.12, 0.97, 0.84], washTint: [0.78, 0.91, 1.17], sky: [0.35, 0.5, 0.95], amb: [0.85, 1.12, 1.6], ambG: [0.55, 0.7, 1.0],
    bd: [0.025, 0.04, 0.08], exposure: 1.1, bloom: 0.65, glare: 0.45, sheen: 1.1 },
  // Race-win celebration back in the garage: the TV crews' warm key lights
  // and the gold of the trophy and confetti — keys gilded ~2700 K, the team
  // uplights high, bloom and glare up so the halos read as party lights.
  podium: { key: 2.8, fill: 1.3, wash: 1.1, up: 2.4, keyTint: [1.30, 1.02, 0.52], fillTint: [1.18, 0.98, 0.70],
    washTint: [1.20, 1.00, 0.66], sky: [1.6, 1.3, 0.7], amb: [1.4, 1.15, 0.7], ambG: [1.9, 1.4, 0.6],
    exposure: 1.12, bloom: 1.8, glare: 1.6, sheen: 2.0 },
  // A wet race day (Spa, Silverstone, Interlagos): flat overcast ~7000 K
  // through the door, no sun, a grey lane outside and a soaked epoxy floor
  // tracked in from the pit lane — the floor sheen, not brightness, sells it.
  rain: { night: false, key: 0.9, fill: 1.6, wash: 1.3, up: 0.5, keyTint: [0.94, 0.99, 1.08], fillTint: [0.88, 0.96, 1.12],
    washTint: [0.90, 0.97, 1.10], sky: [1.3, 1.45, 1.65], amb: [1.2, 1.35, 1.6], ambG: [0.75, 0.82, 0.95],
    bd: [0.30, 0.33, 0.37], exposure: 1.0, bloom: 0.55, glare: 0.5, sheen: 2.6 },
  // A night STREET race (Las Vegas, Marina Bay): magenta keys against cyan
  // fills and washers, a violet sky and the casino-strip spill outside.
  neon: { night: true, key: 1.6, fill: 0.9, wash: 1.6, up: 2.8, gantry: 1.6, keyTint: [1.25, 0.55, 1.20],
    fillTint: [0.45, 0.95, 1.35], washTint: [0.55, 0.80, 1.40], sky: [0.25, 0.08, 0.35], amb: [0.55, 0.35, 0.95],
    ambG: [0.75, 0.25, 0.65], bd: [0.030, 0.010, 0.050], exposure: 1.06, bloom: 2.4, glare: 2.0, sheen: 2.6 },
};
const SKY_BASE = SKYLIGHT.slice(), AMB_SKY_BASE = AMB_SKY.slice(), AMB_GROUND_BASE = AMB_GROUND.slice();
const _bdBase = BACKDROP.slice();
const DEFAULT_MOOD = "shipped";
let moodId, MD;
function mood(id) {
  if (id === undefined) return moodId;
  const m = Object.prototype.hasOwnProperty.call(MOODS, id) ? id : DEFAULT_MOOD;
  moodId = m; MD = Object.assign({}, MOOD_DEF, MOODS[m]);
  for (let k = 0; k < 3; k++) {
    const ch = (v) => (Array.isArray(v) ? v[k] : v), am = ch(MD.amb);
    SKYLIGHT[k] = SKY_BASE[k] * ch(MD.sky);
    AMB_SKY[k] = AMB_SKY_BASE[k] * am; AMB_GROUND[k] = AMB_GROUND_BASE[k] * (MD.ambG === null ? am : ch(MD.ambG));
  }
  return moodId;
}
// The garage LIGHTING picker: apply a mood and remember it (mood() alone never writes).
function setMood(id) {
  const m = mood(id);
  try { if (typeof GameStore !== "undefined" && GameStore.store) GameStore.store.rawSet("garageMood", m); else localStorage.setItem("apex26.garageMood", m); } catch (_) { /* private mode */ }
  return m;
}
function moodDef() { return MD; }
// The hour outside is part of the mood: garageCtx() hands its ctx through here.
// The mood's hour lights the bay (live(): rig, backdrop, atlas); the GEOMETRY keeps the garage's own hour
// (ctx.bayNight, set by the producer before this), so a moment whose mood flips the hour does not
// rebuild the whole bay at the shutter and again at the return (#4965). Idempotent: callable twice a frame.
function moodCtx(ctx) {
  if (ctx) ctx.night = MD.night !== null ? MD.night : ctx.bayNight !== undefined ? !!ctx.bayNight : ctx.night;
  return ctx;
}
function hourNight(ctx) { return !!(ctx && (ctx.bayNight !== undefined ? ctx.bayNight : ctx.night)); }
function fixGain(i) { return i < 2 ? MD.key : i < 6 ? MD.fill : MD.wash; }
function fixTint(i, t) { return (i < 2 ? MD.keyTint : i < 6 ? MD.fillTint : MD.washTint) || t; }
{
  let id = null;
  try {
    const query = typeof location !== "undefined" && new URLSearchParams(location.search).get("garageMood");
    id = query || (typeof GameStore !== "undefined" && GameStore.store
      ? GameStore.store.raw("garageMood")
      : typeof localStorage !== "undefined" && localStorage.getItem("apex26.garageMood"));
  } catch (_) { /* storage blocked */ }
  mood(id || DEFAULT_MOOD);
}
// Column-major T * Ry(ay) * Rz(az), written into `out`.
function mk(out, tx, ty, tz, ay, az) {
  const cy = Math.cos(ay), sy = Math.sin(ay), cz = Math.cos(az), sz = Math.sin(az);
  out[0] = cy * cz;  out[1] = sz;       out[2] = -sy * cz; out[3] = 0;
  out[4] = -cy * sz; out[5] = cz;       out[6] = sy * sz;  out[7] = 0;
  out[8] = sy;       out[9] = 0;        out[10] = cy;      out[11] = 0;
  out[12] = tx;      out[13] = ty;      out[14] = tz;      out[15] = 1;
  return out;
}
let fanMesh = null, lampMesh = null, lampFace = null, passMesh = null, mirrorFadeMesh = null;
const _mFan = new Float32Array(16), _mLamp = new Float32Array(16), _mPass = new Float32Array(16);
const MAT_MIRROR = new Float32Array([-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
// Resolve the opaque mirrored car against the room, then blend the bay floor
// over it. The floor footprint check keeps the mirrored geometry under the slab.
const MIRROR_RESOLVE = { alpha: 1, roughness: 1, specular: 0, metalness: 0, clearcoat: 0, carFinish: true };   // carFinish: the reflected car keeps its finish tints
const MIRROR_SHEEN_PEAK = 0.14;
const _mirrorFadeOpts = { alpha: 0.86, roughness: 0.34, metalness: 0, specular: 0.46, clearcoat: 0 };
function mirrorSheen(eye, carMat) {
  const cx = carMat ? carMat[12] : 0, cz = carMat ? carMat[14] : 0;
  const ex = eye ? eye[0] : 0, ey = eye ? eye[1] : 1.6, ez = eye ? eye[2] : 5;
  const d = Math.hypot(ex - cx, ez - cz);
  const lateral = 1 / (1 + Math.max(0, d - 2.2) * 0.18);
  const height = 1 / (1 + Math.max(0, ey - 2.5) * 0.25);
  return MIRROR_SHEEN_PEAK * MD.sheen * lateral * height;
}
// Project the reflected car's hull onto the floor along the camera rays.
// Depth testing alone cannot mask rays that pass outside the finite slab.
function mirrorFloorCoverage(eye, hull, matrix) {
  if (!eye || eye[1] <= 0.1 || !hull?.length) return 0;
  let clearance = Infinity;
  for (let i = 0; i < hull.length; i += 3) {
    // framingHull includes the preview's X flip. Apply the actual mirror pose.
    const x = -hull[i], y = hull[i + 1], z = hull[i + 2];
    const mx = matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12];
    const my = matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13];
    const mz = matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14];
    const t = eye[1] / (eye[1] + Math.max(0, -my));
    const floorX = eye[0] + (mx - eye[0]) * t;
    const floorZ = eye[2] + (mz - eye[2]) * t;
    clearance = Math.min(clearance, HALF_W - Math.abs(floorX), floorZ - Z_BACK, Z_DOOR - floorZ);
  }
  // Leave room for the separately drawn wheels and soften the edge transition.
  return Math.min(1, Math.max(0, (clearance - 0.4) / 0.6));
}
function ensureMirrorFade(liv) {
  if (mirrorFadeMesh || !_gfx) return;
  const out = acc();
  // Restore the authored bay surface over the resolved reflection. A plain
  // grey quad repainted the whole box, then popped away as the car moved out.
  // Preserve every room colour, joint and marking; apron / lane stay opaque.
  buildBayFloor(out, liv, GaragePrims.look());
  for (let i = 1; i < out.pos.length; i += 3) out.pos[i] += 0.002;
  mirrorFadeMesh = _gfx.createMesh(out);
}
function ensureDynamic() {
  if (fanMesh) return;
  // Fan blades in the XY plane about the origin, turned about Z per frame.
  const f = acc();
  tube(f, [0, 0, -0.04], [0, 0, 0.06], 0.07, scale(STEEL, 0.8), 8, MAT.METAL);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2, r0 = 0.07, r1 = 0.30, w = 0.055;
    const P = (r, k) => [Math.cos(a) * r - Math.sin(a) * k, Math.sin(a) * r + Math.cos(a) * k, 0.01];
    const o = P(r0, -w), pu = P(r1, -w), pv = P(r0, w);
    panelGrid(f, o, [pu[0] - o[0], pu[1] - o[1], 0], [pv[0] - o[0], pv[1] - o[1], 0], 1, 1, [0, 0, 1], () => scale(STEEL, 0.62));
    panelGrid(f, o, [pu[0] - o[0], pu[1] - o[1], 0], [pv[0] - o[0], pv[1] - o[1], 0], 1, 1, [0, 0, -1], () => scale(STEEL, 0.5));
  }
  fanMesh = _gfx.createMesh(f);
  // The work lamp: tripod, column, head — facing +Z at the origin, yawed per preset.
  const l = acc();
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5;
    tube(l, [0, 0.95, 0], [Math.cos(a) * 0.42, 0.02, Math.sin(a) * 0.42], 0.018, STEEL, 6, MAT.METAL);
    cyl(l, Math.cos(a) * 0.42, 0, Math.sin(a) * 0.42, 0.035, 0.03, RUBBER, 6);
  }
  cyl(l, 0, 0.3, 0, 0.025, 1.36, STEEL, 8, MAT.METAL);
  block(l, 0, 1.72, 0.10, 0.15, 0.11, 0.07, scale(STEEL, 0.55));            // head
  block(l, 0, 1.72, 0.03, 0.05, 0.05, 0.04, scale(STEEL, 0.7));             // yoke
  for (let i = 0; i < 4; i++) block(l, -0.12 + i * 0.08, 1.72, 0.18, 0.012, 0.10, 0.012, scale(STEEL, 0.8));   // guard
  lampMesh = _gfx.createMesh(l);
  const lf = acc();
  block(lf, 0, 1.72, 0.172, 0.13, 0.09, 0.006, [1.35, 1.28, 1.10]);          // the lit face (emissive draw)
  lampFace = _gfx.createMesh(lf);
  // A car passing in the pit lane: a dark silhouette with its light bar.
  const c = acc(), INK = [0.05, 0.05, 0.06];
  block(c, 0, 0.42, 0, 0.55, 0.16, 1.9, INK);                                  // body
  block(c, 0, 0.68, -0.3, 0.32, 0.12, 0.6, INK);                               // airbox/halo
  block(c, 0, 0.80, -2.2, 0.55, 0.05, 0.16, INK);                              // rear wing
  block(c, 0, 0.30, 2.5, 0.85, 0.03, 0.14, INK);                               // front wing
  for (const wx of [-0.7, 0.7]) for (const wz of [1.6, -1.55])
    tube(c, [wx - 0.17, 0.34, wz], [wx + 0.17, 0.34, wz], 0.34, [0.03, 0.03, 0.035], 10);
  block(c, 0, 0.55, -2.55, 0.04, 0.08, 0.02, [1.6, 0.2, 0.15]);                // rain light
  passMesh = _gfx.createMesh(c);
}
// GLOW_FS peaks at (0.75 + 0.28) * uStr, and LT.glareStr ships at 0.12 for
// distant track masts. Fixtures sit IN frame here, so the base stays under the
// race default; glareScale() in setup-camera.js multiplies by LT.glareStr/0.12.
const GLARE_STR = 0.08;
function glareStr() { return GLARE_STR; }

// ── floor ──────────────────────────────────────────────────────────────────
// Two surfaces. The APRON is a disc at y = -0.04 whose vertex colours fade to
// exactly BACKDROP at the rim, so the ground has no visible edge — the trick
// the preview already relied on. The BAY floor is a gapless TILING at y = 0,
// which is what the wheels sit on. The 4 cm step between them is a real garage
// detail (a resin bay laid over the pit apron) and it is also why nothing here
// needs a depth bias: no two floor surfaces are ever coplanar.
const BOX_HW = 2.20, BOX_ZF = 4.25, BOX_ZB = -4.00;
// The pit lane, seen through the open door. It lives in the FLOOR mesh, which
// draws unconditionally — the one thing it must not do is cull with the door
// wall, because you are looking through that wall's aperture exactly when the
// wall itself has back-faced away. Laid on the apron plane (y -0.04), not the
// bay floor (y 0): the 4 cm step between them is the resin bay over the pit
// apron, and through the doorway it reads as the threshold it is.
// THE FRONTAGE IS THE MODEL'S. The working lane, the corridor and the fast
// lane at TrackPit.BANDS' widths, the wall beyond — so the lane seen through
// the door is the lane the car pits in (js/track/core/mesh.js builds the real
// one from the same numbers, and the box is the same 8 m).
const PIT_B = TrackPit.BANDS;
const PIT_HW = 22, PIT_Z0 = Z_DOOR + 0.05;
const PIT_WORK1 = PIT_Z0 + PIT_B.work, PIT_CORR1 = PIT_WORK1 + PIT_B.corridor, PIT_Z1 = PIT_CORR1 + PIT_B.fast;
const PIT_FAST_Z = (PIT_CORR1 + PIT_Z1) / 2;
function buildPitLane(out, liv, night) {
  const APRON_Y = -0.04;
  // Outside at NIGHT: a darker lane under the gantry lights (lights() adds
  // them), the hoardings lit. By day the asphalt is the bright side.
  const NK = night ? 0.46 : 1;
  // LIGHTER than the bay floor, not darker. The first pass used 0.072, below
  // the apron's own 0.105, so the lane read as a black void through the
  // doorway — which is the exact failure the door risked in the first place.
  // Outside is the bright side: daylight asphalt against a dim bay is what
  // makes an open door look open.
  const ASPHALT = [0.20, 0.205, 0.215], LINE = [0.88, 0.89, 0.91];
  const WALL = [0.30, 0.31, 0.34], WALL_TOP = [0.46, 0.47, 0.50];
  const c1 = rgb(liv && liv.c1, [0.30, 0.32, 0.36]);
  // Extended lane for the departure follow shot, also seen from REAR through
  // a 5.4 x 4.8 m aperture. As ONE `tile()` (two triangles, one flat colour)
  // ten spot lights have nothing to fall on and the lane reads as a painted
  // backdrop rather than a surface. Subdivided 12 x 4 with a little
  // vertex-colour mottle, it costs 96 triangles and takes light.
  panelGrid(out, [-PIT_HW, APRON_Y + 0.004, PIT_Z0], [PIT_HW * 2, 0, 0],
    [0, 0, PIT_Z1 - PIT_Z0], 12, 4, [0, 1, 0], (u, v) => {
      // Deterministic per-vertex wear: darker in the working lane against the
      // garages, and a hash so the mottle is not a gradient.
      const h = ((u * 977 + v * 613) * 4093) % 1;
      const k = (0.94 + h * 0.10 + (1 - v) * 0.05) * NK;
      return [ASPHALT[0] * k, ASPHALT[1] * k, ASPHALT[2] * k];
    }, MAT.ASPHALT);
  // Working lane against the garages, the corridor, the fast lane by the wall
  // — the lines every pit straight has, at the model's widths.
  for (const z of [PIT_WORK1, PIT_CORR1, PIT_Z1])
    tile(out, -PIT_HW, PIT_HW, z, z + 0.13, LINE, APRON_Y + 0.008, MAT.ASPHALT);
  // THE PIT BOX. A garage without its own box painted outside the door is a
  // shed: this is the one marking that says which bay this is. Team-coloured
  // outline on the lane, centred on the door, the model's 8 m long.
  // The box sits in the WORKING lane, never across the fast lane.
  const BX0 = PIT_Z0 + 0.30, BX1 = PIT_WORK1 - 0.30, BH = TrackPit.BOX_LEN / 2;
  for (const q of [[-BH, -BH + 0.12, BX0, BX1], [BH - 0.12, BH, BX0, BX1],
                   [-BH, BH, BX0, BX0 + 0.12], [-BH, BH, BX1 - 0.12, BX1]])
    tile(out, q[0], q[1], q[2], q[3], c1, APRON_Y + 0.010, MAT.ASPHALT);
  // Bollards along the FAR edge, between the outer line and the wall — never
  // mid-lane, which is where a car drives. The vertical marks are what give the
  // lane depth from the low REAR camera.
  for (let i = -7; i <= 7; i++)
    cyl(out, i * 2.9, APRON_Y + 0.008, PIT_Z1 - 0.08, 0.055, 0.62,
        i % 2 ? [0.80, 0.80, 0.84] : [0.72, 0.30, 0.10], 6, MAT.METAL);
  // The garages opposite: a low run of blocks with lit fascias, so the far side
  // of the lane is a row of buildings rather than the end of the mesh.
  for (let i = -7; i <= 7; i++) {
    block(out, i * 3.0, APRON_Y + 1.60, PIT_Z1 + 1.30, 1.42, 1.10, 0.60,
          scale(WALL, i % 2 ? 0.92 : 1.06), MAT.CONCRETE);
    // A fascia BAND on the front face, not a roof slab: 0.16 m deep, so its
    // horizontal caps stay small. A wide flat cap of wall-keyed metal streaks
    // for the same reason a concrete floor does.
    block(out, i * 3.0, APRON_Y + 2.78, PIT_Z1 + 0.78, 1.46, 0.10, 0.08,
          scale(WALL_TOP, 1.1), MAT.METAL);
  }
  // Outward frontage: the inward shell remains the inspection cutaway. These
  // one-sided faces stay invisible inside; only the exterior follow sees them.
  const AP = TrackPit.BAY.doorW / 2, DH = TrackPit.BAY.doorH, FZ = Z_DOOR + 0.025;
  for (const side of [-1, 1]) {
    panelGrid(out, [side < 0 ? -HALF_W : AP, 0, FZ], [HALF_W - AP, 0, 0], [0, CEIL_Y, 0], 4, 4, [0, 0, 1], () => WALL, MAT.CONCRETE);
  }
  panelGrid(out, [-AP, DH, FZ], [AP * 2, 0, 0], [0, CEIL_Y - DH, 0], 8, 1, [0, 0, 1], () => c1, MAT.METAL);
  // A wall to stop the eye. Without it the lane runs to the apron rim and
  // fades into the clear colour, which reads as fog rather than as somewhere.
  block(out, 0, APRON_Y + 0.50, PIT_Z1 + 0.18, PIT_HW, 0.50, 0.16, WALL, MAT.CONCRETE);
  block(out, 0, APRON_Y + 1.03, PIT_Z1 + 0.18, PIT_HW, 0.05, 0.20, WALL_TOP, MAT.METAL);
  // A team-coloured hoarding along it, so the far side of the lane is a place
  // rather than a grey slab.
  for (let i = -5; i <= 5; i++)
    block(out, i * 3.6, APRON_Y + 0.62, PIT_Z1 + 0.02, 1.55, 0.26, 0.05,
          scale(c1, night ? 1.25 : (i % 2 ? 0.55 : 0.9)));
}
function buildApron(out) {
  const RINGS = 7, SEG = 40, R = 30, Y = -0.04;
  const HOT = [0.105, 0.107, 0.115];
  const push = (x, z, t) => {
    const k = smooth(t);
    out.pos.push(x, Y, z); out.nrm.push(0, 1, 0);
    out.col.push(HOT[0] + (BACKDROP[0] - HOT[0]) * k,
                 HOT[1] + (BACKDROP[1] - HOT[1]) * k,
                 HOT[2] + (BACKDROP[2] - HOT[2]) * k);
    pushMat(out, 1, MAT.ASPHALT);
  };
  // The opaque apron sits below the floor. Stop it at the slab edges so it
  // cannot cover the mirrored car before the floor is blended over it.
  const angles = Array.from({ length: SEG }, (_, i) => i / SEG * Math.PI * 2);
  for (const x of [-HALF_W, HALF_W]) for (const z of [Z_BACK, Z_DOOR]) {
    const angle = Math.atan2(z, x);
    angles.push(angle < 0 ? angle + Math.PI * 2 : angle);
  }
  angles.sort((a, b) => a - b);
  const rays = angles.map(a => {
    const x = Math.cos(a), z = Math.sin(a);
    const edge = Math.min(HALF_W / Math.abs(x), (z < 0 ? Z_BACK : Z_DOOR) / z);
    return { x, z, edge };
  });
  const base = out.pos.length / 3, count = rays.length;
  for (let ring = 0; ring <= RINGS; ring++) {
    const t = ring / RINGS;
    for (const { x, z, edge } of rays) {
      const radius = edge + (R - edge) * t * t;
      push(x * radius, z * radius, Math.sqrt(radius / R));
    }
  }
  // Counter-clockwise from above, with no triangles inside the bay.
  for (let ring = 0; ring < RINGS; ring++) {
    const inner = base + ring * count, outer = inner + count;
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      out.idx.push(inner + i, outer + j, outer + i, inner + i, inner + j, outer + j);
    }
  }
}
function buildBayFloor(out, liv, lk) {
  const LF = lk ? GarageDress.lookFloorCols(lk, liv) : null;
  const SLAB = LF ? LF.SLAB : [0.088, 0.090, 0.098], IN = LF ? LF.IN : [0.115, 0.118, 0.126];
  const PAINT = LF ? LF.PAINT : [0.66, 0.67, 0.70], WALK = LF ? LF.WALK : [0.70, 0.60, 0.12];
  const band = LF ? LF.band : scale(rgb(liv && liv.c1, [0.3, 0.32, 0.36]), 0.7);
  const L = -HALF_W, R = HALF_W, B = Z_BACK, F = Z_DOOR, W = 0.11;
  // ASPHALT, not CONCRETE, on a HORIZONTAL surface — and this is not a naming
  // preference. matWallLike() in js/render/glx/shaders/glsl-lit.js returns true for
  // CONCRETE, so its triplanar UV is (an.x > an.z ? z : x, worldY). On a floor
  // the normal is (0,1,0), `an.x > an.z` is false, and worldY is 0 everywhere:
  // the UV collapses to a 1-D function of x and the "concrete" renders as
  // longitudinal streaks smeared down -Z. ASPHALT is not wall-like, keys off
  // world xz, and carries the most restrained relief in the table — which is
  // what a squeegeed resin bay floor actually looks like.
  const C = MAT.ASPHALT;
  const key = LF ? LF.key : rgb(liv && (liv.accent || liv.stripe || liv.c2), [0.55, 0.57, 0.62]);
  tile(out, L, R, B, B + 0.8, band, 0, C);                 // team band, deep end
  tile(out, L, R, B + 0.8, BOX_ZB - W, SLAB, 0, C);
  tile(out, L, -BOX_HW - W, BOX_ZB, BOX_ZF, SLAB, 0, C);
  tile(out, -BOX_HW, BOX_HW, BOX_ZB, BOX_ZF, IN, 0, C);    // the box itself
  tile(out, BOX_HW + W, R, BOX_ZB, BOX_ZF, SLAB, 0, C);
  tile(out, L, R, BOX_ZF + W, F, SLAB, 0, C);
  // A team keyline just outside the box edge. 130 of the 138 m2 of floor was
  // team-agnostic grey and the box — the thing the car is parked in, and 100%
  // of the TOP preset — was the greyest part of it.
  for (const q of [[L, R, BOX_ZB - W - 0.05, BOX_ZB - W], [L, R, BOX_ZF + W, BOX_ZF + W + 0.05],
                   [-BOX_HW - W - 0.05, -BOX_HW - W, BOX_ZB - W, BOX_ZF + W],
                   [BOX_HW + W, BOX_HW + W + 0.05, BOX_ZB - W, BOX_ZF + W]])
    tile(out, q[0], q[1], q[2], q[3], key, 0.001, C);
  // The four pit-box edges were FLAT — a painted colour on the same plane as
  // the slab. The floor is the biggest surface in every camera preset (100% of
  // top, ~60% of hero/rear/front) and carried 36 triangles for 138 m2, so it
  // had nothing for the ten spot lights to catch. 2 cm of height turns each
  // edge into a lit top face and a shadowed side for 48 triangles total, which
  // is what makes a painted box read as a kerb instead of a decal.
  const EH = 0.02;
  block(out, 0, EH / 2, BOX_ZB - W / 2, (R - L) / 2, EH / 2, W / 2, PAINT);   // back edge
  block(out, 0, EH / 2, BOX_ZF + W / 2, (R - L) / 2, EH / 2, W / 2, PAINT);   // front edge
  for (const sx of [-1, 1])
    block(out, sx * (BOX_HW + W / 2), EH / 2, (BOX_ZB + BOX_ZF) / 2,
          W / 2, EH / 2, (BOX_ZF - BOX_ZB) / 2, PAINT);                       // side edges
  for (let s = -1; s <= 1; s += 2) {                       // walkway lines
    tile(out, s * 4.25, s * 4.25 + 0.09, B + 0.8, BOX_ZB - W, WALK);
    tile(out, s * 4.25, s * 4.25 + 0.09, BOX_ZF + W, F, WALK);
  }
  // Expansion joints, 3 cm, laid ON TOP of the tiling at +2 mm — the one place
  // a tiny lift is simpler than splitting every band again, and 2 mm at 4-15 m
  // is far above this depth buffer's resolution.
  const J = [0.042, 0.043, 0.048];
  for (let i = -2; i <= 2; i++) {
    const x = i * 2.4;
    const b2 = out.pos.length / 3;
    const p = [[x - 0.015, B], [x + 0.015, B], [x + 0.015, F], [x - 0.015, F]];
    for (let k = 0; k < 4; k++) { out.pos.push(p[k][0], 0.002, p[k][1]); out.nrm.push(0, 1, 0); out.col.push(J[0], J[1], J[2]); }
    pushMat(out, 4, MAT.ASPHALT);
    out.idx.push(b2, b2 + 2, b2 + 1, b2, b2 + 3, b2 + 2);
  }  if (lk) GarageDress.lookFloor(out, liv, lk);
}

const { seatDriverAt, boardInfo, boardKey, paintDress, paintBoards, buildDress, resetSpec, releaseDress } = GarageDress;

const { LIVE, paintLive, paintTrace } = GarageLive;
let liveTex = null, liveCanvas = null, liveFail = 0, liveRetryAt = 0;
// The trace tick's 256×128 copy of GarageLive.TRACE: the backend uploads that subrect alone (#7945 m1).
let traceCanvas = null;
const liveMesh = {};
let liveMeshesReady = false;
const LIVE_OPTS = { glow: 0.62 }, FLOOR_DECAL_OPTS = { glow: 0 };

// The custom team's uploaded emblem arrives asynchronously. Bump a generation
// counter when it changes and put it in the cache key, so the wall repaints on
// the very next frame instead of holding the previous mark.
let logoGen = 0;
if (typeof LiveryTex !== "undefined" && LiveryTex.onMarkChange)
  LiveryTex.onMarkChange(() => { logoGen++; });
const DRESS_OPTS = { glow: 0.62 };

// ── caches ─────────────────────────────────────────────────────────────────
// Single-slot, keyed on team + EVERY livery colour the bay consumes, so a team
// chip click or a livery edit rebuilds and the old GL buffers are freed on the
// spot. One slot cannot leak more than one generation.
//
// The correct colours reach rebuild() on every frame — resolveLivery returns a
// fresh object including the unsaved draft — so a key on liv.c1 ALONE would
// throw them away and leave the whole bay (shell, props, floor band and the
// dress atlas with the crest and boards) on its old paint after an ACCENT,
// BODY STRIPE, DETAIL or TEAM LOGO edit, while the car repaints
// (js/garage/setup-sheet.js livePreviewDraft busts the decal atlas and the
// preview mesh key). A slot that any future dressing reads MUST be added here too.
let fallbackBaysMesh = null, fallbackFixtures = null, exteriorFallbackMesh = null, floorMesh = null, trussMesh = null, trussLook = "", cacheKey = "";
const dressMesh = {};
let dressMeshesReady = false;
let dressTex = null, dressFail = 0, dressRetryAt = 0;
// TWO keys, not one. Everything above is GEOMETRY and depends on the team and
// its body colours; the dress atlas additionally carries the crest (logo,
// logo2, logo3), the driver numbers and boardKey(info). Folding the crest into
// the geometry key made a TEAM LOGO drag rebuild the shell, the LEDs, the
// floor and every prop — the turntable hitch. Geometry survives a logo,
// sponsor or number edit; only the atlas that reads those pixels repaints.
let geomKey = "", liveKey = "", dressIdKey = "", dressFullKey = "", dressCanvas = null;
const propMesh = {};
// `mat` is a PER-VERTEX MATERIAL ID, and its absence is why this whole room was
// untextured. GLX wires the attribute only when `data.mat.length === vCount`
// (createMesh() in js/render/glx/glx.js); without it every vertex reads the generic default
// aMat = 0 = MAT.FLAT and applyMaterial early-outs on `mid <= 0`
// (applyMaterial() in js/render/glx/shaders/glsl-lit.js). So the bay was flat vertex colour while the
// car standing in it sampled the baked PBR arrays. One float per vertex buys
// concrete, asphalt and metal at ZERO extra triangles and ZERO extra draw
// calls. Every primitive below takes an optional trailing `mid` defaulting to
// 0, so the ~150 call sites that do not care are unchanged.
const acc = () => ({ pos: [], nrm: [], col: [], mat: [], idx: [] });
// THE BAY AS ONE PLAIN BUFFER — shell, floor, LED fixtures — for the trackside
// garages: js/track/scenery/pits.js places it once per team with
// TrackGeom.addMesh. Static only: the dress atlas, the live screens and the
// moving props are the setup screen's, and a row of twelve bays does not
// need twelve fans. `props` / `equipment` opt the furniture in.
function appendBuf(out, b) {
  const base = out.pos.length / 3;
  for (let i = 0; i < b.pos.length; i++) out.pos.push(b.pos[i]);
  for (let i = 0; i < b.nrm.length; i++) out.nrm.push(b.nrm[i]);
  for (let i = 0; i < b.col.length; i++) out.col.push(b.col[i]);
  for (let i = 0; i < b.mat.length; i++) out.mat.push(b.mat[i]);
  for (let i = 0; i < b.idx.length; i++) out.idx.push(base + b.idx[i]);
}
function buildStatic(liv, opts) {
  const o = opts || {};
  const out = acc();
  buildShell(out, liv);
  // Trackside pit rows (SceneryPits → buildStatic) bake one bay per team into
  // propsGeo. The truss used to live inside buildShell; keep calling it here
  // so extracting it for the TOP hide does not drop 84 tris × 12 bays from
  // monaco/monza STRIP (1008 tris). The live bay draws trussMesh separately.
  buildTruss(out);
  buildBayFloor(out, liv);
  const led = {};
  for (let i = 0; i < SIDES.length; i++) led[SIDES[i]] = acc();
  buildLed(led, liv);
  for (let i = 0; i < SIDES.length; i++) appendBuf(out, led[SIDES[i]]);
  if (o.props) {
    const g = {};
    for (let i = 0; i < SIDES.length; i++) g[SIDES[i]] = acc();
    if (o.props === "lite") buildPropsLite(g, liv);
    else {
      buildProps(g, liv);
      if (o.equipment && typeof GarageEquipment !== "undefined") GarageEquipment.build(g, liv, o.ctx || {});
    }
    for (let i = 0; i < SIDES.length; i++) appendBuf(out, g[SIDES[i]]);
  }
  return out;
}

// The room's build identity. `geom` rebuilds meshes, `live` repaints the 512
// screens, `dressId` repaints the crest, and `key` is the whole thing plus the
// spec boards. rebuild() and prepared() share it.
//
// Every garage frame asks, and the answer almost never moves, so a raw-input
// stamp gates the string work (perf hunt 9). The stamp holds EVERY value the
// strings below read — roomKeys itself, ctxKey, GarageExperience.careerKey and,
// through `info`'s identity, boardKey (boardInfo returns one frozen-by-convention
// object per stamp and builds a fresh one on any change). Values compare with
// ===, which is stricter than the toFixed(3) strings: a sub-rounding wobble
// recomputes the strings and lands on the same key, never a stale one.
const _rkNow = [], _rkWas = [];
let _rkKeys = null;
function rkColour(out, c) {
  if (!c) { out.push(null, null, null, 0); return; }
  const v = rgb(c, [0, 0, 0]);
  out.push(v[0], v[1], v[2], 1);
}
function roomStamp(team, liv, info, ctx) {
  const o = _rkNow;
  o.length = 0;
  const d0 = seatDriverAt(team, 0), d1 = seatDriverAt(team, 1);
  o.push(team && team.id, (team && team.legend) || "", info, d0 && d0.num, d1 && d1.num, logoGen, GaragePrims.lookKey());
  rkColour(o, liv && liv.c1); rkColour(o, liv && (liv.accent || liv.stripe || liv.c2)); rkColour(o, liv && liv.c2);
  rkColour(o, liv && liv.logo); rkColour(o, liv && liv.logo2); rkColour(o, liv && liv.logo3);
  o.push((liv && liv.sponsors) || "-", !!ctx);
  if (ctx) {
    const last = ctx.last, a = ctx.achievements, sp = ctx.sponsor;
    const hyd = ctx.track && typeof Tracks !== "undefined" && Tracks.circuitPayloadResident && Tracks.circuitPayloadResident(ctx.track) ? 1 : 0;
    o.push(ctx.track ? ctx.track.id : "-", hyd, ctx.weather, ctx.tod, ctx.wins | 0, !!ctx.night, hourNight(ctx), !!ctx.career, ctx.round | 0,
      !!last, last && last.dnf, last && (last.p | 0), last && (last.pts | 0), sp && sp.label, !!ctx.studio,
      !!(a && a.active), a && a.facility, a && a.wins, a && a.podiums, a && a.titles);
  }
  return o;
}
function roomKeys(team, liv, info, ctx) {
  const st = roomStamp(team, liv, info, ctx);
  if (_rkKeys && st.length === _rkWas.length) {
    let same = true;
    for (let i = 0; i < st.length; i++) if (st[i] !== _rkWas[i]) { same = false; break; }
    if (same) return _rkKeys;
  }
  _rkWas.length = st.length;
  for (let i = 0; i < st.length; i++) _rkWas[i] = st[i];
  _rkKeys = roomKeyStrings(team, liv, info, ctx);
  return _rkKeys;
}
function roomKeyStrings(team, liv, info, ctx) {
  const drv = [seatDriverAt(team, 0), seatDriverAt(team, 1)];
  // Same idiom as getCockpitWheel's _cockpitWheelKey (js/car/car-mesh.js): fold
  // every colour the build consumes, rounded, into one string.
  const kc = (c) => (c ? rgb(c, [0, 0, 0]).map((v) => v.toFixed(3)).join(",") : "-");
  const paint = `${kc(liv && liv.c1)}/${kc(liv && (liv.accent || liv.stripe || liv.c2))}/${kc(liv && liv.c2)}`;
  const marks = `${kc(liv && liv.logo)}/${kc(liv && liv.logo2)}/${kc(liv && liv.logo3)}`;
  const nums = `${drv[0] && drv[0].num}-${drv[1] && drv[1].num}`;
  const ck = ctxKey(ctx);
  // Shell, floor, LEDs, props and the career desks. Not the crest, the sponsor
  // banners or the pit-board numbers — those are atlas texels.
  const geom = `${team && team.id}|${(team && team.legend) || ""}|${paint}`
               + `|${hourNight(ctx) ? 1 : 0}|${(ctx && ctx.weather) || "-"}|${GarageExperience.careerKey(ctx)}|${GaragePrims.lookKey()}`;
  const live = `${paint}|${(liv && liv.sponsors) || "-"}|${ck}`;
  const dressId = `${team && team.id}|${(team && team.legend) || ""}|${paint}|${marks}|${logoGen}|${nums}`;
  const board = boardKey(info);
  return { geom, live, dressId, board, key: `${geom}|${live}|${dressId}|${board}` };
}
// A paint edit repaints a bay atlas of the SAME size: a backend that can (TLX/GLX refillTexture) re-fills the live
// handle in place, so nothing is allocated. Free-then-create leaned on the TLX retire pool, and a handle retired
// before its first draw (two edits between frames) came back without a GPU texture, which three made on the draw.
function reuploadTex(old, canvas) {
  // A throwing refill frees old: the callers null their slot first (#7339).
  if (old && _gfx.refillTexture) {
    try { if (_gfx.refillTexture(old, canvas)) return old; }
    catch (e) { if (_gfx.freeTexture) _gfx.freeTexture(old); throw e; }
  }
  if (old && _gfx.freeTexture) _gfx.freeTexture(old);
  return _gfx.createTexture(canvas);
}
function uploadAtlasMeshes(geometry, handles) {
  for (const side of Object.keys(geometry)) {
    if (!geometry[side].idx.length || handles[side]) continue;
    const handle = _gfx.createTexMesh(geometry[side]);
    if (!handle || handle._phase === 4) throw new Error("atlas mesh upload failed for " + side);
    handles[side] = handle;
  }
}
function uploadLive(team, liv, ctx, now) {
  if (!_gfx.createTexture || !_gfx.createTexMesh || typeof LiveryTex === "undefined") return;
  try {
    if (!liveCanvas) { liveCanvas = document.createElement("canvas"); liveCanvas.width = liveCanvas.height = LIVE; }
    paintLive(liveCanvas, team, liv, ctx);
    GarageExperience.paintCareer(liveCanvas, ctx);
    // Include the first trace before uploading: draw() otherwise uploads this
    // same 512² atlas again immediately, including synchronous phone mipmaps.
    if ((!ctx || ctx.ambient !== false) && !(ctx && ctx.studio) && traceFail < 3) {
      lastTrace = ctx && Number.isFinite(ctx.sceneNow) ? ctx.sceneNow : now;
      try { paintTrace(liveCanvas, liv, lastTrace); traceFail = 0; }
      catch (e) { traceFail++; Log.warn("game", `GarageScene live trace failed: ${e && e.message}`); }
    }
    const prev = liveTex;
    liveTex = null;
    liveTex = reuploadTex(prev, liveCanvas);
    if (!liveTex || liveTex._phase === 4) throw new Error("live texture upload returned no handle");
    if (!liveMeshesReady) {
      uploadAtlasMeshes(GarageLive.build(FIXTURES), liveMesh);
      liveMeshesReady = true;
    }
    liveFail = 0; liveRetryAt = 0;
  } catch (e) {
    if (liveTex && _gfx.freeTexture) _gfx.freeTexture(liveTex);
    liveFail++; liveRetryAt = now + 1000; liveTex = null; Log.warn("game", `GarageScene live atlas failed: ${e && e.message}`); }
}
function rebuild(team, liv, info, ctx) {
  const { geom, live, dressId, board, key } = roomKeys(team, liv, info, ctx);
  const now = typeof performance !== "undefined" ? performance.now() : Date.now();
  const uploads = !!(_gfx.createTexture && _gfx.createTexMesh && typeof LiveryTex !== "undefined");
  if (live !== liveKey) { liveFail = 0; liveRetryAt = 0; }
  if (key === cacheKey && shellMesh &&
      (liveTex || liveFail >= 3 || now < liveRetryAt || !uploads) &&
      (dressTex || dressFail >= 3 || now < dressRetryAt ||
       !_gfx.createTexture || !_gfx.createTexMesh || typeof LiveryTex === "undefined")) return;
  if (geom !== geomKey || !shellMesh) {
    // A new team/paint/context is a fresh texture; old failed uploads must
    // not permanently remove this team's wall graphics or moving trace.
    dressFail = 0; dressRetryAt = 0; traceFail = 0;
    if (shellMesh) { _gfx.freeMesh(shellMesh); shellMesh = null; }
    for (let i = 0; i < SIDES.length; i++)
      if (ledMesh[SIDES[i]]) { _gfx.freeMesh(ledMesh[SIDES[i]]); ledMesh[SIDES[i]] = null; }
    if (floorMesh) { _gfx.freeMesh(floorMesh); floorMesh = null; }
    if (exteriorFallbackMesh) { _gfx.freeMesh(exteriorFallbackMesh); exteriorFallbackMesh = null; }
    if (mirrorFadeMesh) { _gfx.freeMesh(mirrorFadeMesh); mirrorFadeMesh = null; }
    for (let i = 0; i < SIDES.length; i++)
      if (propMesh[SIDES[i]]) { _gfx.freeMesh(propMesh[SIDES[i]]); propMesh[SIDES[i]] = null; }
    const look = GaragePrims.look();   // design-preview room look; null = shipped
    // Roof geometry and wall-decal UVs never depend on paint, team or context.
    // Keep their GPU handles until release(), including across colour drags.
    const lk = GaragePrims.lookKey(), roof = !trussMesh || trussLook !== lk;
    // The CPU buffers first, then the uploads: GaragePrims.run runs the builders in the EXTREME
    // (garageHi) dense scope once GarageHiPrims has landed; a throw there runs them again for today's room.
    let shell, truss, led, flr, fallback, g;
    GaragePrims.run("room", () => {
      shell = acc(); buildShell(shell, liv, look);
      if (roof) buildTruss(truss = acc(), look, true);
      led = {};
      for (let i = 0; i < SIDES.length; i++) led[SIDES[i]] = acc();
      buildLed(led, liv);
      if (look) GarageDress.lookLed(led, liv, look);
      flr = acc(); buildBayFloor(flr, liv, look);
      fallback = acc(); buildApron(fallback); buildPitLane(fallback, liv, hourNight(ctx));
      g = {};
      for (let i = 0; i < SIDES.length; i++) g[SIDES[i]] = acc();
      buildProps(g, liv);
      GarageEquipment.build(g, liv, ctx);
      GarageExperience.buildFacility(g, liv, ctx);
      if (look) GarageDress.lookProps(g, liv, look);
      ex("roomExtras", g, truss, look);
    });
    // The centre furniture is always inside (draw() sets inside.mid) and draws with the
    // shell's matrix and options, so it rides in the shell's buffer: one draw record less
    // (#7945 m2). Appended AFTER the shell keeps their old shell-then-mid order at depth ties.
    shellVerts = shell.pos.length / 3;
    appendBuf(shell, g.mid); g.mid = acc();
    shellMesh = _gfx.createMesh(shell);
    if (roof) { if (trussMesh) _gfx.freeMesh(trussMesh); trussMesh = _gfx.createMesh(truss); trussLook = lk; }
    for (let i = 0; i < SIDES.length; i++)
      if (led[SIDES[i]].idx.length) ledMesh[SIDES[i]] = _gfx.createMesh(led[SIDES[i]]);
    exteriorFallbackMesh = _gfx.createMesh(fallback);
    // The clear colour beyond the apron rim follows the hour outside.
    const bd = hourNight(ctx) ? [0.020, 0.022, 0.030] : [0.048, 0.052, 0.064];
    BACKDROP[0] = _bdBase[0] = bd[0]; BACKDROP[1] = _bdBase[1] = bd[1]; BACKDROP[2] = _bdBase[2] = bd[2];
    floorMesh = _gfx.createMesh(flr);
    for (let i = 0; i < SIDES.length; i++)
      if (g[SIDES[i]].idx.length) propMesh[SIDES[i]] = _gfx.createMesh(g[SIDES[i]]);
    // A new team or paint: the "what changed" marker on the spec board starts
    // over — every row differs from the last team's, and a board of twelve
    // highlights marks nothing. The crest canvas itself is keyed below.
    resetSpec();
    geomKey = geom;
    liveKey = ""; liveFail = 0; liveRetryAt = 0;
    dressFullKey = "";
  }
  if (uploads && (live !== liveKey || !liveTex) && liveFail < 3 && now >= liveRetryAt) {
    uploadLive(team, liv, ctx, now);
    liveKey = live;
  }
  if (dressId !== dressIdKey) { dressCanvas = null; dressIdKey = dressId; }
  const dressFull = dressId + "|" + board;
  if (dressFull === dressFullKey && dressTex) { cacheKey = key; return; }
  // Team dress. Three strikes then stop trying: an unbranded bay is far better
  // than a canvas that throws once a frame forever.
  if (dressFail < 3 && uploads) {
    try {
      if (!dressCanvas) dressCanvas = paintDress(team, liv).canvas;
      paintBoards(dressCanvas, team, liv, info);
      const prevDress = dressTex;
      dressTex = null;
      dressTex = reuploadTex(prevDress, dressCanvas);
      if (!dressMeshesReady) {
        uploadAtlasMeshes(buildDress(SIDES), dressMesh);
        dressMeshesReady = true;
      }
      if (!dressTex || dressTex._phase === 4) throw new Error("dress texture upload returned no handle");
      dressFail = 0; dressRetryAt = 0;
      dressFullKey = dressFull;
    } catch (e) {
      if (dressTex && _gfx.freeTexture) _gfx.freeTexture(dressTex);
      dressFail++; dressRetryAt = now + 1000; dressTex = null; dressCanvas = null;
      Log.warn("game", `GarageScene dress failed: ${e && e.message}`);
    }
  } else if (dressTex) {
    if (_gfx.freeTexture) _gfx.freeTexture(dressTex);
    dressTex = null;
  }
  cacheKey = key;
}

// Squeegeed resin: matte enough to read as concrete, glossy enough that ten
// real spot lights streak across it. The sheen is emergent from the lamp
// energies above — it does not appear at a dimmer rig's levels.
const FLOOR_OPTS = { roughness: 0.34, metalness: 0, specular: 0.46, clearcoat: 0 };
const BAY_LIGHT_OPTS = { emissive: 1, roughness: .65 };
const SHELL_OPTS = { roughness: 0.86, metalness: 0.05, specular: 0.16, clearcoat: 0 };

const MAT_I = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
// What the ROOM shows of the game beyond the car: the selected circuit, the
// weather and time of day the next race will run, and the career's tally.
// game.js builds this once per frame; every field is optional, so the bay
// draws without a career and without a track selection.
function ctxKey(ctx) {
  if (!ctx) return "-";
  // Every field scene-live's painters read: the career footer (round, last
  // result) and the sponsor banner too, or entering a career on the same
  // circuit kept "NEXT RACE" and the free-play footer.
  const last = ctx.last;
  // The `hydrated` bit: a LAZY_CIRCUIT stub paints no map; the key must change when it hydrates.
  const hyd = ctx.track && typeof Tracks !== "undefined" && Tracks.circuitPayloadResident && Tracks.circuitPayloadResident(ctx.track) ? 1 : 0;
  return `${ctx.track ? ctx.track.id : "-"}:${hyd}|${ctx.weather || "-"}|${ctx.tod || "-"}`
         + `|${ctx.wins | 0}|${ctx.night ? 1 : 0}|${ctx.career ? 1 : 0}|${ctx.round | 0}`
         + `|${last ? (last.dnf || "") + ":" + (last.p | 0) + ":" + (last.pts | 0) : "-"}`
         + `|${ctx.sponsor && ctx.sponsor.label || "-"}|${ctx.studio ? 1 : 0}|${GarageExperience.careerKey(ctx)}`;
}
let lastTrace = -1e9, traceFail = 0, shellVerts = 0;   // shellVerts: the walls' own prefix of shellMesh (debug)
const { TRACE } = GarageLive;
// The freshly painted trace region of liveCanvas, copied into its own canvas (opaque: paintTrace fills it all).
function traceRegion() {
  if (!traceCanvas) { traceCanvas = document.createElement("canvas"); traceCanvas.width = TRACE.w; traceCanvas.height = TRACE.h; }
  traceCanvas.getContext("2d").drawImage(liveCanvas, TRACE.x, TRACE.y, TRACE.w, TRACE.h, 0, 0, TRACE.w, TRACE.h);
  return traceCanvas;
}
const shutterMat = new Float32Array(MAT_I), arrivalMirror = new Float32Array(MAT_MIRROR);
function draw(team, liv, eye, getParts, driverIdx, ctx, carMesh, arrival, carMat) {
  if (!_gfx) return;
  rebuild(team, liv, boardInfo(team, getParts, driverIdx, ctx), ctx);
  ensureDynamic();
  const now = ctx && Number.isFinite(ctx.sceneNow) ? ctx.sceneNow : typeof performance !== "undefined" ? performance.now() : Date.now();
  let sheen = 0;
  if (carMesh) {
    if (carMat) { arrivalMirror.set(carMat); arrivalMirror[1] = -carMat[1]; arrivalMirror[5] = -carMat[5]; arrivalMirror[9] = -carMat[9]; arrivalMirror[13] = -carMat[13]; }
    else arrivalMirror.set(MAT_MIRROR);
    sheen = mirrorSheen(eye, carMat) * mirrorFloorCoverage(eye, ctx?.reflectionHull, arrivalMirror);
  }
  if (sheen <= 0.02) _gfx.draw(floorMesh, MAT_I, FLOOR_OPTS);
  if (!(ctx && ctx.realExterior)) {
    _gfx.draw(exteriorFallbackMesh, MAT_I, FLOOR_OPTS);
    if (ctx && ctx.showLaneBays) {
      if (!fallbackBaysMesh) {
        const bays = acc(), fixtures = acc();
        for (const bay of [-2, -1, 1, 2])
          GaragePrims.buildLaneBay(bays, bay * TrackPit.PITCH, bay % 2 ? [0.22, 0.34, 0.50] : [0.55, 0.23, 0.14], HALF_W, HALF_W, fixtures);
        fallbackBaysMesh = _gfx.createMesh(bays);
        fallbackFixtures = _gfx.createMesh(fixtures);
      }
      _gfx.draw(fallbackBaysMesh, MAT_I, SHELL_OPTS);
      _gfx.draw(fallbackFixtures, MAT_I, BAY_LIGHT_OPTS);
    }
  }
  const studio = !!(ctx && ctx.studio);
  // The shell and props occlude the reflection with their normal depth.
  const ex = eye ? eye[0] : 0, ez = eye ? eye[2] : 0;
  const inside = _inside;
  inside.nx = ex > -HALF_W; inside.px = ex < HALF_W; inside.back = ez > Z_BACK;
  inside.door = ez < Z_DOOR; inside.mid = true; inside.shutter = ez < Z_DOOR;
  inside.barrier = ez < Z_DOOR && !arrival;
  if (!studio) {
  _gfx.draw(shellMesh, MAT_I, SHELL_OPTS);
  // TOP looks down through the ceiling: hide the truss and the ceiling LED
  // housings so their beams do not stripe the car. Other presets restore them.
  const hideRoof = spotName === "top";
  if (trussMesh && !hideRoof) _gfx.draw(trussMesh, MAT_I, SHELL_OPTS);
  // Each wall's furniture AND its lighting, only while the eye is inside that
  // wall — the same decision back-face culling makes for the wall itself. A
  // camera at SP_DIST_MAX (15 m) is outside the bay on at least one axis nearly
  // always, so this test fires constantly and is what keeps the cutaway clean.
  // Collapse the slats upward into the roller housing, anchored at the lintel.
  shutterMat[5] = arrival ? (4.77 * (1 - arrival.door) + 0.06) / 2.86 : 1;
  shutterMat[13] = arrival ? 4.77 * (1 - shutterMat[5]) : 0;
  for (let i = 0; i < SIDES.length; i++) {
    if (!inside[SIDES[i]]) continue;
    if (propMesh[SIDES[i]]) _gfx.draw(propMesh[SIDES[i]], SIDES[i] === "shutter" ? shutterMat : MAT_I, SHELL_OPTS);
    if (ledMesh[SIDES[i]] && !(hideRoof && SIDES[i] === "mid")) _gfx.draw(ledMesh[SIDES[i]], MAT_I, LED_OPTS);
  }
  // Dress LAST of the environment: drawDecal depth-tests but does not depth
  // write, so every opaque surface it sits on has to be down first.
  if (dressTex)
    for (let i = 0; i < SIDES.length; i++)
      if (inside[SIDES[i]] && dressMesh[SIDES[i]])
        _gfx.drawDecal(dressMesh[SIDES[i]], SIDES[i] === "shutter" ? shutterMat : MAT_I, dressTex, DRESS_OPTS);
  // The moving props. Fan on the back wall (its housing is in propMesh.back);
  // the lamp wherever the preset put it; the pit-lane pass every half minute.
  if (inside.back && fanMesh) _gfx.draw(fanMesh, mk(_mFan, FAN[0], FAN[1], Z_BACK + 0.17, 0, now * 0.0065), SHELL_OPTS);
  // The crew (js/garage/scene-crew.js), only while an arrival or drive-out plays.
  if (arrival && typeof GarageCrew !== "undefined") GarageCrew.draw(liv, eye, arrival, SHELL_OPTS, team && team.id);
  if (lampMesh) {
    mk(_mLamp, lampAim[0], 0, lampAim[1], lampAim[2], 0);
    _gfx.draw(lampMesh, _mLamp, SHELL_OPTS);
    if (lampAim[3]) _gfx.draw(lampFace, _mLamp, LED_OPTS);
  }
  {
    const cyc = (now / 1000) % 34;
    if ((!ctx || ctx.ambient !== false) && cyc < 6.5 && passMesh)
      _gfx.draw(passMesh, mk(_mPass, -24 + 48 * (cyc / 6.5), -0.04, PIT_FAST_Z, Math.PI / 2, 0), SHELL_OPTS);
  }
  // The engineers' traces tick over every 1.5 s: repaint one region of the
  // live atlas and re-upload it (1 MB, a quarter of the dress).
  // Three strikes, as the dress: the atlas stays up with its last traces. A
  // Keep the last working handle until the replacement uploads successfully:
  // a transient upload failure can then retry without losing the live atlas.
  // Phone: stretch the tick (it was a whole 512² atlas per trace); desktop keeps 1.5 s. A backend that takes a
  // subrect (refillTexture's `at`) now uploads the 256×128 trace alone (#7945 m1).
  const traceMs = (_gfx.isMobile || _gfx.mobileTier) ? 4000 : 1500;
  if ((!ctx || ctx.ambient !== false) && liveTex && liveCanvas && traceFail < 3 && (now < lastTrace || now - lastTrace > traceMs)) {
    lastTrace = now;
    try {
      paintTrace(liveCanvas, liv, now);
      // A backend that re-fills a texture in place (TLX, GLX) allocates nothing per tick: first the trace subrect
      // (#7945 m1), then the whole atlas (a backend that refuses `at`); else a fresh upload. Team change, allocation
      // and recovery keep the full upload (uploadLive).
      const nextTex = _gfx.refillTexture && (_gfx.refillTexture(liveTex, traceRegion(), TRACE) || _gfx.refillTexture(liveTex, liveCanvas))
        ? liveTex : _gfx.createTexture(liveCanvas);
      if (!nextTex || nextTex._phase === 4) throw new Error("trace texture upload returned no handle");
      if (nextTex !== liveTex && _gfx.freeTexture) _gfx.freeTexture(liveTex);
      liveTex = nextTex;
      traceFail = 0;
    } catch (e) {
      traceFail++;
      Log.warn("game", `GarageScene live trace failed: ${e && e.message}`);
    }
  }
  }
  if (sheen > 0.02) {
    _gfx.draw(carMesh, arrivalMirror, MIRROR_RESOLVE);
    if (ctx && ctx.departureWheels) ctx.departureWheels(arrivalMirror, MIRROR_RESOLVE);
    ensureMirrorFade(liv);
    if (mirrorFadeMesh) {
      _mirrorFadeOpts.alpha = 1 - sheen;
      _gfx.draw(mirrorFadeMesh, MAT_I, _mirrorFadeOpts);
    }
  }
  if (studio) return;   // car studio: floor + resolved reflection, no room dressing
  if (liveTex) {
    if (liveMesh.floor) _gfx.drawDecal(liveMesh.floor, MAT_I, liveTex, FLOOR_DECAL_OPTS);
    for (let i = 0; i < LIVE_DECAL_SIDES.length; i++) {
      const k = LIVE_DECAL_SIDES[i];
      if (inside[k] && liveMesh[k] && !(arrival && k === "door")) _gfx.drawDecal(liveMesh[k], MAT_I, liveTex, LIVE_OPTS);
    }
  }
}

// ── preview framing ────────────────────────────────────────────────────────
// The turntable orbits and AIMS at one point, so THAT POINT is pinned on screen
// — but the car's SILHOUETTE is not. The car is 5.95 m long orbited at 8.5 m, so
// whichever end swings toward the camera is magnified by perspective and the
// silhouette centre swings with it: measured 0.158 NDC of drift, ~79 px on a
// 1000 px canvas, which is exactly what reads as "the rotation is not centred on
// the car". No choice of pivot fixes it — the drift is perspective, not a wrong
// aim point (the aim sat within 4 cm of the footprint's enclosing-circle centre
// and still drifted). So measure the silhouette each frame and shift the lens.
//
// framingHull is the cheap stand-in for that silhouette: the convex hull of the
// car's XZ footprint, duplicated at its Y extremes. A projected x-extreme is
// always attained on the 3D hull, and this ~32-point stack tracked the true
// centre to within 0.005 NDC (~2 px) in a sweep where the 8 bbox corners were
// out by 0.027 (~13 px). x is negated at build time because the preview draws
// the car through MAT_REFLECT_X.
//
// Sorting all ~19k points was the cost (14 ms measured, paid on every part
// pick). The prune first finds eight support directions (an octagon, not the
// four axis extremes — a car's wheel corners sit outside that diamond) and
// discards everything strictly inside it; a point inside the octagon is inside
// the hull, so the answer is unchanged and the sort runs over what remains.
function framingHull(data) {
  const p = data && data.pos;
  if (!p || !p.length) return null;
  const n = p.length / 3;
  let ylo = 1e9, yhi = -1e9;
  // Eight support directions, not four: a car is a rectangle with a wheel at
  // each corner, and the axis-extreme QUAD is a diamond that leaves every
  // corner outside it (10.6k of 18.8k survived). The octagon keeps 3.6k.
  const M = 8, best = new Float64Array(M).fill(-1e9), bi = new Int32Array(M);
  const dx = new Float64Array(M), dz = new Float64Array(M);
  for (let k = 0; k < M; k++) { const a = Math.PI + 2 * Math.PI * k / M; dx[k] = Math.cos(a); dz[k] = Math.sin(a); }
  for (let i = 0; i < n; i++) {
    const x = -p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
    if (y < ylo) ylo = y;
    if (y > yhi) yhi = y;
    for (let k = 0; k < M; k++) {
      const v = x * dx[k] + z * dz[k];
      if (v > best[k]) { best[k] = v; bi[k] = i; }
    }
  }
  const cross2 = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  // The octagon, walked counter-clockwise in the (x, z) plane. Scalar edge
  // tests, no per-point allocation — arrays are minted only for the survivors.
  // A degenerate (repeated) vertex makes its edge test 0, which keeps every
  // point: slower, never wrong.
  const qx = new Float64Array(M), qz = new Float64Array(M);
  for (let k = 0; k < M; k++) { qx[k] = -p[bi[k] * 3]; qz[k] = p[bi[k] * 3 + 2]; }
  const pts = [];
  for (let i = 0; i < n; i++) {
    const x = -p[i * 3], z = p[i * 3 + 2];
    let inside = true;
    for (let k = 0; k < M && inside; k++) {
      const j = (k + 1) % M;
      if ((qx[j] - qx[k]) * (z - qz[k]) - (qz[j] - qz[k]) * (x - qx[k]) <= 0) inside = false;
    }
    if (!inside) pts.push([x, z]);
  }
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (arr) => {
    const h = [];
    for (let i = 0; i < arr.length; i++) {
      const q = arr[i];
      while (h.length >= 2 && cross2(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop();
      h.push(q);
    }
    h.pop();
    return h;
  };
  const rev = pts.slice().reverse();
  const ring = half(pts).concat(half(rev));
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    out.push(ring[i][0], ylo, ring[i][1]);
    out.push(ring[i][0], yhi, ring[i][1]);
  }
  return out;
}
// Re-centre the silhouette in the visible region by nudging the lens shift.
// proj[8] adds a CONSTANT offset to NDC.x (the clip-space term is proj[8]*z_view
// and w is -z_view, so the shift is exactly -proj[8]) — which is why one pass is
// exact rather than iterative, and why the extents' relative spacing is
// untouched. Gated on `on` (the auto-turntable) for the same reason the fit
// distance is: once a player picks a preset or pans, the framing is theirs.
function recentre(proj, view, vp, panelFrac, on, hull) {
  if (!on || !hull) return;
  let lo = 1e9, hi = -1e9;
  for (let i = 0; i < hull.length; i += 3) {
    const x = hull[i], y = hull[i + 1], z = hull[i + 2];
    const w = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
    if (w <= 0.001) continue;               // behind the eye: no screen position
    const nx = (vp[0] * x + vp[4] * y + vp[8] * z + vp[12]) / w;
    if (nx < lo) lo = nx;
    if (nx > hi) hi = nx;
  }
  if (lo > hi) return;
  proj[8] += (lo + hi) / 2 + panelFrac;     // target is -panelFrac, the visible centre
  M4.mulTo(vp, proj, view);
}

// ── the turntable's car meshes ─────────────────────────────────────────────
// Keyed on team + resolved parts + livery id (js/game.js getSetupPreviewMesh
// builds the key). A garage session is A/B comparison — fit the duct, look,
// fit the other one, look again — and a single-slot cache paid Car3D.build
// (~16 ms here, several times that on a phone) for every return to an option
// already seen. Six slots, least-recently-used out; the hull is kept beside
// its mesh AND in its own map, because a colour-only repaint drops the meshes
// (the paint is baked into the vertex colours) while the silhouette it was
// computed from has not moved.
const PREVIEW_SLOTS = 6;
// dropPreviewMeshes keeps the hulls, so the mesh LRU alone never evicts the
// hulls it orphaned: every repaint-then-new-part left one behind for the page.
const HULL_SLOTS = PREVIEW_SLOTS * 2;
const previewMeshes = new Map(), previewHulls = new Map();
function previewMesh(key, hullKey, build) {
  let ent = previewMeshes.get(key);
  if (ent) { previewMeshes.delete(key); previewMeshes.set(key, ent); return ent; }
  const data = build();
  let hull = previewHulls.get(hullKey);
  if (hull) previewHulls.delete(hullKey);   // re-inserted below: least-recently-used first
  else hull = framingHull(data);
  previewHulls.set(hullKey, hull);
  ent = { mesh: _gfx.createMesh(data), hull, hullKey };
  previewMeshes.set(key, ent);
  while (previewMeshes.size > PREVIEW_SLOTS) {
    const old = previewMeshes.keys().next().value;
    const victim = previewMeshes.get(old);
    _gfx.freeMesh(victim.mesh);
    previewMeshes.delete(old);
    if (victim.hullKey) {
      let used = false;
      for (const e of previewMeshes.values()) {
        if (e.hullKey === victim.hullKey) { used = true; break; }
      }
      if (!used) previewHulls.delete(victim.hullKey);
    }
  }
  if (previewHulls.size > HULL_SLOTS) {   // oldest first, never one a cached mesh still frames with
    const live = new Set([...previewMeshes.values()].map((e) => e.hullKey));
    for (const k of [...previewHulls.keys()]) {
      if (previewHulls.size <= HULL_SLOTS) break;
      if (!live.has(k)) previewHulls.delete(k);
    }
  }
  return ent;
}
// Every cached car is on the old paint after a livery edit — drop them all.
// The hulls stay: presence-keyed, and a hue never moves a vertex
// (tests/unit/setup-preview-hull.test.mjs); HULL_SLOTS bounds them.
function dropPreviewMeshes() {
  for (const ent of previewMeshes.values()) _gfx.freeMesh(ent.mesh);
  previewMeshes.clear();
}

// THE ROOM WITHOUT A FRAME (js/garage/prebuild.js): the same rebuild draw()
// runs first, so the GARAGE tap's first frame finds the room already built.
// Builds meshes and canvases only; the programs still compile on a draw.
function prepare(team, liv, getParts, driverIdx, ctx) {
  if (!_gfx) return false;
  rebuild(team, liv, boardInfo(team, getParts, driverIdx, ctx), ctx);
  ensureDynamic();
  return prepared(team, liv, getParts, driverIdx, ctx);
}
function prepared(team, liv, getParts, driverIdx, ctx) {
  return !!shellMesh && roomKeys(team, liv, boardInfo(team, getParts, driverIdx, ctx), ctx).key === cacheKey;
}

// Capture the fixed room only. The moving car, crew and planar floor mirror
// must not reflect back into themselves. All geometry is already GPU-resident.
const roomProbe = {
  centre: [0, CEIL_Y / 2, (Z_DOOR + Z_BACK) / 2],
  half: [HALF_W, CEIL_Y / 2, (Z_DOOR - Z_BACK) / 2],
  room: null, mood: "", inspection: "", night: false,
  draw() {
    _gfx.draw(floorMesh, MAT_I, FLOOR_OPTS);
    _gfx.draw(shellMesh, MAT_I, SHELL_OPTS);
    if (trussMesh) _gfx.draw(trussMesh, MAT_I, SHELL_OPTS);
    for (const side of SIDES) {
      if (side === "shutter" || side === "barrier") continue; // open pit-lane end
      if (propMesh[side]) _gfx.draw(propMesh[side], MAT_I, SHELL_OPTS);
      if (ledMesh[side]) _gfx.draw(ledMesh[side], MAT_I, LED_OPTS);
    }
  },
};
function reflectionProbe(team, liv, getParts, driverIdx, ctx) {
  if (ctx.studio || !_gfx) return null;
  rebuild(team, liv, boardInfo(team, getParts, driverIdx, ctx), ctx);
  roomProbe.room = shellMesh;
  roomProbe.mood = moodId;
  // Discrete lighting choices invalidate the static cube; animated flicker and
  // entrance cues must not restart its six-face capture on every frame.
  roomProbe.inspection = !ctx.spin && spotName && SPOTS[spotName] ? spotName : "";
  roomProbe.night = !!ctx.night && !ctx.realExterior;
  return shellMesh ? roomProbe : null;
}

// THE RACE DOES NOT CARRY THE GARAGE: the bay, both atlases, the moving props and
// the cached preview cars (~12.5 MB GPU, 54 k verts, plus ~5 MB of canvases) stayed
// resident through every race after the first garage visit. Freed at race start
// (GaragePrebuild.release); draw() and prepare() rebuild all of it lazily, and the
// cleared keys make the next idle title pre-build it again. Returns the handles freed.
function release() {
  if (!_gfx) return 0;
  let n = typeof GarageCrew !== "undefined" && GarageCrew.free ? GarageCrew.free() : 0;
  const fm = (m) => { if (m) { _gfx.freeMesh(m); n++; } return null; };
  const ft = (t) => { if (t && _gfx.freeTexture) { _gfx.freeTexture(t); n++; } return null; };
  roomProbe.room = null;
  fallbackBaysMesh = fm(fallbackBaysMesh);
  fallbackFixtures = fm(fallbackFixtures);
  shellMesh = fm(shellMesh); floorMesh = fm(floorMesh); exteriorFallbackMesh = fm(exteriorFallbackMesh); trussMesh = fm(trussMesh);
  liveMeshesReady = dressMeshesReady = false;
  for (const tbl of [ledMesh, propMesh, dressMesh, liveMesh]) for (const k of Object.keys(tbl)) { fm(tbl[k]); delete tbl[k]; }
  fanMesh = fm(fanMesh); lampMesh = fm(lampMesh); lampFace = fm(lampFace); passMesh = fm(passMesh); mirrorFadeMesh = fm(mirrorFadeMesh);
  dressTex = ft(dressTex); liveTex = ft(liveTex);
  for (const ent of previewMeshes.values()) fm(ent.mesh);
  previewMeshes.clear(); previewHulls.clear();
  dressCanvas = null; liveCanvas = null; traceCanvas = null; releaseDress();
  cacheKey = ""; geomKey = ""; liveKey = ""; dressIdKey = ""; dressFullKey = ""; dressFail = 0; dressRetryAt = 0; liveFail = 0; liveRetryAt = 0; traceFail = 0; lastTrace = -1e9;
  _rigK0 = NaN; _rigK1 = NaN; _rigK2 = NaN; _rigMood = ""; _rig.length = 0; _chase.length = 0;
  return n;
}

function debug() {
  return { bay: [HALF_W * 2, Z_DOOR - Z_BACK, CEIL_Y], lights: lights(null).length / 15, key: cacheKey,
           geomKey, shellVerts, previewMeshes: previewMeshes.size, previewHulls: previewHulls.size };
}

  // FIXTURES / LED_DROP / hangerSpan stay public — garage-personality pins the LED hangers.
  return { init, buildStatic, BACKDROP, SKYLIGHT, AMB_SKY, AMB_GROUND, lights, live, glareStr, CUES, cueLabel, cueLen, cueSample, CUE_SHA256, mood, setMood, moodDef, moodCtx, MOODS, hangerSpan, FIXTURES, LED_DROP, CEIL_Y, draw, framingHull, recentre,
           previewMesh, dropPreviewMeshes, pulse, spot, debug, seatDriverAt, ctxKey, prepare, prepared, reflectionProbe, release };
})();
if (typeof window !== "undefined") window.GarageScene = GarageScene;
