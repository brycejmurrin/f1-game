---
name: f1-asset-pack
description: "Use when checking Apex 26 PBR textures, matTexMix layers or GLB models."
---

# Asset pack

Read `.claude/skills/asset-pack/SKILL.md` and [host rules](../f1-dev-tools/references/host.md). Verify `apex_status`, revision and `apex_capture` before hosted work. Use one browser owner.

Pin the scene, MAT layer, backend and lighting. In a disposable session compare the shipped pack with __apex.matTex(0), then restore the initial blend. Compare matching GLX, TLX or WGX views when available.

For a model run node tools/assets/gltf-check.mjs <file.glb> --out scratch/model.json with a fresh output name. Check shell consistency with node tools/gen/gen-shell.mjs --check. Leave baking to the asset owner. Report missing files, bad layer indices and renderer differences.
