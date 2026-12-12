/* AudioSessionPolicy — which iOS navigator.audioSession.type the game uses.
   "playback" ignores other apps (and plays through the silent switch); "ambient"
   mixes with Spotify and the like (and obeys the silent switch). One pure
   resolve() covers every case; syncTo() applies it on the live GameAudio. */
"use strict";

var AudioSessionPolicy = (function () {
  let mixWithOtherApps = false;

  /**
   * @param {{ mixWithOtherApps?: boolean, spotifyRemoteBackend?: boolean }} o
   * @returns {"ambient"|"playback"}
   */
  function resolve(o) {
    const mix = !!(o && o.mixWithOtherApps);
    const remote = !!(o && o.spotifyRemoteBackend);
    if (mix || remote) return "ambient";
    return "playback";
  }

  function setMixWithOtherApps(on) {
    mixWithOtherApps = !!on;
    return mixWithOtherApps;
  }

  function getMixWithOtherApps() {
    return mixWithOtherApps;
  }

  function syncTo(ga, spotifyRemoteBackend) {
    if (!ga || !ga.setSessionType) return "playback";
    const t = resolve({ mixWithOtherApps, spotifyRemoteBackend: !!spotifyRemoteBackend });
    try { ga.setSessionType(t); } catch (e) { /* older WebKit */ }
    return t;
  }

  return { resolve, setMixWithOtherApps, getMixWithOtherApps, syncTo };
})();
Object.freeze(AudioSessionPolicy);