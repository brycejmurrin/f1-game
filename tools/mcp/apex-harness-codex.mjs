// @doc Read checkout-scoped Codex sessions through the local App Server.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createInterface } from 'node:readline';
import { spawnAgentProcess } from '../agent/process.mjs';
import { REPO } from '../ci/github-api.mjs';
import { readIssueProof, readToolOutcome } from '../lib/harness-receipts.mjs';
import { cleanHarnessText, limitTranscriptText, TRANSCRIPT_SCAN_LIMIT } from './apex-harness-text.mjs';

const source = 'codex-app-server';
const timeoutMs = 15_000;
const maxResponseBytes = 2 * 1024 * 1024;
const maxPageSize = 100;
export const CODEX_CURSOR_LIMIT = 4_096;
// Preserve interactive history and include saved non-interactive CLI and App Server sessions.
const sourceKinds = ['cli', 'vscode', 'exec', 'appServer'];
const safeId = /^[a-z0-9_-]{1,128}$/i;
const safeLabel = /^[a-z0-9_.:-]{1,128}$/i;
const knownStatuses = new Set(['notLoaded', 'idle', 'systemError', 'active']);
const activeFlags = new Set(['waitingOnApproval', 'waitingOnUserInput']);
const historyModes = new Set(['legacy', 'paginated']);
const messagePhases = new Set(['commentary', 'partial_answer', 'final_answer']);
const attachmentTypes = new Set(['image', 'localImage', 'audio', 'localAudio']);
const legacyPrefix = 'codex-legacy-v1:';
const legacyCursor = /^codex-legacy-v1:([0-9a-f]{64}):([1-9][0-9]{0,7})$/;
const errorMessages = {
  invalid_arguments: 'Provide a valid session ID, limit, and cursor for this operation.',
  invalid_checkout: 'The checkout directory could not be resolved.',
  unsupported_operation: 'This Codex session read operation is unavailable.',
  cli_unavailable: 'The Codex CLI could not be started.',
  session_not_found: 'The Codex session was not found.',
  session_out_of_scope: 'The Codex session is outside this checkout.',
  response_too_large: 'The Codex App Server response exceeded the size limit. Try a smaller page.',
  history_unavailable: 'The Codex App Server could not provide the selected history format.',
  stale_cursor: 'Codex history changed or the continuation is from another session. Restart at the first page.',
  invalid_response: 'The Codex App Server returned an unexpected response.',
  app_server_error: 'The Codex App Server could not complete the read.',
  timeout: 'The Codex App Server read timed out.',
  cancelled: 'The Codex App Server read was cancelled.',
};

function fail(error, details = {}) {
  return { ok: false, source, error, message: errorMessages[error], ...details };
}

function readError(code) {
  return Object.assign(new Error(errorMessages[code]), { code });
}

function canonicalPath(file) {
  try { return fs.realpathSync(file); } catch { return null; }
}

function timestampFields(thread, field) {
  const seconds = thread[field];
  if (!Number.isSafeInteger(seconds)) return {};
  const date = new Date(seconds * 1_000);
  return { [field]: seconds, ...(!Number.isNaN(date.getTime()) && { [`${field}Iso`]: date.toISOString() }) };
}

function summarize(thread) {
  const status = thread.status?.type;
  const flags = status === 'active' && Array.isArray(thread.status.activeFlags)
    ? [...new Set(thread.status.activeFlags.filter(flag => activeFlags.has(flag)))] : null;
  return {
    id: thread.id,
    title: typeof thread.name === 'string' ? limitTranscriptText(cleanHarnessText(thread.name).trim(), 160).text : null,
    status: knownStatuses.has(status) ? status : 'unknown',
    statusScope: 'app_server_instance',
    ...(flags && { activeFlags: flags }),
    ...(historyModes.has(thread.historyMode) && { historyMode: thread.historyMode }),
    ...timestampFields(thread, 'createdAt'),
    ...timestampFields(thread, 'updatedAt'),
  };
}

