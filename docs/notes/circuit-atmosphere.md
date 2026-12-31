# Circuit atmosphere roadmap

Kind: design · Re-measure-by: 2027-06-30

Keep the road, painted edges and braking markers legible in every view. Build on the Three.js weather profile shared by the sky, scenery and surface shaders. Preserve physics, replay timing, independent tuner and photo controls, and reduced motion settings.

## First playable pass

| Batch | Workstream | First implementation | Review question |
| --- | --- | --- | --- |
| A | Sky and moving light | Shape low and high cloud edges with the circuit wind and existing noise. | Do openings move with the deck and freeze at zero wind? |
| A | Microclimates | Vary haze by elevation and by position on the circuit. | Can the driver see the next braking point through a valley? |
| A | Wet asphalt | Carry the local sky colour into the water film. | Can the driver still distinguish the line, repairs and pooled water? |
| B | Night lighting | Separate city light reflected by clouds from rural floodlights. | Does each circuit retain dark areas outside the lit road? |
| B | Storm events | Shape the illumination from existing strikes within the front. | Is the effect bounded with no new flashes? |
| B | Colour and visibility | Check circuit differences, all combinations, track swaps and readable shadows. | Do equivalent weather settings still look local? |

Compare turn 1 and turn 5 in Spa, Singapore and Bahrain. Hold the seed, camera and backend constant for dawn fog, dry day, overcast day, wet dusk, night rain and night storm. Review paired images as well as estimated road brightness, marking contrast and kerb contrast. Also compare overcast night at Monza, where the simulated road fill is weakest. Triage values below 28, 12 and 20 respectively. A passing crop cannot establish visibility over a full lap.

## Next experiments

1. **Sector art direction.** Mark sheltered woodland, exposed ridges, underpasses, stadiums and waterfronts from scenery and track surveys. Use overlapping world-space regions. Validate direction reversals, cameras off the racing line and the start seam. Start with Spa's valley and Singapore's waterfront.
2. **Light and air.** Align moving cloud shadows and gaps on the ground. Test canopy shadows at Monza, coastal scattering at Zandvoort, heat shimmer and dust gusts at Bahrain, high-altitude clarity in Mexico and valley mist lifting at Fuji. Keep shimmer depth masked and disable it with reduced motion.
3. **Weather transitions.** Follow existing rain cells with distant walls of rain, illuminated spray, a drying line and post-shower rainbow fragments opposite the sun. Try ice halos, dew at dawn and brief moon openings. Gate rare events by weather, sun angle and replay seed. Keep aircraft shadows conditional on actual aircraft.
4. **Night and blue hour.** Stage window and floodlight transitions, compare sodium and LED spill, and prototype harbour reflections. Test individual light ribbons on wet roads without lifting black levels across the whole scene.
5. **Coverage and cost.** Run all 52 circuits through four times and six weather settings. Rotate visual reviews through two bends per circuit, including cockpit views, tunnels and low graphics settings. Record frame cost and shader errors on hardware before enabling expensive effects. Preserve a cheap fallback for each effect.

## Release checks

Keep the independent lighting drafts separate until their combined changes pass a fresh review. Check each renderer configuration, clear weather after storms, paused frames, camera cuts, night visibility and low-end devices. Compare the final build with its actual base and record anything that still needs track-specific work.
