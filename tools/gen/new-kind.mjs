// @doc Scaffold a packed scenery LOD kind in the shared LodSelect table.
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { checkBands, lintKinds, lodSource, modelIds, readKinds } from "../check/lod-kinds.mjs";

const usage = "Usage: node tools/gen/new-kind.mjs --name NAME --radius METRES --min-detail 1|2 --bands JSON [--dry-run]";
const registry = /^  const KINDS = Object\.freeze\(\{ ([^\n]+) \}\);$/m;

function main() {
  const { values } = parseArgs({ options: {
    name: { type: "string" },
    radius: { type: "string" },
    "min-detail": { type: "string" },
    bands: { type: "string" },
    "dry-run": { type: "boolean" },
    help: { type: "boolean" },
  } });
  if (values.help) {
    console.log(usage);
    return;
  }
  const name = values.name;
  const radius = Number(values.radius);
  const minDetail = Number(values["min-detail"]);
  if (!/^[a-z][a-z0-9_]*$/.test(name ?? "") || !Number.isFinite(radius) || radius <= 0 || ![1, 2].includes(minDetail) || !values.bands) {
    throw new Error(usage);
  }
  const bands = JSON.parse(values.bands);
  if (!Array.isArray(bands) || bands.some((band) => !band || typeof band !== "object")) {
    throw new Error(`${name}: expected an array of band objects`);
  }
  checkBands(bands, name);

  const models = modelIds();
  const ranges = new Map();
  for (const [index, band] of bands.entries()) {
    if (index === bands.length - 1) {
      if (band.model !== undefined) throw new Error(`${name}: the final cull band has no model`);
      continue;
    }
    const model = band.model;
    if (typeof model !== "string" || !/^[\w-]+$/.test(model) || !models.has(model)) {
      throw new Error(`${name}: unknown asset-pack model ${model}`);
    }
    const range = ranges.get(model);
    if (range && range[1] !== index - 1) throw new Error(`${name}: ${model} bands must be contiguous`);
    ranges.set(model, [range ? range[0] : index, index]);
  }

  const source = readFileSync(lodSource, "utf8");
  if (Object.hasOwn(readKinds(source), name)) throw new Error(`${name}: kind already exists`);
  if (!registry.test(source)) throw new Error("cannot locate the LodSelect.KINDS registry");
  const constant = `KIND_${name.toUpperCase()}`;
  const rows = bands.map(({ band, px }) => `      Object.freeze({ band: ${JSON.stringify(band)}, px: ${px} }),`).join("\n");
  const matches = [...ranges].map(([model, [from, to]]) =>
    `      if (/^mesh:${model}(\\||$)/.test(rec.model)) return [${from}, ${to}];`).join("\n");
  const entry = `  const ${constant} = Object.freeze({
    name: "${name}", r: ${radius}, minDetail: ${minDetail},
    bands: Object.freeze([
${rows}
    ]),
    match(rec) {
${matches}
      return null;
    },
  });`;
  const updated = source.replace(registry, (_, entries) =>
    `${entry}\n  const KINDS = Object.freeze({ ${entries}, ${name}: ${constant} });`);
  lintKinds(readKinds(updated), models);
  if (values["dry-run"]) {
    console.log(`${entry}\nRegistry entry: ${name}: ${constant}`);
  } else {
    writeFileSync(lodSource, updated);
    console.log(`Added ${name} to LodSelect.KINDS`);
  }
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
