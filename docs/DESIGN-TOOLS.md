# Free design and environment tooling

These tools extend the existing Apex workflow. They use local software and the
existing private tunnel; they do not buy credits, create plugins, or call an AI
API. Environment compute and any existing hosting plan remain separate costs.

## Set up and diagnose the environment

Install the locked development dependencies with `npm ci --include=dev` and use
`bash tools/env/install-browsers.sh` for the supported Chromium installation.
FFmpeg and Inkscape are optional system packages; the setup tool reports
missing packages rather than silently installing them. The cloud image does not
ship Blender: `bash tools/env/install-blender.sh` installs the pinned 4.2.23 LTS
(the version the crew exporters were authored with) after checking the official
SHA-256 list. Headless Workbench/EEVEE renders also need Mesa's EGL
(`apt-get install -y libegl1 libgl1 libegl-mesa0`); Cycles renders without it.

```sh
node tools/env/chat-mcp-service.mjs doctor
node tools/mcp/check-chat-contract.mjs
```

The first command reports dependency/browser readiness and optional binaries.
Credential presence does not establish authorization. The second initializes a
disposable full-gateway client, checks its schemas, upstream namespaces and
browser-release route, then calls the read-only status tool. It starts no browser.

To compare against chat, save the actual currently exposed F1 tool names as a
JSON array and pass that file to `check-chat-contract.mjs`. A configuration file
is not a host snapshot. A passing local contract is not a passing native chat call.

For an existing private tunnel profile, derive a new full-catalog profile:

```sh
node tools/env/configure-chat-mcp.mjs --source /absolute/existing.yaml --out /absolute/new-gateway.yaml --npm-cache /absolute/npm-cache
node tools/env/chat-mcp-service.mjs start --profile /absolute/new-gateway.yaml --tunnel-client /absolute/tunnel-client
node tools/env/chat-mcp-service.mjs status
# After a gateway update, restart the owned supervisor with the same profile/binary:
node tools/env/chat-mcp-service.mjs restart --profile /absolute/new-gateway.yaml --tunnel-client /absolute/tunnel-client
```

The profile generator preserves the tunnel identity and credential references,
refuses literal API tokens and output overwrites, optionally preserves a shared npm cache path, and points to this checkout's
`tools/mcp/chat-gateway.mjs`. It does not edit the original profile or app.
Stop the old runtime using its existing lifecycle owner before starting a
replacement for the same tunnel. Never run competing runtimes for one tunnel.

The service supervisor atomically owns its local startup, records Linux process
identity, and restarts an exited tunnel at most five times with bounded backoff.
Its state is under `artifacts/run/chat-mcp/`; status reports process state, not
remote usability. After startup, verify tunnel readiness using the tunnel CLI
and call status from the actual chat before claiming recovery.

For subsequent environment installation/startup, configure the non-secret paths
`APEX_CHAT_MCP_PROFILE` and `APEX_TUNNEL_CLIENT_BIN` through the environment's
supported settings. `cloud-agent-install.sh` starts the service only when the
profile variable is set (`tools/env/cloud-agent-install.sh`). Build snapshots do not preserve running processes;
the platform must execute its startup hook after boot. Managed environment
configuration remains a separate reviewed operation.

The gateway retains namespaced upstream schemas and serialized calls. Browser
modes cannot switch within a session until closed or explicitly released.
Detach the JS debugger before releasing the page. Browser ownership across
independent clients still follows the repository's occupancy and shared-lock rules.
BrowserStack is optional and is not provisioned by the free setup.

## UI inspection, accessibility and tokens

Use the existing CSS loop with optional evidence flags:

```sh
node tools/ui/css-play.mjs --screen settings --viewport 844x390 --tokens --axe --out artifacts/design-settings
node tools/ui/review-captures.mjs artifacts/design-settings/review.json
```

