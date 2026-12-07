// @doc Read an open F1 issue and check one scoped transcript page for its canonical reference.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { REPO, urlFor } from "../ci/github-api.mjs";
import { providers, readHarnessSessions, readOrigin, safeText } from "./apex-harness-sessions.mjs";

export const HARNESS_ISSUE = {
  name: "apex_harness_issue", week: 6, kind: "tree",
  description: "Tree — read an open F1 GitHub issue. Pass provider and sessionId together to check one transcript page for its canonical issue reference. Returns match counts and a continuation, without quoting the transcript.",
  inputSchema: { type: "object", additionalProperties: false, required: ["issueNumber"], properties: {
    issueNumber: { type: "integer", minimum: 1, maximum: 2147483647 },
    provider: { type: "string", enum: providers },
    sessionId: { type: "string", minLength: 1, maxLength: 200 },
    runId: { type: "string", minLength: 1, maxLength: 200 },
    cursor: { type: "string", minLength: 1, maxLength: 1024 },
    dryRun: { type: "boolean" },
  } },
};

const fail = (error, message) => ({ ok: false, error, message });
const exec = promisify(execFile);

async function getIssue(number, { root, signal }) {
  // Pin both GitHub host and repository even when gh is configured for multiple hosts.
  try {
    const { stdout } = await exec("gh", ["api", "--hostname", "github.com", "--method", "GET",
      `repos/${REPO}/issues/${number}`, "--jq",
      "{number,state,title,body,html_url,updated_at,isPull:(.pull_request != null)}"],
    { cwd: root, signal, timeout: 12_000, maxBuffer: 512 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: "1" } });
    return JSON.parse(stdout);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  // Minimal gateway hosts can read public issues without a GitHub CLI or token.
  const { stdout } = await exec("curl", ["--disable", "--fail", "--silent", "--show-error",
    "--header", "Accept: application/vnd.github+json",
    "--header", "X-GitHub-Api-Version: 2022-11-28", urlFor(`issues/${number}`)],
  { cwd: root, signal, timeout: 12_000, maxBuffer: 512 * 1024 });
  const issue = JSON.parse(stdout);
  return { ...issue, isPull: issue.pull_request != null };
}

export async function readHarnessIssue(args, { root, signal, mock, origin = readOrigin, issueRead = getIssue,
  sessionRead = readHarnessSessions } = {}) {
  const { issueNumber, provider, sessionId, runId, cursor, dryRun } = args;
  if (!Number.isSafeInteger(issueNumber) || issueNumber < 1 || issueNumber > 2147483647 ||
      (provider !== undefined && !providers.includes(provider)) || Boolean(sessionId) !== Boolean(provider) ||
      (runId !== undefined && (provider !== "cursor-cloud" || !sessionId || typeof runId !== "string" || !/^[a-z0-9_][a-z0-9_-]{0,199}$/i.test(runId))) ||
      (cursor !== undefined && !sessionId)) return fail("bad_args", "Use an issue number, and supply provider and sessionId together for transcript checks.");
  if (mock || dryRun) return { ok: true, dryRun: true, issueNumber };
  const deadline = AbortSignal.timeout(40_000);
  const bounded = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const url = `https://github.com/${REPO}/issues/${issueNumber}`;
  try {
    if (await origin(root, bounded) !== REPO) return fail("scope_required", "The checkout must have the F1 GitHub origin.");
    const issue = await issueRead(issueNumber, { root, signal: bounded });
    if (issue.number !== issueNumber || issue.html_url !== url || issue.isPull !== false) {
      return fail("not_issue", "The response did not identify the requested F1 issue.");
    }
    if (issue.state !== "open") return fail("issue_closed", "This workflow requires an open issue.");
    const body = safeText(issue.body, 4001);
    const result = { ok: true, untrustedData: true, issue: {
      number: issueNumber, url, state: issue.state, title: safeText(issue.title, 250), updatedAt: issue.updated_at,
      bodyExcerpt: body.slice(0, 4000), bodyTruncated: body.length > 4000,
    } };
    if (!sessionId) return result;
    const page = await sessionRead({ operation: "transcript", provider, sessionId, runId, cursor, limit: 10 }, { root, signal: bounded });
    if (!page.ok) return page;
    // A bare #123 can refer to any repository. Accept only a qualified link or slug.
    const boundary = String.raw`(?=$|[\s<>"'\x60)\]}>]|[.,;:!?](?=$|[\s)"'\]}]))`;
    const prefix = String.raw`(?:^|[^a-z0-9_./:-])`;
    const link = String.raw`https://github\.com/${REPO}/issues/${issueNumber}(?=[?#]|${boundary})`;
    const reference = new RegExp(`${prefix}(?:${link}|${REPO}#${issueNumber}${boundary})`, "i");
    const matched = page.items.filter(row => reference.test(row.text));
    return { ...result, transcript: { provider, sessionId, source: page.source, rowsChecked: page.items.length,
      referencesOnPage: matched.length, roles: [...new Set(matched.map(row => row.role))], nextCursor: page.nextCursor,
      ...(page.runId && { runId: page.runId }), evidence: page.evidence } };
  } catch (error) {
    if (signal?.aborted) return fail("cancelled", "The issue check was cancelled.");
    if (deadline.aborted || error.killed) return fail("timeout", "The issue read timed out.");
    return fail("issue_read_failed", "GitHub issue lookup failed. Verify issue visibility and GitHub connectivity or CLI login on the MCP host.");
  }
}
