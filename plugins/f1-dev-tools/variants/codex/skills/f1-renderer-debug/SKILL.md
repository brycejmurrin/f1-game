---
name: f1-renderer-debug
description: "Use when asked to diagnose black canvases, shader failures, WebGPU device loss, WebGL fallback and missing shadows in Apex 26 (brycejmurrin/f1-game)."
---

# Renderer debug

Read `.claude/skills/renderer-debug/SKILL.md` in the checkout. Follow [host guidance](../f1-dev-tools/SKILL.md). Check `apex_status`, revision and `apex_job_start` support before hosted work. Keep one browser owner.

Capture requested backend, actual renderer, adapter, viewport, first console error and visible canvas. Check the applicable render rules before changes.

1. Inspect renderer_probe support and preview {"kind":"renderer_probe","track":"monza","backend":"three","cam":"park","dryRun":true}. Use the supported schema for the target backend. Poll the started job and inspect state.json.
2. Separate boot failure, silent fallback and a bad rendered frame. Compare the same camera and scene with a known working backend. For WGSL validation use node tools/gfx/wgx-validate.mjs --static in the checkout.
3. Report the first failing shader or pass and matching images. SwiftShader evidence establishes compatibility only. Leave device-specific Metal and VR claims open without device evidence.
