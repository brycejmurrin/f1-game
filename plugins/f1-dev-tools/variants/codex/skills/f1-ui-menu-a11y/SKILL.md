---
name: f1-ui-menu-a11y
description: "Use when checking menu keyboard focus, Escape, screen readers or a single cramped dialog in Apex 26."
---

# Ui menu a11y

Read `.claude/skills/ui-menu-a11y/SKILL.md` in the checkout. Follow [host guidance](../f1-dev-tools/SKILL.md). Check `apex_status`, revision and `apex_ui_fit` support before hosted work. Keep one browser owner.

Identify the screen and viewport. Measure clipped controls and touch sizes, then use apex_ui_inspect for hit interception and semantics. Inspect the accessibility tree for names, roles and state.

Open the dialog from its trigger. Check Tab and Shift+Tab order, Escape or Back closing one layer, and focus returning to the trigger. Check scrolling and touch at the same scale. Report the first unreachable control. Route multi-screen coverage to f1-survey-ui-matrix.
