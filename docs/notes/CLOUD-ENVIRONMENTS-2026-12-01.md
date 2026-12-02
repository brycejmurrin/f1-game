# Fleet cloud environments — setup script (2026-12-01)

Summary: both fleet cloud environments (worker W, orchestrator I) carry one setup script that installs node_modules at container build; the platform checkpoints it

Kind: how-to · Re-measure-by: 2027-03-01

Asked by Bryce 2026-12-01 ~05:10Z: record the environment setup in the repo so later sessions know it exists.

## The roles

`tests/data/fleet-roles.json` maps each fleet role to its environment. Fleet code names an
environment by **id** through that file (read via `tools/ci/lib/roles.mjs`), never by name: two
environments were once both named "I".

| role | environment name | id | hosts |
|---|---|---|---|
| `worker` | W | `env_01AS7gFBcJZfqvwrYmGZhwHz` | every launched worker session |
| `orchestrator` | I | `env_01T3kL7W7688bnn8RpTx8GsY` | the orchestrator and its successor (`APEX_ROLE=orchestrator`) |

## The setup script (identical on both)

Saved as one line; here one line per statement:

```sh
if [ -d f1-game ]; then
  (cd f1-game && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --no-audit --no-fund && node tools/gen/ensure-built.mjs --quiet) || echo "setup: install failed; the SessionStart hook retries"
fi
```

What it does:

- `npm ci` installs `node_modules` (Chromium is pre-installed in the image, so no browser download).
- npm's `prepare` script already sets `core.hooksPath` and runs `ensure-built`, so the explicit
  `node tools/gen/ensure-built.mjs --quiet` is a cheap repeat that builds the `BUILT_PATHS` files.
- The SessionStart hook (`session-start.sh`) keeps its bounded 120 s `npm ci` as the fallback, logged
  to `artifacts/session-install.log` only when it has to install.
- After the script the platform saves a checkpoint ("Saving setup for next time"), so later sessions
  in that environment restore with `node_modules` already installed and skip the install.

## Changing it

- Bryce: claude.ai/code → the environment → Edit → Setup script.
- A session running IN that environment: `update_environment`, which shows Bryce an approval card.

Rules:

- Never a secret in the script or in an environment variable: both are stored and shown in plain text.
- The script runs only when a container is built fresh, not on a resume.
- A failing script blocks the session from starting; hence the `|| echo`.
- Name environments by id via `fleet-roles.json`, never by name.

Left out: Mesa llvmpipe. Tested 2026-12-01: a Monza race read 60.2 fps on SwiftShader and llvmpipe
alike, so the `apt-get` step buys nothing here
([LOCAL-LLVMPIPE-2026-10-26.md](LOCAL-LLVMPIPE-2026-10-26.md)).

## Evidence (2026-12-01, UTC)

- **I** (`env_01T3kL7W…`): script saved 04:58Z. Fresh session `session_017YzwxzhB1s6dGCcZqTRNXd`,
  platform `env_manager_log`: clone 05:03:10–24Z, "Running setup script" (`npm ci` "added 170 packages
  in 3s"; `prepare` built `js/track/circuit-meta.js`) → "Setup script completed" 05:03:28Z →
  "Starting Claude Code"; no `artifacts/session-install.log`; SessionStart "node_modules: fresh".
  Second session `session_017Yzwxwatey7L4yLDnXS2jR` (booted ~05:06:25Z) had `node_modules` stamped
  05:03:30Z: restored from the checkpoint, no install.
- **W** (`env_01AS7g…`): before, sessions restored an 11-30 snapshot (stale `session-install.log`).
  Script saved ~05:06Z on Bryce's approval card; the ENV TEST W session
  `session_017YzwxvxHkBbUL3XvajuiKM` rebuilt the checkpoint: PASS. Booted ≈05:06:48Z;
  `node_modules/.package-lock.json` stamped 05:07:56.96Z (~68 s after boot, before Claude started);
  `circuit-meta.js` 05:07:57Z; no `artifacts/session-install.log`; SessionStart "node_modules: fresh …
  orchestrator: no"; `core.hooksPath` `.githooks`. Platform log: "Saving setup for next time" with
  `expected_steps` provision, clone, setup_script, start_cc.
- **W, third proof**: this note's own worker session (started on W) reported SessionStart
  "node_modules: fresh" and has no `artifacts/session-install.log`: the hook did not need to install.
