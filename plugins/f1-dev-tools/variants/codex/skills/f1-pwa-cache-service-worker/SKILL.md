---
name: f1-pwa-cache-service-worker
description: "Use when debugging stale installed builds, offline startup, precache or service worker updates in Apex 26."
---

# Pwa cache service worker

Read `.claude/skills/pwa-cache-service-worker/SKILL.md` in the checkout. Follow [host guidance](../f1-dev-tools/SKILL.md). Check `apex_status`, revision and `apex_verify` support before hosted work. Keep one browser owner.

Record the page build, version.json fetched without cache, controller and waiting worker, plus cache names. Separate shell network-first behavior from immutable versioned assets. Keep existing tabs and user data intact.

Inspect sw.js install and activation. Use operation cache_check on the matching checkout. In a disposable profile test an older open tab, update, resume and offline restart. Report which build served each step and whether an older client retained its assets. Avoid clearing storage to hide the failure.
