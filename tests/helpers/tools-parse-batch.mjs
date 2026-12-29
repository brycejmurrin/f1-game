/* tools-parse-batch.mjs — one Node process parses every tools/*.js tool (stdin JSON in, stdout JSON out).
 * Matches node --check goals: .mjs as module, .cjs/.js as script; shebang lines stripped. */
import fs from "node:fs";
import vm from "node:vm";
import { SourceTextModule } from "node:vm";
import { absSrc } from "./abs-src.mjs";

function stripShebang(src) {
  return src.startsWith("#!") ? src.slice(src.indexOf("\n") + 1) : src;
}

function parseError(err) {
  const line = (err.stack || String(err)).split("\n").find((l) => l.includes("Error")) || String(err);
  return line.trim();
}

function checkOne({ abs, rel, ext }) {
  let src = stripShebang(fs.readFileSync(abs, "utf8"));
  try {
    if (ext === ".mjs") new SourceTextModule(src, { identifier: absSrc(rel) });
    else new vm.Script(src, { filename: absSrc(rel) });
    return null;
  } catch (err) {
    return parseError(err);
  }
}

const files = JSON.parse(fs.readFileSync(0, "utf8"));
const broken = [];
for (const f of files) {
  const err = checkOne(f);
  if (err) broken.push(`${f.rel}: ${err}`);
}
process.stdout.write(JSON.stringify({ broken }) + "\n");