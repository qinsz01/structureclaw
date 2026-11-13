// Local HTTP adapter. The agent owns reasoning, models and analysis; this layer owns web I/O.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTurn, type TurnEvent } from './agent.ts';
import { Session } from './session.ts';
import type { LlmConfig } from './llm.ts';
import { parseDisabled } from './ablation.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ID = /^[a-f0-9-]{36}$/;
const MAX_UPLOAD = 20 * 1024 * 1024;
interface Attachment { id: string; name: string; bytes: number; inputName: string; textName?: string; warning?: string }
type WebEvent = TurnEvent & { args?: unknown; output?: unknown };
interface WebTurn { id: string; text: string; attachments: Attachment[]; status: 'running' | 'completed' | 'failed'; events: WebEvent[]; answer?: string; error?: string }
interface Conversation { disabled?: string[]; id: string; title: string; createdAt: string; updatedAt: string; attachments: Attachment[]; turns: WebTurn[] }
export interface ServerOptions { llm?: LlmConfig; llmConfigPath?: string; dataDir?: string; staticDir?: string; systemPrompt?: string }
class RequestError extends Error { constructor(readonly status: number, message: string) { super(message); } }

function save(file: string, value: unknown) {
  writeFileSync(`${file}.tmp`, JSON.stringify(value));
  renameSync(`${file}.tmp`, file);
}
async function body(request: IncomingMessage, limit: number) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new RequestError(413, `Request exceeds ${limit} bytes`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function jsonBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  try {
    const value = JSON.parse((await body(request, 256 * 1024)).toString());
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(400, 'Expected a JSON object');
  }
}
function pdfText(file: string): Promise<string> {
  return new Promise((resolve, reject) => execFile('pdftotext', ['-layout', file, '-'],
    { timeout: 15_000, maxBuffer: MAX_UPLOAD, encoding: 'utf8' }, (error, stdout) => error ? reject(error) : resolve(stdout)));
}

