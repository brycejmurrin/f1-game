// @doc Shared bounded agent output with private, retrievable original artifacts.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

export const OUTPUT_LEVELS = Object.freeze(['compact', 'diagnostic', 'full']);
export function validateOutputLevel(value, defaultLevel = 'compact') {
  const level = value === undefined ? defaultLevel : value;
  if (!OUTPUT_LEVELS.includes(level)) throw new Error(`output level must be ${OUTPUT_LEVELS.join('|')}; got ${JSON.stringify(level)}`);
  return level;
}
const contained = (base, target) => { const rel = path.relative(base, target); return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel)); };
function artifactBase(root, create = false) {
  const realRoot = fs.realpathSync(root || process.cwd());
  let dir = realRoot;
  for (const part of ['artifacts', 'agent-output']) {
    dir = path.join(dir, part);
    if (create && !fs.existsSync(dir)) fs.mkdirSync(dir, { mode: 0o700 });
    const stat = fs.lstatSync(dir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('artifact directory must be a real directory');
  }
  return { base: dir, root: realRoot };
}
// Sweep on the first save and periodically as an active gateway retains new evidence.
export const ARTIFACT_TTL_MS = 2 * 24 * 3600 * 1000;
const ARTIFACT_SWEEP_INTERVAL_MS = 3600 * 1000;
const lastSweep = new Map();
function pruneExpiredArtifacts(base, now = Date.now()) {
  const previous = lastSweep.get(base);
  if (previous !== undefined && now >= previous && now - previous < ARTIFACT_SWEEP_INTERVAL_MS) return;
  const names = fs.readdirSync(base);
  lastSweep.set(base, now);
  for (const name of names) {
    try {
      const file = path.join(base, name), stat = fs.lstatSync(file);
      if (stat.isFile() && now - stat.mtimeMs > ARTIFACT_TTL_MS) fs.unlinkSync(file);
    } catch { /* a concurrent reaper or reader won; leave it */ }
  }
}
export function saveOutputArtifact(value, { root = process.cwd(), tool = 'output', kind = 'json' } = {}) {
  const { base } = artifactBase(root, true);
  pruneExpiredArtifacts(base);
  const token = String(tool).replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 60) || 'output';
  const extension = kind === 'json' || kind === 'mcp' ? 'json' : 'log';
  const name = `${token}-${Date.now()}-${randomUUID()}.${extension}`;
  const data = Buffer.isBuffer(value) ? value : typeof value === 'string' ? value : JSON.stringify(value);
  if (data === undefined) throw new Error('cannot retain undefined output');
  fs.writeFileSync(path.join(base, name), data, { flag: 'wx', mode: 0o600 });
  return { path: `artifacts/agent-output/${name}`, bytes: Buffer.byteLength(data), kind, tool };
}
// A text block's JSON: bare, or one fenced block after a prose lead-in (chrome-devtools evaluate_script answers
// "Script ran on page and returned:" + a ```json fence). Unparsed, such a block is only a 650-char head/tail cut.
const FENCED_JSON = /^([^`]*?)```(?:json)?\n([\s\S]*)\n```\s*$/;
export function parseEmbeddedJson(text) {
  try { return { data: JSON.parse(text) }; } catch {}
  const m = FENCED_JSON.exec(text);
  if (!m) return undefined;
  try { return { data: JSON.parse(m[2]), ...(m[1].trim() ? { lead: m[1].trim() } : {}) }; } catch { return undefined; }
}
function excerpt(text, max) {
  if (text.length <= max) return text;
  const head = Math.floor(max * 0.65), tail = max - head;
  // Row-shaped text (lsp rows, logs) is cut on whole lines, and the tail keeps the producer's own paging
  // footer ("… 41 more (offset:12)"): a row cut mid-path is unusable and costs a re-read.
  const lines = text.split('\n');
  if (lines.length > 2 && lines.every(line => line.length <= max / 2)) {
    let used = 0, first = 0, last = lines.length;
    while (first < lines.length && used + lines[first].length + 1 <= head) used += lines[first++].length + 1;
    while (last > first && used + lines[last - 1].length + 1 <= max) used += lines[--last].length + 1;
    // B6 (2026-11-20): a bare marker above the producer's own "… N more (offset:K)" footer read as if paging reached
    // every row. The gateway's cut is not the producer's page: name the retrieval tool for the hidden rows.
    if (first > 0 && last > first) return [...lines.slice(0, first), `[omitted ${last - first} lines from this page: output_read on artifact.path returns them; the paging below is separate]`, ...lines.slice(last)].join('\n');
  }
  return text.slice(0, head) + `\n[omitted ${text.length - max} characters: output_read on artifact.path returns them]\n` + (tail ? text.slice(-tail) : '');
}
const important = /status|verdict|count|total|error|fail|warn|message|fix|cause|stack|exit|signal|timed?out|unknown|pass|skip|dirty|unpushed|retriev|artifact|omitt|stdout|stderr|valid|unit|threshold|baseline|control|sample|hardware|renderer|provenance|manifest|duration|elapsed|pending|not.?run|summary|environment|adapter|config|settings|seed|sha|image|camera|frame|metric/i;
export function summarizeOutput(value, { level = 'compact' } = {}) {
  level = validateOutputLevel(level);
  if (level === 'full') return value;
  const diagnostic = level === 'diagnostic';
  const budget = { remaining: diagnostic ? 18000 : 6000, nodes: diagnostic ? 500 : 180 };
  const seen = new WeakSet();
  function signalSeverity(value) {
    if (value == null) return 0;
    const signal = String(value).slice(0, 60);
    return /fail|error|fatal|critical|^high$/i.test(signal) ? 3 : /warn|medium/i.test(signal) ? 2 :
      /unknown|unresolved|invalid|pending|not.?run/i.test(signal) ? 1 : 0;
  }
  function visit(v, depth = 0, key = '', pointer = '') {
    if (budget.nodes-- <= 0) return { omitted: true, reason: 'summary node budget' };
    if (v === null || typeof v === 'boolean' || typeof v === 'number') return v;
    if (typeof v === 'string') {
      if (key === 'nextCursor' && v.length <= 4096) {
        budget.remaining -= v.length;
        return v;
      }
      const max = Math.max(0, Math.min(budget.remaining, diagnostic && /error|cause|stack|stderr|fail/i.test(key) ? 4000 : diagnostic ? 1600 : 650));
      const out = excerpt(v, max); budget.remaining -= Math.min(v.length, max); return out;
    }
    if (typeof v !== 'object') return String(v);
    if (seen.has(v)) return '[circular reference]';
    seen.add(v);
    // The MCP envelope (content → block → data) spends two levels before the tool's own answer starts.
    if (depth > (diagnostic ? 8 : 6) || budget.remaining <= 0) return { omitted: true, ...(Array.isArray(v) ? { count: v.length } : { keys: Object.keys(v).length }) };
    if (Array.isArray(v)) {
      // A short list of scalars (argv, ids, group names) is read whole or not at all; cutting it saves bytes, not a re-read.
      if (v.length <= 24 && v.every(item => item === null || ['string', 'number', 'boolean'].includes(typeof item)) && JSON.stringify(v).length <= 600) {
        budget.remaining -= JSON.stringify(v).length; budget.nodes -= v.length; return v;
      }
      const cap = diagnostic ? 8 : 3;
      const source = pointer.length <= 256 ? { sourcePointer: pointer } : { sourcePointerOmitted: true, retrieval: 'use byte pages for long collection paths' };
      const hasField = (item, keys) => item && typeof item === 'object' && keys.some(key => {
        if (!Object.hasOwn(item, key)) return false;
        const value = item[key];
        if (typeof value === 'string') return !!value.trim() && !/^(?:0|none)(?:\s+\w+)?$/i.test(value.trim());
        if (Array.isArray(value)) return value.length > 0;
        return value === true || typeof value === 'number' && value > 0 || value && typeof value === 'object' && Object.keys(value).length > 0;
      });
      const hasWarning = item => hasField(item, ['warning', 'warnings']);
      // Rows that report problems as non-empty lists (car_audit `dead`, a check's `failures`) and carry no status.
      const hasIssue = item => hasField(item, ['errors', 'failures', 'failed', 'dead', 'missing', 'broken', 'violations', 'issues', 'problems']);
      // Prioritize observed issue state, independently of a producer's collection name.
      if (v.some(item => item && typeof item === 'object' && ('status' in item || 'verdict' in item || 'severity' in item || 'level' in item || 'ok' in item || 'pass' in item || 'success' in item || 'valid' in item || 'error' in item || hasWarning(item) || hasIssue(item)))) {
        const groups = [[], [], [], []], statusCounts = {};
        let warningFieldCount = 0, issueFieldCount = 0;
        for (const [index, item] of v.entries()) {
          const row = item && typeof item === 'object' ? item : {};
          const failed = row.ok === false || row.pass === false || row.success === false;
          const status = String(row.status ?? row.verdict ?? row.severity ?? row.level ??
            (failed ? 'failed' : row.valid === false ? 'invalid' : row.error ? 'error' : 'unspecified')).slice(0, 60);
          const label = Object.hasOwn(statusCounts, status) || Object.keys(statusCounts).length < 16 ? status : 'other';
          statusCounts[label] = (statusCounts[label] || 0) + 1;
          // A completed job can still carry a failing verdict. Keep the primary label for counts only.
          const statusSeverity = Math.max(failed || row.error ? 3 : row.valid === false ? 1 : 0,
            signalSeverity(row.status), signalSeverity(row.verdict), signalSeverity(row.severity), signalSeverity(row.level));
          const warning = !!hasWarning(item), issue = !!hasIssue(item);
          if (warning) warningFieldCount++;
          if (issue) issueFieldCount++;
          const severity = Math.max(statusSeverity, warning || issue ? 2 : 0);
          if (groups[severity].length < cap) groups[severity].push({ item, index });
        }
        const rows = [...groups[3], ...groups[2], ...groups[1], ...groups[0]].slice(0, cap);
        const out = rows.map(({ item, index }) => visit(item, depth + 1, key, `${pointer}/${index}`));
        out.push({ totalItems: v.length, displayedItems: rows.length, omittedItems: Math.max(0, v.length - rows.length), displayedIndices: rows.map(row => row.index), ...source, statusCounts, ...(warningFieldCount ? { warningFieldCount } : {}), ...(issueFieldCount ? { issueFieldCount } : {}), prioritizedIssues: true });
        return out;
      }
      const out = v.slice(0, cap).map((item, index) => visit(item, depth + 1, key, `${pointer}/${index}`));
      if (v.length > cap) out.push({ omittedItems: v.length - cap, totalItems: v.length, displayedItems: cap, ...source, nextOffset: cap, scope: 'retained collection; independent of upstream pagination' });
      return out;
    }
    if ((v.type === 'image' || v.type === 'audio') && v.data) return { type: v.type, mimeType: v.mimeType, omittedDataCharacters: v.data.length, data: '[retained in artifact]' };
    const out = {}, keys = Object.keys(v).sort((a, b) => Number(important.test(b)) - Number(important.test(a)));
    const cap = diagnostic ? 35 : 20;
    for (const k of keys.slice(0, cap)) out[excerpt(k, 160)] = visit(v[k], depth + 1, k, `${pointer}/${k === 'data' && /^\/content\/\d+$/.test(pointer) && v.type === 'text' ? 'text' : k.replace(/~/g, '~0').replace(/\//g, '~1')}`);
    if (keys.length > cap) out.omittedFields = keys.length - cap;
    return out;
  }
  // Text MCP blocks commonly contain the actual tool JSON. Summarize that data,
  // preserving structuredContent and transport status independently.
  if (value && Array.isArray(value.content)) {
    const normalized = { ...value, content: value.content.map((block) => {
      if (block.type !== 'text') return block;
      const parsed = parseEmbeddedJson(block.text);
      if (!parsed) return block;
      return value.structuredContent !== undefined && isDeepStrictEqual(parsed.data, value.structuredContent)
        ? { type: 'text', duplicateOf: 'structuredContent', omittedDuplicate: true }
        : { type: 'text', ...(parsed.lead ? { lead: parsed.lead } : {}), data: parsed.data };
    }) };
    return visit(normalized);
  }
  return visit(value);
}
export const NATIVE_MAX = 8192;

function previewMcpResult(result, level) {
  const body = result.structuredContent;
  const cursorPage = Number.isSafeInteger(body?.page?.rows) && Array.isArray(body.items) && Object.hasOwn(body, 'nextCursor');
  const offsetPage = Number.isSafeInteger(body?.offset) && Object.hasOwn(body, 'nextOffset');
  const jobPage = offsetPage && Array.isArray(body.jobs) && Object.hasOwn(body, 'nextCursor');
  if (!cursorPage && !jobPage && !(offsetPage && Array.isArray(body.rows))) {
    return { summary: summarizeOutput(result, { level }) };
  }
  // The producer's continuation advances over the entire retained page.
  const { nextCursor, lastCommentId, nextOffset, ...preview } = body;
  if (jobPage) delete preview.hint; // apex_job_status tells callers to advance with either continuation.
  const key = cursorPage ? 'items' : jobPage ? 'jobs' : 'rows';
  const summary = summarizeOutput({ structuredContent: preview }, { level });
  const items = summary.structuredContent?.[key];
  const previewRows = Array.isArray(items) ? items.at(-1)?.displayedItems ?? items.length : 0;
  return { summary, page: { rows: cursorPage ? body.page.rows : body[key].length, previewRows, requiresReplay: true } };
}

export function presentMcpResult(result, { root = process.cwd(), tool = 'mcp', level = 'compact', inlineArtifact = true } = {}) {
  level = validateOutputLevel(level);
  let artifact;
  try { artifact = saveOutputArtifact(result, { root, tool, kind: 'mcp' }); }
  catch (error) {
    if (level === 'full') {
      process.stderr.write(`Agent output presentation error: could not retain original output: ${error.message}. Returning full original result.\n`);
      return result;
    }
    return { ...result, content: [...(result.content || []), { type: 'text', text: `Presentation error: could not retain original output: ${error.message}. Full original output follows in this result.` }], presentationError: error.message };
  }
  const native = { ...result, _meta: { ...result._meta, 'apex/agent-output': { outputLevel: level, artifact } } };
  // full: the original content untouched, plus the same artifact receipt (never clobber an inner gateway's).
  if (level === 'full') return Object.hasOwn(result._meta ?? {}, 'apex/agent-output') ? result : native;
  const toolArtifact = result.structuredContent?.artifact;
  const preview = previewMcpResult(result, level);
  const producerArtifact = toolArtifact && typeof toolArtifact === 'object' && typeof toolArtifact.path === 'string' ? toolArtifact : null;
  // Collection pointers and full replay refer to the saved MCP response.
  const envelope = { outputLevel: level, ...preview, artifact, ...(producerArtifact ? { producerArtifact } : {}) };
  // Preserve useful small native answers and their outputSchema. The receipt
  // is transport metadata, not an extra copy of the original payload.
  // A summary no smaller than the complete original saves nothing (measured 2026-10-19: compact
  // exceeded full on 1-6 KB results across apex-tools and apex-lsp), so the original wins there too.
  const wrapped = { content: [{ type: 'text', text: JSON.stringify(envelope) }], structuredContent: envelope, ...(Object.hasOwn(result, 'isError') ? { isError: result.isError } : {}) };
  // Both sides as sent. A summary that saves under a third is not worth the excerpt: measured
  // 2026-10-19, lsp_definition body:true compacted 2451 -> ~2050 B but cut the requested body,
  // and recovering it cost an output_read of ~2.4 KB.
  // Below NATIVE_MAX the whole answer costs about as much as a summary plus the output_read it forces:
  // the 2026-10-30 field test needed a follow-up read on every compacted 2-8 KB lsp result.
  // Measured on what the model reads: the text blocks. structuredContent mirrors them on the wire (apex-tools
  // sends both), so the whole result would double-count every answer.
  const nativeSize = (result.content || []).reduce((n, block) => n + (block.type === 'text' ? String(block.text).length : JSON.stringify(block).length), 0);
  const keepNative = !Object.hasOwn(result._meta ?? {}, 'apex/agent-output') && !result.content?.some(block => ['image', 'audio', 'resource'].includes(block.type)) && (nativeSize <= NATIVE_MAX || nativeSize <= JSON.stringify(wrapped).length * 1.5);
  if (keepNative) {
    // A constrained native body can use the same receipt via _meta without changing its schema.
    if (!inlineArtifact) return native;
    if (result.structuredContent !== undefined && result.structuredContent !== null && typeof result.structuredContent === 'object' && !Array.isArray(result.structuredContent)) {
      const structuredContent = Object.hasOwn(result.structuredContent, 'artifact')
        ? result.structuredContent
        : { ...result.structuredContent, artifact };
      return { ...native, structuredContent };
    }
    return native;
  }
  return wrapped;
}
function openOutputArtifact(root, artifact) {
  const ref = typeof artifact === 'string' ? artifact : artifact?.path;
  if (typeof ref !== 'string' || path.isAbsolute(ref) || ref.split(/[\\/]/).includes('..') || !ref.startsWith('artifacts/agent-output/')) throw new Error('artifact must be a relative artifacts/agent-output/ path');
  const { base, root: realRoot } = artifactBase(root);
  const target = path.resolve(realRoot, ref);
  if (!contained(base, target) || target === base) throw new Error('artifact path escapes agent-output');
  let cursor = base;
  for (const part of path.relative(base, target).split(path.sep)) {
    cursor = path.join(cursor, part);
    try { if (fs.lstatSync(cursor).isSymbolicLink()) throw new Error('artifact symlinks are forbidden'); }
    catch (e) {
      if (e?.code === 'ENOENT') throw new Error(`output_read: artifact not found: ${ref}; pass artifact.path from a saved tool result (file missing under artifacts/agent-output/).`);
      throw e;
    }
  }
  if (!contained(base, fs.realpathSync(target))) throw new Error('artifact path escapes agent-output');
  const fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  return { fd, ref };
}
export function readOutputArtifact({ root = process.cwd(), artifact, level = 'compact', offset = 0, limit = 16384 }) {
  level = validateOutputLevel(level);
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 262144) throw new Error('offset must be nonnegative and limit must be 1..262144 bytes');
  const { fd, ref } = openOutputArtifact(root, artifact);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new Error('artifact must be a regular file');
    const data = Buffer.alloc(Math.min(limit, Math.max(0, stat.size - offset)));
    const bytes = fs.readSync(fd, data, 0, data.length, offset);
    return { artifact: ref, outputLevel: level, offset, bytes, totalBytes: stat.size, nextOffset: offset + bytes < stat.size ? offset + bytes : null, omittedBytes: Math.max(0, stat.size - offset - bytes), text: data.subarray(0, bytes).toString('utf8'), ...(Buffer.from(data.subarray(0, bytes).toString('utf8')).equals(data.subarray(0, bytes)) ? {} : { encoding: 'base64', base64: data.subarray(0, bytes).toString('base64') }) };
  } finally { fs.closeSync(fd); }
}

