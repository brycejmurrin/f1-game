// Local release gate. Always collect fresh evidence from the package being checked.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual as same } from "node:util";

const root = fileURLToPath(new URL("../", import.meta.url));
const expectedHosts = ["claude", "codex", "copilot", "gemini", "opencode"];
const cases = { movement: 0, reordered: 0, track: 2, renderer: 2, stalled: 1, invalid: 1 };
const limit = 36500, referenceLimit = 106000;
const manual = ["f1-orchestrator", "f1-pr-steward"];

export function assess(rows, pkg = root) {
  const failures = [];
  const skills = path.join(pkg, "skills");
  const names = fs.readdirSync(skills).sort();
  const automatic = names.filter(name => !manual.includes(name));
  const bytes = names.reduce((sum, name) => sum + fs.statSync(path.join(skills, name, "SKILL.md")).size, 0);
  const referenceBytes = fs.readdirSync(skills, { recursive: true })
    .filter(file => file.split(path.sep)[1] === "references" && file.endsWith(".md"))
    .reduce((sum, file) => sum + fs.statSync(path.join(skills, file)).size, 0);
  if (referenceBytes > referenceLimit) failures.push("reference budget");
  if (bytes > limit) failures.push("skill budget");
  if (names.length !== 32 || automatic.length !== 30) failures.push("skill inventory");
  if (!same(rows.map(row => row.host).sort(), expectedHosts)) failures.push("host inventory");
  for (const row of rows) {
    const codex = row.host === "codex";
    if (row.passed !== true || row.discovered !== (codex ? 32 : 26) ||
        ![row.missing, row.extra, row.duplicates].every(items => same(items, [])))
      failures.push(row.host + " discovery");
    if (codex && ![row.prompt?.visible, row.prompt?.described].every(items =>
      Array.isArray(items) && same([...items].sort(), automatic))) failures.push("Codex prompt visibility");
    const { results, score, total } = row.behavior ?? {};
    if (score !== 6 || total !== 6 || !Array.isArray(results) ||
        !same(results.map(test => test.name).sort(), Object.keys(cases).sort()) ||
        results.some(test => test.passed !== true || test.exit !== cases[test.name] || test.expected !== test.exit))
      failures.push(row.host + " comparison");
  }
  return { version: JSON.parse(fs.readFileSync(path.join(pkg, "plugin.json"))).version,
    skillBytes: bytes, limit, referenceBytes, referenceLimit, failures, passed: failures.length === 0 };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const child = spawnSync("python3", [path.join(root, "tests/hosts.py")],
    { encoding: "utf8", timeout: 600000, stdio: ["ignore", "pipe", "inherit"] });
  if (child.error) throw child.error;
  const rows = JSON.parse(child.stdout);
  const gate = assess(rows);
  if (child.status !== 0) {
    gate.failures.push("host runner");
    gate.passed = false;
  }
  console.log(JSON.stringify({ ...gate, rows }, null, 2));
  if (!gate.passed) process.exitCode = 1;
}
