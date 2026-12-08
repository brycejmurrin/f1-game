// @doc Read an open F1 issue and check one scoped transcript page for its canonical reference.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { REPO, urlFor } from "../ci/github-api.mjs";
import { transcriptProviders, readHarnessSessions, readOrigin, safeText } from "./apex-harness-sessions.mjs";
import { ACCOUNT_SCHEMA } from "./apex-harness-accounts.mjs";

export const HARNESS_ISSUE = {
  name: "apex_harness_issue", week: 6, kind: "tree",
  description: "Tree — read an open F1 GitHub issue. Pass provider and sessionId together to check one transcript page for its canonical issue reference. Returns match counts and a continuation, without quoting the transcript.",
  inputSchema: { type: "object", additionalProperties: false, required: ["issueNumber"], properties: {
    issueNumber: { type: "integer", minimum: 1, maximum: 2147483647 },
    provider: { type: "string", enum: transcriptProviders },
    account: ACCOUNT_SCHEMA,
    sessionId: { type: "string", minLength: 1, maxLength: 200 },
    runId: { type: "string", minLength: 1, maxLength: 200 },
    transcriptScope: { type: "string", enum: ["run", "conversation"], description: "Cursor Cloud only. Select run history or retained conversation text." },
    cursor: { type: "string", minLength: 1, maxLength: 1152 },
    dryRun: { type: "boolean" },
  } },
};

const fail = (error, message) => ({ ok: false, error, message });
const exec = promisify(execFile);

export async function readHarnessGithub(endpoint, { root, signal, jq, maxBuffer = 512 * 1024 }) {
  const singleIssue = /^\d+$/.test(String(endpoint));
  // Pin both GitHub host and repository even when gh is configured for multiple hosts.
  try {
    const { stdout } = await exec("gh", ["api", "--hostname", "github.com", "--method", "GET",
      `repos/${REPO}/issues/${endpoint}`, "--jq", jq],
    { cwd: root, signal, timeout: 12_000, maxBuffer, env: { ...process.env, GH_PROMPT_DISABLED: "1" } });
    return JSON.parse(stdout);
  } catch (error) {
    const commentPage = /^\d+\/comments\?per_page=[1-9]\d?&page=[1-9]\d*$/.test(String(endpoint));
    if (error.code !== "ENOENT" || (!singleIssue && !commentPage)) throw error;
  }

  // Minimal gateway hosts can read public issues and comment pages without gh.
  const { stdout } = await exec("curl", ["--disable", "--fail", "--silent", "--show-error",
    "--header", "Accept: application/vnd.github+json",
    "--header", "X-GitHub-Api-Version: 2022-11-28", urlFor(`issues/${endpoint}`)],
  { cwd: root, signal, timeout: 12_000, maxBuffer });
  const data = JSON.parse(stdout);
  // The inbox validates the page and parses only its comment fields.
  if (!singleIssue) return data;
  return {
    number: data.number,
    state: data.state,
    title: data.title,
    body: data.body,
    html_url: data.html_url,
    updated_at: data.updated_at,
    isPull: data.pull_request != null,
  };
}

function getIssue(number, options) {
  return readHarnessGithub(number, { ...options,
    jq: "{number,state,title,body,html_url,updated_at,isPull:(.pull_request != null)}" });
}

function issueToolReceipts(evidence, issueNumber) {
  const turns = evidence?.turns ?? [];
  const records = evidence?.run ? [evidence.run, ...turns] : turns;
  const calls = records.flatMap(record => (record.mcpTools ?? record.toolCalls ?? [])
    .filter(call => /(?:^|__)apex_harness_issue$/.test(call.name ?? call.tool ?? ""))
    .map(call => {
      const exactIssueRead = call.status === "succeeded" && call.issue?.ok === true &&
        call.issue.issueNumber === issueNumber && call.issue.state === "open";
      return { turnId: record.turnId ?? null, id: call.id ?? null, status: call.status, exactIssueRead };
    }));
  const complete = !evidence?.truncated && turns.length > 0 && turns.every(turn => turn.toolCoverage === "complete");
  return { scope: evidence?.scope ?? null, calls,
    activity: calls.length ? "observed" : complete ? "none" : "unknown" };
}

