// @doc Lint the shared LodSelect kinds and asset-pack model references.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
import { exitIfHelp } from "../lib/cli-args.mjs";

export const lodSource = new URL("../../js/render/shared/lod-select.js", import.meta.url);
const manifest = new URL("../../assets/pack/manifest.json", import.meta.url);
export const modelIds = () => new Set(Object.keys(JSON.parse(readFileSync(manifest, "utf8")).models));

export function readKinds(source) {
  return runInNewContext(source + "\nLodSelect.KINDS", {}, { timeout: 1000, filename: "lod-select.js" });
}

export function checkBands(bands, name) {
  if (bands.length < 2 || bands.at(-1).px !== 0) {
    throw new Error(`${name}: bands must end at 0 px and include a visible band`);
  }
  let lastPx = Infinity;
  const names = new Set();
  for (const { band, px } of bands) {
    if (typeof band !== "string" || !band || names.has(band)) {
      throw new Error(`${name}: band names must be nonempty and unique`);
    }
    if (!Number.isFinite(px) || px < 0 || px >= lastPx) {
      throw new Error(`${name}: px thresholds must be strictly decreasing`);
    }
    names.add(band);
    lastPx = px;
  }
}

export function lintKinds(kinds, knownModels) {
  for (const [id, kind] of Object.entries(kinds)) {
    if (id !== kind.name || !Number.isFinite(kind.r) || kind.r <= 0) {
      throw new Error(`${id}: invalid kind name or radius`);
    }
    checkBands(kind.bands, id);
    // Pack batches are matched with literal mesh:<id> prefixes. Procedural matches
    // such as crowd-fig have no asset-pack model to check.
    const match = kind.match.toString();
    for (const reference of match.matchAll(/mesh:([\w-]*)/g)) {
      const model = reference[1];
      if (!knownModels.has(model)) {
        throw new Error(`${id}: unknown asset-pack model ${model || "(missing literal id)"}`);
      }
    }
  }
}

function main() {
  const args = process.argv.slice(2);
  exitIfHelp(args, "Usage: node tools/check/lod-kinds.mjs [--source FILE]\nValidate the shared LodSelect bands and asset-pack model references.");
  const { values } = parseArgs({ args, options: { source: { type: "string" } } });
  lintKinds(readKinds(readFileSync(values.source ?? lodSource, "utf8")), modelIds());
  console.log("LOD kinds valid");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