export function readOriginalMcpArtifact({ root = process.cwd(), artifact, maxBytes = 8388608 }) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 8388608) throw new Error('maxBytes must be 1..8388608');
  const { fd } = openOutputArtifact(root, artifact);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new Error('artifact must be a regular file');
    if (stat.size > maxBytes) throw new Error('original MCP artifact exceeds maxBytes; use paged retrieval');
    const data = Buffer.alloc(stat.size);
    let bytes = 0;
    while (bytes < data.length) {
      const count = fs.readSync(fd, data, bytes, data.length - bytes, bytes);
      if (!count) throw new Error('artifact changed while reading');
      bytes += count;
    }
    const original = JSON.parse(data.toString('utf8'));
    if (!original || !Array.isArray(original.content)) throw new Error('artifact is not an original MCP result');
    return original;
  } finally { fs.closeSync(fd); }
}

function formatOutputReadArgError(args) {
  const { artifact, format, pointer, offset, limit, outputLevel, ...extra } = args ?? {};
  if (Object.keys(extra).length) return `output_read: unknown argument(s) ${Object.keys(extra).join(', ')}`;
  if (artifact === undefined || artifact === null) return 'output_read needs artifact (a repo-relative artifacts/agent-output/… path from a saved result).';
  if (typeof artifact !== 'string') return 'output_read artifact must be a string path.';
  if (format !== undefined && !['page', 'collection', 'original'].includes(format)) {
    return `output_read format must be page, collection, or original (got ${JSON.stringify(format)}).`;
  }
  if (pointer !== undefined) {
    if (format !== 'collection') return 'output_read pointer requires format:"collection" pointing at an array inside the stored envelope.';
    if (typeof pointer !== 'string') return 'output_read pointer must be an RFC 6901 JSON pointer string.';
  }
  if (offset !== undefined && (!Number.isInteger(offset) || offset < 0)) return 'output_read offset must be a nonnegative integer.';
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 65536)) {
    return 'output_read limit must be an integer from 1 through 65536 bytes.';
  }
  return 'output_read arguments are invalid; see apex_help {tool:"output_read"} or apex_evidence {operation:"read"}.';
}

