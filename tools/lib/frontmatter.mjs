// frontmatter.mjs — split a Markdown file's leading `---` YAML block from its body.
// @doc One `splitFrontmatter(text)` for skills, agent cards and rules; LF or CRLF, block closed by `---` on its own line.

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

/** `{ matched, fm, body }`: `fm` is the text between the fences ("" when there is none), `body` what follows the
 *  closing fence (the whole text when there is no block). Pure. */
export function splitFrontmatter(text) {
  const m = FRONTMATTER.exec(text);
  return m ? { matched: true, fm: m[1], body: text.slice(m[0].length) } : { matched: false, fm: "", body: text };
}
