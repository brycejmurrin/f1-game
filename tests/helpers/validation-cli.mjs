// validation-cli.mjs — shared by the tests/unit/validation-cli-*.test.mjs files
// (#3043 T5-30): the repo root, the node CLI runner (node-run.mjs), and a self-cleaning fixture
// dir under artifacts/tmp.
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./root.mjs";
import { nodeRun } from "./node-run.mjs";
export { ROOT };

/** The node CLI runner, now tests/helpers/node-run.mjs `nodeRun` (#7925 m10). */
export const cli = (file, args = [], env = {}) => nodeRun(file, args, env);
export const fixture = (t) => {
  const parent = path.join(ROOT, "artifacts/tmp");
  fs.mkdirSync(parent, { recursive: true });
  const dir = fs.mkdtempSync(path.join(parent, "validation-cli-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
