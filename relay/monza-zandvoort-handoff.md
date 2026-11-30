# Hand-off: trackside accuracy for monza and zandvoort (not started)

From worker session_017YzwxxKCN5B2RbUuDqvvnJ, which stopped at its context cap after the Silverstone and Spa PRs.
Copy the Silverstone/Spa pattern: a RUNOFF table plus a tyreWall table on each corner's OUTSIDE, run-off from
gap 1.5 with depth about 6, barriers at 8 m in front of any stand fence, TecPro as alternating ~12 m red/white runs
that each end one node short (a shared end node fails audit flatCoplanar), marshal posts skipping run-off spans,
a VM pin test per circuit (copy `tests/unit/trackside-spa.test.mjs`), a groups.json row, then `merge-hygiene --fix`.

## Frames (neither circuit has sceneryStartFrac, so authored = engine = FIA turn frac)
Sign of the curvature: negative = right-hander, so the outside is side -1 (left).
- **monza** (n 1444, 5778 m): T1 0.0962 R, T2 0.1022 L (Rettifilo), T3 0.1918 R (Curva Grande), T4 0.3057 L /
  T5 0.3122 R (Roggia), T6 0.3692 R (Lesmo 1), T7 0.4321 R (Lesmo 2), T8 0.6177 L / T9 0.6309 R / T10 0.6497 L
  (Ascari), T11 0.8387 R (Alboreto/Parabolica).
- **zandvoort** (n 1054, 4216 m): T1 0.086 R (Tarzan), T2 0.1667 R (Gerlachbocht), T3 0.2084 L (Hugenholtz,
  banked), T4 0.2505 R, T5 0.2957 L, T6 0.3368 R, T7 0.3953 R (Scheivlak), T8 0.4845 R, T9 0.5338 R,
  T10 0.5889 L, T11 0.7312 R / T12 0.7558 L, T13 0.8327 R, T14 0.9105 R (Arie Luyendyk, banked).
  Verify the names against the FIA event circuit map (fia.com decision-documents, "<event> - circuit map").
  That map also lists every marshal post (Ma.b = b-tenths from turn a to a+1) for a FIA-station marshalPost table,
  as Silverstone did.

## Real trackside (sources)
- Monza: double grey Armco with catch fence on top along the straights; TecPro and tyre walls at the chicanes and the
  Parabolica; red/white striped tarmac run-off at the Rettifilo; gravel at Ascari and on the outer Parabolica (the inner
  part of the Parabolica run-off was asphalted in 2014, and a chunk of gravel remains). Sausage kerbs and yellow
  bollards behind the chicanes are #7703's. The researcher noted trees standing where the Armco should be.
  https://www.autosport.com/f1/news/fia-defends-changes-to-parabolica-run-off-ahead-of-f1-italian-gp-5047918/5047918/
- Zandvoort: gravel kept nearly everywhere, sand-coloured; Hugenholtz keeps an asphalt run-off; T11/T12 have a 1 m
  epoxy-bonded "fake gravel" border; tyre walls at Tarzan, Hugenholtz and Luyendyk; a tall fence on angled posts along
  the dunes; new FIA fences on the left at Scheivlak; a continuous board row on the Armco at Tarzan; white marshal towers.
  The researcher flagged a raised flat slab with green bollards at Tarzan that reads as a car park.
  https://www.autosport.com/f1/news/exclusive-zandvoort-trials-fake-gravel-trap-solution-for-f1s-dutch-gp/10361014/,
  https://circuitzandvoort.nl/en/corners
- Gallery with reference photos beside our frames: https://claude.ai/artifact/LANhZFJSZFmA9cZzLgoinH

## Engine notes (from the researcher, for the orchestrator's batch issue)
- The researcher's B1 (`furniture.lamp:"none"`) and B2 (per-corner `def.runoff` in surface.js) touch the def and the
  engine, so they belong to other lanes.
- The software WebGPU in cloud containers skips instanced batches, so tyre walls, TecPro and marshal posts never appear
  in apex_shot. Use the pin test for those, and a real-GPU look for sign-off.
