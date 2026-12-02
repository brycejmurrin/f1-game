# tests/manual — the suites a human runs on purpose

Everything here is excluded from default discovery (`testIgnore: ["**/manual/**"]`
in `playwright.config.js`) and gates nothing. These suites either render hundreds
of SwiftShader frames or emit images for review, so they are run deliberately, by
path, when someone is looking at a circuit.

The regression suite lives one directory up in `tests/specs/*.spec.js` and
`tests/unit/*.test.mjs`; if a check should fail a build, it belongs there, not here.

| Suite | What it does |
|---|---|
| `blank-scan.spec.js` | one test per circuit: 25 frames round the lap, fail if any PNG is suspiciously small (camera inside scenery / staring into a void). Optional `WRITE_SHEETS=1` also writes a 5×5 contact sheet (absorbed from the retired inspect suite) for bright-but-wrong frames a byte-size assert cannot see |
| `tracks-visual.spec.js` | **RETIRED** stub — baselines were never committed; path kept for the pick-tests pin. Use blank-scan + terrain/props-over-road |
| `galleries/track-trace.spec.js` | a driven-lap frame trace for one circuit |
| `probe-mcp.test.mjs` | `node --test` suite for the Chrome DevTools probe bridge (`tools/mcp/probe-mcp.py`), CLI only since 2026-09 — spawn-heavy, moved out of `test:mcp` on 2026-09-10; its fast-gate half is `tests/unit/mcp-cli.test.mjs`. The TinyFish proxy and its `tinyfish-mcp.test.mjs` left on 2026-11-03 (egress-blocked in-container, never answered) |
| `timeout-probe.spec.js` | **Does `{ timeout: N }` actually bound a Playwright wait?** Not an M6 detail — a property of how the whole suite fails. `tlx-probes`' M6 skid declares `waitForFunction(..., { timeout: 30_000 })` and a probe measured that call running **344.4 s** before dying on the test budget instead. Reasoning of the form "this test's explicit waits total 120 s, so the time must be elsewhere" is only sound if declared timeouts fire — and that deduction sent two probes chasing `act()`, which turned out to take 309 ms. Three cases with unsatisfiable predicates and a short declared bound: a quiet page, a THROWING predicate (M6's shape when TLX is absent), and a busy rendering page (raf polling starved). Elapsed time measured Node-side, because Playwright's own bound is the thing in question |
| `material-shimmer.spec.js` | opt-in baked-tarmac temporal noise A/B (`APEX_SHIMMER=1`, `npm run test:shimmer`): matTex 0 vs 1 under identical motion; ratio isolates texture crawl (not a default gate) |

Four resolved single-incident probes (banking, throttle-rescue, skid, act)
were archived to `docs/archive/manual-probes/` — the bugs they diagnosed are
fixed; they're kept verbatim as reusable instrument patterns for the next
similar bug.

Vacuous gallery dumps retired 2026-10-27 (specs hygiene): inspect (absorbed into
blank-scan via `WRITE_SHEETS=1`), `galleries/track-lap-audit` and
`galleries/all-tracks-buildings` (hardcoded incomplete circuit rosters, zero
expects, never CI).

## Running

```sh
npm test -- tests/manual/blank-scan.spec.js                  # all circuits (slow)
npm test -- tests/manual/blank-scan.spec.js --grep monza     # one circuit
CIRCUITS=monza,spa WRITE_SHEETS=1 npm test -- tests/manual/blank-scan.spec.js
TRACK=suzuka FRAMES=60 npm test -- tests/manual/galleries/track-trace.spec.js
node --test tests/manual/probe-mcp.test.mjs                  # the node suite
```

Images land in `artifacts/galleries-<port>/`.

## The circuit list is derived, not written down

`circuits.js` reads `js/circuits/*.js`. This used to be 80 three-line stub files
— one per circuit, per suite — and nothing kept that list in step with the
circuit definitions, so adding a track meant remembering to add two stubs and
forgetting meant the new track silently went unscanned. Adding a circuit now
adds its tests automatically.