/** Read the saved MCP response without invoking or re-presenting the original tool. */
export function readSavedMcpOutput(args, root) {
  const { artifact, format, pointer, offset, limit, outputLevel, ...extra } = args;
  if (Object.keys(extra).length || (format !== undefined && !['page', 'collection', 'original'].includes(format)) ||
      (pointer !== undefined && (typeof pointer !== 'string' || format !== 'collection')) ||
      typeof artifact !== 'string' || (offset !== undefined && (!Number.isInteger(offset) || offset < 0)) ||
      (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 65536))) {
    throw new Error(formatOutputReadArgError(args));
  }
  const level = validateOutputLevel(outputLevel);
  if (format === 'original') {
    if (level !== 'full' || offset !== undefined || limit !== undefined) {
      throw new Error('format=original requires outputLevel=full and no offset/limit; use format=page for paged JSON evidence');
    }
    return readOriginalMcpArtifact({ root, artifact });
  }
  const page = format === 'collection'
    ? readOutputCollection({ root, artifact, pointer, offset, limit })
    : readOutputArtifact({ root, artifact, offset, limit, level });
  // Send byte pages as text behind a one-line header, without re-escaping the bytes.
  const { text, ...meta } = page;
  const content = format === 'collection' || page.encoding ? JSON.stringify(page) : `${JSON.stringify(meta)}\n${text}`;
  return { content: [{ type: 'text', text: content }], structuredContent: page };
}

