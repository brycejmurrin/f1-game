// Class proportions for the native Car3D lofts. The fitted setup and its IDs
// remain authoritative. Only visual recipes are copied, never performance data.
export function classParts(id, parts = {}) {
  if (id !== 'F2' && id !== 'F3') return parts;
  const junior = id === 'F3';
  const visual = {...parts._visual};
  const {aero = {}, engine = {}, gearbox = {}, floor = {}} = visual;

  // Keep the fitted part's deviation from a neutral recipe. A single set of
  // wing parameters must feed both the fixed surfaces and flap solver.
  const bias = (value, neutral, f2, f3) =>
    (junior ? f3 : f2) + ((value ?? neutral) - neutral) * .55;
  const load = aero.lvl ?? (parts.aero ?? 1) * 2;
  visual.aero = {
    ...aero,
    // Native frontCascade adds flaps at levels 1, 3 and 4. Keep a simpler
    // F3 stack while preserving the range from low to high downforce.
    lvl: junior ? .6 + .55 * load : 2 + .5 * load,
    frontSweep: bias(aero.frontSweep, .04, .094, .024),
    frontTaper: bias(aero.frontTaper, .98, .90, 1),
    frontRise: bias(aero.frontRise, .04, .053, .015),
    fwCurve: aero.fwCurve ?? (junior ? .012 : .052),
    epShape: aero.epShape ?? (junior ? 4 : 3),
    epTip: aero.epTip ?? (junior ? 3 : 2),
    rearSweep: bias(aero.rearSweep, .03, .10, .018),
    rearTaper: bias(aero.rearTaper, .98, .91, 1),
    // A low centre and rising tips give F2 its bowed rear wing. F3
    // carries a flatter shoulder with a shorter endplate.
    rwBowl: aero.rwBowl ?? (junior ? .012 : .081),
    rwCurve: aero.rwCurve ?? (junior ? .008 : .064),
    epChord: aero.epChord ?? (junior ? .76 : .94),
    floorEdge: bias(aero.floorEdge, 1, 1.04, .92),
    diffuserRise: bias(aero.diffuserRise, 1, 1.09, .91),
    fin: bias(aero.fin, 1, 1.08, .77)
  };

  // Pull the F2 waist in behind the radiator and cut back the lower inlet.
  // F3 keeps fuller lower flanks and a less pronounced coke-bottle tail.
  visual.engine = {
    ...engine,
    podWidth: bias(engine.podWidth, 1, 1.064, .965),
    shoulderHeight: bias(engine.shoulderHeight, 1, 1.045, .94),
    undercut: bias(engine.undercut, 1, 1.23, .87),
    coke: bias(engine.coke, 1, 1.21, .86),
    tailWidth: bias(engine.tailWidth, 1, .89, 1.04),
    coverHeight: bias(engine.coverHeight, 1, 1.065, .92)
  };
  visual.floor = {
    ...floor,
    diffShape: floor.diffShape ?? (junior ? 4 : 3),
    fenceH: bias(floor.fenceH, 1, 1.08, .82)
  };
  visual.gearbox = {
    ...gearbox,
    caseWidth: bias(gearbox.caseWidth, 1, .89, 1.035),
    finSY: bias(gearbox.finSY, .14, .155, .103),
    finSZ: bias(gearbox.finSZ, .28, .315, .23),
    strakeH: bias(gearbox.strakeH, .13, .141, .104)
  };
  return {...parts, _visual:visual};
}
