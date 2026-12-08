// @doc Classify harness tool result envelopes and retain verifiable issue evidence.

const INCOMPLETE = Symbol("incomplete receipt");
const MAX_DEPTH = 8;
const MAX_NODES = 128;
const MAX_JSON_CHARS = 64 * 1024;
const MAX_BLOCKS = 32;

function* receiptNodes(value, depth = 0, budget = { remaining: MAX_NODES }) {
  if (value == null) return;
  if (depth > MAX_DEPTH || budget.remaining-- <= 0) {
    yield INCOMPLETE;
    return;
  }
  if (typeof value === "string") {
    if (value.length > MAX_JSON_CHARS) yield INCOMPLETE;
    else if (/^\s*[\[{]/.test(value)) {
      let decoded;
      try { decoded = JSON.parse(value); }
      catch { yield INCOMPLETE; return; }
      yield* receiptNodes(decoded, depth + 1, budget);
    }
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_BLOCKS) yield INCOMPLETE;
    for (const block of value.slice(0, MAX_BLOCKS)) {
      if (typeof block?.text === "string" && (block.type === "text" || block.type === undefined)) {
        yield* receiptNodes(block.text, depth + 1, budget);
      }
    }
    return;
  }
  if (typeof value !== "object") return;
  yield value;
  for (const child of [value.structuredContent, value.content, value.OkayOutput,
    value.jsonrpc === "2.0" ? value.result : undefined]) {
    yield* receiptNodes(child, depth + 1, budget);
  }
}

export function readToolOutcome(value) {
  let incomplete = false;
  let succeeded = false;
  for (const node of receiptNodes(value)) {
    if (node === INCOMPLETE) {
      incomplete = true;
      continue;
    }
    if (node.isError === true || node.is_error === true || node.ok === false || node.success === false ||
        Object.hasOwn(node, "Error") || (node.jsonrpc === "2.0" && node.error != null)) return "failed";
    incomplete ||= node.truncated === true;
    succeeded ||= node.isError === false || node.is_error === false || node.ok === true || node.success === true ||
      Object.hasOwn(node, "OkayOutput");
  }
  return incomplete ? "incomplete" : succeeded ? "succeeded" : "unknown";
}

export function readIssueProof(value, outcome, repository) {
  if (outcome !== "succeeded") return null;
  let proof = null;
  for (const node of receiptNodes(value)) {
    if (node === INCOMPLETE) return null;
    const issue = node.issue;
    if (node.ok !== true || !Number.isSafeInteger(issue?.number) || issue.number < 1 || issue.number > 2147483647 ||
        !["open", "closed"].includes(issue.state) ||
        issue.url !== `https://github.com/${repository}/issues/${issue.number}`) continue;
    if (proof && (proof.issueNumber !== issue.number || proof.state !== issue.state)) return null;
    proof = { ok: true, issueNumber: issue.number, state: issue.state };
  }
  return proof;
}