export async function readHarnessIssue(args, { root, signal, mock, origin = readOrigin, issueRead = getIssue,
  sessionRead = readHarnessSessions } = {}) {
  const { issueNumber, provider, account, sessionId, runId, transcriptScope, cursor, dryRun } = args;
  if (transcriptScope !== undefined && (provider !== "cursor-cloud" || !sessionId ||
      !["run", "conversation"].includes(transcriptScope) || (transcriptScope === "conversation" && runId !== undefined))) {
    return fail("bad_args", "Choose transcriptScope for a Cursor Cloud transcript check and omit runId for conversation text.");
  }
  if (!Number.isSafeInteger(issueNumber) || issueNumber < 1 || issueNumber > 2147483647 ||
      (provider !== undefined && !transcriptProviders.includes(provider)) || Boolean(sessionId) !== Boolean(provider) ||
      (account !== undefined && (!sessionId || typeof account !== "string" || !new RegExp(ACCOUNT_SCHEMA.pattern).test(account))) ||
      (runId !== undefined && ((provider !== "cursor-cloud" && !(provider === "grok-cloud" && account !== undefined)) || !sessionId || typeof runId !== "string" || !/^[a-z0-9_][a-z0-9_-]{0,199}$/i.test(runId))) ||
      (cursor !== undefined && !sessionId)) return fail("bad_args", "Use an issue number, and supply provider and sessionId together for transcript checks.");
  if (mock || dryRun) return { ok: true, dryRun: true, issueNumber, ...(account !== undefined && { account }) };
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
    const result = { ok: true, untrustedData: true,
      evidence: { issueRead: { source: "github.com", issueNumber, status: "succeeded" } }, issue: {
      number: issueNumber, url, state: issue.state, title: safeText(issue.title, 250), updatedAt: issue.updated_at,
      bodyExcerpt: body.slice(0, 4000), bodyTruncated: body.length > 4000,
    } };
    if (!sessionId) return result;
    const selection = { provider, ...(account !== undefined && { account }), sessionId };
    const page = await sessionRead({
      operation: "transcript", ...selection, runId, transcriptScope, cursor, limit: 10,
    }, { root, signal: bounded });
    if (!page.ok) {
      if (page.error !== "transcript_expired" || page.next?.transcriptScope !== "conversation") return page;
      return { ...page, issue: result.issue, evidence: result.evidence, untrustedData: true,
        next: { issueNumber, ...selection, transcriptScope: "conversation" } };
    }
    // A bare #123 can refer to any repository. Accept only a qualified link or slug.
    const boundary = String.raw`(?=$|[\s<>"'\x60)\]}>]|[.,;:!?](?=$|[\s)"'\]}]))`;
    const prefix = String.raw`(?:^|[^a-z0-9_./:-])`;
    const link = String.raw`https://github\.com/${REPO}/issues/${issueNumber}(?=[?#]|${boundary})`;
    const reference = new RegExp(`${prefix}(?:${link}|${REPO}#${issueNumber}${boundary})`, "i");
    const matched = page.items.filter(row => reference.test(row.text));
    result.evidence.transcriptReference = { source: page.source, rowsChecked: page.items.length, referencesOnPage: matched.length };
    result.evidence.providerToolReceipt = issueToolReceipts(page.evidence, issueNumber);
    const continuedRunId = page.runId ?? runId;
    const next = page.nextCursor && { issueNumber, ...selection, cursor: page.nextCursor,
      ...(continuedRunId !== undefined && { runId: continuedRunId }), ...(transcriptScope !== undefined && { transcriptScope }) };
    return { ...result, transcript: { provider, ...(page.account && { account: page.account }), sessionId, source: page.source, rowsChecked: page.items.length,
      referencesOnPage: matched.length, roles: [...new Set(matched.map(row => row.role))], nextCursor: page.nextCursor,
      ...(page.runId && { runId: page.runId }), evidence: page.evidence,
      ...(next && { next }),
      ...(page.transcriptSource && { transcriptSource: page.transcriptSource }),
      ...(page.pagination && { pagination: page.pagination }),
      ...(page.transcriptCompleteness !== undefined && { transcriptCompleteness: page.transcriptCompleteness }) } };
  } catch (error) {
    if (signal?.aborted) return fail("cancelled", "The issue check was cancelled.");
    if (deadline.aborted || error.killed) return fail("timeout", "The issue read timed out.");
    if (error.code === "ENOENT") return fail("cli_unavailable", "Install the GitHub CLI on the MCP host.");
    return fail("issue_read_failed", "GitHub issue lookup failed. Verify issue visibility and GitHub connectivity or CLI login on the MCP host.");
  }
}
