---
name: f1-asset-pack
description: "Use when checking PBR material layers, corrupt textures, GLB models or matTexMix in Apex 26."
---

# Asset pack

Read `.claude/skills/asset-pack/SKILL.md` in the checkout. Follow [host guidance](../f1-dev-tools/SKILL.md). Check `apex_status`, revision and `apex_capture` support before hosted work. Keep one browser owner.

Pin the scene, MAT layer, backend and lighting. In a disposable session compare the shipped pack with __apex.matTex(0), then restore the initial blend. Compare matching GLX, TLX or WGX views when available.

For a model run node tools/assets/gltf-check.mjs <file.glb> --out scratch/model.json with a fresh output name. Check shell consistency with node tools/gen/gen-shell.mjs --check. Leave baking to the asset owner. Report missing files, bad layer indices and renderer differences.
