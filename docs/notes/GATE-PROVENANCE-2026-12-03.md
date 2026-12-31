# Gate provenance: unmarked agent writes (2026-12-03)

Kind: measurement · Re-measure-by: 2027-01-31

Ask: Bryce, 2026-12-03 ~09:40Z (orchestrator chat), "Launch a fix worker" for the merge-gate label-provenance gap.
The gate read a label event as Bryce's own click when its actor is `brycejmurrin` and `performed_via_github_app` is
null (`tools/ci/lib/provenance.mjs` `byOwner`). That marker alone does not prove a human.

## Measurement (repo issue events 2026-12-29T08:20Z..2026-12-31T08:20Z, 5283 events)

Re-measured 2026-12-31 with GETs (`issues/events`, `issues/comments?since=`). The 2026-12-03 baseline (2600 events)
was: owner-login label events `claude` 677, none 368, `cursor` 100, `chatgpt-codex-connector` 69; 110 of 110
owner-login `unlabeled` events unmarked.

Owner-login label events by app: `claude` 2376, `chatgpt-codex-connector` 323, none 209, `cursor` 16.

| Unmarked write path | 2026-12-31 window |
|---|---|
| every `unlabeled` event | still 149 of 149 owner-login `unlabeled` events carry no app (`blocked` 47, `needs-decision` 45, `claimed` 24, `needs-owner` 10, `config-ok` 3, `land` 2) |
| `labeled`, unmarked | 60 adds: `config-ok` 22, `needs-decision` 7, `claimed` 7, `land` 3 (#15703 logged by a `DAD:` comment), `ratchet-raise` 1 (#15714), 20 others |
| `land` + `train` on train PRs | none under the owner login: the builder now writes as `apex26-ci-7341[bot]`, so `byOwner`'s actor check separates them |
| labels within 120 s of an app-made create | 2 (`lane:codex` on #15733, #15828), down from a burst per create |
| comments | 100 unmarked owner-login comments, 96 carry an agent signature; of the other 4, three are `grok:DAD` ```` ```bus ```` blocks on #8679 (`AGENT_SIGNATURE_RE` does not match a body opening with a fence) and one is a `decision:` on #7148 |
| `priority` | 17 adds, all marked `claude` |
| `hold` | no events |
| `config-ok` | 22 unmarked adds: `scriptedShadow` marks 4 (#15850, #15857, #15899, #15916) as agent-shadowed, 18 read as his |

Of all 60 unmarked adds, `scriptedShadow` marks 26. A second login, `brycejmurrincursor-ctrl`, made 35 `labeled`
events (`claimed`, `lane:cursor`, `needs-decision`, `land` on #15850); they never read as the owner's.

## Fix

- `scriptedShadow` / `byOwnerCorroborated` (provenance.mjs): an owner-looking event is NOT his when an agent's comment
  (any app, or an agent signature: host footer, `Grok`/`DAD`/`orchestrator` prefix, `claims`/`adopts PR`/`UNOWNED`)
  sits from 10 s before to 120 s after it, an app-marked event shares its 2 s burst, or the issue was created through an
  app up to 120 s before it. Unread comments shadow (fail closed). Asymmetric on purpose: an agent's ASK a minute
  before his tap stays his.
- merge-gate: `base` (owner escape via `deploy:red` / `priority`), `hold` (an owner hold's lift) and `config`
  (a shadowed owner `config-ok` counts as an agent's: routine paths only) read the corroborated form; the live gate
  reads the PR's comments and issue row once. FIXER_LABEL's `fixerProof` path is unchanged.
- `isDecisionComment` refuses a body carrying an agent signature.
- bash-guard: owner-only (`config-ok`, `hold`) and orchestrator-only (`priority`, `ratchet-raise`) names compared
  case-insensitively and %-decoded (`HOLD`, `Config-OK`, `labels/config%2Dok` slipped past). `deploy:red` stays
  open at the source: the fixer's claim is anyone's by design, so the gate's corroboration is its guard.

## Limits

A heuristic, not proof: a PAT writer that posts no comment and no marked write near its label still reads as Bryce.
Closing that needs a channel only he holds (no GitHub field separates his mobile click from a PAT write).
Measured by DAD (#7854 c7374442962): DAD's `gh` is an owner personal token (since 2026-12-02), and some Cursor
workers fall back to an unmarked owner-token tool on a 403 (#8366).

## Deferred option: separate agent identity

Bryce, ~10:01Z 2026-12-03 (relayed by the orchestrator, on #8392): "I'm not ready for separate identities".
`scriptedShadow` / `byOwnerCorroborated` is therefore the standing check, not a stopgap, and the residual risk above
stands. The option on record: a machine account (e.g. `apex-agents-bot`) holding a fine-grained token scoped to this
repository, used by DAD's `gh`, Cursor's fallback writes and `LAND_TOKEN`. Every agent write would then have an actor
other than `brycejmurrin`, so `byOwner`'s actor check alone would separate his clicks. Identity setup is his alone
(Needs list #7148); no agent creates the account or the token.

2026-12-31: the train builder now writes as `apex26-ci-7341[bot]` (the table above); `DAD` comments still arrive unmarked under
the owner login, so the residual risk stands.
