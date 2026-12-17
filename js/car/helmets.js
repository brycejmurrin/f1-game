/* Apex 26 — Helmets: one painted helmet design per driver.

   A helmet in the team's own paint — a papaya dome inside a papaya car — is
   invisible in every view but the closest (measured 2026-09-08, McLaren from
   above: the only thing that read was a 10 cm accent stripe). A helmet is
   the one part of a racing car that belongs to the PERSON, and at the distances
   this game is played at — the car ahead, the mirror, a replay — it is the only
   way to tell two team-mates apart.

   A design is a BASE colour plus ZONES painted over it in order, each zone a
   region of the dome in helmet coordinates:

     t    latitude, 0 at the crown, 1 at the bottom rim
     az   azimuth in degrees: 0 FRONT, 90 the driver's right, 180 rear, 270 left

   The zone kinds are the vocabulary real helmet painters use — a cap over the
   crown, a band around the shell, a stripe front-to-back, a quartered wedge, a
   chevron opening down the face, a roundel on the temple. Everything is
   evaluated per VERTEX and written into the car mesh's own colour array, so a
   design costs no texture, no draw call and no atlas space: js/car/car3d.js
   hands `painter()` to addDome, which already carries a colour per vertex.

   Designs are keyed by RACE NUMBER, which is what the car build is given
   (opts.num) and what stays stable when a driver changes team. A number with no
   design — a career driver, a custom grid — gets one generated from the number
   itself, so every car on track still has a distinct head. */
