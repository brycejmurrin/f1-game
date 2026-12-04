#!/usr/bin/env bash
# @doc Install dependencies, configure Git hooks, and refresh the Codex skill mirror.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."
npm ci
git config core.hooksPath .githooks
bash tools/env/mirror-skills.sh

deploy_branch=claude/f1-game-project-26h3ng
git fetch origin "$deploy_branch"
behind=$(git rev-list --count HEAD..FETCH_HEAD)
if (( behind > 0 )); then
  printf 'Codex setup: HEAD is behind %s by %s commit(s).\n' "$deploy_branch" "$behind"
else
  printf 'Codex setup: HEAD includes the fetched tip of %s.\n' "$deploy_branch"
fi
