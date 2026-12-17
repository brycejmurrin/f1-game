// Class proportions for the native Car3D lofts. The fitted setup and its IDs
// remain authoritative. Only visual recipes are copied, never performance data.
export function classParts(id, parts = {}, profile = {}) {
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
    fwCurve: aero.fwCurve ?? (junior ? .026 : .091),
    // Rise per blade, in metres. Keep the tips seated in the endplates.
    fwGap: aero.fwGap ?? (junior ? .012 : .016),
    epShape: aero.epShape ?? (junior ? 1 : 3),
    wsFlat: aero.wsFlat ?? false,
    epTip: aero.epTip ?? (junior ? 3 : 2),
    rearSweep: bias(aero.rearSweep, .03, .10, .018),
    rearTaper: bias(aero.rearTaper, .98, .91, 1),
    // The native foil subtracts bowl at mid-span. A negative value
    // crowns both F2 planes over their central support, level at the tips.
    rwBowl: aero.rwBowl ?? (junior ? 0 : -.155),
    rwCurve: aero.rwCurve ?? 0,
    // F2 already has a broad opening below its single flap. The F3 stack
    // carries an intermediate blade and needs more room above the main plane.
    rwGap: aero.rwGap ?? (junior ? .033 : .012),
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
    shoulderHeight: bias(engine.shoulderHeight, 1, 1.105, .955),
    undercut: bias(engine.undercut, 1, 1.36, 1.045),
    coke: bias(engine.coke, 1, 1.26, .835),
    tailWidth: bias(engine.tailWidth, 1, .89, 1.04),
    coverHeight: bias(engine.coverHeight, 1, 1.13, .87),
    scoopLip: engine.scoopLip ?? (junior ? 1 : 2),
    outlet: engine.outlet ?? (junior ? 1 : 2)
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
  // These are independent visual kits. Keep lvl, the shared wing level,
  // untouched so a new nose never changes the rear endplate or flap count.
  const wing = visual.aero;
  if (profile.front === 'sprint') {
    // Thin, nearly straight blades, short endplates and exposed slot gaps.
    Object.assign(wing, {
      frontSweep: junior ? -.025 : .054, frontTaper: junior ? 1.025 : .94,
      frontRise: junior ? .004 : .025, fwCurve: junior ? 0 : .023,
      fwGap: .023, fwStep: 0, wsFlat: true, fwBridge: 0,
      epShape: junior ? 4 : 1, epTip: 0, arch: 0, casc: 0, gill: 0
    });
  } else if (profile.front === 'endurance') {
    // Curved outer sections and a bank of vanes inside the taller plates.
    Object.assign(wing, {
      frontSweep: junior ? .074 : .15, frontTaper: junior ? .94 : .84,
      frontRise: junior ? .073 : .106, fwCurve: junior ? .065 : .112,
      fwGap: .011, fwStep: 0, wsFlat: false, fwBridge: 0,
      epShape: junior ? 3 : 2, epTip: 3, arch: 1, casc: junior ? 2 : 3, gill: 3
    });
  }

  if (profile.rear === 'sprint') {
    // Short plates, open slot, no auxiliary tier. Keep F2's centre arch.
    Object.assign(wing, {
      epChord: .66, rearSweep: junior ? -.018 : .052, rearTaper: junior ? .97 : .84,
      rwBowl: junior ? 0 : -.111, rwPlanes: 1, rwGap: .038,
      rwRise: 0, rwCurve: 0, rwSpoon: 0, swan: 0, tvane: 0
    });
  } else if (profile.rear === 'endurance') {
    // Full-chord louvred endplates (epChord 0), broad tips and a T-wing.
    Object.assign(wing, {
      epChord: 0, rearSweep: junior ? .082 : .137, rearTaper: junior ? 1.04 : .99,
      rwBowl: junior ? 0 : -.163, rwPlanes: junior ? 2 : 1, rwGap: .009,
      rwRise: 0, rwCurve: junior ? .036 : .012, rwSpoon: 0, swan: junior ? 1 : 0, tvane: 1
    });
  }

  const shell = visual.engine;
  if (profile.body === 'sprint') {
    // Low shoulders, pinched waist and flush cooling outlets.
    Object.assign(shell, {
      podWidth: junior ? .86 : .975, shoulderHeight: junior ? .875 : .952,
      undercut: junior ? 1.19 : 1.37, coke: junior ? 1.1 : 1.32,
      tailWidth: junior ? .905 : .815, coverHeight: junior ? .82 : .985,
      outlet: 0, chimney: 0, scoopLip: 0
    });
    wing.duct = 0;
  } else if (profile.body === 'endurance') {
    // Roomier radiator shoulders, a wider tail and raised cooling ducts.
    Object.assign(shell, {
      podWidth: junior ? 1.038 : 1.105, shoulderHeight: junior ? 1.08 : 1.17,
      undercut: junior ? .92 : 1.15, coke: junior ? .8 : .98,
      tailWidth: junior ? 1.11 : 1.025, coverHeight: junior ? .975 : 1.16,
      outlet: 2, chimney: junior ? 1 : 2, scoopLip: 2
    });
    wing.duct = junior ? 1 : 2;
  }
  return {...parts, _visual:visual};
}
