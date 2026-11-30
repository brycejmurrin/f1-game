Orchestrator task `research-permanent-circuits-2026-11-30`. Bryce, 2026-11-30 ~11:30Z: "Do more for other tracks and fix". This is the permanent-circuit companion to the city-circuit study.

**Gallery (living artifact, one URL):** https://claude.ai/artifact/LANhZFJSZFmA9cZzLgoinH. Each circuit has licensed reference photos beside our frames, a verdict and a findings table.

**Method.** Roster: `js/track/circuit-meta.js` has 47 permanent circuits (street: monaco, singapore, vegas, jeddah, baku). This pass covers the 15 most-raced. References are Wikimedia Commons files, each linked below with author and licence (the Commons API was rate-limited from this container, so file pages were read directly). Our frames: `apex_shot_survey`, comparison profile, eye + trackside cams, day, dry, at `156a8b92`, at the corner fracs in `docs/tracks/<id>.md`. Software rendering, so judge geometry and colour only. Several fracs landed on corner approaches rather than apexes, so "not visible" means not in these frames, not absent from the circuit.

## Cross-circuit findings (verified in code at 156a8b92)
1. **Floodlight masts on unlit circuits.** `furniture.lamp: "post"` on Silverstone, Interlagos, Catalunya and Shanghai makes the mast pass in `js/track/scenery/build-props.js` (~L2214) draw a 13 m mast every 22 m. None of the four has track lighting, and the masts dominate every frame there.
2. **One gravel band everywhere.** `js/track/core/surface.js` `gravelAt()` marks gravel from 2.2 m past the edge out to the last gravel rail, all the way round every non-street circuit. That is the tan strip in nearly every frame. Real circuits put gravel at named corners and use painted tarmac (red/white, red/yellow, green, blue, red/white/blue) or grass elsewhere.
3. **Generic corner barriers are plain boxes at the kerb.** The `findCorners(track, 0.014)` loop in `build-props.js` (~L1500) puts a dark 1 m box 2.2 m past the edge on each corner outside. It ignores `def.kit.tyre`, although `structures.js` `tyreWall` already models `stack`, `tecpro` and `airfence`. Only COTA (`tecpro`) and Shanghai (`stack`) among the 15 set `kit`.
4. **No catch fence reads in any frame.** Every reference shows mesh fence on cranked posts above the barrier; our frames show none at 14 of 15 circuits.
5. **No circuit sets `kerbStyle`.** Real circuits mix flat drivable kerbs at apex and exit with sausage kerbs behind exits. This feeds #7703.
6. **Sponsor boards are flat colour blocks.** `sponsorHoarding` paints solid colours; real boards are two-tone wordmark bands, on the fence foot or barrier top.

## Per-circuit findings
Barrier / Fence / Run-off / Kerbs / Sponsors / Stands-posts-pit: `ok`, `partial` or `MISSING` against the reference.

### Silverstone (`silverstone`)
Ours puts a 13 m floodlight mast every 22 m and a row of multicolour low blocks along the verge. Silverstone has no track lighting; its corners use red/white TecPro, grey catch fence on cranked posts, and green or logo-painted tarmac behind flat kerbs.

| Topic | Real | Apex 26 | Gap |
|---|---|---|---|
| Barriers | TecPro (red/white) at Copse, Stowe, Club; tyre walls with conveyor-belt fascia elsewhere; concrete wall on the straights | Low boxes in rotating red/blue/yellow/green/grey; no TecPro; tyreWall uses the default stack | MISSING |
| Catch fence | Continuous grey mesh on cranked posts at every spectator area | Not visible at Copse or Stowe in our frames | MISSING |
| Run-off | Large tarmac aprons, green paint strip behind the kerb, sponsor logos painted on run-off; gravel at Copse/Club exits | Grass right up to the road edge; runoffApron in the doc table but not seen at these fracs | MISSING |
| Kerbs | Flat red/white serrated kerbs, drivable; sausage kerbs only behind exits as limits | Default kerbs (no kerbStyle); thin teal edge dashes | partial |
| Sponsors | Pirelli/Aramco/Rolex boards at the fence foot, painted run-off logos, branded bridges | Multicolour blocks read as boards but carry no logos or paint | partial |
| Stands, posts, pit wall | Big blue-seat modular stands, white marshal posts, The Wing pit building | Stands present (blue box at Stowe); 13 m mast every 22 m dominates the view | MISSING |

