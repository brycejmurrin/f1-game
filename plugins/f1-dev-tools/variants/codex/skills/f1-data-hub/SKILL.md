---
name: f1-data-hub
description: "Use when diagnosing stale Data Hub tabs, Jolpica or OpenF1 results and wrong WATCH race selection in Apex 26."
---

# Data hub

Read `.claude/skills/data-hub/SKILL.md` in the checkout. Follow [host guidance](../f1-dev-tools/SKILL.md). Check `apex_status`, revision and `apex_ui_inspect` support before hosted work. Keep one browser owner.

Pin tab, year, meeting, session and driver. Follow the selected tab from js/data/hub.js to its loader. Compare the request identifiers, response, cache key and displayed row. Distinguish an empty feed from a late response overwriting a newer selection.

Change year or driver twice and reopen WATCH. Verify that replay identity follows the final choice. Route camera jumps after seeking to f1-animation-cameras. Report source, selected IDs and any synthetic data.
