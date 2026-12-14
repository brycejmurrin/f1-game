---
name: f1-ui-menu-a11y
description: "Use when checking Apex 26 menu keyboard focus."
---

# Ui menu a11y

Read `.claude/skills/ui-menu-a11y/SKILL.md` and [host rules](../f1-dev-tools/references/host.md). Verify `apex_status`, revision and `apex_ui_fit` before hosted work. Use one browser owner.

Identify the screen and viewport. Measure clipped controls and touch sizes, then use apex_ui_inspect for hit interception and semantics. Inspect the accessibility tree for names, roles and state.

Open the dialog from its trigger. Check Tab and Shift+Tab order, Escape or Back closing one layer, and focus returning to the trigger. Check scrolling and touch at the same scale. Report the first unreachable control. Route multi-screen coverage to f1-survey-ui-matrix.
