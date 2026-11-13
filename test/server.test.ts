import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createWebServer } from '../src/server.ts';
import { Session } from '../src/session.ts';
import { createFakeLlm, TEST_KEY } from './fake-llm.ts';
import { cantilever } from './fixtures.ts';

async function listen(server: Server) {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}
async function close(server: Server) {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
const json = (value: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });

// Parse incrementally so an early progress event is asserted while the final provider call is blocked.
async function events(response: Response, onEvent: (type: string, data: any) => void) {
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type')!, /text\/event-stream/);
  let buffer = '';
  const decoder = new TextDecoder();
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    let end: number;
    while ((end = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, end); buffer = buffer.slice(end + 2);
      const type = block.match(/^event: (.+)$/m)?.[1];
      const data = block.match(/^data: (.+)$/m)?.[1];
      if (type && data) { assert.ok(!data.includes(TEST_KEY)); onEvent(type, JSON.parse(data)); }
    }
  }
}

test('HTTP: create, upload, stream, answer, model/results, restart, follow-up and delete', { timeout: 120_000 }, async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-web-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  t.after(() => release());
  let queryReached!: () => void;
  const reached = new Promise<void>(resolve => { queryReached = resolve; });
  const fake = createFakeLlm(async messages => {
    const last = messages.at(-1);
    if (last?.role === 'tool' && last.tool_call_id === 'call_query_results') { queryReached(); await blocked; }
  });
  const baseUrl = await listen(fake);
  t.after(() => close(fake));
  const options = { llm: { baseUrl, apiKey: TEST_KEY, model: 'fake-structural-model' }, dataDir: dir, systemPrompt: 'Test prompt' };
  let server = createWebServer(options);
  let origin = await listen(server);
  t.after(() => close(server));
  const settings = await (await fetch(`${origin}/api/settings`)).json();
  assert.deepEqual(settings, { model: 'fake-structural-model', baseUrl, hasApiKey: true, dataDir: dir });
  const created = await fetch(`${origin}/api/conversations`, { method: 'POST' });
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const url = () => `${origin}/api/conversations/${id}`;
  const attached = await fetch(`${url()}/attachments?name=input.json`, { method: 'POST', body: JSON.stringify(cantilever) });
  assert.equal(attached.status, 201);
  const file = await attached.json();
  const binary = await (await fetch(`${url()}/attachments?name=drawing.png`, { method: 'POST', body: Buffer.from([137, 80, 78, 71]) })).json();
  assert.equal(binary.bytes, 4);
  const seen: Array<{ type: string; data: any }> = [];
  const response = await fetch(`${url()}/turns`, json({ text: 'Solve the attached cantilever.', attachments: [file.id] }));
  const stream = events(response, (type, data) => { seen.push({ type, data }); });
  await reached;
  // Provider completion is still blocked; the browser already received real tool progress.
  assert.ok(seen.some(event => event.type === 'progress' && event.data.name === 'run_analysis'));
  assert.ok(!seen.some(event => event.type === 'answer'));
  assert.equal((await fetch(url(), { method: 'DELETE' })).status, 409);
  assert.equal((await fetch(`${url()}/turns`, json({ text: 'Concurrent turn' }))).status, 409);
  assert.equal((await fetch(`${url()}/attachments?name=busy.txt`, { method: 'POST', body: 'busy' })).status, 409);
  const running = await (await fetch(url())).json();
  assert.equal(running.busy, true);
  assert.ok(running.turns[0].events.length > 0);
  release(); await stream;
  const answer = seen.find(event => event.type === 'answer')!.data;
  assert.equal(answer.check.fromQueries, 3);
  assert.deepEqual(answer.check.unbound, []);
  assert.deepEqual(seen.filter(event => event.data.type === 'tool_end').map(event => event.data.name), ['read_input', 'write_model', 'run_analysis', 'query_results']);
  const model = await (await fetch(`${url()}/model`)).json();
  assert.equal(model.current.version, 1); assert.equal(model.current.valid, true);
  assert.equal(model.current.model.elements[0].id, 'e1');
  const results = await (await fetch(`${url()}/results`)).json();
  assert.equal(results.runs.length, 1); assert.equal(results.queries.length, 3);
  const run = results.runs[0];
  assert.equal(run.modelVersion, 1); assert.equal(run.meta.modelHash, model.current.hash);
  assert.equal(run.results['case:P'].meta.settingsHash, run.meta.settingsHash);
  assert.ok(Math.abs(run.results['case:P'].data.displacements.b.uz + 0.0045) < 1e-9);
  assert.ok(Math.abs(run.results['case:P'].data.reactions.a.fz - 10) < 1e-9);
  assert.ok(run.results['case:P'].data.forces.e1);
  const restored = Session.open(path.join(dir, id));
  assert.equal(restored.files.size, 1); // Only this turn's selected attachment entered the kernel.
  assert.equal(restored.model()?.version, 1); assert.equal(restored.runs.size, 1);
  assert.equal(restored.queries.length, 3); assert.ok(restored.sources.length > 0);
  const previousTranscript = structuredClone(restored.messages);
  await close(server);
  server = createWebServer(options); origin = await listen(server);
  const listed = await (await fetch(`${origin}/api/conversations`)).json();
  assert.equal(listed[0].id, id);
  assert.deepEqual((await (await fetch(`${url()}/results`)).json()), results);
  const reopened = await (await fetch(url())).json();
  assert.equal(reopened.turns[0].answer, answer.answer);
  assert.equal(reopened.turns[0].status, 'completed');
  const followup: any[] = [];
  await events(await fetch(`${url()}/turns`, json({ text: 'Continue with the previous results.' })), (type, data) => { if (type === 'answer') followup.push(data); });
  assert.match(followup[0].answer, /previous model/);
  const continued = Session.open(path.join(dir, id));
  assert.deepEqual(continued.messages.slice(0, previousTranscript.length), previousTranscript);
  assert.equal(continued.queries.length, 3);
  const ledger = readFileSync(path.join(dir, id, 'ledger.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(ledger.map(entry => entry.seq), ledger.map((_, index) => index + 1));
  assert.equal((await fetch(url(), { method: 'DELETE' })).status, 200);
  assert.equal((await fetch(url())).status, 404); assert.equal(existsSync(path.join(dir, id)), false);
});

test('HTTP: validation, origin/path isolation, secret redaction and interrupted-turn recovery', { timeout: 30_000 }, async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-web-errors-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fake = createFakeLlm(); const baseUrl = await listen(fake); t.after(() => close(fake));
  const server = createWebServer({ llm: { baseUrl, apiKey: TEST_KEY, model: 'fake' }, dataDir: dir });
  const origin = await listen(server); t.after(() => close(server));
  const { id } = await (await fetch(`${origin}/api/conversations`, { method: 'POST' })).json();
  const url = `${origin}/api/conversations/${id}`;
  assert.equal((await fetch(`${origin}/api/conversations`, { method: 'POST', headers: { Origin: 'https://other.invalid' } })).status, 403);
  const badHost = await new Promise<number | undefined>((resolve, reject) => {
    const request = httpRequest(`${origin}/api/conversations`, { headers: { Host: 'evil.invalid' } }, response => {
      response.resume(); resolve(response.statusCode);
    });
    request.on('error', reject); request.end();
  });
  assert.equal(badHost, 403);
  assert.equal((await fetch(`${url}/attachments?name=..%2Fevil`, { method: 'POST', body: 'bad' })).status, 400);
  assert.equal((await fetch(`${url}/attachments?name=big.txt`, { method: 'POST', body: Buffer.alloc(20 * 1024 * 1024 + 1) })).status, 413);
  assert.equal((await fetch(`${url}/turns`, json({}))).status, 400);
  assert.equal((await fetch(`${url}/turns`, { method: 'POST', body: '{bad' })).status, 400);
  assert.equal((await fetch(`${url}/turns`, json({ text: 'Test', attachments: ['another-conversations-file'] }))).status, 400);
  assert.equal((await fetch(`${origin}/api/settings`, { method: 'POST' })).status, 400);
  assert.equal((await fetch(`${origin}/llm.local.json`)).status, 404);
  const secretEvents: any[] = [];
  await events(await fetch(`${url}/turns`, json({ text: 'echo-secret' })), (type, data) => { if (type === 'answer') secretEvents.push(data); });
  assert.equal(secretEvents[0].answer, 'Echo: [redacted]');
  assert.ok(!(await (await fetch(url)).text()).includes(TEST_KEY));
  const failed: string[] = [];
  await events(await fetch(`${url}/turns`, json({ text: 'fail-provider' })), type => { failed.push(type); });
  assert.ok(failed.includes('turn_error'));
  const meta = await (await fetch(url)).json();
  assert.equal(meta.turns.at(-1).status, 'failed');
  // Simulate a process interruption without changing the persisted kernel checkpoint.
  meta.turns.at(-1).status = 'running';
  writeFileSync(path.join(dir, id, 'web.json'), JSON.stringify(meta));
  const recovered = await (await fetch(url)).json();
  assert.equal(recovered.turns.at(-1).status, 'failed');
  assert.match(recovered.turns.at(-1).error, /service stopped/);
});

