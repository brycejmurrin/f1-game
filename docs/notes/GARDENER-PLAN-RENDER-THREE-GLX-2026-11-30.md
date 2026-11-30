# Gardener plan: js/render/three/ (TLX) and js/render/glx/ (GLX) 2026-11-30

Kind: design · Re-measure-by: 2026-12-30

STAGING issue (D-059) for a Gardener SURVEY, read-only, run 2026-11-30 at deploy tip `23411a7a`.

- **Slice:** `js/render/three/` (TLX: tlx.js 7394 lines, 18 files, 23,738 lines in total) and `js/render/glx/` (GLX: glx.js 2925, post.js 1448, chunked.js 858, shadow.js 456, soft.js 238). Out of scope: WGX, which is frozen by D-049. It is cited only as a third copy. Also out of scope: `js/render/shared/`, covered by the open plan #7341.
- **Ask:** Bryce, 2026-11-30 ~09:12Z ("launch 5 opus hunters, 2 gardeners, …"). The orchestrator is session_017YzwxwY3GRPdKZENmYj8Ho.
- **Structure only.** Every carve is behaviour-neutral and done as one carve per PR. Nothing here is `ready`. A carve starts only on Bryce's `ready` click on a sub-issue or a `decision:` comment here (skill `gardener` §CARVE: quiet queue, no collisions, characterization test first).
- **GLX is safe mode** (D-058), so a GLX row must not change its floor look. Rows that share a helper between GLX and TLX need #7335's P5 answer (B), or they shrink to their TLX half (A).

**Prior art, not re-proposed.** #6607 and #6479 are closed and handed off. Their open rows are in the rolling backlog #7151, and the rows below that re-measure them say "UPDATES". Already done: tlx-util, tlx-texpool and tlx-debug (#6821); the shared render rules (#6822); one frame-defaults table and one software classifier (#7141); the TLXUtil release funnel (#7334); the wet ladder and WebKit sniff (#7434); MOBILE_TIER → IS_MOBILE (#6519); post RT lifetimes (#7229). Still open elsewhere: #7335 P2–P5, #7341 (shared/, including the D-B tier-vs-device naming question) and #6861 phase 3 (BACKEND_SURFACE).

**Census.**
- `node tools/check/ratchets.mjs --json`: the only render row is `glx/glx.js` lines, at 2926/2926 with slack 0. **tlx.js (7394), tsl-lit.js (3608), tlx-post.js (1973) and tlx-shadow.js (1729) have no row** (`grep tlx tests/data/ratchets.json` returns 0 hits).
- `TLX.create` spans tlx.js:178–7286.

**Verification.** `finding-verifier` re-read 27 cited rows on `23411a7a`:
- 25 were CONFIRMED, several with corrected counts. The counts below are the corrected ones.
- 2 were REFUTED and dropped. One was a "TLX's own makeFrustumPlanes" row: tlx.js:6366 already delegates to the shared `Frustum`. The other was the luma count, re-counted below.
- The parent confirmed the C2 rows with apex-lsp and a `diff`.

## Checklist (ranked by payoff ÷ risk)

- [ ] **1. Ratchet rows for the unratcheted TLX files.**
  - What/where: `tests/data/ratchets.json` has no row for tlx.js, tsl-lit.js, tlx-post.js or tlx-shadow.js.
  - Hurts: every carve below can be silently regrown.
  - Shape: add a `lines` row for each file at its current value. A new row is not a raise. Each later carve lowers its row.
  - PRs: 1, data only.
  - Pin first: `node tools/check/ratchets.mjs`.
  - Frees: nothing; it is the floor for rows 3–9.
  - Risk: none.
  - Collides: none.
  - Evidence: ratchets `--json` lists only glx.js. Verifier claim 7: CONFIRMED.

