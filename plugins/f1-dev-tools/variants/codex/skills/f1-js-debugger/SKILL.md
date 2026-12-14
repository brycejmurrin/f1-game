---
name: f1-js-debugger
description: "Use when debugging Apex 26 breakpoints, logpoints or Node probes."
---

# Inspect JavaScript execution

Read `.claude/skills/js-debugger/SKILL.md` and AGENTS.md in the target checkout.

Use [code navigation](../f1-code-nav/SKILL.md) for static callers. For execution evidence locate an executable line in the matching revision. Check [host readiness](../f1-dev-tools/references/host.md), tool schema and ownership. If the gateway times out, record the failure. Run a local fixture separately and label its revision.

For a browser-free control call `debugger_node_test` with
```json
{"file":"tests/fixtures/js-debugger/vm.fixture.mjs","probes":[{"file":"tests/fixtures/js-debugger/vmlib.fixture.js","line":4,"expression":"x"}],"maxValues":3}
```
For the local binding control run `node --test --test-name-pattern="R4: a probe hits" tests/unit/js-debugger-node.test.mjs`. Samples may span contexts. Check exit status, binding, six hits across three contexts and capped samples. For project tests substitute the smallest relevant fixture. Start unconditional. On zero hits verify binding and trigger before adding conditions.

Only the parent may use a browser it owns. Check `debugger_state` first. With `probe:false` this reports local session state only. Verify target responsiveness separately. Prefer bounded `debugger_collect` logpoints with url, line and a side-effect-free expression. For a stop use `debugger_break` with breakpoints, a reproducible trigger and resume enabled. Honor current owner and pause tokens where required. Resume and detach your own session in finally, checking cleanupErrors. Report location, trigger, hit count, minimal redacted observations and cleanup status.
