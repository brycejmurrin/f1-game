# Car-viewer presets, options, page API

Load this when picking a `--preset`, a custom orbit, or the live `CARVIEW` API.

## Preset views

Orbit az: 0 = behind, 180 = head-on.
`hero` (rear-3/4, default) · `front` · `rear` · `side` · `frontquarter` ·
`rearquarter` · `nose` (top-down on the number) · `tail` (rear wing + shark
fin) · `top`. Groups: `--views=turntable` (5 around) or `--views=all`.
Ad-hoc: `--az=<deg> --el=<deg> --dist=<m>` (overrides `--views`).

## Named shot sets (`--preset=<name>`)

3 purpose-built shots per preset (overrides `--views`). `--preset=list` prints
names. Repeatable customs: `--shot=label,az,el,dist` (keeps ONE Chromium).

- `spine` — crown / crown-rear / flank-high / tail-high for cover/fin/stripe
  checks (also `node tools/shot/garage-angles.mjs --views=spine` for in-garage).
- `wing` (alias `aero`) — behind / front / front-3-quarter. Clears the
  rear-wing endplate at every downforce level.
- `engine` `brakes` `tyres` `ers` `gearbox` — close, part-focused (main +
  ±30°), aimed via a `look` offset at the part (front axle z≈+1.7 / rear
  z≈-1.6 in `js/car/car3d.js` `addWheel`). `ers`/`fuel` default to dusk.
- `suspension` `fuel` — kept **wider** on purpose: wishbones are thin/dark
  inboard of the wheel; fuel tells (airbox collar vs exhaust ember) are too
  far apart for one tight crop.
- `livery` — side / front-3-quarter / rear-3-quarter for sponsor placement.
- `cockpit` — over / ahead / flank, aimed at the tub opening.

```sh
node tools/car/render-car.mjs --team=redbull --preset=spine
node tools/car/render-car.mjs --team=redbull --shot=crown,0,72,4.2 --shot=flank,90,40,4.4
node tools/car/render-car.mjs --team=mclaren --preset=brakes --brakes=ceramic
node tools/car/render-car.mjs --team=mclaren --preset=wing --aero=extreme
node tools/car/render-car.mjs --team=mclaren --preset=livery --lightset=day,dusk,night
node tools/shot/garage-angles.mjs --team=redbull --views=spine --out=scratch/renders/garage-spine
```

`--lightset=day,dusk,night` renders every shot at each tod as a grid (rows =
shot, columns = tod). Capture is soft `#view` / `#game-soft` → CDP (never
`page.screenshot` under SwiftShader).

## Options

- Car: `--team=` `--livery=` `--num=` and one `--<category>=` per part category
  (`PART_CATS` in `render-car.mjs`; ids in `js/car/parts.js`).
- Lighting: `--tod=day|dusk|dawn|night|void` ·
  `--rig=studio|3point|rim|topdown|none` · `--intensity=<n>` · `--exp=<n>` ·
  `--bg=RRGGBB`.
- Reflection: `--refl=<0..1>` is a **studio dial** on all shine (roughness,
  metalness, specular, clearcoat, sparkle, `carEnvCube`). Default: `refl` in `tools/carview.html`.
  **Not** in-game chrome: that is `finish:"chrome"` on a livery
  (`--livery=mer_chrome`). Universal id `chrome` is a **gloss** palette named
  "Chrome".
- Look: `--look=<m>` along Z (+nose / −rear), `--lookx=<m>` along X. Preset
  shot-sets already set this.
- Reflection tests: `--rig=rim` or `--rig=3point`;
  `--plight=x,y,z,r,g,b,intensity,radius` (repeatable); `--sweep=1`.
- `--w= --h=` viewport, `--url=` (the `:3456` serve by default).

All-teams side batch — `--team=all` (or a list) walks every roster team in ONE Chromium:

```sh
node tools/car/render-car.mjs --team=all --views=side --out=scratch/renders/cars-grid/
```

## Interactive page

`tools/carview.html?team=ferrari&livery=fer_matte&az=40&el=16&dist=6&rig=3point`.
Controls: drag orbit · wheel zoom · **1-5** tod · **+/−** exposure · **,/.**
intensity · **l** sweep · **space** turntable · **r** reset · `?hud=0` hides
the panel.

```js
CARVIEW.ready
CARVIEW.angle(az, el, dist)
CARVIEW.set({team, livery, num, parts:{gearbox:'f1_spec'}, tod, rig, intensity, exp, refl, look, lookX, bg, sweep})
CARVIEW.addLight([x,y,z], [r,g,b], intensity, radius)
CARVIEW.clearLights()
```

`refl`/`look`/`lookX` take effect live (no rebuild).

## Gotchas

- Decals need reflected handedness. The in-race model matrix is a reflection
  (det −1); the viewer draws through `REFLECT_X`. `carDecalData()`
  is one shared function (`js/car/car-mesh.js`, reached through `CarMesh.getCarDecalMesh`); what mirrors is the
  reflection: `REFLECT_X` in `tools/carview.html` and `MAT_REFLECT_X` in `js/game.js` — change one, update the other.
- Part geometry only shows when you force the option (`--gearbox=f1_spec`);
  the default build is the baseline look.
- A blank/near-black frame usually means the server is down or
  `CARVIEW.ready` never fired — the batch tool exits non-zero.
