# Fleet cloud environments — setup script (2026-12-01)

Summary: both fleet cloud environments (worker W, orchestrator I) carry one setup script that installs node_modules at container build; the platform checkpoints it

Kind: how-to · Re-measure-by: 2027-03-01

Asked by Bryce 2026-12-01 ~05:10Z: record the environment setup in the repo so later sessions know it exists.

## Update 2026-12-18: account h-2026-12-12 (H and Full Access)

Asked by Bryce 2026-12-18 ~20:30Z ("check out environment setup and make sure this account is properly setup",
then "fix all"). Read from an orchestrator session in H; `tests/data/fleet-roles.json` `h-2026-12-12` matches
`list_environments` (H orchestrator, Full Access worker).

- **Cursor:** the legacy `CURSOR_API_KEY` answered 401 while `CURSOR_API_TOKEN_A` and `CURSOR_API_TOKEN_B` answered
  200, and `vendor-doctor.mjs` probed only the legacy name, so it read "Cursor is broken". The doctor now probes
  every bound Cursor key (`keys` in its row). On H, on Bryce's approval cards: `CURSOR_API_KEY` removed and
  `APEX_CURSOR_ACCOUNT=a` set, so a `cursor-agents.mjs` call with no `--account` uses account A.
- **Codex:** H holds a saved sign-in (`APEX_CODEX_AUTH_JSON_B64`), but nothing wrote it to its home, so every fresh
  container read as signed out. `node tools/env/codex-login.mjs --restore` writes it (the default mode does too);
  `codex-launch.mjs` and the doctor run `codex` with `CODEX_HOME` set to that home. H now sets
  `APEX_CODEX_HOME=/root/.codex-apex`. The setup script cannot do the restore: it cannot read environment variables.
- **Not changed:** Full Access is editable only from a session running in it; its repository list names
  `brycejmurrin/f1-game` only.

## Update 2026-12-07: both accounts in one file

The two tables below belong to two different Claude accounts, and each account's ids are "not found" on the
other. Bryce, 2026-12-07 ~17:05Z: "let's have it mention both depending on which Claude account".
`tests/data/fleet-roles.json` now lists each account under `accounts` (`fullaccess-h`, the `default`, and `w-i`),
and `tools/ci/lib/roles.mjs` picks one: `--account <key>`, else `APEX_ACCOUNT`, else the account whose ids include
`APEX_ORCH_ENV` (I sets it to its own id), else the default. That day an orchestrator in I read the old flat file,
launched into Full Access and got "not found" six times, then launched six hunters into W.

## Update 2026-12-03: H and Full Access

Bryce started an orchestrator from his phone on 2026-12-03 07:11Z. On that account the W and I ids
below do not resolve: `list_environments` shows Default, m, Q, Y, H, Full Access, 2, Meh and Test,
and `create_session` into W failed "not found". At 07:30Z he picked:

| role | environment | why |
|---|---|---|
| `worker` | Full Access | unrestricted network, no `APEX_ROLE`; setup script runs `npm ci` (added ~07:35Z, below) |
| `orchestrator` | H | unrestricted network, `APEX_ROLE=orchestrator`; setup script installs the Codex/Cursor/Grok CLIs |

H's setup script gained the `npm ci` step below (Bryce's approval card, 2026-12-03 ~07:31Z), so it now
runs the vendor CLI installs first, then the repo install. A session launched into H inherits
`APEX_ROLE=orchestrator`, so only the orchestrator runs there. The 07:24Z PR sentinel launched into H
was stood down for that reason.

Full Access got the `npm ci` setup script at ~07:35Z from a session running in it
(`session_01BEw9UFPVuzzsV8dWjNM7Wm`), on Bryce's approval card. `update_environment` edits only the
environment the calling session runs in. Its dry run from the checkout's parent exited 0 and added 170
packages.

Evidence from fresh containers (platform `env_manager_log`, UTC):
- **H**, `session_01BEw9UJ6K8yxuU57kvN3s41`:
  - clone 07:34:41–07:35:02;
  - "Running setup script" 07:35:02 → "Setup script completed" 07:35:20, with output "ensure-built:
    js/track/circuit-meta.js built (missing)" and "added 170 packages in 3s";
  - then "Starting Claude Code";
  - "Saving setup for next time" (building checkpoint);
  - `codex`, `cursor-agent` and `grok` present;
  - no `artifacts/session-install.log`; SessionStart "node_modules: fresh".
- **Full Access**, `session_01BEw9UJuCS7aHoBbvMiMz8S`:
  - clone 07:35:55–07:36:09;
  - "Running setup script" 07:36:09 → "Setup script completed" 07:36:13, with the same output and
    "added 170 packages in 4s";
  - then "Starting Claude Code";
  - checkpoint saved.

`tests/unit/agent-scope-hooks.test.mjs` read `APEX_ROLE` from the process. Run in an orchestrator
environment, its Cursor shell-guard case let `config-ok` through and failed (1 of 10). It now pins the
role off, as the file's other guard cases already do.

## Update 2026-12-07: account w-i (W and I again)

On account `w-i`, W and I resolve again; H and Full Access do not exist there (#9062 adds per-account roles).
Asked by Bryce 2026-12-07 ~18:10Z ("investigate and fix all and cleanup our environment"). Changed on I, on his
approval card:

- Setup script: it now installs the Codex (`npm i -g @openai/codex`), Grok (`x.ai/cli/install.sh`) and Cursor
  (`cursor.com/install`) CLIs, each step allowed to fail on its own line. Then it runs the `npm ci` and
  `ensure-built` step. The script ran clean from the checkout's parent in this container. It is unproven on a
  fresh I container until the next session starts there.
- Variables removed: `FLEET_A_OAUTH_TOKEN`, `APEX_A_RELAY_URL` and `APEX_A_RELAY_TOKEN` (account-A relay, unused).
- `tools/ci/vendor-doctor.mjs`: Grok 1.0.x prints "You are using XAI_API_KEY" when signed in by key. The
  environments hold the key as `GROK_API_KEY`, so the doctor passes it to the CLI as `XAI_API_KEY`.

Findings (vendor-doctor, 2026-12-07 ~18:20Z; installed codex-cli 0.174.0, grok 1.0.104, cursor-agent
2026.12.04):

| vendor | state | fix |
|---|---|---|
| Cursor | `CURSOR_API_KEY` answers 401 | Bryce replaces the key |
| Codex | CLI present, not signed in | `OPENAI_API_KEY`, or `APEX_CODEX_AUTH_JSON_B64` + `APEX_CODEX_HOME` |
| Grok | key 200, CLI signed in | add `XAI_API_KEY` (the CLI's own name) to drop the alias |
| Claude Managed Agents | no `ANTHROPIC_API_KEY` / `APEX_CLAUDE_AGENT_ID` | only if wanted |

The `cursor.com/install` script also links `~/.local/bin/agent` to Cursor's CLI. Grok Build 1.0.x has no
`cloud` subcommand, so the `grok-cloud` provider of `apex_harness_sessions` (which expects 2.x
`grok cloud list --format json`) reports a version error.

The tables and evidence below record the 2026-12-01 W and I environments.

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
