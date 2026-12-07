#!/usr/bin/env bash
# Cursor stop hook. No args: the stop event (followup_message when a ready claim
# is missing a check). --note-claim: afterAgentResponse, records a ready/land claim.
# The ledger and the 3-fail block live in stop-gate.py; shell-guard.sh and
# edit-guard.sh call that file. https://cursor.com/docs/agent/hooks
set -u
DIR=$(cd "$(dirname "$0")/../.." && pwd)
exec python3 "$DIR/.cursor/hooks/stop-gate.py" "$@"
