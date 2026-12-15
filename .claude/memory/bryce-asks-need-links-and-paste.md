---
name: bryce-asks-need-links-and-paste
description: Every ask of Bryce uses AskUserQuestion while he is active, and carries the link and copy-paste text his act needs
metadata:
  type: feedback
  modified: 2026-12-15T08:25:00Z
---

When Bryce is needed, ask him with the AskUserQuestion tool while he is active in the session, never as a question
left at the end of a turn. The message before the call carries what his act needs, so he never hunts for an item or
composes text himself:

- a click (a label tap, a ready flip): the item's URL;
- a judgment or friction call: the URL plus a copy-paste recommendation (the exact `decision:` line or text);
- anything he must type into ANOTHER session: that session's claude.ai/code link plus a fenced copy-paste block
  holding the exact text.

**Why:** 2026-12-15 he asked "Is it in the instructions or memory to always use ask user question tool when you need
me? ... always give link and copy paste block". Asks without a link or ready text cost him a search on his phone.

2026-12-15 08:22Z he repeated "Give me copy paste blocks and links and fix how you do this", after a turn-end summary
listed "still waiting on you" items as bare PR numbers, and an AskUserQuestion that had no links in its own text.

- Every "waiting on you" or "needs Bryce" line, including the ones in a turn-end summary, carries its URL and, when he
  has to type something, its fenced paste block. A bare `#n` is not enough.
- The AskUserQuestion question text itself holds the link, because the dialog can hide the message above it. The
  paste block stays in the message.
- If an item needs nothing from him (already covered, or not actionable yet), say so and drop it from the list.

**How to apply:** only the orchestrator asks him; the full rule is the orchestrator brief §Asking Bryce
(`.claude/skills/dispatcher/references/orchestrator-brief.md`). Workers route asks to the orchestrator. Related:
[[user-plays-on-phone]].
