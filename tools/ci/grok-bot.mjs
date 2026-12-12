#!/usr/bin/env node
// @doc Grok Bot client, READ ONLY, per account: list bots, a bot's setup, its chat, or export everything to artifacts/.
// @skill steward
//
// Grok Bot (xAI's assistant app) runs its bots on Grok Build (formerly Cursor). One Grok Build API key per account,
// bound as CURSOR_API_TOKEN_<ALIAS> or CURSOR_API_KEY_<ALIAS> (accounts A and B: --account a / --account b), exchanges
// for a session token; nothing is printed but names, counts and the chat text you ask for. Never sends a message,
// edits a bot or runs a routine. MCP twin: apex_harness_sessions {provider:"grok-bot", account}.
//
//   node tools/ci/grok-bot.mjs accounts                                  aliases the environment binds
//   node tools/ci/grok-bot.mjs whoami [--account a] [--json]             each key's account email (GET api.cursor.com/v1/me)
//   node tools/ci/grok-bot.mjs bots --account a [--json]
//   node tools/ci/grok-bot.mjs setup <bot-id|name> --account a [--json]  instructions, skills, routines in full
//   node tools/ci/grok-bot.mjs chat <bot-id|name> --account a [--limit 50 | --all] [--json]
//   node tools/ci/grok-bot.mjs export --account a [--out DIR]            every bot: setup.json/.md, chat.jsonl/.md
//                                                                        (default artifacts/grok-bot/<alias>-<date>/)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CliArgError, runCli } from "../lib/cli-args.mjs";
import { cursorKey, cursorKeyAliases } from "../lib/cursor-account-key.mjs";
import { botSummary, entryRow, grokBotClient, grokBotId } from "../mcp/apex-harness-grokbot.mjs";
import { cleanHarnessText as clean } from "../mcp/apex-harness-text.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const USAGE = "usage: grok-bot.mjs accounts | whoami | bots | setup <bot> | chat <bot> [--limit N | --all] | export [--out DIR]  --account <alias> [--json]";
const PAGE = 200;

export function parseArgs(argv) {
  const out = { positional: [], json: false, all: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const next = argv[++i];
      if (next === undefined || next.startsWith("--")) throw new CliArgError(`${arg} needs a value. ${USAGE}`);
      return next;
    };
    if (arg === "--account") out.account = value().toLowerCase();
    else if (arg === "--limit") out.limit = Number(value());
    else if (arg === "--out") out.out = value();
    else if (arg === "--json") out.json = true;
    else if (arg === "--all") out.all = true;
    else if (arg.startsWith("--")) throw new CliArgError(`unknown flag ${arg}. ${USAGE}`);
    else out.positional.push(arg);
  }
  if (out.account !== undefined && !/^[a-z][a-z0-9-]{0,31}$/.test(out.account)) throw new CliArgError("--account takes an alias such as a or b");
  if (out.limit !== undefined && !(Number.isInteger(out.limit) && out.limit > 0)) throw new CliArgError("--limit takes a positive integer");
  return out;
}

