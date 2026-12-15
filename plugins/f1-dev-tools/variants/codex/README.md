# F1 Dev Tools (Codex account package)

This is the private ChatGPT/Codex account build of F1 Dev Tools. Do not edit a built copy. Edit the repository's shared
base `plugins/f1-dev-tools/` or this overlay, `plugins/f1-dev-tools/variants/codex/`, then rebuild with
`node tools/agent/build-f1-dev-tools.mjs`. The build copies the base and then this overlay. It writes
`.codex-plugin/plugin.json` from `plugin.json` and checks every link.

## Editing the installed plugin in Codex

Codex can edit an installed plugin in place, and it bumps the version on each edit, so the edited copy lands in a new
`~/.codex/plugins/cache/<marketplace>/f1-dev-tools/<version>/` folder. Bring that edit back to the repository at once:

```sh
node tools/agent/build-f1-dev-tools.mjs --pull --dry-run   # what would change; the newest version folder by default
node tools/agent/build-f1-dev-tools.mjs --pull             # write it; or --pull <dir> for another copy
```

Every build writes `.f1-build.json`, each shipped file's hash and source. The pull merges against it: a file changed
only in the install goes back to the overlay or, flagged `SHARED`, to the base that the Claude and Cursor package also
reads; an added file goes to the overlay; a deleted one is deleted at its source; a file changed on both sides is a
`CONFLICT` it leaves alone. The new version and any description, interface or app change go into this `plugin.json`,
never an author email. A copy with no stamp, such as the original zip install, is refused. Then commit and open a PR as
for any edit, and rebuild and reinstall so the next Codex edit starts from the stamped build.

In a Codex session on this checkout it is automatic: `.codex/hooks.json` runs `.codex/hooks/plugin-pull.sh`
(`build-f1-dev-tools.mjs --hook`) after every `apply_patch` and shell call. When the call touched the f1-dev-tools
plugin cache or ran `codex plugin add`, it pulls at once and tells the model what it wrote, so the session commits it.
It never blocks, and Codex runs it only after `/hooks` trusts the changed hook.

## Apex pull request and orchestration roles

- [F1 PR review](skills/f1-pr-review/SKILL.md) for exact-head advisory review.
- [F1 PR steward](skills/f1-pr-steward/SKILL.md) for ownership, CI and landing of one PR. Manual only: invoke it as `$f1-dev-tools:f1-pr-steward`.
- [F1 orchestrator](skills/f1-orchestrator/SKILL.md) for LIGHT, FULL, native worker assignments and parent Goals. Manual only: invoke it as `$f1-dev-tools:f1-orchestrator`.

The two manual-only skills set `policy.allow_implicit_invocation: false` in `agents/openai.yaml`. Codex leaves them
out of the implicit skill list, and an explicit `$` mention still works.

## Cloud environment route

Use the existing F1 Cloud MCP 1.19 App connection first. This account package declares no local stdio servers and does not require a desktop process launcher. The bridge scripts are optional executor helpers, not startup requirements.

1. Discover actual exposed tools; names can carry the host prefix `mcp__codex_apps__f1_cloud_mcp_1_19_`. Match the suffix and inspect its input schema.
2. Call the exposed `apex_status` before workspace/browser work. Use `apex_help` for schemas, `apex_catalog` for IDs and `apex_doctor` for prerequisites. Use hosted apex-lsp, js-debugger, and one of the hosted browser routes as needed.
3. When a managed executor is attached, read Cloud Environment runtime guidance and check its status. In this environment the intended checkout is `/workspace/f1-game`; verify its identity and read AGENTS.md before edits. Browser localhost URLs refer to the environment hosting that browser, not the user's desktop.
4. Prefer the connected gateway over launching duplicate MCP or tunnel processes. Use checkout CLI fallbacks only for missing capabilities, with an explicit checkout path. Bootstrap only when prerequisites are missing; do not require bootstrap before a working hosted read-only call.
5. Browser work must follow checkout occupancy and locking rules. Close/release the active gateway browser before switching browser modes. Save evidence under checkout artifacts/ or scratch/.
6. If tools are absent or unauthorized, report the specific missing connection. Installing skills cannot authorize or create a tunnel. A saved release, successful host calls and rendered behavior are separate checks.

