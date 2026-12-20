# Backup shepherd assessment

One observation-only pass. The designated shepherd alone owns backup shipping. Never run `ship-pr --apply` on Codex.
No adoption, edits, GitHub writes, new schedules or rearming.

1. Parent checks a fresh board against GitHub. Separate ready PRs missing land. Exclude holds, trains, protected
   paths, live or uncertain owners and incomplete evidence before selecting four oldest green drafts.
   Report live owners idle over 60 minutes without review. Silence alone cannot confirm departure.
2. Follow checkout fleet shepherd.md §Codex snapshot input. Run `node tools/agent/assess-shepherd.mjs` on
   parent-supplied evidence when available. Use shepherd-pass offline with no tools or delegation, or assess
   directly. Missing independent review, failed lookups or mismatched full SHAs mean UNKNOWN.
3. Recheck ownership and head. Report exclusions, gaps, verdicts and supporting receipts. Discard stale results.
   An empty board tests access only. Reproduce known cases and verify zero writes.
