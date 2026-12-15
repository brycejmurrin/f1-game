// Print blind queries or score a JSON array of ordered skill names (null for unrelated tasks).
import { readFileSync } from "node:fs";
const cases = JSON.parse(readFileSync(new URL("./routes.json", import.meta.url), "utf8"));
const [file] = process.argv.slice(2);
if (!file) {
  console.log(JSON.stringify(cases.map(c => c.query), null, 2));
} else {
  const answers = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(answers) || answers.length !== cases.length) {
    throw new Error(`Expected an array of ${cases.length} answers`);
  }
  const misses = cases.flatMap(({ query, expected }, i) =>
    answers[i] === expected ? [] : [{ query, expected, actual: answers[i] }]);
  console.log(JSON.stringify({ total: cases.length, passed: cases.length - misses.length, misses }, null, 2));
  if (misses.length) process.exitCode = 1;
}
