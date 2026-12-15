// @doc Bounded static load-edge evidence for manifest-covered classic scripts.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";

const require = createRequire(import.meta.url);
export const EDGE_KINDS = ["declared", "derived-eval", "derived-call", "guarded", "unresolved"];
export const EDGE_PAGE_SIZE = 30;
export const EDGE_PAGE_LIMIT = 100;
const CANDIDATE_LIMIT = 8;

function workspaceFile(root, file) {
  const actual = fs.realpathSync(path.resolve(root, file));
  const relative = path.relative(root, actual);
  if (path.isAbsolute(relative) || relative.split(path.sep)[0] === "..") throw Error("source resolves outside the workspace");
  return actual;
}

function scriptBundles({ full, deferred, lazyBundles }, file) {
  const groups = [["FULL", full], ...Object.entries(deferred).map(([name, scripts]) => [`DEFERRED.${name}`, scripts]),
    ...Object.entries(lazyBundles)];
  return groups.flatMap(([name, scripts]) => {
    const index = scripts.indexOf(file);
    return index === -1 ? [] : [{ name, position: index + 1 }];
  });
}

function declaredEdges(catalog) {
  return Object.entries(catalog).flatMap(([manifestKey, pairs]) =>
    /_EDGES$/.test(manifestKey) && Array.isArray(pairs) ? pairs.map(([provider, consumer], index) => ({
      kind: "declared", provider, consumer, manifestKey, manifestPosition: index + 1,
    })) : []);
}

function staticEdges(scan, graph, file, direction) {
  const lateProviders = new Map();
  for (const [provider, record] of scan.files) {
    for (const name of record.assignsCall) {
      const providers = lateProviders.get(name) ?? [];
      providers.push(provider);
      lateProviders.set(name, providers);
    }
  }
  const rows = [];
  const records = direction === "dependencies" ? [[file, scan.files.get(file)]] : scan.files;
  for (const [consumer, record] of records) {
    if (!record) continue;
    for (const [kind, names] of [["derived-eval", record.evalReads], ["derived-call", record.callReads], ["guarded", record.typeofReads]]) {
      for (const name of names) {
        if (record.assigns.has(name)) continue;
        const providers = scan.assignedBy.get(name) ?? [];
        const late = lateProviders.get(name) ?? [];
        const row = { kind, consumer, global: name };
        if (providers.length === 1) rows.push({ ...row, provider: providers[0] });
        else if (kind === "guarded" || providers.length || late.length || graph.files[consumer].externalReads.includes(name)) {
          // Late writers are candidates for reverse lookup, never load-time providers.
          const candidates = providers.length ? providers : late;
          const reason = providers.length ? "multiple-providers" : late.length ? "call-time-providers"
            : kind === "guarded" ? "no-eval-provider" : "no-scanned-provider";
          if (kind === "guarded") rows.push({ ...row, candidates, reason });
          else rows.push({ ...row, kind: "unresolved", phase: kind === "derived-eval" ? "eval" : "call", candidates, reason });
        }
      }
    }
    for (const { line, site } of record.unscannable) {
      rows.push({ kind: "unresolved", consumer, line, site, reason: "computed-global-key" });
    }
  }
  for (const { file: consumer, error } of scan.errors) {
    rows.push({ kind: "unresolved", consumer, reason: "scan-error", detail: error.slice(0, 160) });
  }
  return rows;
}

function compareRows(a, b) {
  return EDGE_KINDS.indexOf(a.kind) - EDGE_KINDS.indexOf(b.kind)
    || (a.provider ?? "").localeCompare(b.provider ?? "") || a.consumer.localeCompare(b.consumer)
    || (a.global ?? "").localeCompare(b.global ?? "") || (a.manifestKey ?? "").localeCompare(b.manifestKey ?? "")
    || (a.manifestPosition ?? 0) - (b.manifestPosition ?? 0) || (a.line ?? 0) - (b.line ?? 0)
    || (a.phase ?? "").localeCompare(b.phase ?? "") || (a.site ?? "").localeCompare(b.site ?? "");
}

function pageRow(row) {
  if (row.candidates === undefined) return row;
  return {
    ...row,
    candidateCount: row.candidates.length,
    candidates: [...row.candidates].sort().slice(0, CANDIDATE_LIMIT),
  };
}

function renderRow(row) {
  const source = row.manifestKey ? `tools/manifest.cjs:${row.manifestKey}[${row.manifestPosition}]` : row.global;
  const target = row.line ? `${row.consumer}:${row.line}` : row.consumer;
  const candidates = row.candidateCount > 0 ? ` candidates: ${row.candidates.join(", ")}${row.candidateCount > row.candidates.length ? " …" : ""}` : "";
  const note = [source, row.phase, row.reason, row.site, row.detail].filter(Boolean).join("; ");
  return `[${row.kind}] ${row.provider ? `${row.provider} → ` : ""}${target}${note ? ` (${note})` : ""}${candidates}`;
}

class ScriptEdgeIndex {
  #files = new Map();
  #manifest = null;

  constructor(root) {
    this.root = fs.realpathSync(root);
  }

