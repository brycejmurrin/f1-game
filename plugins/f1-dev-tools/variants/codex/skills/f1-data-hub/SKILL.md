---
name: f1-data-hub
description: "Use when Apex 26 Data Hub, Jolpica, OpenF1 or WATCH shows stale results."
---

# Data hub

Read `.claude/skills/data-hub/SKILL.md` and [host rules](../f1-dev-tools/references/host.md). Verify `apex_status`, revision and `apex_ui_inspect` before hosted work. Use one browser owner.

Pin tab, year, meeting, session and driver. Follow the selected tab from js/data/hub.js to its loader. Compare the request identifiers, response, cache key and displayed row. Distinguish an empty feed from a late response overwriting a newer selection.

Change year or driver twice and reopen WATCH. Verify that replay identity follows the final choice. Route camera jumps after seeking to f1-animation-cameras. Report source, selected IDs and any synthetic data.
