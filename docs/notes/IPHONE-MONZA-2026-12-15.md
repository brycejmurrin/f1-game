# Standalone iPhone race entry on 2026-12-15

Kind: measurement · Re-measure-by: 2027-03-01

The [phone bridge hello](https://github.com/brycejmurrin/f1-game/issues/12244#issuecomment-7726994225) identified
`bbc4f5ca0d8b8e1e94c4929bb388bc3d43ba5636`, build 38140, Three.js r187 on WebGPU.
The [title measurement](https://github.com/brycejmurrin/f1-game/issues/12244#issuecomment-7727003537) and the race both
reported standalone mode in landscape at 852 × 393 CSS pixels and DPR 3. The safe area insets were 59 px on each side,
20 px below and zero above.

## First five seconds at Monza

The [command](https://github.com/brycejmurrin/f1-game/issues/12244#issuecomment-7727007057) called race with Monza,
called go, waited for race state and sampled animation frame intervals for five seconds. The game reported dry weather
and default time of day. The command used the existing device settings without specifying a seed.

The [race reply](https://github.com/brycejmurrin/f1-game/issues/12244#issuecomment-7727012090) shows the frames command took 5,007 ms. It recorded 276 intervals
averaging 18.08 ms (55.32 fps). The median was 17 ms, p95 was 22 ms and p99 was 65 ms.
Seven intervals exceeded 33 ms and the longest reached 250 ms. At the end of the sample automatic scaling reported
0.75 with a DPR cap of 1.5 and a 959 × 443 drawing buffer.

The [subsequent HUD snapshot](https://github.com/brycejmurrin/f1-game/issues/12244#issuecomment-7727014577)
placed the 174 × 174 minimap at (58.97, 6.67) and the 78 × 33.95 tyre panel at (569, 47.71).
They did not overlap. The 86.03 × 44 camera control ended at x = 788 and the 44 × 44 pause control started at x = 792.

This single start includes race entry. The sample cannot establish steady-state performance or explain the long frame.
The bridge reported the page visible, which cannot exclude every interruption on iOS. These timings measure animation
frame intervals. GPU time, heap use and long tasks remain unverified. A short Safari window and an iPad require separate
measurements.