`--tokens` records custom properties, selected computed typography/layout values,
visible control measurements, viewport and reduced-motion state in JSON and HTML.
The report captures actual current state; it does not invent hover/disabled states.
`--axe` injects the locked local axe-core package into the same page and writes
violations, incomplete checks, passing rules and engine version. Incomplete checks
require review. Zero violations is not WCAG compliance. Continue the existing
keyboard, screen-reader, touch, focus and scrolling checks in `ui-menu-a11y`.

The review manifest includes source commit and capture environment. Add more
entries to its `shots` array with `file`, `label`, `metadata`, and optional
`before` image. Image paths are relative to the manifest and must remain within
that directory, including after symlink resolution. The bounded HTML embeds
local raster images, supports full-size viewing and a keyboard-operable
before/after slider, and needs no web service or CDN. Output belongs under
`artifacts/` or `scratch/`. Never include credentials or player saves in metadata.

## Reuse the interactive car viewer

The existing `apex_viewer` MCP tool and `tools/viewer/build-viewer.mjs` workflow
generate an HTML viewer from the game's real car and circuit geometry. Discover
the current tool schema before choosing teams or circuits. Prefer that to a
replacement car mesh. A viewer artifact does not prove a new garage runtime.

## Zero-spend room adapter

`tools/assets/procedural-room.py` is a project-specific procedural adapter,
not a claim that the separate Meshy-oriented plugin supports zero-credit jobs.
Its example uses authored primitive geometry for an engineering draft and
reserves a footprint for the existing game car.

```sh
python3 tools/assets/procedural-room.py validate tools/assets/procedural-room.example.json --out artifacts/unused
blender --background --factory-startup --python tools/assets/procedural-room.py -- plan tools/assets/procedural-room.example.json --out artifacts/room-plan
```

`plan` creates draft Blender geometry, applied Boolean arrival openings,
evaluated mesh projections for lower-room/reflected-ceiling SVGs and provenance.
Game coordinates are +Y up in metres; Blender coordinates are +Z up, with the
mapping recorded in source. The initial adapter supports south-wall door
openings; unsupported kinds fail rather than becoming decorative false openings.
Draft primitives are explicitly unfinished assets.

`compose` requires an explicit Function review with status, approver and timestamp.
`export` additionally requires Form approval before writing GLB. Record approvals
only after actual human review. Neither a rendered draft nor a successful
validator grants approval. Runtime fit, textures, lighting, collision, performance,
support, clearances and Runtime approval still gate publication. Existing Build
3D Game Rooms doctrine and review requirements continue to apply; this adapter
does not certify those checks automatically.

## Garage arrival and drive-out previz

The garage entrance (the "in" car path) is Blender-authored:
`tools/gen/blender/garage-entrance.py --write-runtime` exports sampled curves to
the generated `js/data/garage-entrance-motion.js`, which
`js/garage/entrance-motion.js` (`GarageEntranceMotion.pose`) samples on
`GarageArrival`'s timeline; contract `tests/unit/garage-entrance-motion.test.mjs`.
`js/garage/arrival.js` (`GarageArrival.pose` / `poseOut` / `poseHome`) owns the
timeline, cameras and labels, keeps an analytic in-path as the fallback when the
authored data is absent, and still poses the drive-out and after-race home
analytically. The crews are Blender-authored key tables
(`tools/gen/blender/crew-choreo.py` → `js/garage/crew-choreo.js`). To see or
redesign the analytic path and camera in Blender:

```sh
node tools/garage/arrival-poses.mjs --angle cut --out artifacts/garage-previz/poses.json
# every sequence (pit stop in, race start out, after-race home) on another camera preset:
# node tools/garage/arrival-poses.mjs --dir all --angle director --result win --out artifacts/garage-previz/poses.json
blender -b --factory-startup --python tools/gen/blender/garage-previz.py -- \
    --poses artifacts/garage-previz/poses.json --output-dir artifacts/garage-previz --render --step 2
```