function transcriptItem(entry) {
  const { item, turnId } = entry ?? {};
  if (!item || typeof turnId !== 'string' || !safeId.test(turnId)) return null;
  const user = item.type === 'userMessage';
  if (!user && item.type !== 'agentMessage') return null;
  const input = user && Array.isArray(item.content) ? item.content : [];
  const attachmentCount = input.filter(chunk => attachmentTypes.has(chunk?.type)).length;
  const text = user ? input.filter(chunk => chunk?.type === 'text' && typeof chunk.text === 'string')
    .map(chunk => chunk.text).join('\n') : item.text;
  const row = limitTranscriptText(cleanHarnessText(text).trim(), TRANSCRIPT_SCAN_LIMIT);
  if (!row.text && !attachmentCount) return null;
  return { role: user ? 'user' : 'assistant', ...row, turnId,
    ...(typeof item.id === 'string' && safeId.test(item.id) && { itemId: item.id }),
    ...(!user && messagePhases.has(item.phase) && { phase: item.phase }),
    ...(attachmentCount > 0 && { attachmentCount }) };
}

function toolReceipt(item) {
  if (!['commandExecution', 'mcpToolCall'].includes(item?.type)) return null;
  const id = typeof item.id === 'string' && safeId.test(item.id) ? item.id : null;
  if (item.type === 'commandExecution') {
    const exitCode = Number.isSafeInteger(item.exitCode) ? item.exitCode : null;
    const facts = { id, name: 'commandExecution', ...(exitCode !== null && { exitCode }) };
    if (item.status === 'failed' || (exitCode !== null && exitCode !== 0)) return { ...facts, status: 'failed' };
    if (item.status === 'declined') return { ...facts, status: 'declined' };
    if (item.status === 'inProgress') return { ...facts, status: 'running' };
    if (exitCode === 0) return { ...facts, status: 'succeeded' };
    return { ...facts, status: 'unknown', statusReason: 'exit_code_unavailable' };
  }
  const name = typeof item.tool === 'string' && safeLabel.test(item.tool) ? item.tool : null;
  const verdict = readToolOutcome(item.result);
  if (item.status === 'failed' || item.error != null || verdict === 'failed') return { id, name, status: 'failed' };
  if (item.status === 'inProgress') return { id, name, status: 'running' };
  if (verdict !== 'succeeded') return {
    id, name, status: 'unknown', statusReason: verdict === 'incomplete' ? 'truncated' : 'application_outcome_unavailable',
  };
  const issue = readIssueProof(item.result, verdict, REPO);
  return { id, name, status: 'succeeded', ...(issue && { issue }) };
}

function transcriptPage(entries, nextCursor, historyMode) {
  const items = [], turns = new Map();
  let filteredRows = 0;
  for (const entry of entries) {
    const row = transcriptItem(entry);
    const call = toolReceipt(entry?.item);
    if (row) items.push(row);
    if (!row && !call) {
      filteredRows++;
      continue;
    }
    const turnId = typeof entry.turnId === 'string' && safeId.test(entry.turnId) ? entry.turnId : null;
    const key = turnId ?? Symbol();
    if (!turns.has(key)) {
      const state = entry.turnStatus;
      const status = state === 'inProgress' ? 'running'
        : ['completed', 'failed', 'interrupted'].includes(state) ? state : 'unknown';
      turns.set(key, { turnId, status, toolCoverage: 'unknown', toolCalls: [],
        ...(status === 'unknown' && { statusReason: 'turn_metadata_unavailable' }) });
    }
    if (call) {
      const turn = turns.get(key);
      turn.toolCalls.push(call);
      turn.toolCoverage = 'partial';
    }
  }
  return { ok: true, source, historyMode, items, nextCursor,
    evidence: { scope: 'page', nativeRowsScanned: entries.length, filteredRows, turns: [...turns.values()] } };
}

