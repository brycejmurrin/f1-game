#!/usr/bin/env node
/** @doc Open Claude Code sign-in or the cloud session picker in an operator's private terminal. */
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { Writable } from "node:stream";
import { harnessAccounts, harnessCliEnv, selectHarnessAccount } from "./apex-harness-accounts.mjs";
import { submitClaudeApproval } from "./apex-claude-auth.mjs";
import { readOrigin } from "./apex-harness-sessions.mjs";

const help = `Usage: node tools/mcp/claude-code-profile.mjs <status|login|sessions> <account>
       node tools/mcp/claude-code-profile.mjs sessions <account> --checkout <path>
       node tools/mcp/claude-code-profile.mjs approve <requestId>
Configure the alias in APEX_HARNESS_ACCOUNTS under claude-code.
Use login in a private terminal and enter the approval code at Claude Code's prompt.
Use approve to submit a code privately for an MCP approval request.
Use sessions to open the interactive Claude Code cloud session picker.
Use --checkout to replay in a separate checkout of the same GitHub repository.`;

const fail = (message) => {
  console.error(message);
  process.exitCode = 1;
};

function readPrivateCode() {
  return new Promise((resolve) => {
    const muted = new Writable({ write(_chunk, _encoding, done) { done(); } });
    const input = createInterface({ input: process.stdin, output: muted, terminal: true, historySize: 0 });
    process.stderr.write("Paste the Claude approval code and press Enter. The terminal hides the code.\n");
    input.on("SIGINT", () => input.close());
    input.once("close", () => resolve(""));
    input.question("", (code) => { resolve(code.trim()); input.close(); });
  });
}

async function main(args) {
  if (args.length === 1 && args[0] === "--help") return console.log(help);
  const [operation, account] = args;
  if (args.length === 2 && operation === "approve") {
    const binding = process.env.APEX_CLAUDE_AUTH_CODE?.trim();
    delete process.env.APEX_CLAUDE_AUTH_CODE;
    if (!binding && !process.stdin.isTTY) return fail("Use a private terminal or a temporary APEX_CLAUDE_AUTH_CODE secret binding.");
    const code = binding || await readPrivateCode();
    if (!await submitClaudeApproval(account, code)) return fail("The private approval was declined or the request has expired.");
    return console.log("Approval submitted. Check its status through Apex.");
  }
  const checkout = operation === "sessions" && args.length === 4 && args[2] === "--checkout" ? args[3] : undefined;
  if ((args.length !== 2 && !checkout) || !["status", "login", "sessions"].includes(operation)) return fail(help);
  if (operation !== "status" && (!process.stdin.isTTY || !process.stdout.isTTY)) {
    return fail("Use an interactive private terminal for this operation.");
  }
  if (checkout) {
    const signal = AbortSignal.timeout(5_000);
    const source = fileURLToPath(new URL("../../", import.meta.url));
    const [expected, actual] = await Promise.all([readOrigin(source, signal), readOrigin(checkout, signal)]).catch(() => []);
    if (!expected || expected !== actual) return fail("Use a checkout with the same GitHub origin as this copy of Apex.");
  }
  const config = harnessAccounts(process.env);
  const selected = selectHarnessAccount(config, "claude-code", account, process.env, {
    initializeProfile: operation === "login",
  });
  if (!selected.ok) return fail(selected.message);

  const env = harnessCliEnv(process.env, "claude-code", selected.profileDir);
  const bin = env.APEX_CLAUDE_BIN || "claude";
  const authOptions = { cwd: selected.profileDir, env, encoding: "utf8", timeout: 15_000 };
  const auth = () => {
    const result = spawnSync(bin, ["auth", "status", "--json"], authOptions);
    if (result.error) return null;
    try {
      const state = JSON.parse(result.stdout);
      if (typeof state?.loggedIn !== "boolean") return null;
      return state;
    } catch { return null; }
  };
  let state = auth();
  if (!state) return fail("Claude Code auth status failed. Check the CLI installation and configured profile.");

  if (operation === "login" && !state.loggedIn) {
    const login = spawnSync(bin, ["auth", "login", "--claudeai"], {
      cwd: selected.profileDir, env: { ...env, BROWSER: "/bin/false" }, stdio: "inherit",
    });
    if (login.status !== 0) return fail("Claude Code sign-in did not complete.");
    state = auth();
    if (!state) return fail("Could not verify the Claude Code sign-in.");
  }

  const signedIn = state.loggedIn && state.authMethod === "claude.ai";
  if (operation === "sessions") {
    if (!signedIn) return fail(`Sign in to Claude Code with the login command for ${account}.`);
    const picker = spawnSync(bin, ["--setting-sources", "", "--strict-mcp-config", "--settings",
      '{"disableAllHooks":true,"disableClaudeAiConnectors":true}', "--tools", "", "--permission-mode", "plan", "--teleport"], {
      cwd: checkout, env: { ...env, ...(process.env.TERM && { TERM: process.env.TERM }) }, stdio: "inherit",
    });
    if (picker.status !== 0) fail("Claude Code closed the cloud session picker with an error.");
    return;
  }

  const email = signedIn && typeof state.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(state.email)
    ? state.email : undefined;
  console.log(JSON.stringify({ account, signedIn, ...(email && { email }) }));
  if (!signedIn) process.exitCode = 1;
}

await main(process.argv.slice(2));
