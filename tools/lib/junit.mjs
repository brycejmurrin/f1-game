// @ts-check
/**
 * @doc One reader for Playwright junit.xml: `<testcase>` walk, XML attribute decoding, spec-path normalisation.
 *
 * Shared by tools/ci/junit-failed.mjs, flake-tally.mjs and spec-timings.mjs (#7408 row 3, #6552 item 4), which
 * each carried their own copy of the testcase regex and two `normaliseSpec`s that disagreed on an empty name.
 * tools/ci/dropped-group-runs.mjs keeps an inline copy ON PURPOSE: it must run as a lone file with no repo import
 * (tests/unit/dropped-group-runs.test.mjs, "the verdict job can run it: the file alone").
 * Node builtins only, so any sparse checkout that carries tools/lib can run its callers.
 */

/** Decode the five XML entities plus decimal and hex character references. `&amp;` goes last, so `&amp;lt;`
 *  reads as the text `&lt;`, not `<`. */
export function unescapeXml(s) {
  return String(s)
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, "&");
}

/** One decoded attribute from a tag's attribute text, or null when absent. */
export function attr(attrs, name) {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(String(attrs || ""));
  return m ? unescapeXml(m[1]) : null;
}

/** A junit classname to its repo path: `specs/<id>.spec.js`, `./tests/specs/<id>.spec.js` or `specs/<id>.spec.js extra`
 *  → `tests/specs/<id>.spec.js`. Junit drops the tests/ prefix (testDir ./tests). An empty name stays "". */
export function normaliseSpec(name) {
  let file = String(name || "").split(" ")[0].replace(/^\.\//, "");
  if (!file) return "";
  if (!file.startsWith("tests/")) file = "tests/" + file;
  return file;
}

/** True when `file` names a Playwright spec. */
export const isSpecFile = (file) => /\.spec\.js$/.test(file);

/** Playwright puts logs and assertion messages in CDATA. Ignore their markup before scanning any tags. */
export function withoutCdata(xml) {
  return String(xml || "").replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "");
}

/**
 * Every `<testcase>` in document order. A self-closing case is a pass; a block has children only on a failure,
 * error, skip or attached output. `name` and `classname` are entity-decoded; `spec` is the normalised classname
 * ("" when there is none).
 * @param {string} xml
 * @returns {Generator<{ attrs: string, body: string, name: string | null, classname: string | null, spec: string,
 *   failed: boolean, skipped: boolean }>}
 */
export function* testcases(xml) {
  for (const m of withoutCdata(xml).matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const attrs = m[1] || "", body = m[2] || "";
    const classname = attr(attrs, "classname");
    yield {
      attrs, body,
      name: attr(attrs, "name"),
      classname,
      spec: normaliseSpec(classname),
      failed: /<(?:failure|error)\b/.test(body),
      skipped: /<skipped\b/.test(body),
    };
  }
}

/** Number of `<testcase>` elements: a junit with none ran no test body. */
export function testcaseCount(xml) {
  return (withoutCdata(xml).match(/<testcase\b/g) || []).length;
}