function legacyTranscriptPage(thread, { checkout, sessionId, cursor, limit }) {
  if (!Array.isArray(thread.turns) || thread.turns.some(turn =>
    !Array.isArray(turn?.items) || ['notLoaded', 'summary'].includes(turn.itemsView))) {
    return fail('history_unavailable', { reason: 'legacy_turn_items_unavailable' });
  }
  const entries = thread.turns.flatMap(turn => turn.items.map(item => ({
    item, turnId: turn.id, turnStatus: turn.status,
  })));
  const digest = createHash('sha256').update(JSON.stringify([checkout, sessionId, thread.turns])).digest('hex');
  const parsed = cursor == null ? null : legacyCursor.exec(cursor);
  const offset = parsed ? Number(parsed[2]) : 0;
  if (cursor != null && (!parsed || parsed[1] !== digest || offset >= entries.length)) return fail('stale_cursor');
  const end = offset + limit;
  return transcriptPage(entries.slice(offset, end), end < entries.length ? `${legacyPrefix}${digest}:${end}` : null, 'legacy');
}

function readPage(result, limit) {
  if (!Array.isArray(result?.data) || result.data.length > limit
    || (result.nextCursor != null && (typeof result.nextCursor !== 'string' || !result.nextCursor ||
      result.nextCursor.length > CODEX_CURSOR_LIMIT))) {
    throw readError('invalid_response');
  }
  return { data: result.data, nextCursor: result.nextCursor ?? null };
}

