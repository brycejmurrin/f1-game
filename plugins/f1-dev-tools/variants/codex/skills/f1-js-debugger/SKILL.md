---
name: f1-js-debugger
description: "Use when debugging Apex 26 breakpoints, logpoints or Node probes."
---

# JavaScript probes

Read `.claude/skills/js-debugger/SKILL.md` and AGENTS.md locally. For callers use [navigation](../f1-code-nav/SKILL.md). For probes verify executable line, revision, [host](../f1-dev-tools/references/host.md), schema and ownership. Log gateway timeouts. Label separate local fixtures by revision.

VM control via `debugger_node_test`
```json
{"file":"tests/fixtures/js-debugger/vm.fixture.mjs","probes":[{"file":"tests/fixtures/js-debugger/vmlib.fixture.js","line":4,"expression":"x"}],"maxValues":3}
```

Run `node --test --test-name-pattern="R4: a probe hits" tests/unit/js-debugger-node.test.mjs` locally. Verify exit, binding, six hits across three contexts and capped cross-context samples. Use minimal relevant fixtures. Start unconditional. For zero hits check binding and trigger before conditions.

Only parents may use browsers they own. Check `debugger_state` first (`probe:false` reports local state only). Verify target responsiveness separately. Prefer bounded `debugger_collect` logpoints (URL, line, side-effect-free expression). For `debugger_break` supply breakpoints, reproducible trigger and auto-resume. Respect owner and pause tokens. In finally resume and detach only your session, checking cleanupErrors. Report location, trigger, hits, minimal redacted observations and cleanup.
