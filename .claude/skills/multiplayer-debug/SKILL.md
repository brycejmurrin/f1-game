---
name: multiplayer-debug
description: "Use when VS FRIEND or phone-as-controller breaks/lags: pairing, invite links, QR/room codes, WebRTC, signalling, TURN/ICE, lobby flow, or rival desync. Not for: steering once paired → input-controls; AI rivals → ai-racecraft; lobby layout → ui-menu-a11y."
---

## Overview

Multiplayer has local authority for the player's own car: each peer owns itself,
the host owns AI plus race control, and the wire carries state/events rather than
host corrections.

## First evidence (every "never connects")

1. Capture BOTH sides before classifying, one snapshot per side: `node tools/net/triage-snapshot.mjs --page-expr`
   prints the game page's expression (`__apex.logs({ns:"net"})`, `lobbyPairs()`, …), `--page-expr --pad` the
   `controller.html` one (`__apexPad.state()` plus `#status`). Run each via mcp-probe `evaluate_script` (parent
   only), save the JSON, then `--from <file>` once per file names the layer and whether TURN is STUN-only.
   Editing the tool: `node --test tests/unit/net-triage-snapshot.test.mjs` (not in `test:net-unit`).
   A real iPhone peer gives no snapshot (the phone bridge deny-lists lobby / net): its only evidence is the lobby
   or pad `#status` text, which you ask the user for; classify the local side alone with `--from`.
2. TURN is NOT configured by default. `js/net/ice.js` ships `TURN_API = ""` (honest STUN-only);
   a relay exists only through `localStorage` `apex26.turnApi` (your credentials URL), `apex26.turn`
   (one static server) or the opt-in `apex26.freeTurn` (measured dead; the ice.js comment says
   why). A guest behind carrier/symmetric NAT on STUN-only never connects: check the TURN config
   before anything in `sdp.js` ([references/workflow.md](references/workflow.md) step 6).

## Scope

Covers the VS FRIEND wire end to end (lobby, signalling, ICE/TURN, replication, countdown sync, build handshake) and
the phone pad that joins over it. Beyond the description's neighbours: single-player physics and AI belong elsewhere
unless host authority changes what a guest sees; caution logic is `race-incidents-control`. Tests that must not touch
a real network use the in-page loopback transport (workflow.md step 2).

Symptom to trace (all in [references/workflow.md](references/workflow.md)):

- Connected but no second car → "Rival never appears". Second car frozen → "Rival never moves".
- "Build mismatch" with both on the live build → "Build mismatch" section.
- Both race but disagree on laps, finishers or flags → "Rivals desync".

## Quick Reference

Module roster (`js/net/*`) and the `__apex` net/lobby hook table →
[references/modules-hooks.md](references/modules-hooks.md). Primary inspector: `__apex.net()`.

Hook names drift: `__apex.agentHelp()` is the live manifest.

Commands:

```sh
npm run test:net-unit                                  # node, no browser: the wire logic, run first; a red file
#   that is also red on the deploy tip (origin/claude/f1-game-project-26h3ng) is not yours: name it, don't chase it
# browser `net` specs: PR CI only (rules 5, 10). tools/net/rtc-e2e*.mjs boot Chromium: parent session only
node tools/net/rtc-e2e-3p.mjs --relay --turn=turn:host:port,user,pass   # relay-only ICE; a bare rtc:e2e-3p-relay has no TURN and proves nothing
# Room-code / relay diagnosis (not a package.json dep — install on demand):
npm i --no-save ws @noble/curves
node tools/net/nostr-probe.mjs
```

Read first:

- `docs/MULTIPLAYER.md`
- `docs/DEBUG-HOOKS.md` §Scenario setup, `net()` through `turnProbe()` (or `apex://debug-hooks`).

## Load on demand

- Phone pairing, corporate NAT, TURN over TCP, nostr-probe → [references/phone-nat.md](references/phone-nat.md).
- Layer-classify workflow, loopback-first, QR routes, ICE/TURN (incl. pair up but channel never opens), build mismatch, rivals desync, three-player star, common mistakes → [references/workflow.md](references/workflow.md).