- [ ] **2. One `isWebGPU()` in tlx.js.**
  - What/where: tlx.js:852 defines `isWebGPU()`, yet `renderer.backend.isWebGPUBackend` is inlined at **18** more sites inside create(): 626, 747, 1050, 1056, 1233, 1277, 1345, 1636, 1857, 2024, 4660, 4834, 4961, 5449, 6182, 6563, 6610 and 7185. The module-scope site at 7305 stays.
  - Hurts: one predicate has two spellings, and new code copies the inline one.
  - Shape: the sites call `isWebGPU()`. Trace 1277 and 1345 first, because they may run before `renderer` is final.
  - PRs: 1, about 20 lines.
  - Pin first: a source test that allows no `.isWebGPUBackend` outside `isWebGPU()` and module scope, plus gfx-probe gpuErrors 0 on both legs.
  - Risk: low.
  - Collides: #7649 / train #7656 (tlx.js 5214–5283, 7085–7137); line 5449 is close to that range.
  - Evidence: `lsp_references isWebGPU` (tlx.js:852) gives 6 refs in 1 file. The 18 inline sites are a text shape (grep), re-counted by the verifier.

- [ ] **3. Shadow keep bookkeeping: one copy for GLX and TLX.** UPDATES #6479 next tier ("shadow arm/keep ×3").
  - What/where: `carShadowKeep` / `lampShadowKeep` at glx/shadow.js:81–97 and tlx-shadow.js:1317–1333 are **byte-identical** (`diff` of the two ranges is empty). Their state fields are carArmed/carArms/lampArmed/lampIdx/lampArms (glx/shadow.js:41–48, tlx-shadow.js:450–454). TLX has a third, indexed `lampXKeep` at :1370.
  - Shape: a pure `shared/shadow-keep.js` `makeKeeps(S)` mixed into each backend's S. The S fields stay public for debug reads.
  - PRs: 3 (module + test, then GLX, then TLX). Under P5 (A) it is TLX-only, which gains nothing, so park it until the P5 answer.
  - Pin first: a unit test of the 4 guard branches on a stub S.
  - Frees: about 30 lines.
  - Risk: low.
  - Collides: none.
  - Evidence: `lsp_symbols carShadowKeep` gives 5 defs (glx/shadow.js:81, tlx-shadow.js:1317, tlx.js:5526 facade, wgx-shadow.js:521, wgx.js:5903).

- [ ] **4. tlx-shadow-math.js: move the pure CSM / lamp-X prelude.**
  - What/where: tlx-shadow.js:18–399 holds uboInstCap, copyRows16, sunMapSize, the csm* functions, csmPlanner :150, lampPick :238, lampXDriver :292, fieldCars and bindField. It is THREE-free (the first `THREE.` is at :468, inside shadowSys) and is already exported frozen as `csmMath` (:400). It shares an IIFE with the ~1325-line `shadowSys` closure (:403–1727).
  - Hurts: two jobs in one file, and the math is hidden behind the GPU file in reviews.
  - Shape: a pure move. `TLXShaders.csmMath` and `uboInstCap` are exported unchanged, and the manifest puts the new file before tlx-shadow in `DEFERRED.three`. It becomes the natural home for the #6479 next-tier "sun-CSM math vs shared/shadow-pass" row.
  - PRs: 1, about 400 lines moved.
  - Pin first: the existing csmMath unit tests, plus a csmPlanner / lampPick golden.
  - Frees: tlx-shadow.js −~395.
  - Risk: low (no closure state). uboInstCap reads localStorage at :20; it moves as-is.
  - Collides: none.
  - Evidence: `lsp_outline tlx-shadow.js` gives 32 members and 20 functions, with csmMath at :400. Verifier claim 4: CONFIRMED.

- [ ] **5. `smoothstepDown` declared once.**
  - What/where: `const smoothstepDown = (hi, lo, x) => smoothstep(lo, hi, x).oneMinus()` is declared 3 times, at tsl-fx.js:22, tsl-lit.js:87 and tsl-sky.js:165, each with the same #5699 comment.
  - Shape: tsl-chunks.js already returns the shared leaves {hash21, vnoise, vnoiseGrad, ignoise}, so add smoothstepDown there. It is a plain JS node builder with no `setLayout`, so the shader text is unchanged.
  - PRs: 1, about 10 lines.
  - Pin first: extend tlx-hunt3.test.mjs (which already refuses a literal descending smoothstep) to require one declaration in three/.
  - Risk: very low.
  - Evidence: `lsp_references smoothstepDown` gives 3 declarations. Verifier claim 9: CONFIRMED.