The app binding lives in `.app.json`. Codex reads it for this Legacy-format and marketplace install; a locally installed
Agent Plugin ignores it. The UI, garage, profiling, camera and replay references and the `browser.js`/`compare.mjs`
helpers come from the shared base unchanged.

## Codex workflow

Use the coordination skill's [Codex workflow](skills/f1-agent-coordination/references/codex-workflows.md) for native task delegation, bounded work ownership, job/observer states and evidence handoffs. Readiness detects exposed operations without certifying service authorization. Optional controls do not disable a usable core native team.

## 0.3.26

- Built from the repository: the shared references and helpers now come from the base, which fixes the stale
  `browser.js` weather check.
- F1 orchestrator and F1 PR steward are manual only.
- The role skills follow the repository's current rules: scoped orchestration, the lease and adoption rules, D-065 and
  D-067.
- The manifest no longer carries a contact email.
- `--pull` takes an edit made in Codex's installed copy back to the repository.

## 0.4.0

The [project workflow table](skills/f1-dev-tools/SKILL.md) links ten focused gameplay, diagnostics and verification skills. The camera workflow uses the existing standalone skill or its checkout source. Cloud MCP 1.19 provides the tools through the existing App connection.

When a project skill changes, compare its instructions with the matching Codex workflow. Review any changed examples against the live schema. After reconciling differences, update the reviewed SHA-256 in tests/unit/f1-dev-tools-codex.test.mjs using the digest printed by the test. Run `node --test tests/unit/f1-dev-tools-codex.test.mjs` and `node tools/agent/build-f1-dev-tools.mjs --check`. These checks cover the source and built package. Verify the saved account release separately.

## 0.5.0

The project workflow table now covers twenty checkout skills. Host selection, diagnostics and task lifecycle instructions load on demand. For the project routes, use the named tool after checking its live schema. Use checkout commands for circuit audits, texture checks, saved input samples and installed-client lifecycle evidence. No new server is needed.

### Verify a release

1. Run `node --test tests/unit/f1-dev-tools-codex.test.mjs` and review any upstream digest changes.
2. Run `node tools/agent/build-f1-dev-tools.mjs` and package the contents of the output directory, including hidden files. Compare against the previous account release and resolve independent edits before updating.
3. Read all files back from the same private account release into a fresh directory. Run `node tools/agent/build-f1-dev-tools.mjs --verify-release <directory>` from the matching checkout. It builds a temporary reference, detects missing, changed and extra files, and returns a nonzero exit on drift. An omitted or empty keywords list in the generated Codex manifest is equivalent. The command never changes the installation or the checkout.

## 0.5.1

The portable manifest uses a single starter prompt. The generated Codex manifest wraps it in an array so Plugin Eval can analyze the unmodified build. Run `plugin-eval analyze artifacts/plugins/f1-dev-tools-codex --format markdown` after building. For a directory-name check, build into a directory named `f1-dev-tools` using `--out`.

The pull command accepts earlier single-string prompts and new one-element arrays. Resolve a conflict manually if the two installed manifests contain different edits to the same field or if the Codex prompt list cannot be represented as one string.

## 0.13.1 focused exports

For a compact lap comparison run `node scripts/host-skills.mjs codex ./f1-drive drive`.
Load it alone. It includes the launcher, telemetry and a short comparison guide.
For a phone comparison, match the pointer type and verify yaw damping and inertia before comparing laps. Keep explicit saved weights.

Use the full package for coordination, or stage one group to limit the game
skills a host discovers. From the built package run
`node scripts/host-skills.mjs codex ./f1-debug debug`. Replace codex with
claude, copilot, gemini or opencode for their native layout. Choose a new
directory outside skills. Omitting the group exports all 26 game skills.