const Helmets = (function () {
  "use strict";

  // The palette the designs draw from. Named so a design reads as a sentence.
  const C = {
    white:  [0.93, 0.94, 0.96], bone:   [0.86, 0.84, 0.78], silver: [0.66, 0.69, 0.74],
    black:  [0.07, 0.07, 0.08], carbon: [0.13, 0.14, 0.16], graphite: [0.24, 0.25, 0.28],
    red:    [0.85, 0.09, 0.11], crimson:[0.62, 0.05, 0.10], coral:  [0.95, 0.35, 0.30],
    orange: [0.98, 0.45, 0.05], papaya: [1.00, 0.50, 0.00], amber:  [0.95, 0.65, 0.10],
    yellow: [0.98, 0.84, 0.10], gold:   [0.83, 0.68, 0.22], lime:   [0.78, 0.92, 0.15],
    green:  [0.10, 0.60, 0.25], forest: [0.05, 0.35, 0.20], mint:   [0.35, 0.85, 0.55],
    teal:   [0.00, 0.71, 0.67], cyan:   [0.20, 0.80, 0.88], sky:    [0.45, 0.75, 0.95],
    blue:   [0.10, 0.35, 0.85], navy:   [0.05, 0.10, 0.32], royal:  [0.15, 0.25, 0.70],
    purple: [0.45, 0.20, 0.70], violet: [0.62, 0.35, 0.85], pink:   [0.95, 0.45, 0.72],
  };

  // Zones. Each returns true where it paints. `az` wraps, so a stripe at 0 spans the
  // nose and a wedge may cross the front.
  // Shortest angle between two azimuths, 0..180 — the +540 wrap keeps a
  // negative modulus off the result, so a stripe over the nose is the same
  // width whether the vertex reads 359 degrees or 1.
  const dAz = (a, b) => Math.abs(((a - b) % 360 + 540) % 360 - 180);
  const inAz = (az, a0, a1) => {
    const s = ((a0 % 360) + 360) % 360, e = ((a1 % 360) + 360) % 360, p = ((az % 360) + 360) % 360;
    return s <= e ? (p >= s && p <= e) : (p >= s || p <= e);
  };
  const ZONES = {
    // the crown, down to latitude t1
    cap: (z, t) => t <= z.t1,
    // a ring around the shell
    band: (z, t) => t >= z.t0 && t <= z.t1,
    // a stripe from crown to rim, centred on an azimuth. Two of them (0 and
    // 180) make the classic front-to-back centre stripe.
    stripe: (z, t, az) => dAz(az, z.az) <= z.w,
    // an azimuth sector: halves, quarters, a painted temple
    wedge: (z, t, az) => inAz(az, z.az0, z.az1),
    // a V that opens as it runs down the face
    chevron: (z, t, az) => t >= z.t0 && t <= z.t1 &&
      dAz(az, z.az) <= z.w * (0.15 + 0.85 * (t - z.t0) / Math.max(1e-3, z.t1 - z.t0)),
    // a round patch. The azimuth width is divided by sin(latitude) so the patch
    // stays round as it climbs toward the pole, where the slices converge.
    spot: (z, t, az) => {
      const lat = Math.max(0.15, Math.sin(t * Math.PI / 2));
      const x = dAz(az, z.az) / 90 * lat, y = t - z.t;
      return x * x + y * y <= z.r * z.r;
    },
    // a rectangle in (t, az) — a panel on the temple, a block on the jaw. cap,
    // band and stripe are each this with one side let go; having it whole is
    // what lets a design put a mark SOMEWHERE rather than round the whole head.
    patch: (z, t, az) => t >= z.t0 && t <= z.t1 && dAz(az, z.az) <= z.w,
    // A STRIPE THAT SWEEPS AND TAPERS as it runs down the shell. This is the
    // shape modern helmet design is actually built from — a flash that starts
    // narrow at the crown, widens, and rakes back toward the ear — and it is
    // the one thing a band and a stripe together cannot make between them. A
    // chevron is this with sweep 0 and a fixed ratio of widths.
    flash: (z, t, az) => {
      if (t < z.t0 || t > z.t1) return false;
      const f = (t - z.t0) / Math.max(1e-3, z.t1 - z.t0);
      return dAz(az, z.az + z.sweep * f) <= z.w0 + (z.w1 - z.w0) * f;
    },
    // A DOODLE, NOT A SPECKLE. A hash per (ring, slice) cell matches the
    // DENSITY of a mottled helmet and none of its STRUCTURE: a scatter of
    // axis-aligned rectangles that reads as static rather than as a design
    // (macos-latest GPU render, car-shot.yml run 34293766619), and more mesh
    // resolution makes it WORSE — the speckle is the subject.
    //
    // Norris's real lid is a black squiggle over
    // fluoro — connected, curved strokes of roughly even width. That is a LEVEL
    // SET: take a smooth field and paint the band where it crosses zero, and
    // the strokes come out connected and evenly wide by construction. Four
    // sinusoids at INTEGER azimuthal frequencies keep it seamless round the
    // shell (a noise lattice would show the join), and it is a closed-form
    // function of (t, az), so it stays resolution-free — the same doodle at any
    // tessellation, and deterministic across machines.
    // The t coefficients are DELIBERATELY low. At their natural size the field
    // turns over about every two rings, and ring-to-ring agreement measures
    // 66% against 60% at chance — barely a stroke at all, and the render
    // reads as speckle. Scaled to 0.6 it measures 78%, and against
    // the reference photo that is where the loops match the real doodle;
    // slower again (0.3, 87%) smears them into vertical streaks.
    //   sc  wavelengths round the shell (feature size)
    //   w   half-width of the stroke, in field units (ink coverage)
    mottle: (z, t, az) => {
      if (t < z.t0 || t > z.t1) return false;
      const th = (((az % 360) + 360) % 360) * Math.PI / 180, u = t * Math.PI, k = z.seed;
      const f = Math.sin(z.sc * th + 3.06 * u + k)
              + Math.sin((z.sc + 2) * th - 1.98 * u + 1.7 * k + 1.1)
              + 0.8 * Math.sin((z.sc - 1) * th + 5.40 * u + 0.7 * k + 4.2)
              + 0.7 * Math.sin((z.sc + 4) * th + 1.26 * u + 1.3 * k + 2.4);
      return Math.abs(f) < z.w;
    },
  };

  // The grid. READ OFF THE REFERENCE PHOTOGRAPHS, driver by driver, rather than invented
  // in each driver's colours as these were before. Six zones and a base cannot
  // carry a sponsor board or Norris's doodle, so what each design keeps is what
  // survives to the distance the game is played at: the base, where the shell
  // changes colour, and the one or two marks that tell the pair apart. No
  // lettering and no logos — none of the vocabulary can draw them.
  //
  // MEASURED, then written. tools/car/helmet-trace.mjs projects this shell into
  // a side-on photograph of the real grid and reads the paint off the pixels at
  // every (t, az) of the mesh; `--report` reduces that to each driver's true
  // palette. It corrected six designs I had written from looking: Antonelli
  // wears no tricolore, Alonso no orange, Verstappen's red is at the CROWN with
  // the navy under it rather than the reverse, Sainz runs far more yellow than
  // red, Albon's pale pink is an accent on a white lid rather than the shell,
  // and Norris's fluoro was buried under more black than he actually carries.
  // FOUR OF THE GRID ARE NOT ON THAT SHEET. It carries Doohan and Tsunoda
  // where Perez, Lindblad, Colapinto and Bottas should be, so those four were
  // the last designs never measured against anything. They are on the other
  // reference as three-quarter views, which the (t, az) projection cannot use —
  // but a PALETTE only needs the pixels, and `--palette` reads one off a crop.
  // It found that neither Perez nor Lindblad wears any red, which both of mine
  // did, and that two thirds of Bottas's lid is dark where mine was mostly
  // royal. Colapinto measured as written and was left alone.
  //
  // What the trace CANNOT settle is exact band positions — at 250 pixels a
  // helmet, with the shoot's own shading and shadow, the vertical structure is
  // too noisy to paint from, so those stay hand-set against the photographs.
  //
  // ONE DRIVER IN THREE WEARS HIS OWN CAR. Leclerc's lid is Ferrari red,
  // Hulkenberg's is Audi black, Bottas's is Cadillac black, Verstappen's and
  // Hadjar's are Red Bull navy — and a helmet the colour of the car it sits in
  // is the defect this module exists to fix. Each of those takes the SECOND
  // colour of the real design as its base instead of the first: Leclerc's white
  // lower half under a red crown, Hulkenberg's graphite for black, Verstappen's
  // royal for navy. The design still reads as itself; it just stops
  // disappearing. `near()` below is the check, and every base clears it.
  //
  // t 0 is the crown, 1 the neck rim, and the VISOR OWNS 0.40 TO 0.66 across
  // the front 76 degrees. Paint in that band shows at the temples and the back
  // of the head and is hidden across the face, which is exactly how a real
  // design wraps one — but it means A CHEVRON DOWN THE FACE IS A CHEVRON
  // INSIDE THE APERTURE. Every one of them here ran to 0.66 on the first pass
  // and showed as a sliver of colour at the brow. They stop at 0.44 now, on
  // the band above the aperture where a real painter puts them, and the marks
  // that belong below it are bands at 0.68 and down.
  /* SNAP A HORIZONTAL EDGE ONTO A RING. Now that each triangle carries one flat
     colour, a band edge that falls in the MIDDLE of a row lands on some of that
     row's triangles and not others — and because every quad is split on a
     diagonal, the ones it catches alternate. The result is a sawtooth along
     what should be a clean ring, which reads as a rendering fault rather than
     as a design. Snapped to the nearest ring line the edge is exactly the
     mesh's own edge and comes out clean.
     The move is at most half a ring gap, about 0.025 of the shell — smaller
     than the measurement that placed the band. A band is always widened to at
     least one whole row, so a keyline can never snap itself out of existence. */
  const RINGS = 20, SLICES = 28;
  const FIELD_RINGS = 12, FIELD_SLICES = 18;
  const ringT = (i) => Math.pow(i / RINGS, 1.25);
  const RING_TS = Array.from({ length: RINGS + 1 }, (_, i) => ringT(i));
  const snapT = (t) => RING_TS.reduce((a, v) => (Math.abs(v - t) < Math.abs(a - t) ? v : a), RING_TS[0]);
  const snapBand = (t0, t1) => {
    let a = snapT(t0), b = snapT(t1);
    if (b <= a) { const i = RING_TS.indexOf(a); b = RING_TS[Math.min(RING_TS.length - 1, i + 1)]; }
    return [a, b];
  };
  const z = {
    cap: (t1, c) => ({ k: "cap", t1: snapT(t1), c }),
    band: (t0, t1, c) => { const b = snapBand(t0, t1); return { k: "band", t0: b[0], t1: b[1], c }; },
    stripe: (az, w, c) => ({ k: "stripe", az, w, c }),
    wedge: (az0, az1, c) => ({ k: "wedge", az0, az1, c }),
    chevron: (az, w, t0, t1, c) => ({ k: "chevron", az, w, t0, t1, c }),
    spot: (az, t, r, c) => ({ k: "spot", az, t, r, c }),
    patch: (az, w, t0, t1, c) => ({ k: "patch", az, w, t0, t1, c }),
    flash: (az, w0, w1, t0, t1, sweep, c) => ({ k: "flash", az, w0, w1, t0, t1, sweep, c }),
    mottle: (t0, t1, sc, w, seed, c) => ({ k: "mottle", t0, t1, sc, w, seed, c }),
    // A KEYLINE: the thin line of a second colour that runs alongside every
    // real graphic and is most of why one reads as a design rather than as a
    // dipped shell. Two flat blocks meeting is a toy; a keyline between them is
    // a paint job. 0.055 wide, not as thin as one would be drawn — under the
    // ring spacing of the mesh a keyline has no vertex to live on and vanishes
    // from the game while still showing in the preview.
    key: (t, c) => { const b = snapBand(t, t + 0.055); return { k: "band", t0: b[0], t1: b[1], c }; },
    // The pair on both temples — most side graphics are mirrored, and writing
    // them out twice is how one of them ends up 4 degrees off.
    sides: (f) => [f(90), f(270)],
  };
  // A centre stripe is the pair: over the nose and over the tail.
  const centre = (w, c) => [z.stripe(0, w, c), z.stripe(180, w, c)];

  const DESIGNS = {
    // Mercedes: a sky-blue crown over a navy lower two-thirds, white flashes
    // raked back off the temples, the join picked out in white.
    63: { name: "RUS", base: C.sky, alt: C.white, visor: C.black, zones: [
      z.band(0.56, 0.955, C.navy), z.key(0.505, C.white), z.patch(180, 34, 0.16, 0.40, C.navy),
      ...z.sides((a) => z.flash(a, 8, 20, 0.10, 0.55, 24, C.white)), ...centre(9, C.white), z.key(0.90, C.sky)] },
    // Mercedes: navy under a white crown, the tricolore run down the brow, an
    // orange skirt at the rim.
    12: { name: "ANT", base: C.royal, alt: C.sky, visor: C.silver, zones: [
      z.cap(0.20, C.white), z.key(0.20, C.carbon), z.flash(0, 10, 46, 0.14, 0.44, 0, C.orange),
      z.flash(0, 5, 24, 0.14, 0.44, 0, C.white), ...z.sides((a) => z.patch(a, 22, 0.26, 0.40, C.white)),
      z.band(0.70, 0.80, C.white), z.key(0.80, C.carbon), z.band(0.88, 0.955, C.orange)] },
    // Ferrari: red to the brow, white below it, black under the aperture. The
    // base is the WHITE half so the lid separates from the car (see near()).
    16: { name: "LEC", base: C.white, alt: C.navy, visor: C.black, zones: [
      z.cap(0.42, C.red), z.key(0.420, C.black), ...z.sides((a) => z.flash(a, 6, 16, 0.10, 0.39, 24, C.white)),
      z.band(0.68, 0.76, C.black), z.key(0.76, C.red), ...centre(7, C.black), z.band(0.90, 0.955, C.red)] },
    // Ferrari: the plain yellow lid. Almost all of the design is the absence of
    // one — a black line under the aperture, a white centre, a red skirt.
    44: { name: "HAM", base: C.yellow, alt: C.violet, visor: C.black, zones: [
      ...centre(10, C.white), ...z.sides((a) => z.flash(a, 5, 14, 0.08, 0.42, 24, C.black)),
      z.band(0.68, 0.74, C.black), z.key(0.74, C.white), z.band(0.90, 0.955, C.red)] },
    // McLaren: fluoro lime under a black doodle. sc 5 / w 0.48 is swept
    // against a reference photo — 5 sets the loop size, 0.48 the ink.
     1: { name: "NOR", base: C.lime, alt: C.cyan, visor: C.black, zones: [
      z.mottle(0.06, 0.95, 5, 0.48, 3, C.black), z.cap(0.09, C.black),
      ...z.sides((a) => z.patch(a, 13, 0.20, 0.60, C.black)),
      z.key(0.74, C.papaya), z.band(0.86, 0.92, C.black), z.key(0.92, C.papaya)] },
    // McLaren: black shell, papaya crown and face flash, a lime skirt.
    81: { name: "PIA", base: C.carbon, alt: C.teal, visor: C.amber, zones: [
      z.cap(0.13, C.papaya), z.key(0.13, C.lime), z.flash(0, 8, 30, 0.14, 0.42, 0, C.papaya),
      ...z.sides((a) => z.flash(a, 6, 16, 0.16, 0.58, 24, C.papaya)),
      z.band(0.78, 0.88, C.lime), z.key(0.745, C.papaya), z.band(0.90, 0.955, C.papaya)] },
    // Red Bull: navy crown, red face flash, white band. Royal rather than navy
    // as the base, or it vanishes into a Red Bull.
     3: { name: "VER", base: C.royal, alt: C.orange, visor: C.black, zones: [
      z.cap(0.22, C.red), z.key(0.22, C.white), z.flash(0, 12, 46, 0.16, 0.44, 0, C.navy),
      ...z.sides((a) => z.flash(a, 9, 24, 0.18, 0.62, 24, C.navy)),
      z.band(0.68, 0.80, C.white), z.key(0.625, C.navy), z.band(0.88, 0.955, C.navy)] },
    // Red Bull: fluoro lime with a navy crown and an orange flash.
     6: { name: "HAD", base: C.white, alt: C.royal, visor: C.black, zones: [
      z.cap(0.42, C.carbon), z.key(0.42, C.lime), z.flash(0, 10, 34, 0.16, 0.40, 0, C.lime),
      ...z.sides((a) => z.flash(a, 8, 20, 0.16, 0.40, 24, C.lime)),
      z.band(0.66, 0.86, C.carbon), z.key(0.605, C.lime), z.band(0.88, 0.955, C.navy)] },
    // Alpine: pale blue mottle over a navy lower half, pink at the rim.
    10: { name: "GAS", base: C.sky, alt: C.white, visor: C.silver, zones: [
      z.mottle(0.04, 0.58, 6, 0.40, 7, C.white), z.band(0.60, 0.90, C.navy), z.key(0.545, C.white),
      ...z.sides((a) => z.flash(a, 7, 18, 0.14, 0.57, 24, C.white)), ...centre(8, C.white),
      z.band(0.90, 0.955, C.pink)] },
    // Alpine: Argentine white and sky blue, pink down the centre.
    43: { name: "COL", base: C.white, alt: C.crimson, visor: C.black, zones: [
      z.band(0.24, 0.40, C.sky), z.key(0.185, C.navy), z.key(0.40, C.navy),
      ...z.sides((a) => z.flash(a, 6, 16, 0.12, 0.39, 24, C.pink)), ...centre(10, C.pink),
      z.band(0.68, 0.82, C.navy), z.key(0.82, C.sky), z.band(0.90, 0.955, C.navy)] },
    // Racing Bulls: pink over white, navy skirt.
    30: { name: "LAW", base: C.pink, alt: C.forest, visor: C.silver, zones: [
      z.cap(0.16, C.white), z.key(0.16, C.navy), ...z.sides((a) => z.flash(a, 8, 22, 0.16, 0.60, 24, C.white)),
      z.band(0.66, 0.88, C.white), z.key(0.605, C.navy), ...centre(7, C.navy), z.band(0.88, 0.955, C.navy)] },
    // Racing Bulls: sky blue, navy crown, a red centre.
    41: { name: "LIN", base: C.sky, alt: C.crimson, visor: C.black, zones: [
      z.cap(0.24, C.navy), z.key(0.24, C.gold), ...z.sides((a) => z.flash(a, 7, 20, 0.16, 0.58, 24, C.navy)),
      ...centre(9, C.gold), z.band(0.70, 0.84, C.white), z.key(0.84, C.navy), z.band(0.90, 0.955, C.navy)] },
    // Haas: red with a carbon crown and skirt, white down the centre.
    31: { name: "OCO", base: C.red, alt: C.white, visor: C.black, zones: [
      z.cap(0.16, C.carbon), z.key(0.16, C.white), ...z.sides((a) => z.flash(a, 8, 22, 0.18, 0.62, 24, C.carbon)),
      ...centre(10, C.white), z.band(0.72, 0.88, C.carbon), z.key(0.665, C.white), z.band(0.90, 0.955, C.white)] },
    // Haas: navy-blue with fluoro lime through the face and the jaw.
    87: { name: "BEA", base: C.royal, alt: C.coral, visor: C.black, zones: [
      z.cap(0.16, C.carbon), z.key(0.16, C.lime), z.flash(0, 9, 32, 0.12, 0.42, 0, C.lime),
      ...z.sides((a) => z.flash(a, 7, 16, 0.16, 0.58, 24, C.lime)),
      z.band(0.66, 0.86, C.white), z.key(0.605, C.carbon), z.band(0.88, 0.955, C.carbon)] },
    // Williams: navy with the Spanish red-and-yellow doubled down the face and
    // raked back over each temple.
    55: { name: "SAI", base: C.navy, alt: C.mint, visor: C.black, zones: [
      z.flash(0, 9, 30, 0.14, 0.42, 0, C.yellow), z.flash(0, 4, 13, 0.14, 0.42, 0, C.red),
      ...z.sides((a) => z.flash(a, 7, 16, 0.16, 0.60, 24, C.yellow)),
      z.band(0.66, 0.86, C.white), z.key(0.605, C.royal), z.band(0.88, 0.955, C.navy)] },
    // Williams: pale pink under a white crown, royal-blue graphics, navy jaw.
    23: { name: "ALB", base: C.white, alt: C.forest, visor: C.gold, zones: [
      z.cap(0.22, C.pink), z.key(0.22, C.navy), z.flash(0, 10, 38, 0.14, 0.44, 0, C.royal),
      ...z.sides((a) => z.flash(a, 8, 20, 0.16, 0.60, 24, C.pink)),
      z.band(0.72, 0.86, C.navy), z.key(0.665, C.pink), z.band(0.90, 0.955, C.white)] },
    // Audi: black with green graphics and a scatter of white stars. Graphite
    // rather than black, or it is an Audi-coloured lid in an Audi.
    27: { name: "HUL", base: C.graphite, alt: C.white, visor: C.black, zones: [
      z.cap(0.10, C.black), z.flash(0, 10, 34, 0.12, 0.44, 0, C.green),
      ...z.sides((a) => z.flash(a, 7, 18, 0.16, 0.60, 24, C.green)),
      z.mottle(0.10, 0.62, 11, 0.12, 11, C.white), z.band(0.84, 0.955, C.green), z.key(0.785, C.white)] },
    // Audi: white with a Brazilian green crown and yellow keyline, navy jaw.
     5: { name: "BOR", base: C.white, alt: C.crimson, visor: C.black, zones: [
      z.cap(0.17, C.green), z.key(0.17, C.yellow),
      ...z.sides((a) => z.flash(a, 8, 20, 0.16, 0.60, 24, C.carbon)),
      z.band(0.68, 0.86, C.carbon), z.key(0.625, C.yellow), z.band(0.88, 0.955, C.green)] },
    // Aston Martin: cyan with a yellow brow band and an orange skirt.
    14: { name: "ALO", base: C.cyan, alt: C.crimson, visor: C.gold, zones: [
      z.cap(0.20, C.navy), z.band(0.24, 0.38, C.yellow), z.key(0.185, C.yellow), z.key(0.38, C.navy),
      ...z.sides((a) => z.flash(a, 8, 20, 0.16, 0.60, 24, C.gold)),
      z.band(0.66, 0.84, C.white), z.key(0.605, C.navy), z.band(0.88, 0.955, C.navy)] },
    // Aston Martin: near-black with the team's green through the centre.
    18: { name: "STR", base: C.carbon, alt: C.coral, visor: C.black, zones: [
      z.cap(0.14, C.forest), z.key(0.14, C.silver), ...centre(11, C.forest),
      ...z.sides((a) => z.flash(a, 7, 18, 0.16, 0.60, 24, C.forest)),
      z.band(0.68, 0.80, C.forest), z.key(0.80, C.silver), z.band(0.90, 0.955, C.silver)] },
    // Cadillac: fluoro lime with a black crown and face, red at the rim.
    11: { name: "PER", base: C.lime, alt: C.royal, visor: C.black, zones: [
      z.cap(0.22, C.black), z.key(0.22, C.white), z.flash(0, 12, 40, 0.18, 0.46, 0, C.black),
      ...z.sides((a) => z.flash(a, 9, 24, 0.18, 0.62, 24, C.black)),
      z.band(0.70, 0.84, C.black), z.key(0.645, C.navy), z.band(0.88, 0.955, C.navy)] },
    // Cadillac: black with blue through it. Royal as the base, or it is a black
    // lid in a black car.
    77: { name: "BOT", base: C.royal, alt: C.amber, visor: C.silver, zones: [
      z.cap(0.26, C.black), z.key(0.26, C.sky), z.flash(0, 14, 50, 0.14, 0.46, 0, C.black),
      ...z.sides((a) => z.flash(a, 12, 30, 0.16, 0.64, 24, C.black)),
      z.band(0.66, 0.88, C.black), z.key(0.605, C.sky), z.band(0.88, 0.955, C.sky)] },
  };

  // A number nobody on the 2026 grid carries — a career driver, a custom grid,
  // a replay of an old save. Deterministic in the number, so the same driver
  // keeps the same head across sessions, and built from the same vocabulary so
  // it sits beside the hand-designed ones without looking generated.
  const WHEEL = [C.red, C.blue, C.yellow, C.white, C.green, C.violet, C.orange, C.cyan, C.pink, C.lime, C.teal, C.crimson];
  const pick = (n, off) => WHEEL[(((n * 7 + off * 5) % WHEEL.length) + WHEEL.length) % WHEEL.length];
  function generated(num, name) {
    const n = Math.abs(num | 0);
    const base = pick(n, 0), mark = pick(n + 3, 1), trim = pick(n + 7, 2);
    const zones = [[z.cap(0.24, mark), ...centre(10, trim)],
                   [z.band(0.26, 0.40, mark), z.band(0.72, 0.84, trim)],
                   [z.chevron(0, 40, 0.20, 0.66, mark), z.band(0.70, 0.82, trim)],
                   [z.wedge(200, 340, mark), z.cap(0.18, trim)]][n % 4];
    /* AN `alt`, LIKE EVERY HAND-AUTHORED DESIGN HAS. designFor() short-circuits
       on `!d.alt` before it ever runs the near()/team-colour test, and this
       returned none — so a GENERATED helmet never shifted off a car it matched.
       MY TEAM with number 99 put a lime helmet in a lime car, which is the one
       thing this module exists to prevent.

       CHOSEN from the wheel, not computed: the comment below designFor records
       what multiplying a base toward white or black did (Leclerc salmon and
       Antonelli's tricolore became three greys). Six steps around a
       twelve-entry wheel is the opposite hue, so it cannot equal `base`. */
    const alt = WHEEL[(((n * 7) % WHEEL.length) + WHEEL.length + WHEEL.length / 2) % WHEEL.length];
    return { name: name || "#" + n, base, alt, visor: C.black, zones, generated: true };
  }

  /* A STRING KEY AS A NUMBER, for a head that belongs to a person rather than a
     seat: a legend's code ("FAN"). A race number is not stable across eras (ten
     legends carry the neutral 1, which is Norris's lid on the 2026 grid), so the
     legend and custom teams key on this instead. FNV-1a, folded to 31 bits. */
  function keyNum(key) {
    let h = 2166136261;
    for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
    return (h >>> 1);
  }

  /* The design for a race number. `teamC` is the car's own primary paint. Six
     of the grid wear their team's own colour — a black helmet in a black Audi,
     Ferrari red on Ferrari red — and a helmet that matches the car it sits in
     is the thing this module exists to fix. Each of those designs names an
     `alt` base, CHOSEN rather than computed: an earlier pass multiplied the
     base toward white or black instead, which turned Leclerc salmon and
     Antonelli's tricolore into three greys on grey. */
  const near = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) < 0.30;
  function designFor(num, teamC, key) {
    // `key` (a legend code) is never a 2026 driver's design, whatever its number.
    const d = (key != null && generated(keyNum(String(key)), String(key))) ||
              (num != null && DESIGNS[num]) || generated(num == null ? 0 : num);
    if (!teamC || !d.alt || !near(d.base, teamC)) return d;
    // The driver's own base becomes the accent: `alt` is the shell now, and a
    // styled mark in the shell's colour paints nothing (#13097).
    return { name: d.name, base: d.alt, alt: d.base, visor: d.visor, zones: d.zones, generated: d.generated, shifted: true };
  }

  /* THE PLAYER'S OWN LID. livery.helmetStyle repaints the helmet from two livery
     colours instead of the driver's number-keyed design, in the same zone
     vocabulary. "team" (the default), unset or any unknown id returns `des`
     itself, so the shipped mesh is byte-identical. Colours without a style are
     ignored; the visor, gasket and neck trim are the shell's, never a design's. */
  // flash / split / doodle (B·D8, 2026-10-19) are the modern-lid vocabulary
  // the first five lack: a raked side graphic, a two-tone shell and an all-over
  // doodle. Each is drawn wide enough to
  // survive the FIELD tessellation (12 x 18), where a 10-degree mark has no
  // vertex to land on.
  const STYLES = ["team", "solid", "cap", "band", "stripe", "chevron", "flash", "split", "doodle"];
  const okCol = (c) => Array.isArray(c) && c.length >= 3 && c.every((v) => typeof v === "number" && isFinite(v));
  function styled(des, style, base, accent) {
    if (!des || STYLES.indexOf(style) < 1) return des;
    const b = okCol(base) ? base : des.base;
    const zc = des.zones && des.zones.find((q) => q && q.c);
    const a = okCol(accent) ? accent : (des.alt || (zc && zc.c) || C.white);
    const zones = style === "cap" ? [z.cap(0.30, a)]
      : style === "band" ? [z.band(0.16, 0.30, a)]
      : style === "stripe" ? centre(14, a)
      : style === "chevron" ? [z.chevron(0, 40, 0.04, 0.40, a)]
      // swept side flashes off the brow, tied together by a crown stripe
      : style === "flash" ? [...z.sides((q) => z.flash(q === 90 ? 40 : 320, 10, 28, 0.06, 0.78, q === 90 ? 70 : -70, a)), ...centre(8, a)]
      // left half accent, right half base, the join keylined in the base
      : style === "split" ? [z.wedge(180, 360, a), ...centre(5, b)]
      // a connected doodle over the whole shell (the NOR level set, coarser)
      : style === "doodle" ? [z.mottle(0.04, 0.95, 4, 0.55, 2, a)] : [];
    return { name: des.name, base: b, alt: a, visor: des.visor, zones, generated: des.generated, styled: style };
  }

  /* (t, az) -> colour, for one vertex of the shell. Zones paint in order, so a
     later one covers an earlier one exactly as a painter's masks would.
     Returns the base where nothing claims the vertex. */
  function painter(design) {
    const zones = design.zones || [];
    return function (t, az) {
      let c = design.base;
      for (let i = 0; i < zones.length; i++) {
        const zz = zones[i], test = ZONES[zz.k];
        if (test && test(zz, t, az)) c = zz.c;
      }
      return c;
    };
  }

  /* THE VISOR IS PART OF THE PAINTED SHELL, not a box bolted to it. A slab
     (0.41 m wide across a 0.29 m helmet) is wider than the head, buried in the
     shell at its middle and sticking out either side, and reads as a lump.
     As a region of the shell it takes the
     aperture's real shape, every design paints around it, and the vertices it
     covers are handed the glass surface so it catches the sky like a visor.

     A letterbox, as on a real lid: much wider than it is tall, sat between the
     brow and the nose, its top edge curving down as it runs to the temples. */
  const TRIM = [0.10, 0.10, 0.11];
  const VISOR_T0 = 0.40, VISOR_T1 = 0.66, VISOR_AZ = 76;   // measured off the front mockup: 40% to 66% down
  /* The aperture, optionally GROWN by a margin. Grown by a hair it gives the
     gasket — the dark rubber surround every real eye port is sealed with, and
     the line that makes the visor read as a hole in the shell instead of a
     patch of paint on it. Free: no zone, no vertex, every design gets one. */
  function visorAt(t, az, grow) {
    const t0 = VISOR_T0 - grow, t1 = VISOR_T1 + grow;
    if (t < t0 || t > t1) return false;
    const f = (t - t0) / (t1 - t0);
    return dAz(az, 0) <= (VISOR_AZ + grow * 110) * Math.min(1, 1.55 * Math.sin(Math.PI * f));
  }
  const isVisorEdge = (t, az) => !visorAt(t, az, 0) && visorAt(t, az, 0.020);
  const isVisor = (t, az) => visorAt(t, az, 0);

  /* (t, az) -> { c, glass, rubber } for one vertex of the shell: the design's paint, the visor, or the
     dark rubber seals (the eye-port gasket and the neck roll), which take the rubber surface, not paint. */
  function shell(design) {
    const paint = painter(design);
    const visor = design.visor || C.black;
    return function (t, az) {
      if (isVisor(t, az)) return { c: visor, glass: true };
      if (isVisorEdge(t, az)) return { c: TRIM, glass: false, rubber: true };   // the gasket round the eye port
      if (t >= 0.955) return { c: TRIM, glass: false, rubber: true };   // the dark band round the neck opening
      return { c: paint(t, az), glass: false };
    };
  }

  /* A car surface id for a helmet part: S names it (S.carbon / S.rubber / S.metal), else CarMaterials'
     table (loaded after this file, read at build time), else the paint id — a bare node test stays one
     surface. No new surface and no texture: the parts take the ids the rest of the car already draws. */
  function surf(S, k) {
    if (S && S[k] != null) return S[k];
    try { const v = CarMaterials.SURFACES[k]; if (v != null) return v; } catch (_) { /* not loaded */ }
    return S ? S.paint : 0;
  }

  /* The shape. TRACED, not judged by eye. Four rounds of eyeballing a reference photo
     produced four wrong shells, so the numbers below come out of the
     photographs themselves: a grid of twenty side-on team portraits, flooded
     from the white background to a mask, split into blobs, and each helmet's
     front and back reach recorded at sixty-one heights. The eleven silhouettes
     that survived intact (a white crown leaks into a white backdrop and
     truncates the blob — that shows up as a height well under the field's) were
     mirrored to a common facing, scaled by their own height, and reduced to a
     median. W, F and B are that median. What the trace settled —

       THE PROFILE IS SMOOTH. No stepped silhouette (a brow standing proud,
       the aperture recessed under it, a chin bar jutting out below): none of
       that is in the photographs. The outline runs as one clean curve from
       crown to rim, and the face reads entirely from the PAINT — the visor
       aperture — not from bumps in the outline.

       AND IT IS FATTEST LOW, NOT AT THE BROW. The furthest-forward and
       furthest-back points both sit at about 60% of the height, level with the
       jaw, not up at the eyes. Maximum reach at 80% and 92% pushes the mass
       into a chin block.

       NEAR-SYMMETRIC FRONT TO BACK. Measured, the two reaches differ by under
       a centimetre over most of the height — the front leads slightly through
       the brow, the back leads slightly through the temples.

       PROPORTION. Median length:height across the eleven is 1.21 — a lid is a
       fifth longer front-to-back than it is tall. The rim is still two thirds
       of the maximum length: it ends at the neck, it does not taper to a point.

     The cross-section between those reaches stays a mild superellipse,
     |x/w|^n + |z/d|^n = 1: an oval from above, squared off just enough to keep
     the sides from bulging. Above 2.4 it went slab-flat and read as a bucket.

     W IS TRACED TOO, off a straight-on front shot, which is the one view that
     shows it. Derived instead from the length it was 8% too wide and widest in
     the wrong place: measured, the shell holds its maximum width over a long
     flat band from 40% to 57% of the height and then falls away, and it is
     0.81 as wide as it is tall. Guessed, it bulged.

     The rim is cut at 97% of the photographed height. Below that the outline
     rounds off to a point in every view — that is the bottom EDGE curving away
     from the camera, not the shell narrowing — and taking it literally closed
     the model to a slit.

     The crown row is the one number NOT taken from the trace. Photographed,
     the topmost row of a silhouette is a few pixels of a curve; sampled
     straight it gives the shell a small flat cap, and the straight line the
     table draws from there to the next row creased the dome into a corner.
     The apex is closed to a point instead and the rows below it follow the
     trace, which is the dome the photographs actually show.

       t   0 at the crown, 1 at the neck rim
       Y   height above the temple line, metres
       W   half width; F reach ahead of centre; B reach behind; N squareness */
  const SHAPE = {
    T: [0.000, 0.012, 0.028, 0.050, 0.080, 0.120, 0.170, 0.230, 0.300, 0.380, 0.460, 0.540, 0.620, 0.700, 0.780, 0.850, 0.910, 0.960, 1.000],
    Y: [0.119, 0.116, 0.112, 0.106, 0.099, 0.089, 0.076, 0.061, 0.043, 0.023, 0.003, -0.017, -0.037, -0.057, -0.078, -0.095, -0.110, -0.123, -0.133],
    W: [0.000, 0.013, 0.031, 0.046, 0.058, 0.070, 0.080, 0.089, 0.097, 0.103, 0.104, 0.104, 0.103, 0.100, 0.096, 0.090, 0.081, 0.067, 0.056],
    F: [0.000, 0.023, 0.037, 0.051, 0.072, 0.090, 0.109, 0.120, 0.126, 0.131, 0.144, 0.152, 0.158, 0.157, 0.151, 0.142, 0.133, 0.121, 0.114],
    B: [0.000, 0.023, 0.038, 0.052, 0.070, 0.075, 0.092, 0.110, 0.127, 0.140, 0.146, 0.149, 0.157, 0.155, 0.148, 0.141, 0.132, 0.123, 0.116],
    N: [2.05, 2.06, 2.08, 2.11, 2.14, 2.17, 2.20, 2.23, 2.25, 2.26, 2.26, 2.25, 2.23, 2.20, 2.16, 2.13, 2.10, 2.07, 2.05],
  };
  /* Reads a profile column at any t. CATMULL-ROM, not linear: a helmet has no
     straight edges, and joining nineteen sampled rows with nineteen straight
     segments puts a visible crease at every one of them. The worst was at the
     crown, where the shell goes from a point to nearly half its width in a
     twentieth of its height — linear, that is a cone with a hard rim round it,
     and it read as a flat cap sat on top of the lid. The spline runs the same
     rows as one continuous curve. Ends are clamped by repeating the end row,
     which holds the flat cut at the neck. */
  function tab(arr, t) {
    const T = SHAPE.T, n = T.length;
    if (t <= T[0]) return arr[0];
    if (t >= T[n - 1]) return arr[n - 1];
    let i = 1;
    while (i < n - 1 && t > T[i]) i++;
    const f = (t - T[i - 1]) / (T[i] - T[i - 1]);
    const p0 = arr[Math.max(0, i - 2)], p1 = arr[i - 1], p2 = arr[i], p3 = arr[Math.min(n - 1, i + 1)];
    const f2 = f * f, f3 = f2 * f;
    return 0.5 * ((2 * p1) + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f2 + (-p0 + 3 * p1 - 3 * p2 + p3) * f3);
  }
  /* A point on the shell. `a` is the azimuth in radians, 0 over the nose,
     growing toward the driver's right — the same frame the designs use. The
     superellipse is solved for the radius along that direction. */
  /* SIZE, separate from shape. The table above is the traced lid at its own
     measured proportions and stays that way; this is the one number that says
     how big it is on THIS car, and it is a measurement too. Car3D's body is
     5.41 m long and 1.019 m tall — proportionally taller than a real car, which
     is 5.6 by 0.95 — so a helmet sized in absolute metres comes out small
     against it. A real 0.26 m lid on a 0.95 m car is 0.274 of the car's height;
     this shell at 0.252 was 0.247 of 1.019, a tenth short, and a tenth is
     exactly what "still looks small" is. 1.107 puts it on the real ratio:
     0.279 tall, 0.230 wide, 0.349 long. */
  const SCALE = 1.107;
  function pointAt(t, a) {
    const w = Math.max(1e-4, tab(SHAPE.W, t) * SCALE), n = tab(SHAPE.N, t);
    const dx = Math.sin(a), dz = Math.cos(a);
    const d = Math.max(1e-4, (dz >= 0 ? tab(SHAPE.F, t) : tab(SHAPE.B, t)) * SCALE);
    const r = 1 / Math.pow(Math.pow(Math.abs(dx / w), n) + Math.pow(Math.abs(dz / d), n), 1 / n);
    return [r * dx, tab(SHAPE.Y, t) * SCALE, r * dz];
  }

  /* THE MESH IS THE CEILING ON THE DESIGN, not the vocabulary. Per-vertex
     colour can only draw what a vertex lands on: at 12 rings the gaps in t
     were 0.09, so a keyline 0.024 wide fell BETWEEN two rings and did not
     exist in the game at all — it showed in the per-pixel preview and nowhere
     else. At 18 slices a 12-degree flash spanned less than one 20-degree slice
     and smeared into its neighbours instead of reading as a stripe.

     20 x 28 puts the gaps at about 0.05 in t and 12.9 degrees in azimuth,
     which is what the keylines and the raked temple flashes below need to
     survive into a frame. 1120 triangles against 432; the ceiling in
     tests/unit/car-wing-foil.test.mjs moves with it and says why.

     Still biased to the crown — a real lid is blunt on top, 45% of its width
     by a twentieth of the way down, so the first ring has to land inside that
     twentieth or the dome tessellates as a flat cap. f^1.25 puts it at 0.024
     and keeps the lower half near enough uniform for the bands. */
  /* FLAT PAINT, SMOOTH LIGHT. One vertex shared between the triangles that
     meet at it is right for the normal and wrong for the colour: a vertex sits
     on ONE side of a band edge but its colour is then interpolated across
     every triangle it touches, so every edge on the helmet becomes a
     12.9-degree smear and a keyline thinner than that vanishes into the blend.

     Each triangle gets its own three vertices, all three carrying the colour
     sampled at the triangle's CENTROID, so the paint is flat and its edges are
     exactly the mesh's edges — crisp, at 1120 triangles, the same count as a
     shared-vertex shell. The NORMALS stay the smooth per-corner ones, so the
     lighting is unchanged and the shell still reads as a curved surface: this
     buys sharp graphics, not a faceted lid.

     It costs vertices (three per triangle instead of one shared between six),
     which is memory on a mesh the cache already holds at most 24 of, and buys
     back nothing in draw cost — the triangle budget in
     tests/unit/car-wing-foil.test.mjs is unmoved. */
  /* WHERE THE PAINT CHANGES, SPLIT THE QUAD. Flat paint made every edge a mesh
     edge, which is only as good as the mesh: a 20x28 grid gives 12.9 degrees of
     azimuth per cell, so a boundary running diagonally across it came out as a
     visible staircase. On the macos-latest GPU render of 2026-09-09
     (car-shot.yml run 34293766619) the busy designs did not read as designs at
     all — they read as static, and that is aliasing, not detail.

     Raising RINGS/SLICES uniformly is the wrong lever: 57% of Norris's base
     quads straddle a boundary, so a uniform depth-2 split costs 10,720
     triangles against a WHOLE-CAR body of 4,232. Instead each base quad
     recurses only while its own four corners and centre disagree, so triangles
     land on the boundary LINES and nowhere else. Measured over seven designs
     that is 2.3x per level, not 4x.

     MAX_SPLIT 1 is measured at the size the helmet is actually SEEN, not at
     the size a contact sheet shows it: rendered at 110 px — the cockpit view,
     the largest it gets outside the garage — depth 1 is a clear gain on depth
     0 and depth 2 is barely separable from depth 1.
     Depth 1 costs 3,292 triangles on the
     busiest design against 1,120; depth 2 costs 9,292, which is more than
     twice the whole rest of the car for something ~100 px across, so it buys
     pixels no player is looking at. Past depth 1 the honest fix is not more
     geometry at all — it is per-fragment paint. The lit shader carries
     vObjPos already (glsl-lit.js sets it for the orange-peel flake), so
     the shell's (t, az) IS recoverable in the fragment shader without a new
     vertex attribute.

     What is missing there is the DESIGN, and an earlier version of this
     comment put that at "a sampled texture or 22 designs in GLSL". Both are
     wrong. Only SIX zone kinds are used across all 22 drivers (band, cap,
     flash, mottle, patch, stripe) and no design carries more than ten zones,
     so the shader needs six smoothstep primitives, not 22 designs. And the
     design IDENTITY needs no uniform at all: the FLAG material block in
     glsl-lit.js already reads fract(aMat) as data inside a reserved integer
     window for track flags, so a helmet id of 32 + designIndex/64 survives
     int(vMat + 0.5) for all 22 and recovers as fract(vMat) * 64. The zone
     PARAMETERS are static — one small LUT texture bound once a frame, on one
     of GLX's free texture units, which matters because the lit program's
     default uniform block is already over the 224-row GLES3 floor
     (uLight[192] + uMatTexScale[17] + three mat4) and cannot take ~20 more
     vec4 safely.

     Two traps for whoever does it. The visor is a SURFACE CLASS, not a
     colour — shell() returns {c, glass} and build() writes S.glass, which
     gates roughness, clearcoat and env reflection from a flat varying, so
     per-fragment paint has to override surfaceId ABOVE those chains rather
     than drop in at the albedo site. And t is the inverse of a Catmull-Rom
     over 19 non-uniform knots (SHAPE.Y), so the shader needs the table and a
     search step, not a closed form; how closely that inverse must match this
     one before band edges visibly shift is a rendered comparison nobody has
     made yet. It is still a renderer change, and not this one.

     The base grid still sets the NORMALS' finite-difference step, so
     subdivision changes the paint and never the lighting — the shell reads
     exactly as curved as it did. */
  const MAX_SPLIT = 1;

  /* THE AERO A REAL LID CARRIES, which the traced profile cannot: it measured
     the shell's outline, and a spoiler, a scoop and a visor strip are thin
     enough to vanish into a silhouette's edge. The chase camera sits behind
     and above the car, so the back and the top are most of what it ever sees
     of the head — a bare ovoid there reads as a ball. Three small lofts, each
     rooted ON the shell through pointAt() so they move with SHAPE/SCALE:

       REAR GURNEY  a kicked-up lip across the upper back (t 0.30, az 180 +-42),
                    standing 17 mm off the shell — still inside the traced back
                    reach (B peaks lower, at t 0.62), so the length is unmoved.
       TOP INTAKE   a scoop on the crown's centreline, its dark mouth facing
                    forward over the brow (t 0.22) and fairing out by t 0.05.
       VISOR STRIP  a raised band along the eye port's upper edge, above the
                    gasket, following the lens's curve to the temples.

     Paint is the design's own at each root, so the parts belong to the lid;
     the mouth, the lip's underside and the strip are dark. Field and shadow
     builds (simplePaint) keep the two silhouette parts and drop the strip.

     THE 2026 LID (#12965) adds, on full builds only (player, garage, crew;
     never simplePaint, so the AI field and shadow casters cost what they did):
     the gurney becomes a carbon SPOILER with endplate fins; the visor strip is
     carbon and carries a forward PEAK; a CHIN BAR with three louvred intakes;
     the two HANS tether ANCHORS; and the TEAR-OFF edges plus their pull tab.
     Surfaces are the car's own (carbon, rubber, metal, glass; surf() below),
     and the eye-port gasket and neck roll move from paint to rubber. */
  function surfAt(t, az) {
    const a = az * Math.PI / 180, e = 0.01, ea = 0.02;
    const p = pointAt(t, a);
    const pu = pointAt(Math.min(1, t + e), a), pd = pointAt(Math.max(0, t - e), a);
    const pr = pointAt(t, a + ea), pl = pointAt(t, a - ea);
    const tu = [pu[0] - pd[0], pu[1] - pd[1], pu[2] - pd[2]], ta = [pr[0] - pl[0], pr[1] - pl[1], pr[2] - pl[2]];
    const n = [ta[1] * tu[2] - ta[2] * tu[1], ta[2] * tu[0] - ta[0] * tu[2], ta[0] * tu[1] - ta[1] * tu[0]];
    const m = Math.hypot(n[0], n[1], n[2]) || 1;
    return { p, n: [n[0] / m, n[1] / m, n[2] / m] };
  }
  const _add = (p, n, k) => [p[0] + n[0] * k, p[1] + n[1] * k, p[2] + n[2] * k];
  // The azimuth (degrees) at which ring t is `w` metres off the centre plane.
  function azAtHalfWidth(t, w) {
    let lo = 0, hi = 90;
    for (let k = 0; k < 24; k++) { const m = (lo + hi) / 2; if (pointAt(t, m * Math.PI / 180)[0] < w) lo = m; else hi = m; }
    return (lo + hi) / 2;
  }
  const AERO_DARK = [0.05, 0.05, 0.06];
  function buildAero(out, cx, cy, cz, design, S, simplePaint) {
    const paint = simplePaint ? () => design.base : painter(design);
    // One flat triangle, wound so its face normal leans the way `ref` says is
    // outward — the shell's own convention (counter-clockwise from outside).
    const CF = simplePaint ? S.paint : surf(S, "carbon"), MET = simplePaint ? S.paint : surf(S, "metal");
    const tri = (a, b, c, col, ref, mat) => {
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const m = Math.hypot(n[0], n[1], n[2]);
      if (m < 1e-12) return;
      n = [n[0] / m, n[1] / m, n[2] / m];
      if (n[0] * ref[0] + n[1] * ref[1] + n[2] * ref[2] < 0) { const s = b; b = c; c = s; n = [-n[0], -n[1], -n[2]]; }
      const i = out.pos.length / 3, cc = [Math.min(col[0], 1), Math.min(col[1], 1), Math.min(col[2], 1)];
      for (const q of [a, b, c]) {
        out.pos.push(cx + q[0], cy + q[1], cz + q[2]); out.nrm.push(n[0], n[1], n[2]);
        out.col.push(cc[0], cc[1], cc[2]); out.mat.push(mat == null ? S.paint : mat);
      }
      out.idx.push(i, i + 1, i + 2);
    };
    const quad = (a, b, c, d, col, ref, mat) => { tri(a, b, c, col, ref, mat); tri(a, c, d, col, ref, mat); };
    const flip = (r) => [-r[0], -r[1], -r[2]];
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    const UP = [0, 1, 0];

    // REAR GURNEY: root on the shell at TG, underside root a little further
    // down the back, tip off along the normal and kicked up.
    const TG = 0.30, TU = 0.345, SPAN = 42, NG = 7, H0 = 0.017;
    const gs = [];
    for (let i = 0; i < NG; i++) {
      const f = i / (NG - 1) * 2 - 1, az = 180 + f * SPAN, h = H0 * (0.55 + 0.45 * Math.cos(Math.PI * f * 0.92));
      const top = surfAt(TG, az), low = surfAt(TU, az);
      gs.push({ r: top.p, u: low.p, n: top.n, tip: _add(_add(top.p, top.n, h), UP, h * 0.35), c: paint(TG, az) });
    }
    // Full builds lay the blade up in bare carbon (field lids keep the design's base, as before).
    const bladeC = (g) => (simplePaint ? g.c : C.carbon);
    for (let i = 0; i < NG - 1; i++) {
      const a = gs[i], b = gs[i + 1];
      quad(a.r, b.r, b.tip, a.tip, bladeC(a), _add(a.n, UP, 0.6), CF);      // the upper face
      quad(a.u, b.u, b.tip, a.tip, AERO_DARK, [-a.n[0], -1, -a.n[2]], CF); // its dark underside
    }
    for (const g of [gs[0], gs[NG - 1]]) {
      const side = [g.r[0], 0, 0];
      tri(g.r, g.tip, g.u, bladeC(g), side, CF);
      // ENDPLATE (full only): a carbon fin standing a few mm proud of the blade's tip at each end, both faces.
      if (simplePaint) continue;
      const ft = _add(g.tip, UP, 0.004), fr = _add(_add(g.r, g.n, 0.006), UP, 0.002);
      quad(g.u, g.tip, ft, fr, C.carbon, side, CF); quad(g.u, g.tip, ft, fr, C.carbon, flip(side), CF);
    }

    // TOP INTAKE on the centreline: front (mouth) to back (faired into the crown).
    const IT = [0.22, 0.17, 0.12, 0.08, 0.05], IH = [0.015, 0.013, 0.009, 0.004, 0], IW = 0.026;
    const st = IT.map((t, i) => {
      const c = surfAt(t, 0), aB = azAtHalfWidth(t, IW), aT = azAtHalfWidth(t, IW * 0.75);
      const sink = (az) => { const s = surfAt(t, az); return _add(s.p, s.n, -0.004); };
      const lift = (az) => _add(surfAt(t, az).p, c.n, IH[i]);
      return { n: c.n, bl: sink(-aB), tl: lift(-aT), tr: lift(aT), br: sink(aB), col: paint(t, 0) };
    });
    for (let i = 0; i < st.length - 1; i++) {
      const a = st[i], b = st[i + 1];
      quad(a.bl, b.bl, b.tl, a.tl, a.col, [-1, 0.3, 0]);
      quad(a.tl, b.tl, b.tr, a.tr, a.col, a.n);
      quad(a.tr, b.tr, b.br, a.br, a.col, [1, 0.3, 0]);
    }
    const m0 = st[0];
    quad(m0.bl, m0.tl, m0.tr, m0.br, AERO_DARK, [0, 0, 1]);   // the mouth, facing forward

    // VISOR STRIP: along the gasket's upper edge (visorAt grown 0.020), from
    // temple to temple. Field and shadow builds drop it — sub-pixel there.
    if (simplePaint) return out;
    const grow = 0.020, t0g = VISOR_T0 - grow, t1g = VISOR_T1 + grow, AZW = (VISOR_AZ + grow * 110) * 1.55;
    const vs = [];
    for (let az = -70; az <= 70.001; az += 14) {
      const tTop = t0g + (t1g - t0g) * Math.asin(Math.min(1, Math.abs(az) / AZW)) / Math.PI;
      const lo = surfAt(tTop - 0.004, az), hi = surfAt(tTop - 0.064, az);
      vs.push({ li: _add(lo.p, lo.n, -0.001), lo: _add(lo.p, lo.n, 0.0035), ho: _add(hi.p, hi.n, 0.0035), hi: _add(hi.p, hi.n, -0.001),
        pk: _add(_add(lo.p, lo.n, 0.0095), UP, -0.0015), n: mid(lo.n, hi.n) });
    }
    for (let i = 0; i < vs.length - 1; i++) {
      const a = vs[i], b = vs[i + 1];
      quad(a.lo, b.lo, b.ho, a.ho, C.carbon, a.n, CF);
      quad(a.ho, b.ho, b.hi, a.hi, C.carbon, [0, 1, 0], CF);
      quad(a.li, b.li, b.lo, a.lo, C.carbon, [0, -1, 0], CF);
      // VISOR PEAK: a carbon lip kicked forward off the strip's lower edge, over the lens; both faces.
      quad(a.lo, b.lo, b.pk, a.pk, C.carbon, _add(a.n, UP, 1), CF); quad(a.lo, b.lo, b.pk, a.pk, AERO_DARK, flip(_add(a.n, UP, 1)), CF);
    }
    for (const v of [vs[0], vs[vs.length - 1]]) quad(v.li, v.lo, v.ho, v.hi, C.carbon, [v.lo[0], 0, 0], CF);
    buildChin(paint, surfAt, quad, CF);
    buildHans(quad, MET);
    buildTearOffs(design, quad, S);
    return out;
  }

  /* THE FACE BELOW THE VISOR. A modern lid's chin bar stands proud of the shell under the eye port and
     carries the vents that feed the visor and the driver: a raised band in the design's own paint from
     t 0.705 (just under the gasket, which ends at 0.68) to 0.80, across the front +-56 degrees, with three
     louvred dark intakes on its face. Rooted on surfAt, so it moves with SHAPE/SCALE. */
  const CHIN_T0 = 0.705, CHIN_T1 = 0.80, CHIN_AZ = 56, CHIN_STEP = 14, CHIN_LIFT = 0.0045;
  const CHIN_VENTS = [[-24, 6], [0, 8], [24, 6]], VENT_SLATS = [[0.725, 0.745], [0.758, 0.778]];
  function buildChin(paint, sAt, quad, CF) {
    const st = [];
    for (let az = -CHIN_AZ; az <= CHIN_AZ + 1e-6; az += CHIN_STEP) {
      const top = sAt(CHIN_T0, az), bot = sAt(CHIN_T1, az);
      st.push({ az, tO: _add(top.p, top.n, CHIN_LIFT), tI: _add(top.p, top.n, -0.001),
        bO: _add(bot.p, bot.n, CHIN_LIFT), bI: _add(bot.p, bot.n, -0.001), n: top.n });
    }
    for (let i = 0; i < st.length - 1; i++) {
      const a = st[i], b = st[i + 1], col = paint((CHIN_T0 + CHIN_T1) / 2, ((a.az + b.az) / 2 + 360) % 360);
      quad(a.tO, b.tO, b.bO, a.bO, col, a.n);                              // the face
      quad(a.tI, b.tI, b.tO, a.tO, col, [a.n[0], 1, a.n[2]]);              // its upper flank, under the gasket
      quad(a.bO, b.bO, b.bI, a.bI, col, [a.n[0], -1, a.n[2]]);             // its lower flank
    }
    for (const e of [st[0], st[st.length - 1]]) {
      quad(e.tI, e.tO, e.bO, e.bI, paint(0.75, (e.az + 360) % 360), [Math.sign(e.az), 0, 0]);
    }
    // the intakes: two dark slats per vent, a hair proud of the face so they never fight it for depth
    for (const [vaz, w] of CHIN_VENTS) {
      for (const [t0, t1] of VENT_SLATS) {
        const p = (t, az) => { const s = sAt(t, az); return _add(s.p, s.n, CHIN_LIFT + 0.001); };
        quad(p(t0, vaz - w), p(t0, vaz + w), p(t1, vaz + w), p(t1, vaz - w), AERO_DARK, sAt((t0 + t1) / 2, vaz).n, CF);
      }
    }
  }

  /* HANS TETHER ANCHORS. The two posts the HANS device's tethers clip to, low on each side behind the ear
     (t 0.80, az 110 / 250): a squat frustum 14 mm across, 6.5 mm proud, in dark anodised metal. */
  const HANS_T = 0.80, HANS_AZ = 110, HANS_DT = 0.025, HANS_DA = 4.5, HANS_H = 0.0065;
  const HANS_C = [0.22, 0.23, 0.25];
  function buildHans(quad, MET) {
    for (const az of [HANS_AZ, 360 - HANS_AZ]) {
      const c = surfAt(HANS_T, az);
      const base = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => { const s = surfAt(HANS_T + u * HANS_DT, az + v * HANS_DA); return _add(s.p, s.n, -0.001); });
      const top = base.map((q) => _add(_add(c.p, [(q[0] - c.p[0]) * 0.7, (q[1] - c.p[1]) * 0.7, (q[2] - c.p[2]) * 0.7], 1), c.n, HANS_H));
      for (let k = 0; k < 4; k++) {
        const j = (k + 1) % 4, out = [0, 1, 2].map((x) => (base[k][x] + base[j][x]) / 2 - c.p[x]);
        quad(base[k], base[j], top[j], top[k], HANS_C, out, MET);
      }
      quad(top[0], top[1], top[2], top[3], HANS_C, c.n, MET);
    }
  }

  /* TEAR-OFFS. A race visor carries a stack of clear films the driver pulls off one by one; what shows is
     their EDGES, stepped at each side of the lens, and the pull tab on the driver's left. Three laminae
     per side (1.2 mm apart, each 2.5 degrees further in) over the lens's straight run (t 0.46-0.61, where
     the aperture is its full +-76 degrees), in a lighter tint of the visor, on the glass surface; the tab
     is a pale paint quad standing off the gasket at the left temple. */
  const TEAR_T = [0.46, 0.51, 0.56, 0.61], TEAR_LAYERS = 3;
  function buildTearOffs(design, quad, S) {
    const v = design.visor || C.black, film = v.map((x) => Math.min(1, x * 0.6 + 0.26));
    for (const sd of [1, -1]) {
      for (let k = 0; k < TEAR_LAYERS; k++) {
        const a0 = sd * (VISOR_AZ - 3 - 2.5 * k), a1 = sd * (VISOR_AZ - 0.5 - 2.5 * k), lift = 0.0012 * (k + 1);
        const p = (t, az) => { const s = surfAt(t, az); return _add(s.p, s.n, lift); };
        for (let i = 0; i < TEAR_T.length - 1; i++) {
          const ta = TEAR_T[i], tb = TEAR_T[i + 1];
          quad(p(ta, a0), p(ta, a1), p(tb, a1), p(tb, a0), film, surfAt((ta + tb) / 2, (a0 + a1) / 2).n, S.glass);
        }
      }
    }
    const tp = (t, az) => { const s = surfAt(t, az); return _add(s.p, s.n, 0.0042); };
    const tA0 = -(VISOR_AZ - 2), tA1 = -(VISOR_AZ + 9);
    quad(tp(0.50, tA0), tp(0.50, tA1), tp(0.55, tA1), tp(0.55, tA0), [0.90, 0.90, 0.92], surfAt(0.525, tA1).n);
  }

  /* A LID IS A PURE FUNCTION OF ITS ARGUMENTS (B·H13, 2026-10-21): where it sits, its design (plain data)
     and the build options, and paintLid only APPENDS to out. It was 82 % of a garage Car3D.build in a
     node profile (pointAt + tab, the shell sampled per corner), and the same lid is built again for the
     body-only, cockpit and garage meshes of one seat and for every colour edit that leaves the lid's
     inputs alone. A repeat replays the appended run, re-based on the caller's vertex count: the same
     numbers in the same order (tests/unit/helmet-memo.test.mjs compares against a memo-free VM). */
  const MEMO_MAX = 24, MEMO_BYTES = 8 * 1024 * 1024, _memo = new Map();
  let _memoBytes = 0;
  const ARRS = ["pos", "nrm", "col", "mat"];
  const _cornersFull = new Map(), _cornersField = new Map(), _cornersHi = new Map();   // t -> (az -> corner), see paintLid
  function build(out, cx, cy, cz, design, S) {
    let key = null;
    try { key = JSON.stringify([cx, cy, cz, design, S || null]); } catch (_) { key = null; }
    const hit = key !== null ? _memo.get(key) : undefined;
    if (hit) {
      _memo.delete(key); _memo.set(key, hit);   // least recently used goes first
      const v0 = out.pos.length / 3;
      for (const a of ARRS) { const src = hit[a], dst = out[a]; for (let i = 0; i < src.length; i++) dst.push(src[i]); }
      const idx = hit.idx, dst = out.idx;
      for (let i = 0; i < idx.length; i++) dst.push(idx[i] + v0);
      return out;
    }
    const v0 = out.pos.length / 3, at = { idx: out.idx.length };
    for (const a of ARRS) at[a] = out[a].length;
    paintLid(out, cx, cy, cz, design, S);
    if (key === null) return out;
    const rec = {}; let bytes = 0;
    for (const a of ARRS) { rec[a] = Float64Array.from(out[a].slice(at[a])); bytes += rec[a].byteLength; }
    rec.idx = Int32Array.from(out.idx.slice(at.idx), (i) => i - v0); bytes += rec.idx.byteLength;
    rec.bytes = bytes;
    _memo.set(key, rec); _memoBytes += bytes;
    while (_memo.size > 1 && (_memo.size > MEMO_MAX || _memoBytes > MEMO_BYTES)) {
      const k = _memo.keys().next().value;
      _memoBytes -= _memo.get(k).bytes; _memo.delete(k);
    }
    return out;
  }

  function paintLid(out, cx, cy, cz, design, S) {
    // Field cars and depth casters retain the traced shell, smooth normals and
    // visor, but do not evaluate 22 detailed artwork functions per triangle.
    // At tens of pixels the design zones are sub-pixel; player/garage/cockpit
    // builds keep the full painter and boundary subdivision.
    const simplePaint = !!(S && S.simplePaint);
    const skin = simplePaint ? null : shell(design), rubberId = surf(S, "rubber");
    // S.hi (meshHi, detail >= 1, full paint only): RINGS x2 and SLICES x2. ringT(2i) at 2*RINGS IS ringT(i) at
    // RINGS, so every band snapped to a detail-0 ring line (snapT) still lands on a ring line of the finer grid.
    const hi = !simplePaint && !!(S && S.hi);
    const rings = simplePaint ? FIELD_RINGS : RINGS * (hi ? 2 : 1);
    const slices = simplePaint ? FIELD_SLICES : SLICES * (hi ? 2 : 1);
    const meshRingT = (i) => Math.pow(i / rings, 1.25);
    const clamp1 = (c) => [Math.min(c[0], 1), Math.min(c[1], 1), Math.min(c[2], 1)];
    // (t, azimuth in degrees) -> position, smooth normal, and the pair itself.
    // du/da stay tied to the BASE grid so a split quad's normals match its
    // neighbours' exactly and no subdivision seam can show in the light.
    const du = 0.5 / rings, da = Math.PI / slices;
    // The shell is one shape for every design: a corner depends on (t, az) and the grid (du, da) only, and the
    // lattice is small (base grid plus MAX_SPLIT midpoints), so 22 lids share one table per detail level instead
    // of solving the superellipse five times per corner each (pointAt: 52 ms of a grid warm, 2026-11-18).
    // Entries are read-only: emit() copies p and n out.
    const table = simplePaint ? _cornersField : hi ? _cornersHi : _cornersFull;
    const corner = (t, az) => {
      let row = table.get(t);
      if (!row) { if (table.size > 512) table.clear(); row = new Map(); table.set(t, row); }
      let v = row.get(az);
      if (!v) { if (row.size > 512) row.clear(); v = cornerAt(t, az); row.set(az, v); }
      return v;
    };
    const cornerAt = (t, az) => {
      const a = (az * Math.PI) / 180;
      const p = pointAt(t, a);
      const pu = pointAt(Math.min(1, t + du), a), pd = pointAt(Math.max(0, t - du), a);
      const pr = pointAt(t, a + da), pl = pointAt(t, a - da);
      const tu = [pu[0] - pd[0], pu[1] - pd[1], pu[2] - pd[2]];
      const ta = [pr[0] - pl[0], pr[1] - pl[1], pr[2] - pl[2]];
      let n = [ta[1] * tu[2] - ta[2] * tu[1], ta[2] * tu[0] - ta[0] * tu[2], ta[0] * tu[1] - ta[1] * tu[0]];
      const m = Math.hypot(n[0], n[1], n[2]) || 1;
      n = [n[0] / m, n[1] / m, n[2] / m];
      if (t <= 0) n = [0, 1, 0];                         // the pole, where both tangents vanish
      return { p, n, t, az };
    };
    const sample = simplePaint
      ? (t, az) => {
          const glass = isVisor(Math.min(1, t), ((az % 360) + 360) % 360);
          return { c: glass ? design.visor : design.base, glass };
        }
      : (t, az) => skin(Math.min(1, t), ((az % 360) + 360) % 360);
    // what the paint IS at a point, as a value two samples can be compared on
    const key = (t, az) => { const v = sample(t, az);
      return (v.glass ? "g" : "") + v.c.map((x) => Math.round(x * 255)).join(","); };
    // one sample per TRIANGLE, at its centroid: flat paint, mesh-crisp edges
    const paintTri = (v0, v1, v2) => {
      const v = sample((v0.t + v1.t + v2.t) / 3, (v0.az + v1.az + v2.az) / 3);
      return { c: clamp1(v.c), mat: v.glass ? S.glass : v.rubber ? rubberId : S.paint };
    };
    const emit = (a, b, c) => {
      const paint = paintTri(a, b, c);
      const i = out.pos.length / 3;
      for (const v of [a, b, c]) {
        out.pos.push(cx + v.p[0], cy + v.p[1], cz + v.p[2]);
        out.nrm.push(v.n[0], v.n[1], v.n[2]);
        out.col.push(paint.c[0], paint.c[1], paint.c[2]);
        out.mat.push(paint.mat);
      }
      out.idx.push(i, i + 1, i + 2);
    };
    // a quad in (t, az), split while its corners disagree about the paint
    // Shadow casters pass maxSplit: 0 — paint-edge splits are invisible in a
    // depth map, and they were the bulk of the helmet's triangle budget.
    const splitCap = (S && typeof S.maxSplit === "number") ? S.maxSplit : MAX_SPLIT;
    const patch = (t0, t1, a0, a1, depth) => {
      const tm = (t0 + t1) / 2, am = (a0 + a1) / 2;
      if (depth < splitCap) {
        const k = key(t0, a0);
        if (key(t0, a1) !== k || key(t1, a1) !== k || key(t1, a0) !== k || key(tm, am) !== k) {
          patch(t0, tm, a0, am, depth + 1); patch(t0, tm, am, a1, depth + 1);
          patch(tm, t1, am, a1, depth + 1); patch(tm, t1, a0, am, depth + 1);
          return;
        }
      }
      const a = corner(t0, a0), b = corner(t0, a1), c = corner(t1, a1), d = corner(t1, a0);
      emit(a, b, c); emit(a, c, d);
    };
    for (let r = 0; r < rings; r++)
      for (let sl = 0; sl < slices; sl++)
        patch(meshRingT(r), meshRingT(r + 1), (sl / slices) * 360, ((sl + 1) / slices) * 360, 0);
    // S.aero === false builds the bare traced shell (the shape tests measure it).
    if (!(S && S.aero === false)) buildAero(out, cx, cy, cz, design, S, simplePaint);
    return out;
  }

  // keyNum / buildAero / surfAt stay internal: designFor and build call them; nothing
  // outside this file reads Helmets.keyNum, Helmets.buildAero, or Helmets.surfAt.
  return { DESIGNS, COLORS: C, designFor, styled, STYLES, painter, shell, isVisor, generated, ZONES, SHAPE, pointAt, build,
           RINGS, SLICES, FIELD_RINGS, FIELD_SLICES, ringT, MAX_SPLIT };   // the tessellation, so previews/tests can name both detail levels
})();
Object.freeze(Helmets);