  #scanFile(file, scanSource) {
    let source;
    try {
      source = fs.readFileSync(workspaceFile(this.root, file), "utf8");
    } catch (error) {
      throw Error(error.code ? `cannot read listed source (${error.code})` : error.message);
    }
    const cached = this.#files.get(file);
    if (cached?.source === source) return cached.record;
    const record = scanSource(source, file);
    this.#files.set(file, { source, record });
    return record;
  }

  #catalog() {
    // Compare contents, not HEAD or timestamps, before reusing a roster.
    const manifestPath = workspaceFile(this.root, "tools/manifest.cjs");
    const source = fs.readFileSync(manifestPath, "utf8");
    if (this.#manifest?.path === manifestPath && this.#manifest.source === source) return this.#manifest.catalog;
    delete require.cache[manifestPath];
    const catalog = require(manifestPath);
    this.#manifest = { path: manifestPath, source, catalog };
    return catalog;
  }

  declaredDependents(providers) {
    return declaredEdges(this.#catalog()).filter(edge => providers.has(edge.provider)).sort(compareRows);
  }

  async query({ file, direction = "dependencies", kind, offset = 0, limit = EDGE_PAGE_SIZE }) {
    const { buildGraph, listFiles, scanRepo, scanSource } = await import("../check/scan-globals.mjs");
    const catalog = this.#catalog();
    const roster = listFiles(catalog);
    const listed = new Set(roster.all);
    if (!listed.has(file)) throw Error(`${file} is not a manifest-covered classic script`);
    for (const previous of this.#files.keys()) if (!listed.has(previous)) this.#files.delete(previous);
    const scan = kind === "declared" ? null : scanRepo(this.root, { catalog, scanFile: listedFile => this.#scanFile(listedFile, scanSource) });
    const declared = kind === undefined || kind === "declared" ? declaredEdges(catalog) : [];
    const derived = scan ? staticEdges(scan, buildGraph(scan), file, direction) : [];
    const rows = [...declared, ...derived]
      .filter(row => (!kind || row.kind === kind) && (direction === "dependencies"
        ? row.consumer === file : row.provider === file || row.candidates?.includes(file)))
      .sort(compareRows);
    const page = rows.slice(offset, offset + limit).map(pageRow);
    const nextOffset = offset + page.length < rows.length ? offset + page.length : null;
    const bundles = scriptBundles(roster, file);
    const scope = direction === "dependents" && scan ? " Reverse edges with unknown providers cannot be attributed." : "";
    const summary = scan ? `${scan.files.size} manifest scripts scanned.` : "Manifest declarations only.";
    const errors = scan?.errors.length ? ` Scan failures: ${scan.errors.length}.` : "";
    const text = [`${file} ${direction}: ${rows.length} evidence rows. ${summary}${errors}`,
      ...(scan ? [`Static evidence. Runtime script injection and receiver handoffs may be unresolved.${scope}`] : []), ...page.map(renderRow),
      ...(nextOffset !== null ? [`… ${rows.length - nextOffset} more (offset: ${nextOffset})`] : [])].join("\n");
    return { content: [{ type: "text", text }], structuredContent: {
      file, direction, kind: kind ?? null, bundles, total: rows.length, offset, limit, nextOffset,
      scannedFiles: scan?.files.size ?? 0, scanErrorCount: scan?.errors.length ?? 0, rows: page,
    }, isError: false };
  }
}

const EDGE_WORKER = "apex-lsp-script-edges";
const MAX_PENDING_QUERIES = 3;

export class ScriptEdges {
  #declared;
  #worker;
  #pending = new Map();
  #shared = new Map();
  #nextId = 0;

  constructor(root) { this.root = fs.realpathSync(root); }

  declaredDependents(providers) {
    this.#declared ??= new ScriptEdgeIndex(this.root);
    return this.#declared.declaredDependents(providers);
  }

  #disconnect(worker, error) {
    if (worker !== this.#worker) return;
    this.#worker = undefined;
    for (const { reject } of this.#pending.values()) reject(error);
    this.#pending.clear();
    this.#shared.clear();
  }

  #start() {
    const worker = new Worker(new URL(import.meta.url), { execArgv: [], workerData: { role: EDGE_WORKER, root: this.root } });
    this.#worker = worker;
    worker.on("message", ({ id, result, error }) => {
      if (worker !== this.#worker) return;
      const query = this.#pending.get(id);
      if (!query) return;
      this.#pending.delete(id);
      if (!this.#pending.size) worker.unref();
      if (error !== undefined) query.reject(Error(error));
      else query.resolve(result);
    });
    worker.on("error", error => this.#disconnect(worker, error));
    worker.on("exit", code => this.#disconnect(worker, Error(`Script edge worker exited (code ${code}); retry the query`)));
    return worker;
  }

  async query(args) {
    if (args.kind === "declared") {
      this.#declared ??= new ScriptEdgeIndex(this.root);
      return this.#declared.query(args);
    }
    const key = JSON.stringify([args.file, args.direction ?? "dependencies", args.kind ?? null,
      args.offset ?? 0, args.limit ?? EDGE_PAGE_SIZE]);
    const existing = this.#shared.get(key);
    if (existing) return existing;
    if (this.#pending.size >= MAX_PENDING_QUERIES) throw Error("Script edge query queue is full; retry after an active query finishes");
    const worker = this.#worker ?? this.#start(), id = ++this.#nextId;
    worker.ref();
    const query = new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      try { worker.postMessage({ id, args }); }
      catch (error) {
        this.#pending.delete(id);
        if (!this.#pending.size) worker.unref();
        reject(error);
      }
    });
    this.#shared.set(key, query);
    try { return await query; }
    finally { if (this.#shared.get(key) === query) this.#shared.delete(key); }
  }

  stop() {
    const worker = this.#worker;
    if (!worker) return;
    this.#disconnect(worker, Error("Script edge worker stopped"));
    void worker.terminate().catch(() => {});
  }
}

if (!isMainThread && workerData?.role === EDGE_WORKER) {
  const index = new ScriptEdgeIndex(workerData.root);
  parentPort.on("message", async ({ id, args }) => {
    try { parentPort.postMessage({ id, result: await index.query(args) }); }
    catch (error) { parentPort.postMessage({ id, error: String(error.message || error) }); }
  });
}
