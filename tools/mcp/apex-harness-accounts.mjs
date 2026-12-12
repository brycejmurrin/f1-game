/** @doc Resolve host-configured harness account aliases without exposing credentials. */
import { lstatSync, mkdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { cursorKeyAliases } from "../lib/cursor-account-key.mjs";

const alias = /^[a-z][a-z0-9-]{0,31}$/;
export const ACCOUNT_SCHEMA = { type: "string", maxLength: 32, pattern: alias.source };

// Grok Build is the renamed Cursor: its Cloud Agents and Grok Bot APIs take the same key, bound as CURSOR_API_KEY_* or
// CURSOR_API_TOKEN_*. GROK_API_TOKEN_* stays accepted for grok-cloud hosts that bound a Cloud Agents key under it.
const cursorKeyEnv = /^CURSOR_API_(?:KEY|TOKEN)(?:_[A-Z0-9_]+)?$/;
const keyEnvs = {
  "cursor-cloud": cursorKeyEnv,
  "grok-cloud": /^(?:GROK_API_TOKEN|CURSOR_API_(?:KEY|TOKEN))(?:_[A-Z0-9_]+)?$/,
  "grok-bot": cursorKeyEnv,
  "claude-managed": /^ANTHROPIC_API_KEY(?:_[A-Z0-9_]+)?$/,
};
// Providers that gain an alias for every CURSOR_API_{KEY,TOKEN}_<ALIAS> the environment binds; an explicit entry wins.
const derivedProviders = ["cursor-cloud", "grok-cloud", "grok-bot"];
const providers = [...Object.keys(keyEnvs), "claude-code", "cursor-cli"];
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const failure = (error, message) => ({ ok: false, error, message });
const invalid = () => failure("account_config_invalid", "Check the host's APEX_HARNESS_ACCOUNTS configuration.");

function validEntry(provider, entry) {
  if (!record(entry)) return false;
  if (provider === "claude-code" || provider === "cursor-cli" || (provider === "grok-cloud" && (Object.hasOwn(entry, "profileDir") || Object.hasOwn(entry, "profile")))) {
    return Object.keys(entry).length === 1 && (entry.profile === "managed" || (typeof entry.profileDir === "string" && isAbsolute(entry.profileDir)));
  }
  if (typeof entry.keyEnv !== "string" || entry.keyEnv.length > 80 || !keyEnvs[provider].test(entry.keyEnv)) return false;
  if (provider !== "claude-managed") return Object.keys(entry).length === 1;
  return Object.keys(entry).length === 2 && typeof entry.agentId === "string" && /^agent_[a-z0-9]{1,150}$/i.test(entry.agentId);
}

function privateProfile(profileDir) {
  try {
    const info = lstatSync(profileDir);
    return info.isDirectory() && (info.mode & 0o077) === 0 && info.uid === process.getuid();
  } catch {
    return false;
  }
}

export function harnessAuthDirectory(env) {
  const root = env.APEX_HARNESS_AUTH_DIR || env.APEX_CLAUDE_AUTH_DIR;
  return typeof root === "string" && isAbsolute(root) && privateProfile(root) ? root : null;
}

function managedProfile(env, provider, account, initializeProfile) {
  let directory = harnessAuthDirectory(env);
  if (!directory) return failure("approval_disabled", "Configure APEX_HARNESS_AUTH_DIR as a private host directory.");
  for (const part of ["profiles", provider, account]) {
    directory = join(directory, part);
    try {
      if (initializeProfile) {
        try { mkdirSync(directory, { mode: 0o700 }); }
        catch (error) { if (error.code !== "EEXIST") throw error; }
      }
      const info = lstatSync(directory);
      if (info.isDirectory() && info.uid === process.getuid() && (info.mode & 0o077) === 0) continue;
    } catch (error) {
      if (!initializeProfile && error.code === "ENOENT") {
        return failure("account_profile_uninitialized", "Start sign-in to initialize this account's private profile.");
      }
    }
    return failure("account_profile_required", "The managed profile path must contain only private directories owned by the MCP user.");
  }
  return { ok: true, profileDir: directory };
}

function withDerivedAccounts(registry, env) {
  const derived = cursorKeyAliases(env);
  for (const provider of derivedProviders) {
    for (const [name, keyEnv] of derived) {
      const accounts = registry[provider] ??= {};
      if (!Object.hasOwn(accounts, name) && Object.keys(accounts).length < 20) accounts[name] = { keyEnv };
    }
  }
  return { ok: true, registry };
}

export function harnessAccounts(env) {
  const config = env.APEX_HARNESS_ACCOUNTS;
  if (!config) return withDerivedAccounts({}, env);
  if (Buffer.byteLength(config) > 16_384) return invalid();
  try {
    const registry = JSON.parse(config);
    if (!record(registry)) return invalid();
    for (const [provider, accounts] of Object.entries(registry)) {
      if (!providers.includes(provider) || !record(accounts) || Object.keys(accounts).length > 20) return invalid();
      if (Object.entries(accounts).some(([name, entry]) => !alias.test(name) || !validEntry(provider, entry))) return invalid();
    }
    return withDerivedAccounts(registry, env);
  } catch {
    return invalid();
  }
}

export function validateHarnessWriteCredential(env, credential) {
  const config = harnessAccounts(env);
  if (!config.ok) return config;

  const namedReadBindings = Object.values(config.registry)
    .flatMap((accounts) => Object.values(accounts).map((entry) => entry.keyEnv))
    .filter(Boolean);
  const readBindings = ["CURSOR_API_KEY", "CURSOR_API_TOKEN", "GROK_API_TOKEN", "ANTHROPIC_API_KEY", ...namedReadBindings];
  if (readBindings.some((name) => env[name]?.trim() === credential)) {
    return failure("credential_scope_required", "Bind a dedicated write key distinct from the default and named harness read credentials.");
  }
  return { ok: true };
}

export function selectHarnessAccount(config, provider, account, env, { initializeProfile = false } = {}) {
  if (typeof account !== "string" || !alias.test(account) || !providers.includes(provider)) {
    return failure("bad_args", "Choose a valid account alias and an account-aware provider.");
  }
  if (!config.ok) return config;
  const accounts = config.registry[provider];
  if (!accounts || !Object.hasOwn(accounts, account)) {
    return failure("account_not_found", "Choose a configured account alias for this provider.");
  }
  const { keyEnv, agentId, profileDir, profile } = accounts[account];
  if (profile === "managed") return managedProfile(env, provider, account, initializeProfile);
  if (profileDir) {
    return privateProfile(profileDir) ? { ok: true, profileDir }
      : failure("account_profile_required", "The selected account needs a private CLI profile owned by the MCP user.");
  }
  const key = env[keyEnv]?.trim();
  return key ? { ok: true, key, agentId }
    : failure("missing_credential", "Bind the credential for the selected account on the MCP host.");
}

export function listHarnessAccounts(config, provider, env) {
  if (!config.ok) return [];
  return Object.keys(config.registry[provider] ?? {}).sort().map((account) => {
    const selected = selectHarnessAccount(config, provider, account, env);
    return { account, configured: selected.ok, ...(selected.error && { error: selected.error }) };
  });
}

export function harnessCliEnv(env, provider, profileDir) {
  const runtime = Object.fromEntries(Object.entries(env).filter(([name]) =>
    /^(?:PATH|HOME|USER|LOGNAME|LANG|LC_[A-Z_]+|TZ|TMPDIR|APEX_(?:CLAUDE|GROK|CURSOR)_BIN|SSL_CERT_FILE|SSL_CERT_DIR|NODE_EXTRA_CA_CERTS|NODE_USE_ENV_PROXY)$/i.test(name)
    || /^(?:HTTPS?_PROXY|NO_PROXY|ALL_PROXY)$/i.test(name)));
  if (provider === "grok-cloud") return { ...runtime, GROK_HOME: profileDir };
  if (provider === "cursor-cli") return { ...runtime, CURSOR_CONFIG_DIR: profileDir, XDG_CONFIG_HOME: profileDir,
    AGENT_CLI_CREDENTIAL_STORE: "file", NO_OPEN_BROWSER: "1" };
  return { ...runtime, CLAUDE_CONFIG_DIR: profileDir, ENABLE_CLAUDEAI_MCP_SERVERS: "false" };
}