- [ ] **6. Soft-blit: one waiter/generation core for GLX and TLX, and the TLX carve.** UPDATES #6607 r9 (tlx-softblit.js).
  - What/where:
    - `softBlitNotify` / `awaitSoftPresent` / `_awaitFrame` are written per backend: glx/soft.js:58, 174 and 187, and tlx.js:5139, 497 and 6400. WGX at wgx.js:2042 and 2081 is a third, frozen copy.
    - The TLX block is tlx.js:5054–5265 (211 lines). Its ~15 state vars are declared apart from it, at :478–492, and must move with it.
    - The external free names are only renderer, post, W, H, PerfGov and THREE (`extract-module tlx.js 5054 5265`).
  - Shape:
    - PR1: a pure `shared/soft-waiters.js` (notify / await / awaitFrame / drainFrame) plus a unit test.
    - PR2: glx/soft.js uses it (P5 B only).
    - PR3: the tlx-softblit.js carve (`createSoftBlit({renderer, getPost, size})`) uses it. Its pure helpers (_unstrideRgba, _unstrideIntoSoft, _readLdr) go first.
    - The ink floor (`< 8`) and the force-opaque alpha rule are spelled twice (glx/soft.js:123–136, tlx.js:5106–5131). Share only the constant; the unstride and flip adapters stay per backend.
  - Pin first: a waiter test (timeout splice at indexOf −1, a waiter returning false is re-queued, generation order) and a `softPresentState()` state-machine test.
  - Frees: tlx.js −~225, glx/soft.js −~40.
  - Risk: medium, though no device risk (software adapters only).
  - Collides: **#7649 / #7656** edit tlx.js 5214–5283 (the present() rung). Land after them.
  - Evidence: `lsp_symbols softBlitNotify` gives 3 defs (glx/soft.js:58, tlx.js:5139 `_softBlitNotify`, wgx.js:2042). `lsp_symbols awaitSoftPresent` gives 3 defs. Verifier claim 3: CONFIRMED (state outside the range).

