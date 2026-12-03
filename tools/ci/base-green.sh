#!/usr/bin/env bash
# @doc Was this commit gated green? Prints `green`, `red` or `unknown` for a sha from its ci.yml / pages.yml runs.
# Full description: prints `green`, `red` or `unknown` for a sha: first-attempt green over its ci.yml and pages.yml
# runs, read by tools/ci/lib/green.mjs (the one reader, #8268).
# @section runner
#
# base-green.sh <sha>
#
# THE DELTA GATE ON A DEPLOY PUSH (2026-09-30). A pull request's node plan and
# sweeps scope to the diff (a circuit-only diff builds one circuit), and the
# deploy-branch push that merges it then rebuilt the whole fleet again — the
# same delta, ~6 runner-minutes, on the theory that "the tip is gated whole".
# The tip IS gated whole, inductively: when the previous tip passed its gate
# and this push's diff against it was gated for what it touched, the new tip
# holds. The one thing that breaks the induction is a RED previous tip — a
# circuit-only fix on top of an engine red must not narrow to the circuit and
# hand the engine red a green. So the push scopes only when its `before` was
# gated green, and this script is that one question.
#
# green:   first-attempt green (tools/ci/lib/green.mjs, Bryce 2026-12-03 on
#          #8268): for each of ci.yml and pages.yml that ran on exactly
#          <sha>, the NEWEST run passed on run_attempt 1. A red ci.yml is not
#          cured by a green pages.yml; a retried pass is red (rule 9).
# red:     a gate workflow's newest run failed, was cancelled with nothing
#          newer, was skipped, or passed only on a re-run.
# unknown: no gate run for <sha> or one still running, no `gh`, an API
#          error, an empty sha.
#
# FAIL SAFE: only `green` may narrow anything. Callers treat `red` and
# `unknown` alike — run everything. Needs `gh` authenticated (GH_TOKEN with actions:read, or a `gh auth login` session; the script never reads the token itself) and
# GITHUB_REPOSITORY (both set in the jobs that call this).
set -u
SHA="${1:-}"
REPO="${GITHUB_REPOSITORY:-}"
say() { echo "$*" >&2; }
case "$SHA" in ""|0000000000000000000000000000000000000000) say "base-green: no sha"; echo unknown; exit 0 ;; esac
[ -n "$REPO" ] || { say "base-green: GITHUB_REPOSITORY unset"; echo unknown; exit 0; }
command -v gh >/dev/null 2>&1 || { say "base-green: no gh on PATH"; echo unknown; exit 0; }
runs="$(gh api "repos/$REPO/actions/runs?head_sha=$SHA&per_page=30" 2>/dev/null)" || { say "base-green: runs API failed for $SHA"; echo unknown; exit 0; }
line="$(printf '%s' "$runs" | node "$(dirname "${BASH_SOURCE[0]}")/lib/green.mjs" 2>/dev/null)" || line=unknown
case "$line" in green\ *) verdict=green ;; red\ *) verdict=red ;; *) verdict=unknown ;; esac
say "base-green: $SHA is $verdict"
echo "$verdict"
