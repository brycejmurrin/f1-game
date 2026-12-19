# WebGPU (WGX) screenshot gallery

A 2026-08 snapshot from `node tools/gfx/wgx-shot.mjs --gallery --lite` on the
software WebGPU compositor path (`apex26.gfxWgxAllowSoftware=1`). Every frame:
`backend: webgpu`, `gpuErrors: 0`.

| File | Track | Camera |
|------|-------|--------|
| `montreal.png` | Montreal | orbit |
| `montreal-eye.png` | Montreal | eye |
| `singapore.png` | Singapore (night) | orbit |
| `vegas.png` | Las Vegas (night) | orbit |
| `spa.png` | Spa | orbit |
| `monaco-eye.png` | Monaco | eye |
| `bahrain.png` | Bahrain | orbit |

Manifest: [`../wgx-gallery-manifest.json`](../wgx-gallery-manifest.json).
A rerun (`npm run wgx:gallery`) writes new PNGs to `artifacts/tmp/wgx-gallery/<stamp>/` (gitignored) and
rewrites only the manifest; these files are not refreshed.