test('HTTP: text, images and PDF attachments preserve originals and expose readable text', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-web-files-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fake = createFakeLlm(); const baseUrl = await listen(fake); t.after(() => close(fake));
  const server = createWebServer({ llm: { baseUrl, apiKey: TEST_KEY, model: 'fake' }, dataDir: dir });
  const origin = await listen(server); t.after(() => close(server));
  const { id } = await (await fetch(`${origin}/api/conversations`, { method: 'POST' })).json();
  const url = `${origin}/api/conversations/${id}`;
  async function upload(name: string, bytes: string | Buffer) {
    const response = await fetch(`${url}/attachments?name=${encodeURIComponent(name)}`, { method: 'POST', body: typeof bytes === 'string' ? bytes : Uint8Array.from(bytes) });
    assert.equal(response.status, 201);
    return response.json();
  }
  // A small text PDF with correct object offsets; no PDF-generation dependency is needed.
  const text = 'BT /F1 12 Tf 20 100 Td (PDF span 3 m) Tj ET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => { const offset = pdf.length; pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; return offset; });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const document = await upload('beam.pdf', pdf);
  if (document.textName) {
    assert.match(readFileSync(path.join(dir, id, 'uploads', document.id, 'beam.pdf.txt'), 'utf8'), /PDF span 3 m/);
    t.diagnostic('PDF text extraction succeeded with pdftotext');
  } else {
    assert.match(document.warning, /could not be extracted/);
    t.diagnostic('pdftotext unavailable; explicit extraction warning verified');
  }
  const broken = await upload('scanned.pdf', 'not a valid PDF');
  assert.equal(broken.textName, undefined); assert.match(broken.warning, /OCR/);
  const note = await upload('loads.txt', 'The tip load is 10 kN.');
  const image = await upload('drawing.PNG', Buffer.from([137, 80, 78, 71]));
  const model = await upload('MODEL.JSON', JSON.stringify(cantilever));
  const selected = [document, note, image, model];
  await events(await fetch(`${url}/turns`, json({ text: 'Keep these inputs for the next turn.', attachments: selected.map(file => file.id) })), () => {});
  const session = Session.open(path.join(dir, id));
  assert.equal(session.files.get(document.inputName)?.kind, 'binary');
  assert.equal(session.files.get(note.inputName)?.kind, 'text');
  assert.equal(session.files.get(image.inputName)?.kind, 'image');
  assert.equal(session.files.get(model.inputName)?.kind, 'json');
  if (document.textName) assert.equal(session.files.get(document.textName)?.kind, 'text');
  assert.equal(session.files.has(broken.inputName), false);
  assert.equal(readFileSync(session.files.get(document.inputName)!.path, 'utf8'), pdf);
  assert.ok(session.sources.some(source => source.source === note.inputName && source.value === 10));
});


