# Check focused F1 Dev Tools exports

Kind: how-to

Summary: Verify each focused F1 workflow group in isolated client profiles.

Run this optional check when changing skill groups, client layouts or export manifests. Use a trusted local build because the check executes its exporter and loads the resulting skills into local clients. Run from the checkout root with Python 3.10+, the repository Node version and the target clients on PATH.

```sh
build=artifacts/plugins/f1-dev-tools
node tools/agent/build-f1-dev-tools.mjs --out "$build"
check=tests/fixtures/f1-dev-tools/focused.py
python3 "$check" "$build" --host codex --host claude --group drive
python3 "$check" "$build" > artifacts/focused.jsonl
```

Omit either selector to run every value on that axis. The check reads group names and members from the built exporter. It verifies the shared launcher, telemetry and host skills plus the declared group members. In 0.13.1 this yields 35 cases across seven groups and five clients. Drive has three skills, Career six and the other groups seven each.

Each case stages a new package in its own temporary home and working directory. Codex uses a local marketplace and the descriptions rendered by `debug prompt-input`. Claude Code validates the manifest and lists skills by the exported plugin name. Copilot, Gemini and OpenCode use the same discovery adapters as the [full package checks](../../plugins/f1-dev-tools/variants/codex/tests/hosts.py). Client settings, tokens and provider keys from the calling shell are excluded. Client startup may contact external services. This check never sends an inference prompt or connects to the game gateway.

## Reading results

Each output line is one JSON object. Exit 0 means every requested case passed. An empty or partial log without an exit status is inconclusive. Exit 1 indicates a failed check or setup error. Unknown hosts or groups produce usage errors with exit 2. Missing clients, timeouts and command failures generate a failed row and leave later clients eligible. The check omits raw prompt text and client error streams. Investigate the named client separately using the same version.

On December 15, 2026, all 35 cases passed with 0.13.1. The Drive export exposed three skills on all five clients. An invalid group was rejected. With a PATH containing only Node, the check reported both missing clients when asked for Claude and Copilot and exited 1.

The matrix measures local discovery. Keep the full package release gate, prompt routing evaluations and gameplay checks separate. Discovery does not validate billing, live inference access or legal disclosures. The private build leaves the privacy and terms links unset pending approved destinations.
