# Gate provenance: unmarked agent writes (2026-12-03)

Kind: measurement · Re-measure-by: 2027-01-03

Ask: Bryce, 2026-12-03 ~09:40Z (orchestrator chat), "Launch a fix worker" for the merge-gate label-provenance gap.
The gate read a label event as Bryce's own click when its actor is `brycejmurrin` and `performed_via_github_app` is
null (`tools/ci/lib/provenance.mjs` `byOwner`). That marker alone does not prove a human.

## Measurement (repo issue events 2026-12-01T09:40Z..2026-12-03T09:40Z, 2600 events)

Owner-login label events by app: `claude` 677, none 368, `cursor` 100, `chatgpt-codex-connector` 69.

| Unmarked write path | Evidence | Writer |
|---|---|---|
| every `unlabeled` event | 110 of 110 owner-login `unlabeled` events carry no app, while `labeled` POSTs through the same apps are marked | GitHub records no app on an unlabel: every agent DELETE (`claimed` unlabels on #8188 #7932 at 09:23Z by the issue-hygiene session; `needs-owner`, `needs-decision`, `hold` ×2 on #8209/#8211) reads as his |
| `land` + `train` | #8375 at 09:31:17Z, 69 `train` and 90 `land` adds unmarked | land.yml's train builder (LAND_TOKEN, an owner PAT); Cursor's `land` (#8300 21:26:53Z) |
| labels at an app-made create | #8037: PR created via the `cursor` app 18:07:51Z, then `deploy:red`, `lane:cursor`, `run-ci`, `lane:platform` unmarked at 18:08:23Z | Cursor's gh (owner token) |
| issue creates + labels | hunt/gardener issues #8327..#8346 created unmarked (Claude Code footer), `tracking` + `source:*` unmarked | a Claude session holding an owner token |
| comments | #7854 c7373806826, c7373860781 ("Grok/DAD → orchestrator", "DAD receipt") | Grok/DAD connector |
| `priority` | #8226, #8063, #8074 (Claude-created PRs), #8316 (Cursor PR) | undetermined: Bryce or the orchestrator's logged act |
| `config-ok` | 49 unmarked adds, mostly batches | mostly Bryce's taps; not separable from a PAT write by the marker |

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