The sampler runs the real `arrival.js` in a Node VM. Its "in" clip uses the
analytic fallback because the VM omits the authored entrance data. The default
`--dir both` exports the pit-stop arrival and race-start drive-out. Use
`--dir all` to add the after-race return, or `--dir home` for that return alone.
Set `--result win|podium|points|finish|dnf` to choose the after-race result
(default `win`).

Blender builds `garage-previz.blend` with one scene per exported clip.
The default creates `garage-in` and `garage-out`. The all-sequences export adds
`garage-home`, and the home-only export creates just `garage-home`.
The scenes share the `TrackPit.BAY` room and include the shutter, car proxy
with a red nose, camera keyed from eye / aim / vertical fov, and captions as
timeline markers. With `--render`, Blender renders Workbench frames at the iPhone 15
standalone landscape preset (852x393 by default). With ffmpeg on PATH, it also writes an MP4 and a contact sheet per scene
(about 100 seconds for the default pair at step 2).
Edit there, then port an analytic change into `arrival.js` (an entrance
change goes through `garage-entrance.py` and its runtime export); the
parked-pose and sampler contracts are `tests/unit/garage-arrival.test.mjs`.

## Pit crew body

Every crew figure (the articulated guides and Blender crew clips, the posed
looks, the classic mechanics and the in-race pit stop) is built from
`js/garage/crew-draw.js`, whose ring table `tools/gen/blender/crew-body.py`
authors:

```sh
blender -b --factory-startup --python tools/gen/blender/crew-body.py -- \
    --output-dir artifacts/crew-body --render --write-runtime
```