/** Read saved local sessions only. Limits apply to native pages before filtering transcript items. */
export async function readCodexSession({ root, operation, sessionId, limit = 20, cursor, signal, env = process.env }) {
  if (!['list', 'status', 'transcript'].includes(operation)) return fail('unsupported_operation');
  if ((operation !== 'list' && (typeof sessionId !== 'string' || !safeId.test(sessionId)))
    || !Number.isSafeInteger(limit) || limit < 1 || limit > maxPageSize
    || (cursor != null && (typeof cursor !== 'string' || !cursor || cursor.length > CODEX_CURSOR_LIMIT))) {
    return fail('invalid_arguments');
  }
  if (signal?.aborted) return fail('cancelled');
  const checkout = canonicalPath(root);
  if (!checkout) return fail('invalid_checkout');

  let app;
  let legacy = false;
  try {
    app = spawnAgentProcess(env.APEX_CODEX_BIN || 'codex', ['app-server', '--listen', 'stdio://'], {
      cwd: checkout, env, stdio: ['pipe', 'pipe', 'ignore'], timeoutMs, cleanupOnExit: true,
    });
  } catch {
    return fail('cli_unavailable');
  }

  const { stdin, stdout } = app.child;
  stdin.on('error', () => {});
  const lines = createInterface({ input: stdout, crlfDelay: Infinity });
  const messages = lines[Symbol.asyncIterator]();
  let nextId = 0;
  let bytes = 0;
  let stopped;
  function stopWith(code) {
    stopped ??= code;
    lines.close();
    void app.stop({ graceful: false });
  }
  stdout.on('data', chunk => {
    bytes += chunk.length;
    if (bytes > maxResponseBytes) stopWith('response_too_large');
  });
  const onAbort = () => stopWith('cancelled');
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) onAbort();

  function send(message) {
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  }

  async function request(method, params) {
    if (stopped) throw readError(stopped);
    const id = ++nextId;
    send({ id, method, params });
    while (true) {
      const { value: line, done } = await messages.next();
      if (done) break;
      if (stopped) throw readError(stopped);
      let reply;
      try { reply = JSON.parse(line); } catch { throw readError('invalid_response'); }
      if (reply?.id === undefined) continue;
      if (typeof reply.method === 'string') {
        send({ id: reply.id, error: { code: -32601, message: 'Client method unavailable' } });
        continue;
      }
      if (reply.id !== id) continue;
      if (reply.error) {
        if (reply.error.code === -32601) throw readError('unsupported_operation');
        if (method === 'thread/read' && /\bthread (?:not found|not loaded|does not exist)\b/i.test(reply.error.message ?? '')) {
          throw readError('session_not_found');
        }
        throw readError('app_server_error');
      }
      return reply.result;
    }
    const exit = await app.done;
    if (stopped) throw readError(stopped);
    if (exit.timedOut) throw readError('timeout');
    if (exit.error?.code === 'ENOENT' || exit.error?.code === 'EACCES') throw readError('cli_unavailable');
    throw readError('app_server_error');
  }

  try {
    await request('initialize', { clientInfo: { name: 'apex-harness', version: '1.0.0' } });
    send({ method: 'initialized' });
    const scope = { cwd: checkout, currentAccountOnly: true, sourceKinds };
    if (operation === 'list') {
      const page = readPage(await request('thread/list', {
        ...scope, limit, cursor,
      }), limit);
      const items = page.data.filter(thread => typeof thread?.id === 'string' && safeId.test(thread.id)
        && canonicalPath(thread.cwd) === checkout).map(summarize);
      return { ok: true, source, items, nextCursor: page.nextCursor };
    }

    const { thread } = await request('thread/read', { threadId: sessionId, includeTurns: false }) ?? {};
    if (!thread || thread.id !== sessionId) return fail('invalid_response');
    if (canonicalPath(thread.cwd) !== checkout) return fail('session_out_of_scope');
    const visible = async archived => readPage(await request('thread/list', {
      ...scope, includedThreadIds: [sessionId], limit: 1, archived,
    }), 1).data
      .some(candidate => candidate?.id === sessionId && canonicalPath(candidate.cwd) === checkout);
    if (!(await visible(false)) && !(await visible(true))) return fail('session_not_found');
    if (operation === 'status') return { ok: true, source, session: summarize(thread) };
    const legacyContinuation = cursor?.startsWith(legacyPrefix);
    if (legacyContinuation && thread.historyMode === 'paginated') return fail('stale_cursor');
    if (thread.historyMode !== 'legacy' && !legacyContinuation) {
      try {
        const page = readPage(await request('thread/items/list', { threadId: sessionId, limit, cursor }), limit);
        return transcriptPage(page.data, page.nextCursor, 'paginated');
      } catch (error) {
        if (error.code !== 'unsupported_operation') throw error;
        if (thread.historyMode === 'paginated') return fail('history_unavailable', { reason: 'paginated_history_unavailable' });
      }
    }

    if (cursor != null && !legacyContinuation) return fail('stale_cursor');
    // Scope and current-account visibility were checked before requesting bounded legacy history.
    legacy = true;
    const { thread: snapshot } = await request('thread/read', { threadId: sessionId, includeTurns: true }) ?? {};
    if (snapshot?.id !== sessionId) return fail('invalid_response');
    if (canonicalPath(snapshot.cwd) !== checkout) return fail('session_out_of_scope');
    if (snapshot.historyMode === 'paginated') return fail('stale_cursor');
    return legacyTranscriptPage(snapshot, { checkout, sessionId, cursor, limit });
  } catch (error) {
    const code = stopped ?? error?.code;
    if (code === 'response_too_large' && legacy) {
      return fail(code, { reason: 'legacy_history_exceeds_limit',
        message: 'This legacy history exceeds the response cap. The installed App Server cannot read it in native pages.' });
    }
    if (code === 'response_too_large' && limit === 1) {
      return fail(code, { reason: 'minimum_page_exceeds_limit',
        message: 'The smallest Codex App Server page exceeds the response cap.' });
    }
    if (code === 'unsupported_operation' && legacy) return fail('history_unavailable', { reason: 'legacy_history_unavailable' });
    return fail(Object.hasOwn(errorMessages, code) ? code : 'app_server_error');
  } finally {
    signal?.removeEventListener('abort', onAbort);
    lines.close();
    await app.stop();
  }
}
