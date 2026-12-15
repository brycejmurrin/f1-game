---
name: f1-multiplayer-debug
description: "Use when Apex 26 VS FRIEND pairing, WebRTC or ICE fails."
---

# Multiplayer debug

Read `.claude/skills/multiplayer-debug/SKILL.md` and [host rules](../f1-dev-tools/references/host.md). Verify `apex_status` and revision before hosted work. Use one browser owner.

Collect both peers' status and timing before resetting a lobby. Use only authorized clients. Redact room codes, invite links, addresses and credentials from evidence.

1. Generate the read-only expression with node tools/net/triage-snapshot.mjs --page-expr. Inspect game lobbyPairs and net logs or pad state and status. Analyze each saved snapshot locally with node tools/net/triage-snapshot.mjs --from <file>.
2. Separate invite parsing, signalling, candidate exchange, ICE selection, data channel and game state. STUN-only success cannot prove a TURN relay. Record the selected pair type without raw candidates.
3. For divergence compare tick and event order. Each peer owns its car and the host owns AI and race control. Report the last shared event, first mismatch and evidence missing from either side.