export function createWebServer(options: ServerOptions) {
  const dataDir = path.resolve(options.dataDir ?? path.join(ROOT, 'web-data'));
  const staticDir = path.resolve(options.staticDir ?? path.join(ROOT, 'frontend/out'));
  const prompt = options.systemPrompt ?? readFileSync(path.join(ROOT, 'src/prompt.md'), 'utf8');
  mkdirSync(dataDir, { recursive: true });
  const settingsFile = path.join(dataDir, 'llm.json');
  let llm: LlmConfig = existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, 'utf8'))
    : options.llm ?? JSON.parse(readFileSync(options.llmConfigPath ?? process.env.SCLAW_LLM_CONFIG ?? path.join(ROOT, 'llm.local.json'), 'utf8'));
  if (existsSync(settingsFile)) chmodSync(settingsFile, 0o600);
  const secrets = new Set([llm.apiKey, options.llm?.apiKey].filter((key): key is string => Boolean(key)));
  const settingsView = () => {
    const endpoint = new URL(llm.baseUrl);
    endpoint.username = ''; endpoint.password = ''; endpoint.search = ''; endpoint.hash = '';
    return { model: llm.model, baseUrl: endpoint.toString().replace(/\/$/, ''), hasApiKey: Boolean(llm.apiKey), dataDir };
  };
  const experimentFile = path.join(dataDir, 'experiment.json');
  let disabled = parseDisabled(existsSync(experimentFile) ? JSON.parse(readFileSync(experimentFile, 'utf8')).disabled : []);
  const sessions = new Map<string, Session>();
  const busy = new Set<string>();
  const dir = (id: string) => path.join(dataDir, id);
  const metaFile = (id: string) => path.join(dir(id), 'web.json');
  const encode = (value: unknown) => JSON.stringify(value, (_key, item) => {
    if (typeof item === 'string') for (const secret of secrets) item = item.replaceAll(secret, '[redacted]');
    return item;
  });
  const json = (response: ServerResponse, status: number, value: unknown) => {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(encode(value));
  };
  function load(id: string): Conversation {
    if (!ID.test(id) || !existsSync(metaFile(id))) throw new RequestError(404, 'Conversation not found');
    const meta: Conversation = JSON.parse(readFileSync(metaFile(id), 'utf8'));
    meta.disabled ??= [];
    if (!busy.has(id)) {
      let changed = false;
      for (const turn of meta.turns) if (turn.status === 'running') {
        turn.status = 'failed';
        turn.error = 'The service stopped during this turn. Send a new message to continue.';
        changed = true;
      }
      if (changed) save(metaFile(id), meta);
    }
    return meta;
  }
  const sessionFor = (id: string) => {
    let session = sessions.get(id);
    if (!session) { session = Session.open(dir(id)); sessions.set(id, session); }
    return session;
  };
  function writable(id: string) {
    if (busy.has(id)) throw new RequestError(409, 'A turn is already running in this conversation');
  }
  function summary(meta: Conversation) {
    return { id: meta.id, title: meta.title, createdAt: meta.createdAt, updatedAt: meta.updatedAt, busy: busy.has(meta.id) };
  }

  return createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    try {
      const host = request.headers.host ?? '';
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) throw new RequestError(403, 'Local access only');
      if (request.headers.origin && request.headers.origin !== `http://${host}`) throw new RequestError(403, 'Cross-origin requests are not allowed');
      const url = new URL(request.url ?? '/', `http://${host}`);
      const parts = url.pathname.split('/').filter(Boolean);
      const method = request.method;
      if (url.pathname === '/api/experiment') {
        if (method === 'GET') return json(response, 200, { disabled: [...disabled] });
        if (method === 'POST') {
          const input = await jsonBody(request);
          if (!Array.isArray(input.disabled) || !input.disabled.every(name => typeof name === 'string')) throw new RequestError(400, 'Expected disabled feature names');
          let next: Set<string>;
          try { next = parseDisabled(input.disabled); } catch (error) { throw new RequestError(400, (error as Error).message); }
          save(experimentFile, { disabled: [...next] }); disabled = next;
          return json(response, 200, { disabled: [...disabled] });
        }
      }
      if (url.pathname === '/api/settings') {
        if (method === 'GET') return json(response, 200, settingsView());
        if (method === 'POST') {
          const input = await jsonBody(request);
          if (typeof input.model !== 'string' || !input.model.trim() || input.model.length > 256
            || typeof input.baseUrl !== 'string' || input.baseUrl.length > 2048
            || (input.apiKey !== undefined && (typeof input.apiKey !== 'string' || input.apiKey.length > 8192))) {
            throw new RequestError(400, 'Expected a model, base URL and optional API key');
          }
          let endpoint: URL;
          try { endpoint = new URL(input.baseUrl); } catch { throw new RequestError(400, 'Invalid base URL'); }
          if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
            throw new RequestError(400, 'Base URL must be HTTP(S), without credentials, query or fragment');
          }
          const previous = existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, 'utf8')) : llm;
          const next: LlmConfig = { ...previous, model: input.model.trim(), baseUrl: endpoint.toString().replace(/\/$/, ''),
            apiKey: typeof input.apiKey === 'string' && input.apiKey.trim() ? input.apiKey.trim() : previous.apiKey };
          const temporary = `${settingsFile}.tmp`;
          writeFileSync(temporary, JSON.stringify(next, null, 2), { mode: 0o600 });
          chmodSync(temporary, 0o600);
          renameSync(temporary, settingsFile);
          llm = next;
          if (llm.apiKey) secrets.add(llm.apiKey);
          return json(response, 200, settingsView());
        }
      }
      if (url.pathname === '/api/conversations') {
        if (method === 'GET') {
          const items = readdirSync(dataDir).filter(id => ID.test(id) && existsSync(metaFile(id))).map(id => summary(load(id)));
          return json(response, 200, items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
        }
        if (method === 'POST') {
          const id = randomUUID();
          const now = new Date().toISOString();
          const meta: Conversation = { id, title: 'New conversation', createdAt: now, updatedAt: now, attachments: [], turns: [], disabled: [...disabled] };
          const session = new Session(dir(id), prompt, new Set(disabled));
          session.saveState(); sessions.set(id, session); save(metaFile(id), meta);
          return json(response, 201, summary(meta));
        }
      }
      if (parts[0] === 'api' && parts[1] === 'conversations' && parts[2]) {
        const id = parts[2];
        const meta = load(id);
        const resource = parts[3];
        if (parts.length === 3) {
          if (method === 'GET') return json(response, 200, { ...meta, busy: busy.has(id) });
          if (method === 'DELETE') {
            writable(id); rmSync(dir(id), { recursive: true }); sessions.delete(id);
            return json(response, 200, { deleted: id });
          }
        }
        if (parts.length === 4 && resource === 'attachments' && method === 'POST') {
          writable(id);
          const name = url.searchParams.get('name') ?? '';
          if (!name || name.length > 180 || /[\/\\\x00-\x1f]/.test(name) || name === '.' || name === '..') throw new RequestError(400, 'Invalid filename');
          const bytes = await body(request, MAX_UPLOAD);
          // Reserve the conversation across PDF extraction as well as agent execution.
          writable(id); Object.assign(meta, load(id)); busy.add(id);
          try {
            const attachmentId = randomUUID();
            const inputName = `attachments/${attachmentId}/${name.replace(/\.json$/i, '.json')}`;
            const file = path.join(dir(id), 'uploads', attachmentId, name);
            mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, bytes);
            const attachment: Attachment = { id: attachmentId, name, bytes: bytes.length, inputName };
            if (/\.pdf$/i.test(name)) {
              try {
                const text = await pdfText(file);
                if (!text.trim()) throw new Error('No text');
                attachment.textName = `${inputName}.txt`;
                writeFileSync(`${file}.txt`, text);
              } catch {
                attachment.warning = 'PDF text could not be extracted. Scanned PDFs need OCR; attach text or page images.';
              }
            }
            meta.attachments.push(attachment); meta.updatedAt = new Date().toISOString(); save(metaFile(id), meta);
            return json(response, 201, attachment);
          } finally { busy.delete(id); }
        }
        if (parts.length === 4 && resource === 'turns' && method === 'POST') {
          writable(id);
          const input = await jsonBody(request);
          Object.assign(meta, load(id));
          const text = typeof input.text === 'string' ? input.text.trim() : '';
          const attachmentIds = input.attachments ?? [];
          if (!Array.isArray(attachmentIds) || !attachmentIds.every(item => typeof item === 'string')) throw new RequestError(400, 'Invalid attachments');
          const attachments = attachmentIds.map(item => meta.attachments.find(file => file.id === item));
          if (attachments.some(item => !item)) throw new RequestError(400, 'Attachment not found in this conversation');
          if (!text && !attachments.length) throw new RequestError(400, 'Enter a message or attach a file');
          writable(id);
          const turn: WebTurn = { id: randomUUID(), text, attachments: attachments as Attachment[], status: 'running', events: [] };
          const session = sessionFor(id);
          const turnLlm = llm;
          busy.add(id);
          let heartbeat: ReturnType<typeof setInterval> | undefined;
          try {
            for (const file of turn.attachments) {
              const original = path.join(dir(id), 'uploads', file.id, file.name);
              if (!session.files.has(file.inputName)) session.addInput(file.inputName, original);
              if (file.textName && !session.files.has(file.textName)) session.addInput(file.textName, `${original}.txt`);
            }
            if (!meta.turns.length) meta.title = (text || turn.attachments[0]?.name || 'Conversation').slice(0, 60);
            meta.turns.push(turn); meta.updatedAt = new Date().toISOString();
            save(metaFile(id), meta); session.saveState();
            response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
            response.flushHeaders();
            const send = (type: string, data: unknown) => { if (!response.destroyed) response.write(`event: ${type}\ndata: ${encode(data)}\n\n`); };
            heartbeat = setInterval(() => { if (!response.destroyed) response.write(': heartbeat\n\n'); }, 15_000);
            send('turn_start', { id: turn.id });
            const names = turn.attachments.flatMap(file => [file.inputName, ...(file.textName ? [file.textName] : [])]);
            const message = text + (names.length ? `\n\nAttached files for this turn: ${names.join(', ')}` : '');
            const result = await runTurn(session, turnLlm, message, 30, event => {
              const webEvent: WebEvent = { ...event };
              const last = session.messages.at(-1);
              if (event.type === 'tool_start') {
                const assistant = session.messages.slice().reverse().find(message => message.role === 'assistant');
                const args = assistant?.role === 'assistant' ? assistant.tool_calls?.find(call => call.id === event.callId)?.function.arguments : undefined;
                if (args) { try { webEvent.args = JSON.parse(args); } catch { webEvent.args = args; } }
              }
              if (event.type === 'tool_end' && last?.role === 'tool') {
                try { webEvent.output = JSON.parse(last.content); } catch { webEvent.output = last.content; }
              }
              turn.events.push(webEvent);
              if (event.type === 'model_start') session.saveState();
              save(metaFile(id), meta);
              send('progress', webEvent);
            });
            turn.status = 'completed'; turn.answer = result.answer;
            session.saveState(); meta.updatedAt = new Date().toISOString(); save(metaFile(id), meta);
            send('answer', { turnId: turn.id, ...result });
          } catch {
            turn.status = 'failed'; turn.error = 'The turn failed. Check local model settings and service availability.';
            session.saveState(); save(metaFile(id), meta);
            if (response.headersSent) response.write(`event: turn_error\ndata: ${encode({ message: turn.error })}\n\n`);
            else json(response, 500, { error: turn.error });
          } finally { clearInterval(heartbeat); busy.delete(id); response.end(); }
          return;
        }
        if (parts.length === 4 && resource === 'model' && method === 'GET') {
          const session = sessionFor(id);
          return json(response, 200, { current: session.model() ?? null,
            versions: session.versions.map(({ model: _model, ...version }) => version) });
        }
        if (parts.length === 4 && resource === 'results' && method === 'GET') {
          const session = sessionFor(id);
          const runs = [...session.runs.values()].map(({ modelVersion, archive }) => ({ modelVersion, ...archive,
            // The retained viewer expects run hashes in its metadata envelope.
            meta: { modelHash: archive.modelHash, settingsHash: archive.settingsHash }, analysis_type: archive.request.type }));
          return json(response, 200, { currentVersion: session.current ?? null, runs, queries: session.queries, sources: session.sources, records: session.records, assumptions: session.assumptions,
            ledger: existsSync(path.join(dir(id), 'ledger.jsonl')) ? readFileSync(path.join(dir(id), 'ledger.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [] });
        }
      }
      if (url.pathname.startsWith('/api/')) throw new RequestError(404, 'API route not found');
      if (method !== 'GET' && method !== 'HEAD') throw new RequestError(405, 'Method not allowed');
      let relative: string;
      try { relative = decodeURIComponent(url.pathname); } catch { throw new RequestError(400, 'Invalid path'); }
      const file = path.resolve(staticDir, `.${relative === '/' ? '/index.html' : relative}`);
      if (!file.startsWith(`${staticDir}${path.sep}`) || !existsSync(file) || !statSync(file).isFile()) throw new RequestError(404, 'Page not found. Build the frontend with npm run web:build.');
      const mime: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
      response.writeHead(200, { 'Content-Type': mime[path.extname(file)] ?? 'application/octet-stream' });
      response.end(method === 'HEAD' ? undefined : readFileSync(file));
    } catch (error) {
      if (!response.headersSent) json(response, error instanceof RequestError ? error.status : 500,
        { error: error instanceof RequestError ? error.message : 'The request failed' });
      else response.end();
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = createWebServer({ dataDir: process.env.SCLAW_WEB_DATA });
  const port = Number(process.env.SCLAW_WEB_PORT ?? 3000);
  server.listen(port, '127.0.0.1', () => console.log(`StructureClaw: http://127.0.0.1:${port}`));
}
