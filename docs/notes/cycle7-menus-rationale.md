# Cycle 7 menus.css rationale moved out of comments (#11114)

Kind: design · Re-measure-by: 2027-01-12

- `@media (max-width: 1366px)` retention stack: an unscoped column flex moved the 1440 title-desktop golden 6% (CI 37371854254); keep the stack under 1366px.
- `#mb-career-sub`: ships its first-time text in the shell and stays one line (nowrap) so the hero never changes height after boot (docs/notes/PERF-FINDINGS.md 4a).
- `#menu-buttons :is(#menu-hero, …) .bigbtn { border-color: transparent }`: matching border width keeps the 2-up columns on one track (measured 205 vs 203 px at 1280 before).
- `@media (max-width: 899px)` room `min-width: min-content`: mid-wide only; on 1440 it pushed PHOTO STUDIO onto a banner and dropped SETTINGS (6% title-desktop, CI 37371854254).
- `.minibtn` `min-height: max(36px, var(--tap-min), var(--tap-paint))`: iPad rooms were padding-sized without it (HOW TO PLAY 550x42 upright, 250x45 landscape; layout-audit 2026-10-05).
- `:where(body[data-density="compact"]) #menu-buttons` scrolls itself: `#overlay` overflow is dead under `#overlay > *` zoom (doors reach 1262 at UI SIZE 150%, 390x844); `align-content: safe center` because plain center parked CAREER at T=-30 (landscape 150%).
- Same rule, `max-height: min(100%, …)`: subtracts notch/home insets when the overlay gutter is thinner than the token (measured 844x390, inset 47/21).
- Same rule, `padding-inline: var(--gap)`: the `.bigbtn` skewX(-6deg) tips clip under overflow-x hidden (852x393 compact: #mb-career hangL -6.3, hangR -2.3; 2026-08-18).
- `:where(body[data-shape="tall"]) #soundbtn` `max(… var(--tap-paint))`: tall fractions of --tap painted 45/48/51 px on a 393x659 phone (layout-audit 2026-10-05).
- `:where(body[data-shape="tall"]) #tc-frame` `scale(1.2)`: 1.69x hid the red tyre trails on a real iPhone (2026-09-23).
- `@media (max-width: 699px) and (max-height: 740px)`: on a 667-tall phone the full-width pair is ~105 px and crops through the wheels; smaller and centred instead.
- `html[data-home-scene] … #overlay` `min(46%, 400px)`: at 1fr 1fr the door column was 417 of 932 px (iPhone 15 Pro Max, 2026-09-22) with ~90 px slack; 400px keeps RACE A FRIEND on one line at 17 px.
- Compact-wide `#menu-buttons` `gap: calc(var(--gap) * 0.35)`: rooms at --tap overflowed the column (scrollH 388 → 323 vs clientH 306 at 734x343, gallery 2026-09-03).
- Compact-wide `#title` `21cqi` cap: the ~4.47em Saira wordmark is 361 px in a 316 px brand column at 734x343 (100/4.47 = 22.4, less the italic overhang).
- Compact-wide `#tc-frame` `scale(0.902)`: at 1.15 a 740 px phone had the cars under the doors; 0.90 puts them in viewBox x 60..760 of the 829 where the column starts. 0.66 read washed-out (litMean 84.9 vs 84.6 at both sizes: contrast judgement, not luminance).
- Compact-wide `#title-car { --title-art-full: 0.9 }`: landscape reaches litMean 84.9 / peak 140 only at 0.9 (0.55: 68.0 / 92); portrait 0.9 reads 84.4 / 140 (art regions at 852x393 and 393x852).
- `@media (max-width: 899px), (max-height: 699px)` UI SIZE cap: geometry stops at 125%, text takes the residual; at 200% a 393x659 portrait showed only the brand and CAREER's top edge.