References: [Copse_Corner,_Silverstone_-_geograph.org.uk_-_4586571.jpg](https://commons.wikimedia.org/wiki/File:Copse_Corner%2C_Silverstone_-_geograph.org.uk_-_4586571.jpg) (Ian S , CC BY-SA 2.0); [GP3_cars_at_Stowe_corner_Silverstone_-_geograph.org.uk_-_255](https://commons.wikimedia.org/wiki/File:GP3_cars_at_Stowe_corner_Silverstone_-_geograph.org.uk_-_2558987.jpg) (John Light , CC BY-SA 2.0)

### Spa-Francorchamps (`spa`)
Spa reads closest of the first two: hairpin kerbs and trees are right, no fake lamps. Missing: the concrete wall + fence up Raidillon, the red/yellow striped run-off, and catch fence along the pit straight.

| Topic | Real | Apex 26 | Gap |
|---|---|---|---|
| Barriers | Concrete walls with fence along Kemmel and Raidillon; tyre walls and TecPro at Les Combes, Pouhon, Bus Stop | No barrier seen at La Source or Raidillon; open grass to the trees | MISSING |
| Catch fence | Continuous fence on the wall top through Eau Rouge, on the pit straight | Not visible | MISSING |
| Run-off | Tarmac with red/white or red/yellow painted stripes; gravel re-added at Raidillon exit (2022) | Grass verge; no striped tarmac | MISSING |
| Kerbs | Flat red/white kerbs, sausage kerbs at Bus Stop exits | Red/white kerb at La Source hairpin reads well | ok |
| Sponsors | Boards on the wall top, painted run-off, Rolex clock, branded bridge at Raidillon | None visible | partial |
| Stands, posts, pit wall | Pit building with glazed upper floor, stands at La Source and Raidillon | Orange block at La Source, a lattice tower at Raidillon; Raidillon climb not legible from these cams | partial |

References: [LaSource.jpg](https://commons.wikimedia.org/wiki/File:LaSource.jpg) (Hejnjahns, CC BY-SA 4.0); [Organisation_Curbstone_Francorchamps_(188057715).jpeg](https://commons.wikimedia.org/wiki/File:Organisation_Curbstone_Francorchamps_%28188057715%29.jpeg) (see source page, CC0 1.0); [2022_Le_Mans_Cup_-_Le_Raidillon_at_Spa.jpg](https://commons.wikimedia.org/wiki/File:2022_Le_Mans_Cup_-_Le_Raidillon_at_Spa.jpg) (United Autosports, CC BY-SA 2.0)

### Monza (`monza`)
Our Monza is a tree-lined road: trees stand at the verge and a tan band replaces the run-off. The real track is framed by grey double armco with catch fence on top, wide tarmac and gravel at the chicanes, and long grandstands.

| Topic | Real | Apex 26 | Gap |
|---|---|---|---|
| Barriers | Double grey armco on most of the lap; tyre walls and TecPro at the chicanes and Parabolica; concrete along the pit straight | No barrier line visible; trees sit inside where armco would be | MISSING |
| Catch fence | Fence on top of the armco nearly everywhere spectators stand | Not visible | MISSING |
| Run-off | Tarmac with red/white stripes at Rettifilo, gravel at Ascari and the outer Parabolica (restored 2022 as a strip) | Uniform tan band, no stripes | partial |
| Kerbs | Flat red/white kerbs; sausage kerbs and yellow bollards behind the chicanes | Default kerbs only | partial |
| Sponsors | Pirelli/Aramco boards on the fence foot, painted run-off at the chicanes, branded bridges | None visible | partial |
| Stands, posts, pit wall | Tribuna Centrale, long stands at Rettifilo and Parabolica, pit wall with fence | Trees dominate; stands not in these frames | MISSING |

References: [Autodromo_Nazionale_di_Monza,_first_chicane_-_Flickr_-_crash](https://commons.wikimedia.org/wiki/File:Autodromo_Nazionale_di_Monza%2C_first_chicane_-_Flickr_-_crash71100.jpg) (crash71100, CC0 1.0); [Monza_pitlane.jpg](https://commons.wikimedia.org/wiki/File:Monza_pitlane.jpg) (Gian Luca Sgaggero, CC BY 2.0)

### Suzuka (`suzuka`)
Suzuka's real look is grey armco with green-post fence, tyre walls under white covers, wide brown gravel and red/white kerbs. Ours shows a dark box stand and open tan run-off with no barrier or fence.

| Topic | Real | Apex 26 | Gap |
|---|---|---|---|
| Barriers | Grey double armco; tyre walls under white belt covers at the hairpin, Spoon and Degner | No barrier at either frame | MISSING |
| Catch fence | Fence on green posts along most of the lap | Not visible | MISSING |
| Run-off | Brown gravel traps at the hairpin and chicane; tarmac at 130R | Tan run-off band, no gravel edge | partial |
| Kerbs | Flat red/white kerbs, drivable | Default kerbs; chevron road paint reads well | partial |
| Sponsors | Red MUSASHI and other boards on the fence, painted bridge (Dunlop) | None visible | partial |
| Stands, posts, pit wall | Open grandstands on steel frames, hairpin stand | Dark navy box with a black screen; reads as a wall, not a stand | MISSING |

References: [Suzukacircuit_130R.jpg](https://commons.wikimedia.org/wiki/File:Suzukacircuit_130R.jpg) (Wata0929, CC BY-SA 4.0); [Suzuka-Circuit_Musashi-Chicane.jpg](https://commons.wikimedia.org/wiki/File:Suzuka-Circuit_Musashi-Chicane.jpg) (Wata0929, CC BY-SA 4.0); [Suzuka.s_curve.JPG](https://commons.wikimedia.org/wiki/File:Suzuka.s_curve.JPG) (wata0929, CC BY-SA 3.0)

### Interlagos (`interlagos`)
Ours walls the Senna S off with tall plain slabs and lines the lap with floodlight masts and multicolour blocks. Real Interlagos is armco with black-covered tyre walls, very wide red/white kerbs, green-painted edges and red-branded stands.

| Topic | Real | Apex 26 | Gap |
|---|---|---|---|
| Barriers | Armco on posts and tyre walls with black covers; concrete along the pit straight | Low multicolour blocks; tall grey and brown plain slabs at the track edge | MISSING |
| Catch fence | Fence on the pit wall and on the armco at spectator corners | Not visible | MISSING |
| Run-off | Grey tarmac at the S, gravel at Descida do Lago and Juncao, green-painted edges on the straights | Tan dirt band, no paint | MISSING |
| Kerbs | Very wide flat red/white kerbs at the S, drivable | Red/white kerb visible at the apex, narrow | partial |
| Sponsors | Red branded stands and hoardings, boards on the fence | Colour blocks only | partial |
| Stands, posts, pit wall | Tiered stands with red fascias, tent-roof stands, pit tower | Tall plain slabs read as walls; 13 m masts every 22 m (no track lighting in reality) | MISSING |

References: [Curva_do_s.jpg](https://commons.wikimedia.org/wiki/File:Curva_do_s.jpg) (Jatobb, CC BY-SA 4.0); [Autódromo_de_Interlagos_em_Dezembro_de_2023.jpg](https://commons.wikimedia.org/wiki/File:Aut%C3%B3dromo_de_Interlagos_em_Dezembro_de_2023.jpg) (Boaventuravinicius, CC BY-SA 4.0)

### Zandvoort (`zandvoort`)
Zandvoort is our best match so far: dunes, banked red/white kerbs and the orange stand are right. Missing: armco with catch fence and a board row on top, the white marshal towers, and real gravel colour at Tarzan.

| Topic | Real | Apex 26 | Gap |
|---|---|---|---|
| Barriers | Armco everywhere with tyre walls at Tarzan, Hugenholtz and Arie Luyendyk | Some low dark boxes; no armco line in these frames | partial |
| Catch fence | Tall fence on angled posts along the spectator dunes | Not visible | MISSING |
| Run-off | Sand-coloured gravel at Tarzan and Scheivlak, small tarmac pads | Raised flat slab with green bollards at Tarzan, reads as a car park, not gravel | MISSING |
| Kerbs | Red/white flat kerbs, banked kerbs at Hugenholtz and the final corner, drivable | Red/white banked kerbs at Hugenholtz look right | ok |
| Sponsors | Continuous board row on the fence/armco at Tarzan, branded marshal posts | Orange board strip on a stand; no barrier boards | partial |
| Stands, posts, pit wall | Orange-seat stands on the dunes, white marshal towers with flags, levi9 main stand | Orange stand and ferris wheel present; marshal towers absent | partial |

References: [Circuit_Zandvoort_motorsport_race_track_in_the_Netherlands_(](https://commons.wikimedia.org/wiki/File:Circuit_Zandvoort_motorsport_race_track_in_the_Netherlands_%2846940292845%29.jpg) (dronepicr, CC BY 2.0); [Circuit_Zandvoort_-_Tarzanbocht.JPG](https://commons.wikimedia.org/wiki/File:Circuit_Zandvoort_-_Tarzanbocht.JPG) (Ymnes, CC BY-SA 4.0); [Tarzanbocht_(21016682775).jpg](https://commons.wikimedia.org/wiki/File:Tarzanbocht_%2821016682775%29.jpg) (Paul Perreijn from Heerlen, The Netherlands, CC BY 2.0)

### Red Bull Ring (`redbull`)
Ours is green mountains and grass to the edge. The real circuit is defined by red/white candy-striped tarmac run-off at nearly every corner, armco with fence and a board row on the pit straight, and the Bull sculpture.

| Topic | Real | Apex 26 | Gap |
|---|---|---|---|
| Barriers | Armco on most of the lap, TecPro and tyre walls at T1, T3, T4 | No barrier line in these frames | MISSING |
| Catch fence | Fence on the armco along the pit straight and every stand | Not visible | MISSING |
| Run-off | Wide red/white striped tarmac at T1, T3, T4, T9-T10; gravel strips added on some exits | Grass to the road edge; tan band | MISSING |
| Kerbs | Flat red/white kerbs plus sausage kerbs behind T1, T9, T10 exits (track limits) | Red/white kerb at T3 reads; no sausage | partial |
| Sponsors | Continuous board row on the pit-straight armco; painted logos on run-off | None visible | partial |
| Stands, posts, pit wall | Long tribunes on the hillside, the Bull sculpture, marshal towers | Stands in the doc table but not in these frames | partial |

References: [Start-Ziel_Red_Bull_Ring.jpg](https://commons.wikimedia.org/wiki/File:Start-Ziel_Red_Bull_Ring.jpg) (Fitschy99, CC BY-SA 4.0); [Luftaufnahme_(c)Red_Bull_Ring.jpg](https://commons.wikimedia.org/wiki/File:Luftaufnahme_%28c%29Red_Bull_Ring.jpg) (Vanessa Machelett, CC BY-SA 4.0); [2021_4_Hours_of_Red_Bull_Ring_-_The_Bull.jpg](https://commons.wikimedia.org/wiki/File:2021_4_Hours_of_Red_Bull_Ring_-_The_Bull.jpg) (United Autosports, CC BY-SA 2.0)

### Hungaroring (`hungaroring`)
Ours has the right dry, dusty palette and a covered stand at T1, but the trackside is bare: no fence, no board row, and a grass trapezoid sits in the run-off. The 2015 references show gravel outside the corners, a catch fence on cranked posts, a yellow/red sponsor logo painted on the tarmac inside T7, and a continuous DHL board row on the far armco.

| Topic | Real | Apex 26 | Gap |
|---|---|---|---|
| Barriers | Armco and TecPro at T1, T2, T4, T11; tyre walls elsewhere | A few low dark tyre boxes at frac 0.50 | partial |
| Catch fence | Fence on cranked posts along every spectator area | Not visible | MISSING |
| Run-off | Gravel outside T6 and T7 (2015 refs); a yellow/red sponsor logo painted on the tarmac inside T7, not stripes across the run-off | Tan band; a grass trapezoid sits in the T1 run-off | MISSING |
| Kerbs | Flat red/white kerbs with a grey/white striped flat extension at the T7 exit | Red/white kerb visible at frac 0.50 | partial |
| Sponsors | Continuous yellow/red DHL board row on the armco (T7 ref) | None visible | MISSING |
| Stands, posts, pit wall | Covered T1 stand, main stand opposite the pit building | T1 cantilever stand and pit building present | ok |

References: [Vettel_turn_6_-_FP1_-_Hungary_2015.jpg](https://commons.wikimedia.org/wiki/File:Vettel_turn_6_-_FP1_-_Hungary_2015.jpg) (Conradder, CC BY 4.0); [Nobuharu_Matsushita_-_Turn_7_-_Hungary_2015.jpg](https://commons.wikimedia.org/wiki/File:Nobuharu_Matsushita_-_Turn_7_-_Hungary_2015.jpg) (Conradder, CC BY 4.0)

### Barcelona-Catalunya (`catalunya`)
Ours lines the lap with 13 m floodlight masts and colour blocks, with a tan band behind a green strip. The real circuit is unlit; its corners are wide green-painted tarmac run-off with a red/white painted field at T10, gravel outside T4/T5, and armco/TecPro with catch fence.

| Topic | Real | Apex 26 | Gap |
|---|---|---|---|
| Barriers | Armco and TecPro at the corners, concrete with fence on the pit straight | Colour blocks; a concrete slab right at the T1 edge | MISSING |
| Catch fence | Fence on cranked posts along stands and corners | Not visible | MISSING |
| Run-off | Green-painted tarmac bands at T1-T5 and T10, red/white painted field at T10, gravel outside T4/T5 | Thin green strip then a tan band; no painted fields | partial |
| Kerbs | Flat red/white kerbs, raised and sausage kerbs at T10 and T14 exits | Default kerbs | partial |
| Sponsors | Boards on the fence foot, painted run-off wordmark | Solid colour blocks | partial |
| Stands, posts, pit wall | Main stand, T1 stands, pit terrace with louvres | Stands present at frac 0.40; 13 m masts every 22 m (no track lighting in reality) | MISSING |

References: [Curva_10_de_Circuit_de_Barcelona-Catalunya_Montmeló_(2023).j](https://commons.wikimedia.org/wiki/File:Curva_10_de_Circuit_de_Barcelona-Catalunya_Montmel%C3%B3_%282023%29.jpg) (Wilnel José Verdú Guerrero, CC BY-SA 4.0); [Curvas_1-6_de_Circuit_de_Barcelona-Catalunya_Montmeló_(2023)](https://commons.wikimedia.org/wiki/File:Curvas_1-6_de_Circuit_de_Barcelona-Catalunya_Montmel%C3%B3_%282023%29.jpg) (Wilnel José Verdú Guerrero, CC BY-SA 4.0)

### Bahrain (`bahrain`)
At T1 and T4 our Bahrain is bare road on sand: no barrier, fence, paint or stands in the frame. The real corners have wide tarmac run-off, green astroturf strips, TecPro and armco with catch fence, and sand only beyond the fence. Our frames are day; the race runs at night under floodlights.

| Topic | Real | Apex 26 | Gap |
|---|---|---|---|
| Barriers | TecPro and armco at every corner, concrete with fence on the pit straight | Nothing in these frames | MISSING |
| Catch fence | Fence on cranked posts all round | Not visible | MISSING |
| Run-off | Wide grey tarmac run-off, green astroturf strips behind the kerbs, sand beyond the fence | Sand runs to the road edge; dark brown band in the trackside frame | MISSING |
| Kerbs | Flat red/white kerbs, drivable | Default kerbs | partial |
| Sponsors | Boards on the fence and walls, painted run-off logos | None visible | MISSING |
| Stands, posts, pit wall | Sail-roof main stand, T1 stand, Sakhir tower, floodlight masts | Not in these frames | MISSING |

References: [Bahrain_Panorama_Trn2-3.jpg](https://commons.wikimedia.org/wiki/File:Bahrain_Panorama_Trn2-3.jpg) (Derek Morrison from Kuwait, Kuwait, CC BY 2.0); [Bahrain_International_Circuit_before_the_F1_race_-_2024.jpg](https://commons.wikimedia.org/wiki/File:Bahrain_International_Circuit_before_the_F1_race_-_2024.jpg) (FactFindersEnigma, CC0 1.0)

### Yas Marina (`abudhabi`)
At T1 and the North hairpin our Yas Marina is a road on open sand behind a low wall. The real venue is enclosed: floodlight masts, armco and TecPro under a continuous catch fence, white/blue painted run-off and the North grandstand wrapped round the hairpin.

| Topic | Real | Apex 26 | Gap |
|---|---|---|---|
| Barriers | Armco and TecPro all round, concrete with fence by the marina and hotel | A low concrete wall at the road edge; nothing else | partial |
| Catch fence | Continuous fence round the lap | Not visible | MISSING |
| Run-off | Grey tarmac with white/blue painted stripes; little gravel | Grass then sand to the horizon | MISSING |
| Kerbs | Flat red/white kerbs; sawtooth kerbs at T1 | Red/white kerb visible at T1 | ok |
| Sponsors | Boards on fence and walls, painted run-off, the hotel bridge | None visible | MISSING |
| Stands, posts, pit wall | North grandstand round the hairpin, floodlight masts everywhere | Not in these frames; no masts visible here although lamp is arm | MISSING |

References: [North_Grandstand_at_the_Yas_Marina_circuit_in_Abu_Dhabi.jpg](https://commons.wikimedia.org/wiki/File:North_Grandstand_at_the_Yas_Marina_circuit_in_Abu_Dhabi.jpg) (TravelPhotosNL, CC BY-SA 4.0); [Sunset_at_Yas_Marina_circuit_-_Abu_Dhabi_2014.jpg](https://commons.wikimedia.org/wiki/File:Sunset_at_Yas_Marina_circuit_-_Abu_Dhabi_2014.jpg) (Cesar I. Martins, CC BY 2.0)

### Circuit of the Americas (`cota`)
Ours has the observation tower and stands, but a tall plain slab blocks the T12 view and run-off is a tan band. The real corners are wide tarmac with red/white/blue painted stripes, SAFER-style walls and catch fence.

| Topic | Real | Apex 26 | Gap |
|---|---|---|---|
| Barriers | Concrete walls and armco with TecPro at T1, T12, T19 (kit.tyre tecpro already set) | Dark grey slab wall at T1 inside; no TecPro seen | partial |
| Catch fence | Fence on posts round the lap | Not visible | MISSING |
| Run-off | Wide tarmac with red/white/blue painted stripes at T1, T12, T15 | Tan dirt band | MISSING |
| Kerbs | Flat red/white kerbs; sausage kerbs behind T9 and T19 exits | Red/white kerbs at T1 | partial |
| Sponsors | Boards on walls, painted run-off | Colour boards on the stand | partial |
| Stands, posts, pit wall | Tower, Big Red T1 terrace, T12 stands | Tower and T1 stands present; tall plain slab at T12 | partial |

References: [Circuit_of_the_Americas_turn_15.jpg](https://commons.wikimedia.org/wiki/File:Circuit_of_the_Americas_turn_15.jpg) (Kushinumi, CC BY 4.0)

### Lusail (`qatar`)
Qatar is close in kind: floodlight masts, a colour board row and the pit building are there. Missing: the green astroturf strip behind the kerbs, sand bays beyond it, and catch fence.

| Topic | Real | Apex 26 | Gap |
|---|---|---|---|
| Barriers | Armco and TecPro at the corners, concrete with fence on the pit straight | Low colour boards and a few dark tyre boxes | partial |
| Catch fence | Continuous fence round the lap | Not visible | MISSING |
| Run-off | Green astroturf strip behind the kerb, then sand bays and tarmac at the corners | Tan dirt band with skid marks; no green strip | MISSING |
| Kerbs | Flat red/white kerbs, drivable | Red/white kerbs visible | ok |
| Sponsors | Gantry over the straight, boards on the fence | Colour board row present | ok |
| Stands, posts, pit wall | Pit building, main stand, floodlight masts | Pit building and masts present | ok |

References: [WTCC_2016,_Qatar.jpg](https://commons.wikimedia.org/wiki/File:WTCC_2016%2C_Qatar.jpg) (Dmitry Racer, CC BY-SA 4.0); [Grand_Stand.JPG](https://commons.wikimedia.org/wiki/File:Grand_Stand.JPG) (Trinidade, CC BY-SA 3.0)

### Shanghai (`shanghai`)
Ours has a 13 m floodlight mast every 22 m and a red slab stand. The real circuit is unlit, with umbrella-roof stands, wide tarmac run-off and red/white TecPro.

| Topic | Real | Apex 26 | Gap |
|---|---|---|---|
| Barriers | Red/white TecPro and armco at T1-T3, T6, T14 | Not in these frames | MISSING |
| Catch fence | Fence round the lap | Not visible | MISSING |
| Run-off | Very wide pale tarmac, gravel in places | Tan band and grass | partial |
| Kerbs | Flat red/white kerbs, drivable | Red/white kerbs visible | ok |
| Sponsors | Boards on the fence, wing bridges over the pit straight | Colour board row at T1 | partial |
| Stands, posts, pit wall | Umbrella-roof stands, wing bridges, pit building | Red slab stand; 13 m masts every 22 m (no track lighting in reality) | MISSING |

References: [Shanghai_International_Circuit_5.jpg](https://commons.wikimedia.org/wiki/File:Shanghai_International_Circuit_5.jpg) (J Lian from Boston, USA, CC BY 2.0)

### Imola (`imola`)
Ours is a tree tunnel: trees and banks start at the verge and the trackside camera lands inside a tree. Real Imola keeps its trees behind armco and catch fence, with gravel at Rivazza and Acque Minerali.

| Topic | Real | Apex 26 | Gap |
|---|---|---|---|
| Barriers | Armco on most of the lap, tyre walls and TecPro at Tamburello, Villeneuve, Tosa, Rivazza | Not visible; trees fill the barrier line | MISSING |
| Catch fence | Fence on the armco at every spectator bank | Not visible | MISSING |
| Run-off | Gravel at Tosa, Acque Minerali and Rivazza; tarmac at the chicanes | Grass to the edge | MISSING |
| Kerbs | Flat red/white kerbs; sausage kerbs at the chicanes | Default kerbs | partial |
| Sponsors | Boards on the armco, painted run-off at the chicanes | None visible | partial |
| Stands, posts, pit wall | Tilke pit complex, start stands, hillside spectators | Pit buildings visible at Tamburello | partial |

References: [Autodromo-dalla-rivazza.jpg](https://commons.wikimedia.org/wiki/File:Autodromo-dalla-rivazza.jpg) (Marpol, https://commons.wikimedia.org/wiki/Help:Public_domain); [AyrtonSennaMemorialAtImola.jpg](https://commons.wikimedia.org/wiki/File:AyrtonSennaMemorialAtImola.jpg) (MyName (runmatze), CC BY-SA 3.0)

## Batch proposals

Each batch is one engine change (or one data sweep) that fixes several circuits at once. Circuit data stays in `js/circuits/<id>.js` and `js/circuits/scenery/<id>.js`; engine changes go in `js/track/`. Per-corner lists below come from the reference photos and public circuit descriptions; confirm each corner against an onboard or satellite view before entering data. Every batch ends with `node tools/track/verify-track.cjs <id>` per touched circuit and the groups `pick-tests` names.

### B1. Remove the floodlight masts from unlit permanent circuits (data, smallest)
- Circuits: Silverstone, Interlagos, Catalunya, Shanghai (all `furniture.lamp: "post"`; none has track lighting).
- Files: `js/circuits/silverstone.js`, `interlagos.js`, `catalunya.js`, `shanghai.js`: set `furniture.lamp: "none"`. The pit flood banks survive (`build-props.js` mast pass keeps `flood_bank`).
- Keep `arm` on Bahrain, Qatar and Abu Dhabi: all three are floodlit night races. Check Abu Dhabi: it declares `arm` but no mast shows at T1 or the North hairpin in our frames, while the real venue has masts everywhere.
- Done when: `track.lampPosts` on those four holds only flood-bank entries (first and last 1.5 % of the lap), a day trackside shot at Copse and the Senna S shows no 13 m mast, and verify-track passes.

### B2. Per-corner run-off surfaces: gravel only where it really is, painted tarmac elsewhere (engine)
- Today `core/surface.js` `gravelAt()` paints a gravel band 2.2 m past the edge on every permanent circuit, all the way round. That band is the tan strip in every one of our frames.
- Real circuits: gravel at named corners, grey tarmac with red/white, red/yellow, green or blue painted stripes elsewhere, grass on most straights.
- Change: a def key `runoff: [{ turn, side, kind: "gravel" | "tarmac" | "grass", depth, paint: [[r,g,b],…], stripeM }]`, read by turn index (`def.turns`, as `bankZones` does). Copy it in `core/def.js` `fromRaw` (pin in `tests/unit/circuit-def-fields.test.mjs`). `gravelAt` honours it; `core/mesh.js` lays painted stripes as a decal ribbon on the run-off. A circuit with no `runoff` key keeps today's band.
- Files: `js/track/core/surface.js`, `js/track/core/mesh.js`, `js/track/core/def.js`, `tests/unit/circuit-def-fields.test.mjs`, `docs/SCENERY-API.md`; data in the circuit defs below.
- Circuits and their tables (first wave): Red Bull Ring (red/white stripes T1, T3, T4; gravel T6–T7), Catalunya (green paint T1–T5, T10, gravel T4/T5 outside), Silverstone (green strip + logos at Stowe/Club; gravel Copse/Club), Hungaroring (yellow/red logo field inside T7 per 2015 photo; gravel outside T6/T7; other corners unverified), Spa (red/yellow stripes La Source, Raidillon gravel), Monza (red/white Rettifilo; gravel Ascari, outer Parabolica), Suzuka (brown gravel hairpin, Degner, Spoon, chicane), COTA (red/white/blue stripes T1, T12, T15), Bahrain and Qatar (tarmac + sand beyond, green astroturf strip at Lusail), Abu Dhabi (blue/white paint).
- Done when: on each first-wave circuit a trackside shot at one listed gravel corner shows gravel only there, and one painted corner shows stripes in the listed colours; a circuit without the key renders byte-identical to today (pin with the scenery hash test the group names).

### B3. Barriers that match the circuit: TecPro, covered tyre walls, armco lines (engine + data)
- Today the generic corner pass (`scenery/build-props.js`, the `findCorners(track, 0.014)` loop) puts a plain dark 1 m box 2.2 m past the edge on every corner outside, ignores `def.kit.tyre`, and caps it only when `def.barrier` is set. None of the 15 priority circuits sets `kit.tyre` (only COTA has `tecpro`, Shanghai `stack`).
- Change: the generic stacks read `kitOf("tyre")` (stack / tecpro / airfence, already modelled in `structures.js` `tyreWall`) and stand at the corner's run-off depth (B2's `depth`, else today's 2.2 m) so they sit where a real barrier sits, not at the kerb.
- Data: set `kit` on the circuits from this study:
  - TecPro (red/white or blue/white blocks): Silverstone, Spa (Les Combes, Bus Stop), Monza (chicanes), Catalunya, Hungaroring, Bahrain, Abu Dhabi, Qatar, Shanghai, Red Bull Ring.
  - Covered tyre walls (white or black belt fascia): Suzuka (white), Interlagos (black), Zandvoort, Imola.
  - `rail: "armco"` double line as the default edge at Monza, Suzuka, Imola, Red Bull Ring, Zandvoort, Interlagos.
- Files: `js/track/scenery/build-props.js`, `js/track/scenery/structures.js` (only if `tyreWall` needs a cover colour), circuit defs.
- Done when: verify-track passes on every touched circuit; a trackside shot at Copse shows TecPro, at the Suzuka hairpin a white-covered tyre wall; `barrierClear` still sees the stacks (float-audit `--foliage` count does not rise).

### B4. Catch fence on top of the barrier wherever spectators stand (engine)
- Every reference photo shows a mesh fence on cranked posts above the armco, wall or TecPro; our frames show none at 14 of 15 circuits.
- Change: a generic pass after B3 that runs `fence()` along each recorded barrier span whose far side holds a stand or spectator bank (the stand footprints are already registered), at the barrier gap + 0.3 m, height 3.5–4.5 m, style from `kitOf("fence")`. `indexBarrier` only, never `recordBarrier` (it must not move the driving limit).
- Files: `js/track/scenery/build-props.js` (or `structures.js` helper), `docs/SCENERY-API.md`.
- Done when: a trackside shot at Copse, La Source, Tarzan and the Senna S shows a fence line; props triangle ratchet holds (one fence model instanced); verify-track passes.

### B5. Kerbs by corner: flat at the apex, sausage behind exits (data, after #7703)
- The engine has `kerbStyle` (`flat`, `sausage`, `rumble`) per circuit only; none of the 15 sets it. Real circuits mix them: flat drivable red/white kerbs at apex and exit, a sausage or "negative" kerb just behind as track limits (Red Bull Ring T1/T9/T10, Spa Bus Stop, Monza chicanes, Catalunya T10/T14, Silverstone).
- Hand this to #7703 (its worker owns kerb behaviour): a per-turn `kerbs: [{ turn, side, style }]` table, and the rule that only the sausage is undrivable-feeling, never wall-like.
- Done when: per #7703's Done-when.

### B6. Sponsor faces and marshal posts (engine, lower priority)
- `sponsorHoarding` paints solid colour blocks. Real boards carry a two-tone wordmark band; marshal posts are white towers with an orange roof at Zandvoort and the Red Bull Ring.
- Change: a `stripe` option on `sponsorHoarding` (a light band across the board face, colour from the palette) and a `marshalPost` tower style. Use the circuit's real sponsor colours as flat bands only (no logos, no brand names, fan game).
- Files: `js/track/scenery/structures.js`, circuit scenery files.
- Done when: a trackside shot at Tarzan shows two-tone boards and a white marshal tower; no triangle-ratchet raise.

### B7. Per-circuit hero gaps (data, one circuit each)
- Suzuka: the hairpin stand renders as a dark navy box with a black screen; give it seats and a roof (`stands.js` set) in `scenery/suzuka.js`.
- Interlagos: tall plain grey and brown slabs stand at the Senna S and Descida do Lago edges; replace with stands set back behind armco and tyre wall (`scenery/interlagos.js`).
- Zandvoort: the raised flat slab with green bollards at Tarzan reads as a car park; make it gravel (B2) and remove the bollards (`scenery/zandvoort.js`).
- Monza: trees stand inside the barrier line along the Curva Grande approach; push them behind the armco/fence (`scenery/monza.js`, foliage guard after B3/B4).
- Done when: each circuit's trackside shot at the named corner shows the fix; verify-track passes.


## Not covered yet
The other 32 permanent circuits (madrid, albert_park, miami, montreal, mexico and the historic roster). Same method; the gallery takes them at the same URL.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_017YzwxxGcM8TNzuD4CuEaN3