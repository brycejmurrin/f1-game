// @doc Shared allow-list of runtime files/dirs staged for Pages and Electron packaging.
// @skill check-changes
/**
 * stage-files.mjs — ONE allow-list for the deployable site folder.
 *
 * pages.yml used to inline `cp` / `cp -r` commands. An allow-list edited only
 * there went stale once (`vendor/` missing → dynamic imports 404'd on the live
 * site). Both Pages and the Electron packager now consume this list via
 * `tools/desktop/stage.mjs`, and `tests/unit/deploy-staging.test.mjs` asserts
 * the shipped code's fetches are covered by it.
 *
 * A root `.html` page is NOT swept by a directory copy — name it here or it
 * 404s on the live site with a green build (bench.html on build 7377).
 */
export const STAGE_ROOT_FILES = Object.freeze([
  "index.html",
  "bench.html",
  "controller.html",
  "cockpit-view.html",
  "overlay.html",
  "version.json",
  "manifest.json",
  "sw.js",
  ".nojekyll",
]);

export const STAGE_DIRS = Object.freeze([
  "js",
  "css",
  "icons",
  "assets",
  "vendor",
  "locales",
  "learn",
  "car-studio",
]);

/**
 * Paths inside STAGE_DIRS that are never staged: author-time inputs the game
 * does not fetch. `assets/atlases/` (15.1 MB) feeds only
 * `tools/gen/assets.mjs bake-atlas` (assets/atlases/README.md); runtime
 * sampling reads the baked `assets/pack/` strips. Repo-relative, `/`-separated,
 * no trailing slash. tests/unit/deploy-staging.test.mjs asserts nothing the
 * shipped code requests sits under one.
 */
export const STAGE_EXCLUDE = Object.freeze([
  "assets/atlases",
  // Blender scene sources (2.4 MB) for tools/gen garage bakes; the game loads the baked output only.
  "assets/source",
]);

/** True when repo-relative `rel` is, or is inside, a STAGE_EXCLUDE entry. */
export function stageExcluded(rel) {
  const p = String(rel).split("\\").join("/").replace(/^\.\//, "");
  return STAGE_EXCLUDE.some((x) => p === x || p.startsWith(x + "/"));
}

/** Every top-level name the stage writes (files + directories). */
export function stagedNames() {
  return new Set([...STAGE_ROOT_FILES, ...STAGE_DIRS]);
}
