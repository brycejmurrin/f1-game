# A report from a phone: the evidence ladder and the GPU census

Load from SKILL.md when the defect was seen on a real device (iPhone, Safari,
a Mac) rather than in a container probe.

The owner's device path is TLX on WebGPU (Metal), `THREE PATH: WEBGPU`
(memory `bryce-iphone-tlx-webgpu`). Container probes pin `apex26.tlxForceGL=1`
(`.claude/rules/render-tlx.md`), so they never exercise that path.

## Ladder, cheapest first

1. Ask for the on-device overlay: open the game with `?gfxdebug=1` (or set
   `apex26.gfxDebug="1"`) and paste its Copy line (`js/perf/gfx-debug-overlay.js`).
   Free, and it is the reporter's device: read the backend, the
   `three api=… pin=… soft=…` row (which TLX leg bound) and `gpuErrors`.
2. `gpu-census.yml` on `macos-latest`: a real GPU, but **Chromium/Dawn on Metal,
   not WebKit/Safari** (read its `path:` row and the Verdict step). A green census
   does not clear a WebKit-only failure (derivative uniformity, `uncapturederror`,
   the `var<private>` cap: the "Five WGSL rules" in `.claude/rules/render-wgx.md`).
3. A real iPhone Safari: the opt-in `browserstack` MCP (`claude --mcp-config tools/mcp/browserstack.mcp.json`; `docs/AGENT-SURFACE.md`; real iOS
   devices, outward and metered).
4. A software probe here: WGSL/pipeline validation only (`docs/ARCHITECTURE.md`
   §Boot evidence).

## Requesting the census

A worker cannot dispatch it: `bash-guard.sh` refuses every `/actions/` write but the orchestrator's, and the
orchestrator dispatches `gpu-census.yml` only on the deploy branch. On your own `claude/**` or `cursor/**` branch,
edit `.github/gpu-census-request.json` (the inputs: `images` `macos-latest`, `track`, `tod`, …, plus the request-only
`leg`, `lf_*`, `lrm_*`; bump `rev` so the file changes), commit it in its own commit and push: the push runs the
census on THAT branch's tree (a request that arrived by merge is skipped). One census run per branch: a second
queues, a third replaces it, so send A/B arms one after the other. Then read the run's Verdict step.

`ci.yml` with `renderer_macos: true` runs by itself on a READY PR whose diff selects the `renderer` group; on a
draft, add `needs-orchestrator` plus one comment naming the branch and the input (the orchestrator may dispatch
`ci.yml` on any ref, skill `steward` §CI).