- [ ] **7. One tier object in tlx.js.**
  - What/where: the same tier facts are spelled several ways:
    - isMobile and mobileTier are read from the GLX global (tlx.js:191–192), and isWebKit at :253.
    - `_phoneHw` (:292) sniffs the UA again with `/iPhone|iPad|iPod|Android/`.
    - `_liteGpu` (:459) is isMobile‖isWebKit‖_softAdapter.
    - `_deskTier` (:536) is its negation.
    - `_ssOk` (:1226) is a third variant.
    - `!isMobile && _gfxx(` appears 5 times (539, 1847, 1848, 1850 ×2), plus a variant at 1857.
  - Shape: one `_tier` {mobile, webkit, soft, lite, desk, phoneHw} computed once, plus a `_feat(name)` helper for the mobile-gated GfxQuality checks. Do not rename the GLX-global keys (they are read in about 20 places; #7341 D-B owns their naming).
  - PRs: 1.
  - Pin first: a predicate-matrix unit test that extends the module-scope `liteTier` / `dprCapFor` tests.
  - Risk: low-medium. It is on Bryce's TLX WebGPU iPhone path, so the matrix must match before and after. The values are identical by construction, so no device check is needed.
  - Evidence: text shape (grep). Verifier claim 2: CONFIRMED (isWebKit line corrected to 253).

- [ ] **8. tlx.js facade: XR state on the wrong owner, then tlx-xr.js.** UPDATES #7335 P3 (XR).
  - What/where: `_xrSession` and `_xrLayer` are facade members (tlx.js:6489–6490) written via `this.` (6511–6512), while `_xrActive` is a closure `let` (:1448, set at 6513 and 6542). The XR block is 6485–6584.
  - Shape: all XR state moves into the closure, then into a tlx-xr.js factory. XR is not on the iPhone path, which makes this the safest facade carve.
  - PRs: 2 (state owner first, then the move).
  - Pin first: attachXrSession / xrInfo against a mock session.
  - Frees: tlx.js −~100.
  - Risk: low.
  - Evidence: verifier claim 6: CONFIRMED.

- [ ] **9. `tlx-post.js` postChain: carve the depth/tag discard block.**
  - What/where: `postChain` is one closure from tlx-post.js:75 to 1973. Its discard bookkeeping (_depthKeep/_invDepth :1674, _tagKeep/_invTag/_invBoth :1688, _gpuArmed :1690, needsDepth :1718, depthBegin :1739, discardHint :1754, discardHintOff :1761; exported :1909–1911) reads opts, F, renderer **and sceneRT** (:1747).
  - Shape: a tlx-post-discard.js factory with sceneRT passed by getter. Do not split present() (:1136–1689).
  - PRs: 1, about 150 lines.
  - Pin first: a discard-predicate unit test, plus gfx-probe `--tlx-webgpu --lavapipe` gpuErrors 0.
  - Frees: tlx-post.js −~150.
  - Risk: medium. Post runs every frame on Bryce's path, so after landing do one TLX WebGPU drive in the #7149 device queue.
  - Evidence: `lsp_outline tlx-post.js all:true` shows 4 top-level members, with everything else nested. Verifier claim 3: CONFIRMED with the sceneRT caveat.

- [ ] **10. TLX storage latches: re-count, and the two `tlxTagDiscard` readers.** UPDATES #6607 r6.
  - Counts now: tlx-post 9, tlx-shadow 7, tlx-chunked 3, tsl-lit 2, and tlx.js ~35. There are two polarities (`!== "0"` and `=== "1"`). No shared helper exists in three/ (TLXUtil has only safeDispose / releaseObject / dropRenderObject). `GameStore.store.raw` is used once (tlx.js:1712).
  - New in this round: `apex26.tlxTagDiscard` has two readers. tlx-post.js:1687 latches it once at chain build, while tlx-shadow.js:502 `_colorDiscardOn()` re-reads it each time a blocker RT is created. Mid-session the two can disagree, which is a structure fact, not a claimed bug.
  - Shape: as #6607 r6, with the helper going in TLXUtil. The tagDiscard key is read once and handed to both readers. Key names stay unchanged.
  - Pin first: the polarity table (absent / "0" / "1" / junk / storage throws).
  - Risk: low per PR.
  - Evidence: text shape (grep). Verifier claims 1–2: CONFIRMED.

- [ ] **11. `glx/materials.js` carve: the largest low-risk GLX ratchet relief.** UPDATES #6607 r5.
  - What/where: glx.js:1316–1442 (createTextureArray 1327, setMaterialMaps 1366, ensureShadowDummy 1396, ensureMatDummy 1409, bindMaterialMaps 1423). The state is at :119–121.
  - Free names: 19 (`extract-module glx.js 1316 1442`: gl×112, matAlbedoTex×5, matDummyArrTex×5, litU×5, matTexScales×4, _matGen×3, …).
  - Shape: a `glx/materials.js` factory taking core. begin / litMaterial / backendState read matAlbedoTex and _matGen through getters. Leave the shadowDummyTex pair in glx.js.
  - Frees: about 120 lines on the file that sits at slack 0.
  - Pin first: a unit test of matTexScales and the materialMapState shape, plus gfx-probe `--backend webgl2` gpuErrors 0.
  - Risk: medium. It is the bind path of every lit GLX draw, and safe mode.
  - Evidence: verifier claim 10: CONFIRMED.

- [ ] **12. `glx/gpu-timer.js`.** UPDATES #6479 next tier ("GPU timer ×3").
  - What/where: glx.js has 7 timer lets (`_gpuTimerExt, _gpuTimerOn, _gpuQPending, _gpuMs` at :101, plus `_gpuQActive / _gpuSamples / _gpuSampleAt`), `_gpuTimerBegin` :1665, `_gpuTimerEnd` :1684, and `gpuTimer(on)` / `gpuMs()` at 2906–2920.
  - Shape: a factory taking gl. Only the readout shape is shared with TLX; the query paths differ.
  - Frees: about 50 lines on glx.js.
  - Pin first: a toggle-and-read sequence test with a fake gl and ext.
  - Risk: low (the timer is off by default).
  - Evidence: verifier claim 14: CONFIRMED.

- [ ] **13. Index-width rule.** UPDATES #6479 next tier (`ChunkBins.indexKind`).
  - What/where: `vCount > 65535 ? Uint32 : Uint16` appears at glx/chunked.js:310, tlx-chunked.js:325 (OR'd with `!packOn`) and tlx-chunked.js:380. The two TLX sites in one file can drift apart. WGX has two more (frozen).
  - Shape: `ChunkBins.indexWidth(vCount)` → {big, bytes, ArrayType}, with a `MAX_U16_VERTS` constant. GLX's needAlign pad stays local.
  - PRs: 1 for shared + TLX, and 1 for GLX (P5 B).
  - Pin first: a boundary test at 65535 / 65536.
  - Risk: low.
  - Evidence: `lsp_symbols indexKind` gives 0 matches (it does not exist yet). The sites are a literal grep.

- [ ] **14. Luma weights as named TSL leaves.**
  - What/where: Rec.601 `vec3(0.299, 0.587, 0.114)` is inlined **13** times (tsl-post 6: 668, 673, 675, 972, 1168, 1221; tsl-lit 5: 2105, 2806, 2860, 2861, 2980; tsl-aa 1: 233; tsl-gi 1: 359). Rec.709 is used twice (tsl-post 1075, 1092), with no file saying which weights it means. There are local `lum` (tsl-aa) and `fxLuma` (tsl-post:1221) helpers.
  - Shape: `luma601(c)` / `luma709(c)` as plain JS node builders in tsl-chunks. Use no `setLayout`, so the shader text stays byte-identical.
  - PRs: 2 (tsl-post, then the rest).
  - Pin first: tlx-mat-detail program byte-equality.
  - Risk: low.
  - Evidence: text shape (grep). Verifier claim 10: corrected counts.

- [ ] **15. GLX shadow targets: one local `makeDepthTarget`.**
  - What/where: glx/shadow.js init has four hand-written depth-texture + FBO blocks (104–113, 131–145, 150–164, 179–192; three identical DEPTH24 blocks plus the R32F blocker), about 55 lines.
  - Shape: a local `makeDepthTarget(size)` → {tex, fbo, ok} plus `makeBlockerTarget`, inside init. The module surface is unchanged.
  - Pin first: a mock-gl call-sequence test, plus gfx-probe `--backend webgl2` gpuErrors 0.
  - Frees: about 40 lines.
  - Risk: low-medium. The FBO bind order and the glx-default-fb unbind markers must stay.
  - Evidence: `lsp_outline glx/shadow.js all:true` shows 2 internal consts and no helper functions (everything is inside init).

## Waits on #7335's P5 answer (A/B/C), not ranked

- **tlx.js instanced-mesh and decal jobs.** UPDATES #7335 P5.
  - Instanced: createInstancedBatch :2522, free :2744, castInstanced :2781; the span is about 2409–2836, about 430 lines. Free names: InstCells×9, _instRegistry×8, THREE×7, instRoot×6, shadowSys×6, … (`extract-module 2409 2836`).
  - Next to it is a decal / blob / coalesce job (about 3012–3230). Neither is in any carve list.
  - First step under any answer: setRange0 / setInstanceRange (tlx.js:45–70) into tlx-util.js.
- **tlx.js env-probe block** (about 5929–6165, about 235 lines, unverified span) is a tlx-env-probe.js candidate not in #7335 P3. Re-read it before filing.

## Considered, not planned
- **The `window.TLXShaders` open namespace.** It is assembled by `Object.assign` in 11 files, while tlx.js loads last in `DEFERRED.three` (tools/manifest.cjs:996–1013) yet guards 11 `window.TLXShaders && TLXShaders.x` reads (`lsp_references TLXShaders files:true`: 101 refs in 14 files, tlx.js 69). NEEDS-CHECK: whether any vm unit test loads tlx.js without the tsl files, which would make the guards load-bearing. Re-survey before planning it.
- **tlx-post mutates the tsl-post pass pack from outside** (`G.giH/giV/giAcc/motionBlur/gtao*.U.*.value`, 11 lines at 617–693 and 1212–1219). A real smell with a small payoff; ride along with row 9 if wanted.
- **tsl-sky fallback `ignoise`** (:205) runs only if tsl-chunks.js is missing (the only caller, tlx.js:1933, always passes chunks). Dead-path removal belongs to `slim-bloat`.
- **tlx.js failure reporting** (`_fail` :9–16, `recordGfxBudgetExhausted` :20–29 pushing `window.__apexErrors`, and in-closure nullMirrorSkip / refuseTab / persistFail / dropTo :5267–5343). PLAUSIBLE duplication; the steps were not diffed. Re-read before planning. Collides with #7649.
- **glx.js return object.** About 180 lines (2744–2923) of lazy CHK/SHD forwards, stubs and SHD getters. Covered by #6607 r7 (stubs) and #6861 phase 3 (BACKEND_SURFACE). Not re-proposed.
- **glx/chunked.js `_shadowAllIdx`** (:77, stride-15 literal, WeakMap `_saCache` :17). The rule is on the wrong owner (LampChunks), but it is a hot path for 15 lines. Covered by #6479's next tier ("lamp abs-index memo").
- **`attachBlobBatch` out of glx/shadow.js.** It costs a new global plus a manifest entry for little gain, under safe mode.
- **clamp01 copies (tsl-carsurf:134, tsl-sky:284) and the JS `_sstep` (tlx-shadow:112).** Rider only.
- **138 `ctx.x` reads across 7 TSL factories.** A frozen per-factory member list fits #6861 phase 3's pattern, but the members were not enumerated.
- **Twin keys `isMobile` / `mobileTier` and `softwareGL` / `softAdapter` (glx.js:2848, 2852).** Both are read widely (`.mobileTier` in game.js ×6, particles, liverytex, mirror-pass, build-worker, apex.js …; `.softAdapter` in apex.js, governor.js, gfx-debug-overlay). This is #7341 D-B; never rename.
- **Aside for `slim-bloat`:** tlx.js:5711 `typeof _geoReg !== "undefined"` guards a const declared at :4608 in the same closure.

## Collides (open PRs on these files, 2026-11-30)
- **#7649 and its train #7656** change `js/render/three/tlx.js` at about 5214–5283 and 7085–7137 (the present() rung). This affects rows 2, 6, 7, 8 and 10 (tlx.js part), and the failure-reporting note.
- The other open PRs touch nothing in three/ or glx/: #7566, #7632, #7647, #7648, #7650, #7651, #7654, #7658, #7659.

## Coverage gaps (honest)
The slice agents ran short passes. Read in full: glx/shadow.js, glx/soft.js, tsl-chunks.js and tlx.js 1–130. Read in ranges: glx.js, glx/chunked.js, tlx-post.js, tlx-shadow.js, tsl-sky.js and the tlx.js facade. Outline or grep only: glx/post.js beyond 410–440, tsl-post / tsl-gi / tsl-fx / tsl-aa / tsl-carsurf bodies, tlx-chunked beyond its index sites, tlx-mem, the tlx-post ↔ tsl-post job split, and the tlx.js warm stage (refused). The next survey should start there.

Re-measure-by: 2026-12-30
Tools used: lsp ~40 · grep ~80 · read ~45 (parent and 8 agents: prior-art-scout, 5 gardener passes, 2 finding-verifiers; approximate, since the verifiers leaned on grep)

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_017YzwxybGnr82YRdBYdJuwN