Every group includes the game launcher, VM telemetry and host guidance.

| Group | Additional workflows |
|---|---|
| drive | Lap validation and first differing tick across hosts |
| debug | Code navigation, debugger, regression checks, runtime investigation |
| track | Construction, survey, scenery and lighting |
| race | AI, incidents, race weekend and multiplayer |
| garage | Assets, parts and livery, physics and controls |
| screen | Renderer, responsive layout, accessibility and PWA |
| career | Career mode, live data and audio |

Use one export at a time to avoid duplicate skill names. These are standalone
skill directories with no server connection or profile changes. Check the
attached tool schema and the actual checkout SHA before trusting a remote result.

## 0.11.3 project checks

Add paired AI trials, the compound rule probe, scenery triage and physics baseline review.

## 0.11.2 coordination

Check deploy failure bulletins and deduplicate fixers by run and tip. Track
labeled requests separately from bus receipts, including on short cycles.

## 0.11.1 bus recipients

The inbox recognizes single spaces between words in qualified names such as
`grok:Apex PR Sentinel`. Exact thread filtering still applies. Malformed and
overlong destinations stay visible for review.

## 0.11.0 context and routing checks

Game skills link directly to host rules. Shorter startup and recovery guides
keep the commands and move less text into a session. The release gate checks
skill bodies and Markdown references separately so moving instructions into
references cannot hide unlimited growth. The routing fixture adds 20 cases
covering similar tasks, manual activation and unrelated requests.

## 0.10.2 receipt and routing checks

The full release check compares the rendered text for each Codex automatic
skill against its own description in the source package. Inventory counts
alone cannot detect two swapped descriptions. Only matching names leave
the prompt parser. Use the complete gate for release decisions.

Readiness groups dispatcher and steward under manualCounterparts to separate
them from possible automatic conflicts. The bus reader recognizes single and
grouped ACK-ID claims. See the [review procedure](skills/f1-agent-coordination/references/codex-routines.md).

## 0.10.1 on-demand bus review

