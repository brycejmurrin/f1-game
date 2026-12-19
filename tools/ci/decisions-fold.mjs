#!/usr/bin/env node
/**
 * decisions-fold.mjs — docs/DECISIONS.md from per-PR fragments in docs/decisions.d/.
 * @doc Validates `docs/decisions.d` fragments (`--check`); `--fold` appends them into `docs/DECISIONS.md` and deletes them.
 *
 * Every parallel PR used to append a row to docs/DECISIONS.md, so each merge conflicted (#13666 retro).
 * A PR now adds ONE fragment file; DECISIONS.md is updated only by `--fold` (merge train / deploy tip).
 *
 *   node tools/ci/decisions-fold.mjs --check
 *   node tools/ci/decisions-fold.mjs --fold
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { strictFlags } from "../lib/cli-args.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const TARGET = "docs/DECISIONS.md";
export const DIR = "docs/decisions.d";

const ROW = /^\|\s*(D-\d{3})\s*\|/;
const SECTION = /^## /;

/** Parse fragment text → { rows: string[], ids: string[], problems: string[] }. */
export function parseFragment(name, src) {
  const rows = [];
  const ids = [];
  const problems = [];
  const lines = String(src).split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimEnd();
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    if (!ROW.test(t)) {
      problems.push(`${name}:${i + 1}: expected a table row starting with "| D-NNN |", got ${JSON.stringify(t.slice(0, 80))}`);
      continue;
    }
    const cells = t.split("|").slice(1, -1).map((c) => c.trim());
    if (cells.length !== 7) problems.push(`${name}:${i + 1}: expected 7 columns, got ${cells.length}`);
    const id = cells[0];
    if (!/^D-\d{3}$/.test(id)) problems.push(`${name}:${i + 1}: id must be D-NNN (three digits), got ${JSON.stringify(id)}`);
    rows.push(t.endsWith("\n") ? t : `${t}\n`);
    ids.push(id);
  }
  if (!rows.length && !problems.length) problems.push(`${name}: no table rows`);
  return { rows, ids, problems };
}

export function listFragments(root = ROOT) {
  const dir = path.join(root, DIR);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith(".md") && f !== "README.md").sort();
}

/** Every `| D-NNN |` row in the ledger body (table section only). */
export function ledgerRowLines(ledger) {
  const out = [];
  for (const l of ledger.split("\n")) if (ROW.test(l.trim())) out.push(l.trimEnd() + (l.endsWith("\n") ? "" : ""));
  return out.map((l) => (l.endsWith("\n") ? l : `${l}\n`));
}

export function ledgerIds(ledger) {
  return ledgerRowLines(ledger).map((l) => ROW.exec(l.trim())[1]);
}

/** Collect fragments → sorted rows, duplicate problems, ledger collision problems. */
export function collectFragments(root = ROOT, ledgerText = null) {
  const ledger = ledgerText ?? fs.readFileSync(path.join(root, TARGET), "utf8");
  const have = new Set(ledgerIds(ledger));
  const names = listFragments(root);
  const allRows = [];
  const allIds = [];
  const problems = [];
  const seen = new Map();
  for (const n of names) {
    const rel = `${DIR}/${n}`;
    const r = parseFragment(rel, fs.readFileSync(path.join(root, rel), "utf8"));
    problems.push(...r.problems);
    for (const id of r.ids) {
      if (seen.has(id)) problems.push(`${rel}: duplicate id ${id} (also in ${seen.get(id)})`);
      else seen.set(id, rel);
      if (have.has(id)) problems.push(`${rel}: id ${id} already exists in ${TARGET}`);
    }
    allRows.push(...r.rows);
    allIds.push(...r.ids);
  }
  const order = allRows
    .map((row, i) => ({ row, id: allIds[i], num: Number(allIds[i].slice(2)) }))
    .sort((a, b) => a.num - b.num || a.id.localeCompare(b.id));
  return { names, rows: order.map((x) => x.row), ids: order.map((x) => x.id), problems };
}

/** Insert `rows` after the last ledger table row and before the first trailing `##` section. Idempotent: skips rows already present. */
export function fold(ledger, rows) {
  const existing = new Set(ledgerRowLines(ledger).map((l) => l.trim()));
  const add = rows
    .map((r) => r.trimEnd() + "\n")
    .filter((r) => !existing.has(r.trimEnd()))
    .sort((a, b) => {
      const na = Number(ROW.exec(a.trim())[1].slice(2));
      const nb = Number(ROW.exec(b.trim())[1].slice(2));
      return na - nb;
    });
  if (!add.length) return ledger.endsWith("\n") ? ledger : ledger + "\n";
  const lines = ledger.replace(/\s+$/, "").split("\n");
  let insertAt = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (ROW.test(lines[i].trim())) { insertAt = i + 1; break; }
  }
  if (insertAt < 0) throw new Error(`${TARGET}: no table rows found`);
  let tail = lines.length;
  for (let i = insertAt; i < lines.length; i++) {
    if (SECTION.test(lines[i])) { tail = i; break; }
  }
  const before = lines.slice(0, insertAt);
  const mid = lines.slice(insertAt, tail);
  const after = lines.slice(tail);
  const block = [...before, ...add.map((r) => r.trimEnd()), ...mid, ...after];
  return block.join("\n") + "\n";
}

function isMain(url) {
  const entry = process.argv[1] && path.resolve(process.argv[1]);
  return entry === fileURLToPath(url);
}

const USAGE = `usage: node tools/ci/decisions-fold.mjs --check | --fold
  --check  validate docs/decisions.d fragments against the committed ledger
  --fold   append fragment rows into docs/DECISIONS.md and delete the fragments`;

function main(argv) {
  const flags = strictFlags(argv, ["--check", "--fold"], USAGE, {
    exit: (c) => { throw Object.assign(new Error("exit"), { exitCode: c }); },
  });
  if (flags === null) return 0;
  const mode = flags.has("--fold") ? "fold" : flags.has("--check") ? "check" : null;
  if (!mode) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const { names, rows, problems } = collectFragments();
  if (problems.length) {
    process.stderr.write(problems.join("\n") + "\n");
    return 1;
  }
  if (mode === "check") {
    process.stdout.write(`${DIR}: ${names.length} fragment(s) well-formed\n`);
    return 0;
  }
  if (!names.length) {
    process.stdout.write("no fragments to fold\n");
    return 0;
  }
  const ledgerPath = path.join(ROOT, TARGET);
  const next = fold(fs.readFileSync(ledgerPath, "utf8"), rows);
  fs.writeFileSync(ledgerPath, next);
  for (const n of names) fs.unlinkSync(path.join(ROOT, DIR, n));
  process.stdout.write(`${TARGET}: folded ${rows.length} row(s) from ${names.length} fragment(s)\n`);
  return 0;
}

if (isMain(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)) ?? 0; }
  catch (e) { if (e?.exitCode != null) process.exitCode = e.exitCode; else throw e; }
}