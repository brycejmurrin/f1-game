"use strict";
/**
 * Frozen desktop identifiers. Changing appId or productName orphans
 * userData / localStorage / IndexedDB (career, music library).
 *
 * The merged Electron spike (PR #422) had no lib/identity.cjs; this is the
 * single source for electron-builder (electron-builder.config.cjs reads appId
 * and productName from here) and tests. desktop/package.json carries only a
 * matching productName, no appId. Do not "improve" these values.
 */
const identity = Object.freeze({
  appId: "io.github.brycejmurrin.apex26",
  productName: "Apex 26",
  // Privileged origin app://apex/ is SCHEME/HOST in app-protocol.js (not duplicated here).
});

module.exports = identity;
