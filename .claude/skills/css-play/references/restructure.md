# Restructuring screens, DOM and CSS in a no-build codebase

The 15 rules live in restructure-screens-css-rules.md; each with the failure it prevents and the measurement that
justifies it. Sourced from shipped code (Pico, USWDS, Phaser, GOV.UK,
typebot.io, medplum), the HTML/CSS specs, and this repo's own history.
Re-measure with the commands below; never quote an old figure. **Every rule here is checkable; none is a matter of taste.**

The governing question for any restructure: **does it reduce a COUNT, or does
it rename things?** Renaming is not restructuring.

---

## Before you touch anything

```sh
node tools/ui/layout-audit.mjs                    # the screen x viewport matrix, ONCE as the before-count (never per edit)
node tools/ci/pick-tests.mjs --staged             # which groups this change needs
# then the local floor (AGENTS.md rule 3): the diff-aware no-browser guard suite
```

**Record the before-numbers.** A restructure with no before/after count is an
opinion:

```sh
# distinct classes across css/ — the number that must go DOWN
grep -ohE '\.[a-zA-Z_-][a-zA-Z0-9_-]*' css/*.css | sort -u | wc -l
# body nodes in the shell — the number that decides the split question
grep -oE '<[a-zA-Z][a-zA-Z0-9-]*' index.html | wc -l
# height thresholds — the number that should be <= 2; 31 distinct (92 uses) on 2026-12-17 (@media lines only; a
# declaration's max-height is not a breakpoint; a query wrapped onto a second line and @container are not counted).
# The ^ anchor skips comment prose that quotes an old query (an unanchored `grep @media` counts tuner.css's 620px);
# the sed drops a trailing /* … */ on the query line.
grep -hE '^\s*@media' css/*.css | sed 's|/\*.*||' | grep -ohE '(max|min)-height: *[0-9]+px' | sort | uniq -c
# the same counts as the ratchets see them (cssClasses, shellNodes, raw spacing/colour) — no browser, <5 s
node tools/check/tree-counts.mjs        # current;  ceilings: tests/data/ratchets.json "tree"
node tools/check/ratchets.mjs           # at/under ceiling?  (--update lowers after a consolidation)
node tools/check/class-usage.mjs        # classes APPLIED (index.html/js) but styled nowhere: rename debris
node --test tests/unit/component-inventory.test.mjs   # docs/COMPONENTS.md must shrink with the count
```

The shell-node grep counts every tag; the ratchet's `shellNodes` excludes
script/link, so the two differ — quote one source.

## The recommendation this procedure produces

Write it in the PR body: the before-numbers above, the rule numbers that apply
(9: methodology only if it lowers `cssClasses`; 11: lower the ratchet in the same
commit; 13: node count needs a parse-time figure, not Lighthouse's), and a verdict
of adopt / reject / partial. Default unless `tree-counts` says otherwise:
reject a named methodology, take rules 8 and 10 only.

---

## Load on demand

- The 15 checkable rules (screens/layers, CSS variation, DOM size, anti-methodology) → [restructure-screens-css-rules.md](restructure-screens-css-rules.md).

## Consolidating a component family (order)

1. Find it: `docs/COMPONENTS.md` "Defined in more than one file"; precedent `.cs-view-btn` -> `--vb-fs`/`--vb-pad` (same file, "shrink" example).
2. Record before-numbers (above); `css-play --screen <id>` for the before shot.
3. Edit, then the css-play hot-swap loop for the after shot.
4. `node tools/check/tree-counts.mjs`, then `node tools/check/ratchets.mjs --update --lower-only` (lowers).
5. Remove or update the family entry in `docs/COMPONENTS.md` (`component-inventory.test.mjs`).
6. Type metrics moved? SKILL.md hard don't 5: the ready PR runs `menu-baseline`; re-bless on the same PR
   ([baseline.md](baseline.md)).
