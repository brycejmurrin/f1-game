// @doc Read an open F1 issue and check one scoped transcript page for its canonical reference.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { REPO, urlFor } from "../ci/github-api.mjs";
import { ghExecAsync } from "../lib/gh-cli.mjs";
import { transcriptProviders, readHarnessSessions, readOrigin, safeText, validateHarnessRead } from "./apex-harness-sessions.mjs";
import { ACCOUNT_SCHEMA } from "./apex-harness-accounts.mjs";

export const HARNESS_ISSUE = {
  name: "apex_harness_issue", week: 6, kind: "tree",
  description: "Tree — read an open F1 GitHub issue. Pass provider and sessionId to check one transcript page. The counts view omits the issue body and raw transcript evidence.",
  inputSchema: { type: "object", additionalProperties: false, required: ["issueNumber"], properties: {
    issueNumber: { type: "integer", minimum: 1, maximum: 2147483647 },
    provider: { type: "string", enum: transcriptProviders },
    account: ACCOUNT_SCHEMA,
    sessionId: { type: "string", minLength: 1, maxLength: 200 },
    runId: { type: "string", minLength: 1, maxLength: 200 },
    transcriptScope: { type: "string", enum: ["run", "conversation"], description: "Cursor Cloud only. Select run history or retained conversation text." },
    cursor: { type: "string", minLength: 1, maxLength: 4096 },
    view: { type: "string", enum: ["counts"] },
    dryRun: { type: "boolean" },
  } },
};

const fail = (error, message) => ({ ok: false, error, message });
const exec = promisify(execFile);
// A REST page of 100 comments at GitHub's 65,536-character body cap, 4 UTF-8 bytes each, plus metadata.
const CURL_RAW_MAX_BUFFER = 32 * 1024 * 1024;
const COMMENT_BODY_CHARS = 4097;
const capChars = (text, max) => {
  if (typeof text !== "string" || text.length <= max) return text;
  let out = "";
  let count = 0;
  for (const ch of text) {
    if (count++ === max) break;
    out += ch;
  }
  return out;
};
const trimComment = (row) => row && typeof row === "object"
  ? { id: row.id, html_url: row.html_url, created_at: row.created_at, body: capChars(row.body, COMMENT_BODY_CHARS) }
  : row;

export async function readHarnessGithub(endpoint, { root, signal, jq, maxBuffer = 512 * 1024 }) {
  const singleIssue = /^\d+$/.test(String(endpoint));
  // Pin both GitHub host and repository even when gh is configured for multiple hosts.
  try {
    const { stdout } = await ghExecAsync(["api", "--hostname", "github.com", "--method", "GET",
      `repos/${REPO}/issues/${endpoint}`, "--jq", jq],
    { cwd: root, signal, timeout: 12_000, maxBuffer, env: { ...process.env, GH_PROMPT_DISABLED: "1" } });
    return JSON.parse(stdout);
  } catch (error) {
    const commentPage = /^\d+\/comments\?per_page=[1-9]\d?&page=[1-9]\d*$/.test(String(endpoint));
    if (error.code !== "ENOENT" || (!singleIssue && !commentPage)) throw error;
  }

  // Minimal gateway hosts can read public issues and comment pages without gh. curl returns the raw REST
  // payload (every field, untrimmed bodies), so it gets the raw bound and is trimmed below like the gh jq.
  let stdout;
  try {
    ({ stdout } = await exec("curl", ["--disable", "--fail", "--silent", "--show-error",
      "--header", "Accept: application/vnd.github+json",
      "--header", "X-GitHub-Api-Version: 2022-11-28", urlFor(`issues/${endpoint}`)],
    { cwd: root, signal, timeout: 12_000, maxBuffer: Math.max(maxBuffer, CURL_RAW_MAX_BUFFER) }));
  } catch (error) {
    if (error.code === "ENOENT") error.missing = "curl";
    throw error;
  }
  const data = JSON.parse(stdout);
  // The same projection as the inbox's gh jq: the comment fields, each body capped at COMMENT_BODY_CHARS.
  if (!singleIssue) return Array.isArray(data) ? data.map(trimComment) : data;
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
    jq: options.includeBody === false
      ? "{number,state,title,html_url,updated_at,isPull:(.pull_request != null)}"
      : "{number,state,title,body,html_url,updated_at,isPull:(.pull_request != null)}" });
}

const toolCalls = (record) => record.mcpTools ?? record.toolCalls ?? [];
const toolName = (call) => call.name ?? call.tool;

function issueToolReceipts(evidence, issueNumber) {
  const turns = evidence?.turns ?? [];
  const records = evidence?.run ? [evidence.run, ...turns] : turns;
  const calls = records.flatMap(record => toolCalls(record)
    .filter(call => /(?:^|__)apex_harness_issue$/.test(toolName(call) ?? ""))
    .map(call => {
      const issue = call.issue;
      let issueMatch = "unknown";
      if (call.status === "succeeded" && issue?.ok === true && Number.isSafeInteger(issue.issueNumber) &&
          issue.issueNumber > 0 && ["open", "closed"].includes(issue.state)) {
        issueMatch = issue.issueNumber === issueNumber && issue.state === "open" ? "exact" : "mismatch";
      }
      return { turnId: record.turnId ?? null, id: call.id ?? null, status: call.status,
        exactIssueRead: issueMatch === "exact", issueMatch };
    }));
  const complete = !evidence?.truncated && records.length > 0 && records.every(record => record.toolCoverage === "complete" &&
    toolCalls(record).every(call => typeof toolName(call) === "string" && !["", "mcp"].includes(toolName(call))));
  return { scope: evidence?.scope ?? null, calls,
    activity: calls.length ? "observed" : complete ? "none" : "unknown" };
}

