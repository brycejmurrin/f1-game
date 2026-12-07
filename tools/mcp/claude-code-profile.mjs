#!/usr/bin/env node
/** @doc Open Claude Code sign-in or the cloud session picker in an operator's private terminal. */
import { spawnSync } from "node:child_process";
import { harnessAccounts, harnessCliEnv, selectHarnessAccount } from "./apex-harness-accounts.mjs";

const help = `Usage: node tools/mcp/claude-code-profile.mjs <status|login|sessions> <account>
Configure the alias in APEX_HARNESS_ACCOUNTS under claude-code.
Use login in a private terminal and enter the approval code at Claude Code's prompt.
Use sessions to open the interactive Claude Code cloud session picker.`;

const fail = (message) => {
  console.error(message);
  process.exitCode = 1;
};

function main(args) {
  if (args.length === 1 && args[0] === "--help") return console.log(help);
  const [operation, account] = args;
  if (args.length !== 2 || !["status", "login", "sessions"].includes(operation)) return fail(help);
  if (operation !== "status" && (!process.stdin.isTTY || !process.stdout.isTTY)) {
    return fail("Use an interactive private terminal for this operation.");
  }
  const config = harnessAccounts(process.env);
  const selected = selectHarnessAccount(config, "claude-code", account, process.env);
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
      env, stdio: "inherit",
    });
    if (picker.status !== 0) fail("Claude Code closed the cloud session picker with an error.");
    return;
  }

  const email = signedIn && typeof state.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(state.email)
    ? state.email : undefined;
  console.log(JSON.stringify({ account, signedIn, ...(email && { email }) }));
  if (!signedIn) process.exitCode = 1;
}

main(process.argv.slice(2));