Each part is a loft of superellipse rings `[t, rx, rz, cx, cz, slot]` (slots:
overall, accent, trim, lower leg, visor, glove, sole), so the exported rings
are the mesh and one table dresses every team. The script asserts the figure
against ANSUR II male medians (computed from the measured public CSV,
https://www.openlab.psu.edu/ansur2/) plus overall bulk, refuses an
out-of-range part, and with `--render` writes front / three-quarter / side /
back Workbench stills and a sheet. Part frames and lengths are
`GarageCrewMotion`'s (THIGH 0.43, SHIN 0.44, ARM 0.30), so motion clips are
unaffected; the contract is in `tests/unit/garage-crew.test.mjs`.

## Validate and optimize glTF

```sh
node tools/assets/gltf-check.mjs artifacts/room-export/room.glb --out artifacts/room-export/validation.json
node tools/assets/gltf-check.mjs artifacts/room-export/room.glb --out artifacts/room-export/optimization.json --optimize artifacts/room-export/optimized.glb
```

Khronos validation includes external local resources through a path-contained
callback. Remote URLs, traversal and escaped symlinks fail. Configurable total
byte, triangle and texture-dimension budgets are reported with hashes and the
validator's errors/warnings. Unsupported extension evidence is retained.
Optimization writes a separate file, runs only deduplication/pruning and validates
again. Required extensions without registered codecs fail explicitly. There is no
automatic Draco/KTX compression or unsupported runtime assumption.

## Route and verify

Use `mcp-probe` for attachment/readiness, `css-play` for layout/token evidence,
`ui-menu-a11y` for axe plus manual interaction checks, and `asset-pack` for asset
validation/procedural-room tooling. `playwright-probe` owns viewer/camera capture;
`check-changes` owns the test ladder. Reuse the existing reviewer, verifier and
worker agents; the parent remains the only browser owner. Sites publication is
its own workflow, after the relevant review gates.

Contract regression checks are in `tests/unit/free-design-tools.test.mjs`, in the
`test:agent-contract` group of `tests/groups.json` (not in the `toolingFast` list).
They are not browser or GPU evidence.

## Upstream references

- [axe-core API](https://github.com/dequelabs/axe-core/blob/develop/doc/API.md), MPL-2.0.
- [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk), MIT.
- [Khronos glTF Validator](https://github.com/KhronosGroup/glTF-Validator), Apache-2.0.
- [glTF Transform SDK](https://gltf-transform.dev/concepts) and [functions](https://gltf-transform.dev/functions), MIT.
- [Blender mesh API](https://docs.blender.org/api/current/bpy.types.Mesh.html),
  [Boolean modifier](https://docs.blender.org/api/current/bpy.types.BooleanModifier.html),
  [glTF exporter](https://docs.blender.org/api/current/bpy.ops.export_scene.html).

Dependencies are pinned in package-lock.json. The room adapter was checked
against a Blender 4.3.2 install for Exact Boolean support and the glTF operator
when it was written; the pinned install is now `tools/env/install-blender.sh`'s
4.2 LTS, and the installed API is authoritative over online documentation.

### Two-worker Bahrain pilot

The first accepted hosted deployment used the Apex 1.19.0 checkout
`5375bf6a6263a0717c0f0cd474df64ead173791d`, the gateway changes recorded in
`54a45deec9`, and private plugin 1.0.6. The hosted and native catalogs listed
157 tools. Acceptance verified simultaneous Bahrain capture and debugger
pause, rejection of a stale receipt, capture cancellation followed by
debugger resume, and sequential Playwright and Chrome DevTools checks.
Both workers finished idle. The hosted connector did not expose comparable
schema digests.

The existing private app keeps one stdio gateway and tunnel client. The debugger
runs beside that gateway. The capture worker runs the pinned Apex checkout as
a loopback HTTP service. A separate SSH forward on the gateway host connects
its loopback port `13713` to the worker's loopback port `3713`. Use a pinned SSH
host key and authorize the forward key only for `127.0.0.1:3713`. The worker
keeps its own browser lock, job receipts and evidence directories.

The user-service templates are in [deployment/f1-pilot](deployment/f1-pilot/).
Set `CAPTURE_WORKER_SSH=ubuntu@<tailnet-host>` in
`~/.config/f1-capture-pilot/forward.env` on the gateway host.

1. On the capture host, install the checkout dependencies and Playwright
   Chromium with its OS dependencies. Run
   `node tools/mcp/apex-tools-mcp.mjs serve-http` from the pinned checkout under
   a user service, with `APEX_MCP_HTTP_PORT=3713`.
2. Run a single supervised SSH forward on the gateway host, using
   `-NT -L 127.0.0.1:13713:127.0.0.1:3713` and
   `ExitOnForwardFailure=yes`. Check the forwarded `/healthz`.
3. Enable the pilot with
   `APEX_CAPTURE_WORKER_URL=http://127.0.0.1:13713/mcp` in the existing gateway
   service. Set `APEX_CAPTURE_WORKER_CHECKOUT` to the capture worker's full
   deployed Git SHA when upgrading the worker. Check that both workers are idle before restarting the existing
   service. Keep the existing profile, app, and tunnel identity.
4. Call `f1_pilot_health` for read-only readiness. On the debugger worker, pass
   the idle, unowned browser receipt as `ifOwner` to start debug Chrome. Take
   the new receipt after start and pass it as `ifOwner` when attaching.
   Read a fresh receipt after attaching and use it for pause, resume and detach.
   Read it again after detach for stop and release. A stale receipt rejects the
   action. If direct Chrome status reports a live browser, leave it with its
   owner. If the status sources disagree about teardown, keep the lease until
   a fresh check agrees that cleanup is complete.
5. Use a fresh request ID for each capture start and recover a lost response
   with `f1_pilot_capture_status {requestId}`. Route image retrieval and
   cancellation by the original job ID. Use a separate chat for debugger
   ownership and verify the two workers' terminal state after overlap.

To roll back, stop admitting pilot work, drain it, and verify both workers are
idle. Remove the pilot environment setting and restore the previous gateway
source. Restart the existing tunnel service in place and verify the original
catalog before stopping the independent SSH forward and worker units.