export async function readHarnessIssue(args, { root, signal, mock, origin = readOrigin, issueRead = getIssue,
  sessionRead = readHarnessSessions } = {}) {
  const { issueNumber, provider, account, sessionId, runId, transcriptScope, cursor, dryRun, view } = args;
  if (!Number.isSafeInteger(issueNumber) || issueNumber < 1 || issueNumber > 2147483647) {
    return fail("bad_args", "Choose a valid issue number.");
  }
  const checksTranscript = [provider, account, sessionId, runId, transcriptScope, cursor].some(value => value !== undefined);
  const selection = { provider, ...(account !== undefined && { account }), sessionId };
  const transcriptArgs = { operation: "transcript", ...selection, runId, transcriptScope, cursor, limit: 10 };
  if (checksTranscript) {
    if (!transcriptProviders.includes(provider)) return fail("bad_args", "Choose a transcript provider and sessionId.");
    const invalid = validateHarnessRead(transcriptArgs);
    if (invalid) return invalid;
  }
  if (view !== undefined && (view !== "counts" || !checksTranscript)) {
    return fail("bad_args", "The counts view requires a transcript provider and sessionId.");
  }
  if (mock || dryRun) {
    if (checksTranscript) {
      const preview = await sessionRead({ ...transcriptArgs, dryRun: true }, { root, signal, mock });
      if (!preview.ok) return preview;
    }
    return { ok: true, dryRun: true, issueNumber, ...(account !== undefined && { account }) };
  }
  const deadline = AbortSignal.timeout(40_000);
  const bounded = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const url = `https://github.com/${REPO}/issues/${issueNumber}`;
  try {
    if (await origin(root, bounded) !== REPO) return fail("scope_required", "The checkout must have the F1 GitHub origin.");
    const includeBody = view !== "counts";
    const issue = await issueRead(issueNumber, { root, signal: bounded, includeBody });
    if (issue.number !== issueNumber || issue.html_url !== url || issue.isPull !== false) {
      return fail("not_issue", "The response did not identify the requested F1 issue.");
    }
    if (issue.state !== "open") return fail("issue_closed", "This workflow requires an open issue.");
    const body = includeBody ? safeText(issue.body, 4001) : "";
    const result = { ok: true, untrustedData: true,
      evidence: { issueRead: { source: "github.com", issueNumber, status: "succeeded" } }, issue: {
      number: issueNumber, url, state: issue.state, title: safeText(issue.title, 250), updatedAt: issue.updated_at,
      ...(includeBody && { bodyExcerpt: body.slice(0, 4000), bodyTruncated: body.length > 4000 }),
    } };
    if (!sessionId) return result;
    const page = await sessionRead(transcriptArgs, { root, signal: bounded, scanForIssue: true });
    if (!page.ok) {
      if (page.error !== "transcript_expired" || page.next?.transcriptScope !== "conversation") return page;
      return { ...page, issue: result.issue, evidence: result.evidence, untrustedData: true,
        next: { issueNumber, ...selection, transcriptScope: "conversation", ...(view !== undefined && { view }) } };
    }
    // A bare #123 can refer to any repository. Accept only a qualified link or slug.
    const boundary = String.raw`(?=$|[\s<>"'\x60)\]}>]|[.,;:!?](?=$|[\s)"'\]}]))`;
    const prefix = String.raw`(?:^|[^a-z0-9_./:-])`;
    const link = String.raw`https://github\.com/${REPO}/issues/${issueNumber}(?=[?#]|${boundary})`;
    const reference = new RegExp(`${prefix}(?:${link}|${REPO}#${issueNumber}${boundary})`, "i");
    const matched = page.items.filter(row => reference.test(row.text));
    const clippedRows = page.items.filter(row => row.textTruncated).length;
    result.evidence.transcriptReference = { source: page.source, rowsChecked: page.items.length, referencesOnPage: matched.length,
      textCoverage: clippedRows ? "partial" : "complete", ...(clippedRows > 0 && { clippedRows }) };
    result.evidence.providerToolReceipt = issueToolReceipts(page.evidence, issueNumber);
    const continuedRunId = page.runId ?? runId;
    const next = page.nextCursor && { issueNumber, ...selection, cursor: page.nextCursor,
      ...(continuedRunId !== undefined && { runId: continuedRunId }), ...(transcriptScope !== undefined && { transcriptScope }), ...(view !== undefined && { view }) };
    return { ...result, transcript: { provider, ...(page.account && { account: page.account }), sessionId, source: page.source, rowsChecked: page.items.length,
      referencesOnPage: matched.length, roles: [...new Set(matched.map(row => row.role))], nextCursor: page.nextCursor ?? null,
      ...(page.runId && { runId: page.runId }), ...(includeBody && { evidence: page.evidence }),
      ...(next && { next }),
      ...(page.transcriptSource && { transcriptSource: page.transcriptSource }),
      ...(page.pagination && { pagination: page.pagination }),
      ...(page.transcriptCompleteness !== undefined && { transcriptCompleteness: page.transcriptCompleteness }) } };
  } catch (error) {
    if (signal?.aborted) return fail("cancelled", "The issue check was cancelled.");
    if (deadline.aborted || error.killed) return fail("timeout", "The issue read timed out.");
    if (error.code === "ENOENT") {
      return fail("cli_unavailable", error.missing === "curl"
        ? "Neither the GitHub CLI nor curl is on the MCP host. Install either one."
        : "Install the GitHub CLI on the MCP host.");
    }
    return fail("issue_read_failed", "GitHub issue lookup failed. Verify issue visibility and GitHub connectivity or CLI login on the MCP host.");
  }
}