function embeddedJson(text) {
  const parsed = parseEmbeddedJson(text);
  if (!parsed) throw new Error('collection pointer crosses text that is not JSON');
  return parsed.data;
}
const MAX_COLLECTION_PAGE_BYTES = 262144;
/** Exact rows from a retained JSON collection; never advance the upstream cursor. */
export function readOutputCollection({ root = process.cwd(), artifact, pointer = '', offset = 0, limit = 20 }) {
  if (typeof pointer !== 'string' || (pointer !== '' && !pointer.startsWith('/')) || /~(?![01])/u.test(pointer)) throw new Error('pointer must be an RFC 6901 JSON pointer');
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('collection offset must be nonnegative and limit must be 1..100');
  const { fd, ref } = openOutputArtifact(root, artifact);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > 8388608) throw new Error('collection retrieval requires a JSON artifact at most 8 MiB; use byte pages for larger results');
    const envelope = JSON.parse(fs.readFileSync(fd, 'utf8'));
    const follow = (root, ptr) => {
      let cur = root;
      for (const raw of ptr === '' ? [] : ptr.slice(1).split('/')) {
        if (typeof cur === 'string') cur = embeddedJson(cur);
        const step = raw.replace(/~1/g, '/').replace(/~0/g, '~');
        if (!cur || typeof cur !== 'object' || !Object.hasOwn(cur, step)) return null;
        cur = cur[step];
      }
      if (typeof cur === 'string') cur = embeddedJson(cur);
      return cur;
    };
    let value = envelope;
    for (const raw of pointer === '' ? [] : pointer.slice(1).split('/')) {
      // MCP text blocks often carry native JSON instead of structuredContent.
      if (typeof value === 'string') value = embeddedJson(value);
      const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
      if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) {
        if (pointer && !pointer.startsWith('/structuredContent')) {
          const alt = `/structuredContent${pointer}`;
          const atAlt = follow(envelope, alt);
          if (Array.isArray(atAlt)) {
            throw new Error(`collection pointer does not exist; pointer root is the stored envelope (/structuredContent/...) — did you mean ${alt}?`);
          }
        }
        throw new Error('collection pointer does not exist');
      }
      value = value[key];
    }
    if (typeof value === 'string') value = embeddedJson(value);
    if (!Array.isArray(value)) throw new Error('collection pointer must select an array');
    const items = [];
    let pageBytes = 2; // JSON array brackets; each later row also needs a comma.
    for (let index = offset; index < Math.min(value.length, offset + limit); index++) {
      const item = value[index];
      const itemBytes = Buffer.byteLength(JSON.stringify(item)) + (items.length ? 1 : 0);
      if (pageBytes + itemBytes > MAX_COLLECTION_PAGE_BYTES) {
        if (!items.length) throw new Error(`collection row at offset ${offset} exceeds ${MAX_COLLECTION_PAGE_BYTES} bytes; use byte pages`);
        break;
      }
      items.push(item);
      pageBytes += itemBytes;
    }
    return { artifact: ref, pointer, scope: 'retained collection; independent of upstream pagination', offset, totalItems: value.length, displayedItems: items.length, omittedItems: Math.max(0, value.length - offset - items.length), nextOffset: offset + items.length < value.length ? offset + items.length : null, items };
  } finally { fs.closeSync(fd); }
}