test('HTTP settings: write-only key, private web config, preserved fields and next-turn snapshot', { timeout: 120_000 }, async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-web-settings-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dataDir = path.join(dir, 'web');
  const fallback = path.join(dir, 'llm.local.json');
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  t.after(() => release());
  let reached!: () => void;
  const pending = new Promise<void>(resolve => { reached = resolve; });
  const oldRequests: Record<string, unknown>[] = [];
  const newRequests: { body: Record<string, unknown>; authorization: string | undefined }[] = [];
  const oldFake = createFakeLlm(async (_messages, body) => {
    oldRequests.push(body);
    if (oldRequests.length === 1) { reached(); await blocked; }
  });
  const newFake = createFakeLlm(async (_messages, body, authorization) => { newRequests.push({ body, authorization }); });
  const oldUrl = await listen(oldFake); const newUrl = await listen(newFake);
  t.after(() => close(oldFake)); t.after(() => close(newFake));
  const initial = { baseUrl: oldUrl, model: 'original', apiKey: TEST_KEY, maxTokens: 1234,
    extraBody: { temperature: 0.2 }, retryBody: { temperature: 0.1 }, timeoutMs: 10000, customField: 'preserved' };
  writeFileSync(fallback, JSON.stringify(initial));
  const originalBytes = readFileSync(fallback);
  const options = { llmConfigPath: fallback, dataDir, systemPrompt: 'Settings test' };
  let server = createWebServer(options); let origin = await listen(server);
  t.after(() => close(server));
  const settingsUrl = () => `${origin}/api/settings`;
  const view = await (await fetch(settingsUrl())).json();
  assert.deepEqual(Object.keys(view).sort(), ['baseUrl', 'dataDir', 'hasApiKey', 'model']);
  assert.equal(view.hasApiKey, true); assert.equal(view.model, 'original');
  assert.ok(!JSON.stringify(view).includes(TEST_KEY));
  for (const input of [{ model: '', baseUrl: newUrl }, { model: 'x', baseUrl: 'file:///tmp/config' },
    { model: 'x', baseUrl: 'https://user:password@example.invalid' }, { model: 'x', baseUrl: `${newUrl}?token=secret` },
    { model: 'x', baseUrl: newUrl, apiKey: 42 }]) {
    assert.equal((await fetch(settingsUrl(), json(input))).status, 400);
  }
  assert.equal(existsSync(path.join(dataDir, 'llm.json')), false);
  const { id } = await (await fetch(`${origin}/api/conversations`, { method: 'POST' })).json();
  const conversationUrl = `${origin}/api/conversations/${id}`;
  const attachment = await (await fetch(`${conversationUrl}/attachments?name=input.json`, { method: 'POST', body: JSON.stringify(cantilever) })).json();
  const response = await fetch(`${conversationUrl}/turns`, json({ text: 'Solve the attached cantilever.', attachments: [attachment.id] }));
  const stream = events(response, () => {});
  await pending;
  const replacementKey = 'fake-replacement-for-settings-test';
  const saved = await fetch(settingsUrl(), json({ model: 'updated', baseUrl: newUrl, apiKey: replacementKey, maxTokens: 9 }));
  assert.equal(saved.status, 200);
  const savedView = await saved.json();
  assert.deepEqual(savedView, { model: 'updated', baseUrl: newUrl, hasApiKey: true, dataDir });
  const webFile = path.join(dataDir, 'llm.json');
  assert.equal(statSync(webFile).mode & 0o777, 0o600);
  assert.deepEqual(readFileSync(fallback), originalBytes);
  assert.deepEqual(JSON.parse(readFileSync(webFile, 'utf8')), { ...initial, model: 'updated', baseUrl: newUrl, apiKey: replacementKey });
  release(); await stream;
  assert.ok(oldRequests.length > 1);
  assert.ok(oldRequests.every(body => body.model === 'original'));
  assert.equal(newRequests.length, 0);
  await events(await fetch(`${conversationUrl}/turns`, json({ text: 'Continue.' })), () => {});
  assert.equal(newRequests.at(-1)!.body.model, 'updated');
  assert.equal(newRequests.at(-1)!.body.max_tokens, 1234);
  assert.equal(newRequests.at(-1)!.body.temperature, 0.2);
  assert.equal(newRequests.at(-1)!.authorization, `Bearer ${replacementKey}`);
  // Blank key keeps the saved key, and fields edited independently in the web file survive.
  const previous = JSON.parse(readFileSync(webFile, 'utf8'));
  writeFileSync(webFile, JSON.stringify({ ...previous, retryBody: { preserved: true }, anotherField: 7 }));
  await fetch(settingsUrl(), json({ model: 'updated-again', baseUrl: newUrl, apiKey: '   ' }));
  const kept = JSON.parse(readFileSync(webFile, 'utf8'));
  assert.equal(kept.apiKey, replacementKey); assert.equal(kept.anotherField, 7);
  assert.deepEqual(kept.retryBody, { preserved: true });
  assert.equal(statSync(webFile).mode & 0o777, 0o600);
  await close(server);
  // Web config takes precedence even when the fallback is absent.
  rmSync(fallback);
  server = createWebServer(options); origin = await listen(server);
  const restarted = await (await fetch(settingsUrl())).json();
  assert.equal(restarted.model, 'updated-again'); assert.equal(restarted.hasApiKey, true);
  const settingsText = JSON.stringify(restarted);
  assert.ok(!settingsText.includes(replacementKey)); assert.ok(!settingsText.includes(TEST_KEY));
  assert.deepEqual(Object.keys(restarted).sort(), ['baseUrl', 'dataDir', 'hasApiKey', 'model']);
});

