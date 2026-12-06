// @doc Read checkout-scoped Codex sessions through the local App Server.
import fs from 'node:fs';
import { createInterface } from 'node:readline';
import { stripVTControlCharacters } from 'node:util';
import { spawnAgentProcess } from '../agent/process.mjs';
import { redact } from '../lib/cursor-transcript.mjs';

const source = 'codex-app-server';
const timeoutMs = 15_000;
const maxResponseBytes = 2 * 1024 * 1024;
const maxPageSize = 100;
const maxCursorLength = 4_096;
// Preserve interactive history and include saved non-interactive CLI and App Server sessions.
const sourceKinds = ['cli', 'vscode', 'exec', 'appServer'];
const safeId = /^[a-z0-9_-]{1,128}$/i;
const knownStatuses = new Set(['notLoaded', 'idle', 'systemError', 'active']);
const errorMessages = {
  invalid_arguments: 'Provide a valid session ID, limit, and cursor for this operation.',
  invalid_checkout: 'The checkout directory could not be resolved.',
  unsupported_operation: 'This Codex session read operation is unavailable.',
  cli_unavailable: 'The Codex CLI could not be started.',
  session_not_found: 'The Codex session was not found.',
  session_out_of_scope: 'The Codex session is outside this checkout.',
  response_too_large: 'The Codex App Server response exceeded the size limit. Try a smaller page.',
  invalid_response: 'The Codex App Server returned an unexpected response.',
  app_server_error: 'The Codex App Server could not complete the read.',
  timeout: 'The Codex App Server read timed out.',
  cancelled: 'The Codex App Server read was cancelled.',
};

function fail(error) {
  return { ok: false, source, error, message: errorMessages[error] };
}

function readError(code) {
  return Object.assign(new Error(errorMessages[code]), { code });
}

function canonicalPath(file) {
  try { return fs.realpathSync(file); } catch { return null; }
}

function safeText(value, limit) {
  const text = redact(stripVTControlCharacters(value))
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '<redacted:private-key>')
    .replace(/\b[A-Za-z0-9_-]{32,}#[A-Za-z0-9_-]{16,}\b/g, '<redacted:oauth-code>')
    .trim();
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function summarize(thread) {
  const status = thread.status?.type;
  const summary = {
    id: thread.id,
    title: typeof thread.name === 'string' ? safeText(thread.name, 160) : null,
    status: knownStatuses.has(status) ? status : 'unknown',
  };
  if (Number.isSafeInteger(thread.createdAt)) summary.createdAt = thread.createdAt;
  if (Number.isSafeInteger(thread.updatedAt)) summary.updatedAt = thread.updatedAt;
  return summary;
}

function transcriptItem(entry) {
  const { item, turnId } = entry ?? {};
  if (!item || typeof turnId !== 'string' || !safeId.test(turnId)) return null;
  let role;
  let text;
  switch (item.type) {
    case 'userMessage':
      role = 'user';
      text = Array.isArray(item.content) ? item.content
        .filter(chunk => chunk?.type === 'text' && typeof chunk.text === 'string')
        .map(chunk => chunk.text).join('\n') : '';
      break;
    case 'agentMessage':
      role = 'assistant';
      text = typeof item.text === 'string' ? item.text : '';
      break;
    default:
      return null;
  }
  text = safeText(text, 2_000);
  if (!text) return null;
  const result = { role, text, turnId };
  if (typeof item.id === 'string' && safeId.test(item.id)) result.itemId = item.id;
  return result;
}

function readPage(result, limit) {
  if (!Array.isArray(result?.data) || result.data.length > limit
    || (result.nextCursor != null && (typeof result.nextCursor !== 'string' || result.nextCursor.length > maxCursorLength))) {
    throw readError('invalid_response');
  }
  return { data: result.data, nextCursor: result.nextCursor ?? null };
}

/** Read saved local sessions only. Limits apply to native pages before filtering transcript items. */
export async function readCodexSession({ root, operation, sessionId, limit = 20, cursor, signal }) {
  if (!['list', 'status', 'transcript'].includes(operation)) return fail('unsupported_operation');
  if ((operation !== 'list' && (typeof sessionId !== 'string' || !safeId.test(sessionId)))
    || !Number.isSafeInteger(limit) || limit < 1 || limit > maxPageSize
    || (cursor != null && (typeof cursor !== 'string' || cursor.length > maxCursorLength))) {
    return fail('invalid_arguments');
  }
  if (signal?.aborted) return fail('cancelled');
  const checkout = canonicalPath(root);
  if (!checkout) return fail('invalid_checkout');

  let app;
  try {
    app = spawnAgentProcess(process.env.APEX_CODEX_BIN || 'codex', ['app-server', '--listen', 'stdio://'], {
      cwd: checkout, stdio: ['pipe', 'pipe', 'ignore'], timeoutMs, cleanupOnExit: true,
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
    const page = readPage(await request('thread/items/list', {
      threadId: sessionId, limit, cursor,
    }), limit);
    const items = page.data.map(transcriptItem).filter(Boolean);
    return { ok: true, source, items, nextCursor: page.nextCursor };
  } catch (error) {
    const code = stopped ?? error?.code;
    return fail(Object.hasOwn(errorMessages, code) ? code : 'app_server_error');
  } finally {
    signal?.removeEventListener('abort', onAbort);
    lines.close();
    await app.stop();
  }
}