/** Which account each bound key belongs to: alias, env name, account email and key label; never the key. */
export async function whoami(env, { account, fetchImpl = fetch } = {}) {
  const aliases = account ? [[account, cursorKey(env, account).name]] : [...cursorKeyAliases(env)];
  const rows = [];
  for (const [alias, name] of aliases) {
    const { key } = cursorKey(env, alias);
    if (!key) { rows.push({ alias, env: name, error: "missing_credential" }); continue; }
    const response = await fetchImpl("https://api.cursor.com/v1/me", { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" } });
    const body = response.ok ? await response.json().catch(() => ({})) : (await response.body?.cancel?.(), {});
    rows.push(response.ok ? { alias, env: name, email: body.userEmail ?? null, keyName: body.apiKeyName ?? null }
      : { alias, env: name, error: `HTTP ${response.status}` });
  }
  return rows;
}

const slug = (name) => String(name).replace(/[^\w]+/g, "-").replace(/^-|-$/g, "") || "bot";

/** Every transcript entry of a bot, oldest first, as rows (paged backwards by seq). */
export async function readChat(call, agentId, { max = Infinity } = {}) {
  const rows = new Map();
  let before;
  for (let pages = 0; pages < 5000 && rows.size < max; pages++) {
    const { entries = [] } = await call("ListGrokBotTranscriptEntries", { agentId, limit: PAGE, ...(before && { beforeSeq: String(before) }) });
    let added = 0;
    for (const entry of entries) {
      const row = entryRow(entry);
      if (Number.isFinite(row.seq) && !rows.has(row.seq)) { rows.set(row.seq, row); added++; }
    }
    if (!entries.length || !added) break;
    const oldest = Math.min(...entries.map((entry) => Number(entry.seq)));
    if (!(oldest > 1) || (before !== undefined && oldest >= before)) break;
    before = oldest;
  }
  return [...rows.values()].sort((a, b) => a.seq - b.seq).slice(-max);
}

export async function readSetup(call, agent) {
  const agentId = agent.agentId;
  const [page, skills, routines] = await Promise.all([
    call("GetGrokBotAgentPage", { agentId }),
    call("ListGrokBotAgentSkills", { agentId }),
    call("ListGrokBotAgentRoutines", { agentId }),
  ]);
  return {
    ...botSummary(agent), description: clean(agent.description ?? ""),
    instructions: clean(page.knowledge?.instructions ?? ""),
    skills: (skills.skills ?? []).map(({ name, description, body, source }) =>
      ({ name: clean(name ?? ""), description: clean(description ?? ""), source, body: clean(body ?? "") })),
    routines: (routines.routines ?? []).map((routine) => {
      let record = {};
      try { record = JSON.parse(routine.recordJson || "{}"); } catch { record = {}; }
      return { name: clean(routine.name ?? record.name ?? ""), trigger: clean(routine.triggerDescription ?? ""),
        schedule: routine.schedule || null, enabled: record.isEnabled !== false,
        prompt: record.prompt == null ? null : clean(record.prompt), lastRunAt: record.lastRunAt ?? null };
    }),
  };
}

export function setupMarkdown(setup) {
  const lines = [`# ${setup.name}`, "", `id ${setup.id} · ${setup.kind} · created ${setup.createdAt ?? "?"}`, ""];
  if (setup.description) lines.push(setup.description, "");
  lines.push("## Instructions", "", setup.instructions || "_none_", "");
  lines.push(`## Skills (${setup.skills.length})`, "");
  for (const skill of setup.skills) lines.push(`### ${skill.name}`, "", skill.description ?? "", "", skill.body ?? "", "");
  lines.push(`## Routines (${setup.routines.length})`, "");
  for (const routine of setup.routines) {
    lines.push(`### ${routine.name}`, "", `${routine.trigger ?? ""}${routine.schedule ? ` · \`${routine.schedule}\`` : ""}${routine.enabled ? "" : " · disabled"}`, "");
    if (routine.prompt) lines.push(routine.prompt, "");
  }
  return lines.join("\n");
}

export function chatMarkdown(name, rows) {
  const lines = [`# ${name} — chat (${rows.length} entries)`, ""];
  for (const row of rows) {
    lines.push(`### ${row.role}${row.author ? ` · ${row.author}` : ""} · ${row.at ?? `seq ${row.seq}`}`, "", row.text || `_${row.kind}_`, "");
  }
  return lines.join("\n");
}

function client(account) {
  if (!account) throw new CliArgError(`pass --account <alias>. ${USAGE}`);
  const { key } = cursorKey(process.env, account);
  const upper = account.toUpperCase();
  if (!key) throw new CliArgError(`BLOCKED no CURSOR_API_TOKEN_${upper} or CURSOR_API_KEY_${upper} in the environment`);
  return grokBotClient({ key });
}

async function findAgent(call, ref) {
  if (!ref) throw new CliArgError(`name a bot (id or name). ${USAGE}`);
  const { agents = [] } = await call("ListGrokBotAgents", {});
  const match = grokBotId.test(ref) ? agents.filter((agent) => agent.agentId === ref)
    : agents.filter((agent) => String(agent.name).toLowerCase().includes(ref.toLowerCase()));
  if (match.length !== 1) throw new CliArgError(match.length ? `"${ref}" matches ${match.length} bots; use the id` : `no bot "${ref}" on this account`);
  return match[0];
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === "--help" || cmd === "-h" || rest.includes("--help")) return console.log(USAGE);
  const args = parseArgs(rest);
  const print = (value) => console.log(typeof value === "string" ? value : JSON.stringify(value, null, 2));
  if (cmd === "accounts") {
    const aliases = [...cursorKeyAliases(process.env)];
    if (args.json) return print(aliases.map(([alias, env]) => ({ alias, env })));
    if (!aliases.length) return print("no CURSOR_API_TOKEN_<ALIAS> / CURSOR_API_KEY_<ALIAS> bound");
    for (const [alias, env] of aliases) print(`ACCOUNT ${alias} (${env})`);
    return;
  }
  if (cmd === "whoami") {
    const rows = await whoami(process.env, { account: args.account });
    if (args.json) return print(rows);
    if (!rows.length) return print("no CURSOR_API_TOKEN_<ALIAS> / CURSOR_API_KEY_<ALIAS> bound");
    for (const row of rows) print(row.error ? `ACCOUNT ${row.alias} (${row.env ?? "unbound"}) ERROR ${row.error}`
      : `ACCOUNT ${row.alias} (${row.env}) ${row.email ?? "?"} key "${row.keyName ?? "?"}"`);
    return;
  }
  if (cmd === "bots") {
    const call = client(args.account);
    const bots = ((await call("ListGrokBotAgents", {})).agents ?? []).map(botSummary);
    if (args.json) return print(bots);
    for (const bot of bots) print(`BOT ${bot.id} ${bot.kind} ${bot.updatedAt ?? "-"} "${bot.name}"`);
    return;
  }
  if (cmd === "setup") {
    const call = client(args.account);
    const setup = await readSetup(call, await findAgent(call, args.positional[0]));
    return print(args.json ? setup : setupMarkdown(setup));
  }
  if (cmd === "chat") {
    const call = client(args.account);
    const agent = await findAgent(call, args.positional[0]);
    const rows = await readChat(call, agent.agentId, { max: args.all ? Infinity : args.limit ?? 50 });
    if (args.json) return print(rows);
    return print(chatMarkdown(agent.name, rows));
  }
  if (cmd === "export") {
    const call = client(args.account);
    const date = new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
    const out = path.resolve(args.out ?? path.join(ROOT, "artifacts", "grok-bot", `${args.account}-${date}`));
    fs.mkdirSync(out, { recursive: true, mode: 0o700 });
    const { agents = [] } = await call("ListGrokBotAgents", {});
    fs.writeFileSync(path.join(out, "bots.json"), JSON.stringify(agents.map(botSummary), null, 2), { mode: 0o600 });
    for (const agent of agents) {
      const dir = path.join(out, `${slug(agent.name)}-${String(agent.agentId).slice(0, 8)}`);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const setup = await readSetup(call, agent);
      const rows = await readChat(call, agent.agentId);
      fs.writeFileSync(path.join(dir, "setup.json"), JSON.stringify(setup, null, 2), { mode: 0o600 });
      fs.writeFileSync(path.join(dir, "setup.md"), setupMarkdown(setup), { mode: 0o600 });
      fs.writeFileSync(path.join(dir, "chat.jsonl"), rows.map((row) => JSON.stringify(row)).join("\n") + (rows.length ? "\n" : ""), { mode: 0o600 });
      fs.writeFileSync(path.join(dir, "chat.md"), chatMarkdown(agent.name, rows), { mode: 0o600 });
      print(`EXPORTED "${agent.name}" skills ${setup.skills.length} routines ${setup.routines.length} chat ${rows.length}`);
    }
    return print(`DONE ${agents.length} bots -> ${out}`);
  }
  throw new CliArgError(USAGE);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) runCli(main);
