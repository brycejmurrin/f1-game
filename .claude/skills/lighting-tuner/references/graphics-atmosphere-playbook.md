# Atmosphere, grading, shadows (adapted)

<!-- Source: https://github.com/scottstts/Threejs-Awesome-Graphics-Agent-Skills
     Commit: 897aaa0a49f9346f342993e1eb74a30479f82614
     License: MIT -->

Translate Three.js terms to Apex knobs (`js/lighting/`, `lightTune`, `applyRaceSettings`, TLX post).

| Upstream theme | Apex lever |
|---|---|
| Aerial perspective / fog | `fogDensityMul`, `mistDensity`, `fogTint` (`TUNE_DEFS`); presets in `presets.js` |
| Exposure / tone map | `exposureMul` (applied at present time; `lightState().exposure` is the base only); night washout → `references/symptoms.md` |
| Shadow bias / cascades | GLX `js/render/glx/shadow.js`; TLX `js/render/three/tlx-shadow.js`; not scenery masts |
| Color grading / bloom | Post stack; shader defects → **renderer-debug** |
| Wet surfaces / rain | `weatherArc`, surface shaders; precipitation visuals → scenery + lighting |

Bake workflow: SKILL.md §Scripts. Validate with `__apex.lightState()` and one dusk/night screenshot (**playwright-probe**).
