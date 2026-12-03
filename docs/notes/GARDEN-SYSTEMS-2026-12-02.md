# GARDEN-SYSTEMS — structure survey 2026-12-02

Kind: design · Re-measure-by: 2027-01-03
Summary: Structure checklist for audio, net, share, xr, workers, and assets at tip a5a27ba0.

Gardener survey of `js/assets`, `js/audio`, `js/net`, `js/share`, `js/workers`, `js/xr`.
Read-only. No behaviour change. Deploy tip `a5a27ba0cf4625cabe6f68a56f191f9c4ab668d0`
(2026-12-02 22:02 PT, merge of #8322).

Ranked rows were re-read on that tip (apex-lsp plus the cited lines). Rows a
subagent marked PLAUSIBLE, and rows already on an open batch, stay out of the
checklist. Bug hunt #8328 (`source:hunt`) covers the neighbouring files; its
rows are defects and are not repeated here.

## Census

`node tools/check/ratchets.mjs --json` at this tip:

| row | value | ceiling | slack |
|---|---:|---:|---:|
| `js/net/lobby.js` lines | 2348 | 2348 | 0 |
| `js/game.js` gMembers | 280 | 280 | 0 |
| `js/game.js` topLets | 121 | 121 | 0 |
| tree gWrites | 337 | 337 | 0 |
| tree typeofGuards | 2345 | 2345 | 0 |
| tree eagerCodeBytes | 4031042 | 4031042 | 0 |

`wc -l`: audio 12k-class (`engine.js` 3286, `spotify.js` 1526, `radio-voice.js` 1110, `panel.js` 1084), net (`lobby.js` 2347 by `wc`, `netplay.js` 1498, `transport.js` 649), share 740, xr 2007, workers 245, `js/assets/pack-index.mjs` 31. No per-file ratchet on audio, share, xr, workers, or assets.

`js/assets/pack-index.mjs` is one owner (`diffRoleIndex`). The remembered pack index lives in `js/render/shared/assets.js` `rememberPack`. No second manifest builder. `lsp_symbols diffRoleIndex` = 1 def.

## Already owned (open)

- Batch **#7929** (issue, `js/net/*`): seats into `LobbyRoster`, `RULES` loop, netplay `EV` handlers and `startSync`, `NetBytes.ERR`, strategy rows into `NetWire`, timeout and wake-lock difference tests, `usingPrivateRelay`, SDP helpers. Closed plan #7395.
- Batch **#7934** (issue, `js/audio/*`): `canSpeak`, `volRadio`, one voice ladder, `cues.js`, `AudioHost`, radio-focus set, `noiseBuf`, `isMobile`, `musicStream` raw read. Closed plan #7407. `js/audio/cues.js` is already on the tip.
- Batch **#7926** (issue, area:render): XR presenting-state owner. `XrSession.isPresenting` is the session flag; `TLXXr.presenting` / `tlx._xrActive` mirror it. Still the render carve, not a new row here.
- #7407 item 7: `stub.js` `setSound` and `panel.js` `setSound` share the store write and the button strings, and the stub stops there on purpose (boot budget). The recorded shape is a parity test, not a shared function.

## Checklist (payoff ÷ risk)

### 1. One audible-gate closure, copied three times

- **What/where:** `js/audio/driving-cues.js:110`, `js/audio/announcer.js:538`, `js/audio/radio-voice.js:372`. Same comment and the same closure: `!!G.soundOn && !(ga && ga.enabled && !ga.enabled())`.
- **Hurts:** the master mute is three copies. A later edit to one leaf (pause, hidden, a missing `enabled`) leaves the other two on the old rule.
- **Player impact:** radio, announcer, and driving cues can disagree about whether the car is muted.
- **Shape:** one pure `audioOn(G)` next to the audio host, called by the three `create`s. Each caller keeps its own extra gates (announcer pause, radio volume).
- **Pin first:** one table: `soundOn` false, `GameAudio.enabled()` false, and a host with no `enabled` (the stub). All three consumers match today's closure.
- **Frees:** no `gMembers`. **Risk:** low.
- **Collides:** PR **#8282** edits `announcer.js`. `driving-cues.js` and `radio-voice.js` are on no open PR. Open batch **#7934** also lists `js/audio/*` (this predicate is not one of its members).
- **Verified:** CONFIRMED. `lsp_symbols audioOn` = 3 defs (those three files). Bodies read; they match.

### 2. Three immersive-vr probes, three policies

- **What/where:** `js/xr/xr-session.js:109` `probe` (no timeout, bool, writes caps). `js/xr/apex-xr.js:81` `detect` (cache unless `force`, live `isSessionSupported` at `:97`, then `XrSession.seed`). `js/xr/xr-boot.js:277` `probeVr` (1500 ms race, `null` on hang, the pre-bundle gate in `wantXrBundle`).
- **Hurts:** boot, the lazy façade, and the session each ask `navigator.xr.isSessionSupported("immersive-vr")` with a different timeout and a different cache rule. The file header on `apex-xr.js` says asking bars bfcache, and that the stored answer should be reused.
- **Player impact:** ENTER VR can be hidden or a boot can ask the headset again after a stored answer, which is the bfcache case those comments name.
- **Shape:** one `XrCaps.probe({ timeout, force })` owned by eager `xr-boot.js` (it has to run before the lazy bundle). `detect` and `XrSession.probe` consume that result. `storeVrCaps` stays the only `apex26.xrCaps` writer (`apex-xr.js:42` already delegates).
- **Pin first:** a unit with one mock `isSessionSupported`: a seeded `apex26.xrCaps` makes zero live calls; an empty cache makes one call; a hang returns `null` and does not store `0`.
- **Risk:** med (boot and bfcache). **Collides:** no open PR touches `js/xr/`. Open batch **#7926** is the presenting-state mirror, not this probe. Hunt **#8328** also names `xr-session.js` and `xr-ui.js` for a stuck ENTER label (`isPresenting` vs `_running`), a different row.
- **Verified:** CONFIRMED. `lsp_references` files:true: `XrSession.probe` = 4 refs / 2 files; `ApexXR.detect` = 7 refs / 3 files; `XrBoot.probeVr` = 3 refs / 1 file (internal). Bodies read.

### 3. `rtc()` is still one closure after the loopback peel

- **What/where:** `js/net/transport.js:59` `rtc` runs to `supported` at `:641` (~580 lines): peer connection, SCTP channels, pump, shutdown, stats. `transport-loopback.js` is already the in-memory twin (`transport.js:37-43` delegates).
- **Hurts:** the product wire is the whole rest of a 649-line file. The loopback carve showed the seam; `rtc` did not follow it.
- **Payoff:** the next connection fix edits the rtc sibling instead of the middle of `rtc`. No player-visible change intended.
- **Shape:** a sibling of `transport.js` that owns the factory. `NetTransport.rtc` stays the name and delegates, same as `loopback`.
- **Pin first:** the existing transport and loopback unit tests, unchanged.
- **Risk:** med (ICE and shutdown). **Collides:** no open PR touches `js/net/`. Open batch **#7929** will edit `js/net/*` for other rows; land this after that batch, or in a PR that does not touch its members.
- **Verified:** CONFIRMED. `lsp_outline transport.js`: `rtc` function `:59`, next export `supported` `:641`. `lsp_references NetTransport.rtc` files:true = 6 refs / 4 files (`lobby.js` 2, `transport.js` 2, `phone-pad-page.js` 1, `phone-pad.js` 1).

### 4. Share-card lap clock repeats `share-code.js` `clock`

- **What/where:** `js/share/share-card-data.js:19` `lapTime` and `js/ui/share-code.js:64` `clock`. Both do `Math.round(sec * 1000)`, minutes, then `m + ":" + ((ms % 60000) / 1000).toFixed(3).padStart(6, "0")`. `lapTime` adds the `NO LAP` guard. `Dom.fmtLap` (`js/ui/dom.js:80`) is a third clock and a different rule: under a minute it prints `ss.sss` with no `0:` prefix.
- **Hurts:** the share card and the share-code text are two copies of one format. `fmtLap` looks like the helper and is not.
- **Player impact:** a shared card and a share link can print the same lap with different shapes if someone "fixes" `lapTime` by calling `fmtLap`.
- **Shape:** `lapTime` calls `clock` (export it from `ShareCode`, or a tiny pure helper both already-loaded modules can see). Leave `Dom.fmtLap` alone. Record the sub-minute difference in the test so the two rules stay two rules.
- **Pin first:** `share-card-data` ghost row values, plus one assertion that `lapTime(23.456)` stays `0:23.456` while `fmtLap(23.456)` stays `23.456`.
- **Risk:** low. **Collides:** no open PR touches `js/share/` or `share-code.js`.
- **Verified:** CONFIRMED. `lsp_definition` body on both functions. `lsp_symbols lapTime` = 2 function defs (`share-card-data.js:19`, `announcer.js:447`). The announcer function speaks a tenth (`2 oh 0.0`), a different rule.

### 5. `NetTransport.STATUS` and `isDead` stop at `transport.js`

- **What/where:** `js/net/transport.js:10` freezes `STATUS`; `:12` `isDead`. Callers still compare bare strings: `js/net/handshake.js:400-401` (`awaitOpen`), `js/net/session.js:311` (`!== "connecting"`), `js/net/lobby.js:482` (`=== "open"`) and `:492` (`=== "closed"`).
- **Hurts:** the enum landed inside the module and the consumers of the status string did not move. A new status spelling is a silent miss in the connect wait.
- **Player impact:** a connect that already closed can sit on "Connecting…" until the lobby timeout, if a caller and the transport disagree on the word.
- **Shape:** `handshake`, `session`, and the lobby wait read `NetTransport.STATUS` (and `isDead` where the check is closed-or-closing). `lobby.js` only if the edit is line-neutral: that file is slack 0.
- **Pin first:** `NetHandshake.awaitOpen` against a loopback endpoint walked through `STATUS.OPEN` and `STATUS.CLOSED`.
- **Risk:** low. **Collides:** no open PR. This is the leftover of closed #7395 item 5 (that item said the enum did not exist yet). It is not a member of open batch #7929. Land beside that batch, not inside its PRs.
- **Verified:** CONFIRMED. `lsp_references NetTransport.STATUS` files:true = 21 refs, all in `transport.js` (PARTIAL: `transport-loopback.js:20` destructures `STATUS` off the kit bag). `lsp_references NetTransport.isDead` files:true = 6 refs, all in `transport.js`. The three call sites were read.

### 6. Pack-strip PNG reader lives twice

- **What/where:** `js/workers/bitmap-decode-worker.js:10` `PngStrip` (inflate, unfilter, IHDR/IDAT). `js/render/shared/assets.js:225` `_decodeStripBytes` is the page reader. The worker header says it is the same reader without the page's per-layer yields.
- **Hurts:** a filter or colour-type fix has two homes. The worker cannot see the page IIFE.
- **Player impact:** with `apex26.packDecodeWorker` on, a strip the page would decode can come back as different bytes. The flag defaults off, so this is latent.
- **Shape:** one pure strip-bytes script, `importScripts` in the worker and a normal script on the page. The page keeps `_yieldDecode` and cancel. No behaviour change while the parity test is green.
- **Pin first:** `tests/unit/worker-pack-strip.test.mjs` byte parity, already the pin.
- **Risk:** med (worker URL and load order). **Collides:** no open PR touches `js/workers/` or `assets.js`.
- **Verified:** CONFIRMED as an intentional twin (header plus both function bodies). `lsp_symbols PngStrip` = 2 names, both in the worker. The page function is `_decodeStripBytes` (`lsp` does not alias them).

### 7. Ghost sample threshold is two rules

- **What/where:** `js/share/share-card-data.js:152` `timeAt` blends when `span > 1e-6`. `js/car/ghost.js:389` `timeAt` and `js/car/ghost-share.js:350` `timeAt` blend when `span > 0.1`.
- **Hurts:** the share-card chart and the in-game ghost trace interpolate the same `{s,t}` series with different floors.
- **Player impact:** a flat sample on a shared chart can sit a step away from the replay trace.
- **Shape:** record the two floors in a test. Unifying them is a behaviour choice, not this survey's carve.
- **Pin first:** one golden distance on a two-point ghost with `span` between `1e-6` and `0.1`, asserting each function's current result.
- **Risk:** low (test only). **Collides:** no open PR on these files.
- **Verified:** CONFIRMED. `lsp_definition` body on all three.

### 8. Daily share skips the preview sheet's deliver options

- **What/where:** `js/race/daily-challenge.js:181` `shareCard` calls `ShareCard.render` then `ShareCard.deliver` with no `retry`. `js/share/share-card-chips.js:141` `preview` calls `ShareCard.deliver` with `retry: true` and the blocked-sheet status line.
- **Hurts:** two orchestrators. The deliver option bag is already different (`retry`).
- **Player impact:** a blocked Web Share on the daily card has no "tap again" path the other result cards have.
- **Shape:** one `deliverCard(blob, file, { title, text, url, retry })` both call. Daily keeps its own title and its current `retry` value until someone chooses otherwise. Do not route daily through the preview dialog.
- **Pin first:** `daily-challenge` share path and `share-card-chips` blocked-share test, snapshotting `retry` on each call.
- **Risk:** med (share UX if `retry` is flipped). **Collides:** no open PR touches `daily-challenge.js` or `js/share/`. Hunt **#8328** names `share-card-chips.js:145` for the deliver return value, a different row on the same file.
- **Verified:** CONFIRMED. `lsp_callers ShareCard.render` files:true = 2 uses (daily-challenge, share-card-chips). Both deliver calls read.

## Seen, not ranked

- `G.musicEnabled` (`panel.js:194`, 13 refs / 4 files, 10 in the panel) is the stored music flag. `lazy-bundles.js:1153` and `platform-session.js:452` read it at boot and on the first gesture, then call `GameAudio.setMusicEnabled`. Same pattern as `G.soundOn`, not a stray mirror.
- Lobby room-code host/join (`lobby.js` ~1683) still has ~30 free names (`say`, `transport`, `codeWait`). Closed #7395 already left it unranked for that reason. `lobby.js` is slack 0; this is not a clean carve.
- `js/net/rendezvous.js` crypto envelope (`keyFor` / `seal` / `open`, ~166–315) is a visible second job beside HTTP `get` / `put` / `swap` (28 exports). Left unranked until `extract-module` shows a small free-name set.
- `XrBoot` has 21 exports (`lsp_outline xr-boot.js`): bundle gate, rAF hand-off, and UI mount. The probe row above is the part worth carving first.
- `xr-ui.js:96` `vrModeOn` calls `XROpts.xr()` and falls back to `localStorage apex26.xr` only when that module is missing. `XROpts` is eager. Low.
- `share-card-chips.js:6` `let size` is the session's size pick, commented as such.
- Unused share exports (`MODEL_KEYS`, `ShareCard.paint`, `PALETTE`) are dead-surface, skill `slim-bloat`.
- Aside (not a structure row): `bitmap-decode-worker.js` can post `{ type: "error" }` while `bitmap-decode-client.js` only branches on `"strip"`. Worth a bug issue of its own if it still reproduces.

## Not covered

Full bodies of `engine.js`, `spotify.js` past the outline, `panel.js` from ~740, `lobby.js` and `netplay.js` outside the sites above, `nostr.js`, `sdp.js` pack/unpack, `xr-rig.js` math, `xr-input.js` `mapFrame`. Those files are either owned by #7929 / #7934 or were outlined only.

Re-measure-by: 2027-01-03
Tools used: lsp 153 · grep 38 · read 64 · subagents 7