test('HTTP settings: web config is used before an injected fallback; absent key is a boolean', async t => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'sclaw-web-precedence-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(path.join(dataDir, 'llm.json'), JSON.stringify({ model: 'saved', baseUrl: 'http://localhost:1234', apiKey: '' }));
  const server = createWebServer({ dataDir, llm: { model: 'fallback', baseUrl: 'http://localhost:9999', apiKey: TEST_KEY } });
  const origin = await listen(server); t.after(() => close(server));
  const view = await (await fetch(`${origin}/api/settings`)).json();
  assert.deepEqual(view, { model: 'saved', baseUrl: 'http://localhost:1234', hasApiKey: false, dataDir });
});


test('HTTP progress retains arguments for every tool in the same model reply', async t => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'sclaw-web-tools-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  let inputName = '';
  const args = () => [{ name: inputName, offset: 0 }, { name: inputName, offset: 1 }];
  const fake = createServer(async (request, response) => {
    let body = ''; for await (const chunk of request) body += chunk;
    const { messages } = JSON.parse(body);
    const delta = messages.at(-1).role === 'user'
      ? { tool_calls: args().map((value, index) => ({ index, id: `read-${index}`, type: 'function', function: { name: 'read_input', arguments: JSON.stringify(value) } })) }
      : { content: 'Inputs read.' };
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: 'tool_calls' in delta ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  const baseUrl = await listen(fake); t.after(() => close(fake));
  const server = createWebServer({ dataDir, llm: { baseUrl, model: 'fake', apiKey: TEST_KEY } });
  const origin = await listen(server); t.after(() => close(server));
  const { id } = await (await fetch(`${origin}/api/conversations`, { method: 'POST' })).json();
  const url = `${origin}/api/conversations/${id}`;
  const file = await (await fetch(`${url}/attachments?name=note.txt`, { method: 'POST', body: 'Input note.' })).json();
  inputName = file.inputName;
  const starts: any[] = []; const ends: any[] = [];
  await events(await fetch(`${url}/turns`, json({ text: 'Read the note.', attachments: [file.id] })), (type, data) => {
    if (type === 'progress' && data.type === 'tool_start') starts.push(data);
    if (type === 'progress' && data.type === 'tool_end') ends.push(data);
  });
  assert.deepEqual(starts.map(event => event.args), args());
  assert.equal(ends.length, 2); assert.ok(ends.every(event => event.output !== undefined));
  const restored = await (await fetch(url)).json();
  assert.deepEqual(restored.turns[0].events.filter((event: any) => event.type === 'tool_start'), starts);
});

test('HTTP experiment: new conversations pin settings across changes, restart and follow-up; legacy defaults on', async t => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'sclaw-web-experiment-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const seen: Record<string, any>[] = [];
  const fake = createFakeLlm(async (_messages, body) => { seen.push(body); });
  const baseUrl = await listen(fake); t.after(() => close(fake));
  const options = { dataDir, llm: { baseUrl, apiKey: TEST_KEY, model: 'fake' } };
  let server = createWebServer(options); let origin = await listen(server); t.after(() => close(server));
  const experiment = () => `${origin}/api/experiment`;
  const create = async () => (await (await fetch(`${origin}/api/conversations`, { method: 'POST' })).json()).id as string;
  assert.deepEqual(await (await fetch(experiment())).json(), { disabled: [] });
  assert.equal((await fetch(experiment(), json({ disabled: ['unknown'] }))).status, 400);
  assert.equal((await fetch(experiment(), json({ disabled: 'evidence' }))).status, 400);
  const legacy = await create();
  assert.equal((await fetch(experiment(), json({ disabled: ['versions', 'evidence'] }))).status, 200);
  const first = await create();
  assert.deepEqual(Session.open(path.join(dataDir, first)).disabled, new Set(['evidence', 'versions']));
  assert.deepEqual(JSON.parse(readFileSync(path.join(dataDir, first, 'web.json'), 'utf8')).disabled, ['evidence', 'versions']);
  await fetch(experiment(), json({ disabled: ['scripting'] }));
  const second = await create();
  assert.deepEqual((await (await fetch(`${origin}/api/conversations/${first}`)).json()).disabled, ['evidence', 'versions']);
  assert.equal(existsSync(path.join(dataDir, 'llm.json')), false);
  // A pre-feature conversation has neither field; opening it must not inherit new defaults.
  for (const name of ['session.json', 'web.json']) {
    const file = path.join(dataDir, legacy, name); const state = JSON.parse(readFileSync(file, 'utf8'));
    delete state.disabled; writeFileSync(file, JSON.stringify(state));
  }
  await close(server); server = createWebServer(options); origin = await listen(server);
  assert.deepEqual(await (await fetch(experiment())).json(), { disabled: ['scripting'] });
  for (const [id, expected] of [[first, ['evidence', 'versions']], [second, ['scripting']], [legacy, []]] as [string, string[]][]) {
    const url = `${origin}/api/conversations/${id}`;
    assert.deepEqual((await (await fetch(url)).json()).disabled, expected);
    await events(await fetch(`${url}/turns`, json({ text: 'Continue.' })), () => {});
    const restored = Session.open(path.join(dataDir, id));
    assert.deepEqual([...restored.disabled], expected);
    const tools = seen.at(-1)!.tools.map((tool: any) => tool.function.name);
    assert.equal(tools.includes('restore_model'), !expected.includes('versions'));
    assert.equal(tools.includes('run_python'), !expected.includes('scripting'));
  }
});