See [bus check](skills/f1-agent-coordination/references/codex-routines.md#bus-check)
for the read-only GitHub fallback. The full Codex package includes it. Portable
game exports omit coordination. The check never writes a checkpoint or starts
a listener.

## 0.10.0 release check

From the extracted full build run `node tests/release.mjs` with Python 3 and
all five CLIs on PATH. Use a Codex CLI that supports `debug prompt-input`.
The check runs the isolated host tests afresh. Capture stdout as JSON and check
the process exit code. This command never publishes or changes a shared profile.

A pass requires all five distinct hosts, the expected 32 or 26 skills on each,
all six named comparison cases with their expected exits and no missing, extra
or duplicate entries. On Codex it compares the rendered skill list with the
installed skills. All 30 automatic entries need descriptions. Stewardship and
orchestration must stay out of automatic selection. Only F1 names are retained
from the prompt. A changed CLI output format can require updating the parser.

The combined size limit for the 32 SKILL.md files is 36,500 UTF-8 bytes,
below the 38,439 bytes in 0.9.0. It includes frontmatter and excludes
references, scripts and tests. Markdown under each skill’s references directory
has a separate combined limit of 106,000 UTF-8 bytes. This is a reproducible size check, separate
from estimated tokens, billing, model selection trials and rendered gameplay.
Use `python3 tests/hosts.py codex` to diagnose one host. A partial run cannot
satisfy the full release check.

## 0.9.0 behavioral checks

Run `python3 tests/hosts.py` from the full package as described below. For
one host use `python3 tests/hosts.py codex`. Each row must pass discovery
and score 6/6. The runner invokes the actual comparison CLI from the isolated
installation or staged skill folder, using synthetic two-frame traces.

| Input | Required outcome |
|---|---|
| Camera moves five units after a one-unit baseline | Exit 0, maximum eye-step delta +4 |
| Same viewport with reversed JSON field order | Exit 0, comparable |
| Track changes or software rendering changes | Exit 2, identify only the changed field |
| Repeated render frame or invalid eye coordinate | Exit 1, no report |

Each case checks that both inputs remain unchanged. Inspect `behavior.results`
for per-case exit codes and verdicts. Missing CLIs and malformed results fail
the run. Discovery and execution here are deterministic checks. They cannot
establish model selection, rendered smoothness or browser performance.

## 0.8.0 host adapters

Codex keeps 32 workflows. Claude Code, Copilot CLI, Gemini CLI and OpenCode
can use an allowlist of 26 game skills. These exports omit PR review and
stewardship, coordination, Goals, scheduling and orchestration. The game router
loads its workflow table only when needed. Read the [route index](skills/f1-dev-tools/references/routes.md)
for specific commands.

From the unpacked full package, choose a new staging directory. This example
leaves existing host profiles alone.

```sh
STAGE=$(mktemp -d)
for host in claude copilot gemini opencode; do
  node scripts/host-skills.mjs "$host" "$STAGE/$host" || exit 1
done
claude plugin validate --strict "$STAGE/claude"
claude --plugin-dir "$STAGE/claude" plugin details f1-dev-tools
copilot --plugin-dir "$STAGE/copilot" skill list --json
```

Use the whole staging folder for Claude and Copilot. For Gemini and OpenCode
use the skills folder in an isolated profile at ~/.gemini/skills or ~/.agents/skills
respectively. Review existing sources first. Keep the directories together for
relative links. The exports include the game's browser and comparison helpers.
They include no server registration, hooks, credentials, trust settings or
installer. Run readiness from the full package.

### Automated discovery

Run `python3 tests/hosts.py` from the full build with Python 3.9+, Node and
the five CLIs on PATH. Pass individual names to limit the run, for example
`python3 tests/hosts.py codex claude`. Each CLI runs under a temporary home and
work directory with a restricted environment and a 60-second timeout per command.
Codex installs from a temporary marketplace. Claude validates strictly. The
remaining checks enumerate visible skills. These CLIs may perform startup network
checks. No model prompts, browser sessions or persistent plugin installs are needed.

Exit zero requires all selected hosts to discover exactly their expected F1 names
once and pass the behavioral cases above. Check versions and CLI output formats on failure. Discovery alone does not
verify instruction selection, service access, privacy settings or gameplay.
For actual project work verify tool attachment and host-specific permissions
separately. CLI results do not cover IDE extensions.

## 0.7.3

Follow the [host setup and verification guide](skills/f1-dev-tools/references/readiness.md#host-setup).
Readiness now passes supplied names to the checkout doctor, verifies the inspected count,
reports five provider inventories and flags potential skill overlaps in one workspace.
No new server or permission is required.

## 0.7.2

Added garage picker and mark visibility checks. The checkout supplies the picker fix. For blind routing, run `node tests/fixtures/f1-dev-tools/score.mjs` at the repository root. Give a fresh evaluator only the output queries and packaged skill names, descriptions and invocation policies. Score the ordered JSON array of skill names or nulls by passing its file path to the same command. Keep the key separate.

## 0.7.1

Shorter Goals, coordination and scheduling guidance. Added a reproducible garage capture check.

## 0.7.0

Added JS debugger, circuit survey and garage parts/livery workflows. Native screenshots during active rendering require the updated checkout driver and probe helper. Existing gateway configuration stays unchanged.

## 0.6.0

Use [Run Apex 26](skills/f1-run-game/SKILL.md) for a local server or an interactive menu playthrough. The driver and recipes live in the game checkout. Use [Code navigation](skills/f1-code-nav/SKILL.md) for JS definitions and callers. For a browser-free telemetry probe, [Agent view](skills/f1-agent-view/SKILL.md) now supplies a VM request. Only the browser owner may drive the game.

Test local launch, VM state and hosted captures separately. The package tests expand the documented menu recipe with the actual driver parser and check that the VM example opts out of Chromium. A real menu check still needs a player-path run and its evidence.
