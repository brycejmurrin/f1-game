/* Apex 26 — native-shell detect (Electron preload + Capacitor). Call-time only. */
const Native = (function () {
  "use strict";

  function win() {
    return typeof window !== "undefined" ? window : null;
  }

  function nativeFlag() {
    try {
      const w = win();
      return !!(w && w.__APEX_NATIVE__ && w.__APEX_NATIVE__.desktop);
    } catch (e) { return false; }
  }

  function capacitorNative() {
    try {
      const w = win();
      const cap = w && w.Capacitor;
      return !!(cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform());
    } catch (e) { return false; }
  }

  function capacitorPlatform() {
    try {
      const w = win();
      const cap = w && w.Capacitor;
      if (!cap || typeof cap.getPlatform !== "function") return "";
      return String(cap.getPlatform() || "").toLowerCase();
    } catch (e) { return ""; }
  }

  function isNative() {
    return nativeFlag() || capacitorNative();
  }

  /** @returns {"web"|"desktop"|"android"|"ios"} */
  function platform() {
    if (nativeFlag()) return "desktop";
    if (capacitorNative()) {
      const p = capacitorPlatform();
      if (p === "ios") return "ios";
      if (p === "android") return "android";
      return p || "android";
    }
    return "web";
  }

  // Test seam (#12604): no runtime caller. It pins the origin each shell serves
  // from, the list worker/rendezvous.js mirrors in its allow-origin check;
  // tests/unit/desktop-native.test.mjs and mobile-native-download.test.mjs read it.
  function canonicalOrigin() {
    const p = platform();
    if (p === "desktop") return "app://apex";
    if (p === "android") return "https://localhost";
    if (p === "ios") return "capacitor://localhost";
    try {
      const w = win();
      if (w && w.location && w.location.origin) return String(w.location.origin);
    } catch (e) { /* location may be absent in a Node VM */ }
    return "";
  }

  function plugins() {
    try {
      const w = win();
      const cap = w && w.Capacitor;
      return (cap && cap.Plugins) || null;
    } catch (e) { return null; }
  }

  // Cross-device links must open the hosted game, never another device's
  // localhost or Electron-only scheme. Keep ordinary web/dev deployments local.
  function shareBase() {
    if (isNative()) return "https://brycejmurrin.github.io/f1-game/";
    const w = win();
    return w && w.location ? w.location.origin + w.location.pathname : "";
  }

  return { isNative, platform, plugins, shareBase,
    canonicalOrigin, // test seam, above
  };
})();
Object.freeze(Native);
