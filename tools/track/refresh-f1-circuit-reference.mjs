#!/usr/bin/env node
// Explicit maintenance tool. Tests use a mocked fetch and an isolated fixture.
// @doc Explicit maintenance tool that refreshes the offline F1 circuit reference data; tests never call it or the network.
// @skill new-track
import fs from "node:fs/promises";
import { exitIfHelp } from "../lib/cli-args.mjs";
import circuitFeatures from "../lib/circuit-features.cjs";
import { isMain } from "../lib/is-main.mjs";

const USAGE = "Usage: node tools/track/refresh-f1-circuit-reference.mjs <bacinger-feature-id>...\nRefreshes only the requested pinned F1 circuit references (network); --help fetches nothing.";
const SOURCE = "https://raw.githubusercontent.com/bacinger/f1-circuits/master/f1-circuits.geojson";
const OUTPUT = new URL("../../tests/data/f1-circuit-reference.geojson", import.meta.url);
// A hung upstream must not stall the refresh forever (#11443 T13).
export const FETCH_TIMEOUT_MS = 30_000;
const knownIds = new Set(Object.values(circuitFeatures.CIRCUIT_MAP));

export async function refreshReferences(ids, { fetchSource = fetch, output = OUTPUT } = {}) {
  const requested = new Set(ids);
  if (!requested.size) {
    throw new Error("pass the bacinger feature ids to pin (see tools/lib/circuit-features.cjs)");
  }
  const unknown = [...requested].filter((id) => !knownIds.has(id));
  if (unknown.length) throw new Error(`unknown pinned reference ids: ${unknown.join(", ")}`);

  const response = await fetchSource(SOURCE, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`reference fetch failed: HTTP ${response.status}`);
  const source = await response.json();
  if (source?.type !== "FeatureCollection" || !Array.isArray(source.features))
    throw new Error("upstream reference must be a GeoJSON FeatureCollection");
  const replacements = new Map();
  for (const feature of source.features) {
    const id = feature?.properties?.id;
    if (!requested.has(id)) continue;
    if (replacements.has(id)) throw new Error(`multiple upstream features for requested id: ${id}`);
    replacements.set(id, feature);
  }
  const missing = [...requested].filter((id) => !replacements.has(id));
  if (missing.length) throw new Error(`missing requested ids: ${missing.join(", ")}`);

  const pinned = JSON.parse(await fs.readFile(output, "utf8"));
  if (pinned?.type !== "FeatureCollection" || !Array.isArray(pinned.features))
    throw new Error("pinned reference must be a GeoJSON FeatureCollection");
  const features = new Map();
  for (const feature of pinned.features) {
    const id = feature?.properties?.id;
    if (!knownIds.has(id)) throw new Error(`unknown id in pinned reference: ${id}`);
    if (features.has(id)) throw new Error(`duplicate id in pinned reference: ${id}`);
    features.set(id, feature);
  }
  for (const [id, feature] of replacements) features.set(id, feature);
  const unpinned = [...knownIds].filter((id) => !features.has(id));
  if (unpinned.length) throw new Error(`missing ids in merged reference: ${unpinned.join(", ")}`);

  const merged = { ...pinned, retrieved: new Date().toISOString().slice(0, 10), features: [...features.values()] };
  await fs.writeFile(output, `${JSON.stringify(merged, null, 1)}\n`);
  return { refreshed: replacements.size, total: features.size };
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  exitIfHelp(args, USAGE);
  const { refreshed, total } = await refreshReferences(args);
  console.log(`refreshed ${refreshed} of ${total} pinned circuits in ${OUTPUT.pathname}`);
}
