# TLX phone performance hunt on 2026-12-19

Kind: measurement · Re-measure-by: 2027-03-01

This note covers the TLX backend on WebGPU at the phone tier (`apex26.forceMobileTier=1`), with
`gfxPreset` set to medium. The window was 844 × 390 CSS px at DSF 3, and the hud probe used 852 × 393.

**What these numbers are.** The adapter is Dawn on SwiftShader with no GPU. Frame times are
main-thread JS under a CDP ×4 CPU throttle. They carry about ±20 % noise, and each comes from one
run. The per-frame counts are exact. No number here is iPhone GPU cost; for that, see
`IPHONE-MONZA-2026-12-15.md` (p50 17 ms, p99 65 ms, 959 × 443 buffer).

## Baseline at ×4 throttle

| Track | Boot (ms) | Race entry (ms) | Frame p50 / p95 (ms) | Passes | Submits | Draws | writeBuffer | Heap (MB) |
|---|---|---|---|---|---|---|---|---|
| Monaco (day) | 1510 | 10531 | 50 / 383 | 15.6 | 14.1 | 257 | 268 | 146 |
| Singapore (night) | 1623 | 9901 | 66.6 / 500 | 12.5 | 11.1 | 274 | 288 | 181 |
| Las Vegas (night) | 1383 | 10976 | 66.6 / 417 | 12.8 | 11.1 | 264 | 277 | 154 |

- **The Draws and writeBuffer columns ran with instanced batches skipped, so they are not the iPhone's** (#15630,
  re-run 2026-12-30, same adapter and window size): Monaco 272 draws a frame with `skipBatches` true and 156 with
  `apex26.tlxForceBatches=1`; Singapore 281 and 154. For the field, use `node tools/gfx/pass-census.mjs monza --field
  --mobile` (add `--night`, `--wet`): 22 cars cost 100 of the 141 main-pass draws by day.
- **Monaco trace.** The renderer main thread took 79 ms per frame and the GPU process 38 ms.
- **Governor.** It ended at scale 0.65, giving an 823 × 380 present.
- **Pipeline creation mid-race.** On the night tracks it is 0.01 per frame, one per window.
- **Mid-race `createBindGroup` from `generateMipmaps`.** It appears 3 times per window and follows the governor's
  render-target resizes (`createTexture` 0.12–0.22 per frame from `updateRenderTarget`). The mirror target's mip
  chain is already capped (`tlx-mirror.js`, `apex26.tlxMirMips`).

### Monaco CPU profile (12.8 s sampled, ×4)

| Function | Inclusive (ms) |
|---|---|
| `render` (game.js) | 5033 |
| three `_renderScene` | 3599 |
| `_renderObjectDirect` | 2661 |
| `updateForRender` / `getForRender` | 832 |
| mirror-pass `render` | 1195 |
| tlx-post `present` | 663 |
| `updateHud` | 1317 |
| `clearReadouts` | 704 |
| `fitHud` | 604 |
| `phoneFitStampSync` | 385 |

**HUD layout cost.** The largest app-side self time outside the renderer is HUD layout:

- `getBoundingClientRect` 548 ms;
- `querySelectorAll` 334 ms;
- `clientWidth` 165 ms;
- hud-layout `box` and `findSlot` 275 ms.

Together that is about 10 % of the sampled time. Spans overhead (`spans.js`, about 200 ms) is an artefact of
the census turning PerfSpans on.

## HUD refit churn at ×1 (a scratch probe wrapping the layout reads, 12 s steady race)

Monaco, chase cam, at 852 × 393 DSF 3, phone tier.

**Run 1:**
- 134 `getBoundingClientRect` and 137 `getComputedStyle` calls per second.
- Almost all come from `HudLayout.clearReadouts`, which runs about 6–7 times per second:
  - `packPhone < packNow`: about 1.3 + 1.3 per second (the follow-up and the 120 ms trailing pack);
  - `packPhone < fit`: about 1.5 per second;
  - `fitPass < fitHud`: about 1.5 per second;
  - the readout `ResizeObserver`: about 1.2 per second;
  - `HudRelative.fitRows < tick`: about 1.2 per second.

**Run 2:**
- 48 reads per second.
- 7.3 ms/s inside `getBoundingClientRect` and 7.4 ms/s in `querySelectorAll`.

The full `fitHud` runs because its key changes. The probe saw the radio card text and the REL row text length change
during the window. Every full fit then fans out into about 5 clearance passes, each forcing a layout after
writes. The cost is bursty: it lands in the refit frame, not spread evenly across frames.

## Experiment: `?lab=postSubmit` (vendor patch 21)

Monaco, same settings, one run:
- Submits per frame fell from 14.08 to 11.08. Passes and encoder finishes were unchanged.
- No main-thread change is measurable on SwiftShader (frame p50 34 → 41 ms, inside run noise).

The arm exists for Apple's one-or-two-command-buffers guidance (WebKit bug 311598), so only an iPhone A/B can
judge it.

## Open

- **iPhone A/B.** Compare `?lab=postSubmit` with the default, and `?lab=dpr2` with the default, through the
  phone bridge BENCHMARK › THIS PATH. This needs Bryce's device.
- **HUD refit fan-out.** Coalesce the `clearReadouts` passes of one fit into one, or key the follow-up packs.
  This belongs to the HUD lane; evidence is above.
- **Per-draw revalidation, render bundles and mirror cadence.** These stay as `PERF-FINDINGS.md` §2af and
  [RENDER-FRAME-COST-2026-11-18](../archive/notes/RENDER-FRAME-COST-2026-11-18.md) left them.
