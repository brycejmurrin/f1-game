---
name: f1-multiplayer-debug
description: "Use when asked to troubleshoot VS FRIEND pairing, phone controllers, QR invites, WebRTC signalling, ICE, TURN and rival desync in Apex 26 (brycejmurrin/f1-game)."
---

# Multiplayer debug

Read `.claude/skills/multiplayer-debug/SKILL.md` in the checkout. Follow [host guidance](../f1-dev-tools/SKILL.md). Check `apex_status`, revision and `apex_status` support before hosted work. Keep one browser owner.

Collect both peers' status and timing before resetting a lobby. Use only authorized clients. Redact room codes, invite links, addresses and credentials from evidence.

1. Generate the read-only expression with node tools/net/triage-snapshot.mjs --page-expr. Inspect game lobbyPairs and net logs or pad state and status. Analyze each saved snapshot locally with node tools/net/triage-snapshot.mjs --from <file>.
2. Separate invite parsing, signalling, candidate exchange, ICE selection, data channel and game state. STUN-only success cannot prove a TURN relay. Record the selected pair type without raw candidates.
3. For divergence compare tick and event order. Each peer owns its car and the host owns AI and race control. Report the last shared event, first mismatch and evidence missing from either side.
