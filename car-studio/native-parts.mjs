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
    // Levels 1 to just below 3 give the main plane and two flaps.
    // Keep the fitted load response within this three-element family.
    lvl: Math.max(1,Math.min(2.95,junior ? 1 + .36 * load : 2 + .23 * load)),
    frontSweep: bias(aero.frontSweep, .04, .132, .008),
    frontTaper: bias(aero.frontTaper, .98, .90, 1),
    frontRise: bias(aero.frontRise, .04, .055, .035),
    fwCurve: aero.fwCurve ?? (junior ? .04 : .077),
    epShape: aero.epShape ?? (junior ? 1 : 3),
    wsFlat: aero.wsFlat ?? false,
    epTip: aero.epTip ?? (junior ? 3 : 2),
    rearSweep: bias(aero.rearSweep, .03, .10, .018),
    rearTaper: bias(aero.rearTaper, .98, .91, 1),
    // The native foil subtracts bowl at mid-span. A negative value
    // crowns both F2 planes over their central support, level at the tips.
    rwBowl: aero.rwBowl ?? (junior ? 0 : -.155),
    rwCurve: aero.rwCurve ?? 0,
    rwPlanes: aero.rwPlanes ?? (junior ? 2 : 1),
    epChord: aero.epChord ?? (junior ? .65 : 1),
    floorEdge: bias(aero.floorEdge, 1, 1.04, .92),
    diffuserRise: bias(aero.diffuserRise, 1, 1.09, .91),
    fin: bias(aero.fin, 1, 1.08, .77)
  };

  // Pull the F2 waist in behind the radiator and cut back the lower inlet.
  // F3 keeps fuller lower flanks and a less pronounced coke-bottle tail.
  visual.engine = {
    ...engine,
    podWidth: bias(engine.podWidth, 1, 1.092, .93),
    shoulderHeight: bias(engine.shoulderHeight, 1, 1.085, 1.0),
    undercut: bias(engine.undercut, 1, 1.33, 1.1),
    coke: bias(engine.coke, 1, 1.21, .86),
    tailWidth: bias(engine.tailWidth, 1, .89, 1.04),
    coverHeight: bias(engine.coverHeight, 1, 1.13, .87)
  };
  visual.floor = {
    ...floor,
    ...(junior && {
      fences: Math.min(2, floor.fences ?? 2),
      edgeLip: Math.min(1, floor.edgeLip ?? 0),
      scroll: 0, gurney: 0
    }),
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
