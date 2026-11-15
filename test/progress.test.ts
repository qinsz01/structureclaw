// Progress observers must not change requests, tool results, transcripts or answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runTurn, type TurnEvent } from '../src/agent.ts';
import { Session } from '../src/session.ts';

test('an optional progress observer leaves the agent behavior unchanged', async t => {
  const requests: unknown[] = [];
  const provider = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const input = JSON.parse(body);
    requests.push(input);
    const tool = input.messages.at(-1).role === 'user';
    const delta = tool ? { tool_calls: [{ index: 0, id: 'read-note', type: 'function',
      function: { name: 'read_reference', arguments: JSON.stringify({ topic: 'results' }) } }] } : { content: 'Ready.' };
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: tool ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => provider.close(() => resolve())));
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-progress-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const llm = { baseUrl: `http://127.0.0.1:${(provider.address() as { port: number }).port}`, apiKey: 'fake', model: 'fake' };
  const plain = new Session(path.join(dir, 'plain'), 'Test prompt');
  const observed = new Session(path.join(dir, 'observed'), 'Test prompt');
  const original = await runTurn(plain, llm, 'Read a reference.');
  const events: TurnEvent[] = [];
  const result = await runTurn(observed, llm, 'Read a reference.', 30, event => events.push(event));
  assert.deepEqual(result, original);
  assert.deepEqual(observed.messages, plain.messages);
  assert.deepEqual(requests.slice(0, 2), requests.slice(2));
  assert.deepEqual(events, [
    { type: 'model_start', call: 1 }, { type: 'tool_start', name: 'read_reference', callId: 'read-note' },
    { type: 'tool_end', name: 'read_reference', callId: 'read-note' }, { type: 'model_start', call: 2 },
  ]);
});

test('reasoning and tool-call signatures go back to the provider with the reply they belong to', async t => {
  const requests: any[] = [];
  const provider = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const input = JSON.parse(body);
    requests.push(input);
    const tool = input.messages.at(-1).role === 'user';
    const delta = tool ? { reasoning_content: 'Need the results note.', tool_calls: [{ index: 0, id: 'read-note', type: 'function',
      function: { name: 'read_reference', arguments: JSON.stringify({ topic: 'results' }) }, extra_content: { google: { thought_signature: 'sig' } } }] } : { content: 'Ready.' };
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: tool ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => provider.close(() => resolve())));
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-echo-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const llm = { baseUrl: `http://127.0.0.1:${(provider.address() as { port: number }).port}`, apiKey: 'fake', model: 'fake' };
  await runTurn(new Session(dir, 'Test prompt'), llm, 'Read a reference.');
  const assistant = requests[1].messages.find((message: any) => message.role === 'assistant');
  assert.equal(assistant.reasoning_content, 'Need the results note.');
  assert.deepEqual(assistant.tool_calls[0].extra_content, { google: { thought_signature: 'sig' } });
});

test('reasoning and notes beside tool calls are reported, the answer text is not', async t => {
  const provider = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const tool = JSON.parse(body).messages.at(-1).role === 'user';
    const delta = tool ? { reasoning_content: 'Need the results note.', content: 'Reading the note first.', tool_calls: [{ index: 0, id: 'read-note', type: 'function',
      function: { name: 'read_reference', arguments: JSON.stringify({ topic: 'results' }) } }] } : { reasoning: 'Enough to answer.', content: 'Ready.' };
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: tool ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => provider.close(() => resolve())));
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-thought-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const llm = { baseUrl: `http://127.0.0.1:${(provider.address() as { port: number }).port}`, apiKey: 'fake', model: 'fake' };
  const events: TurnEvent[] = [];
  await runTurn(new Session(dir, 'Test prompt'), llm, 'Read a reference.', 30, event => events.push(event));
  assert.deepEqual(events.filter(event => event.type === 'thought'), [
    { type: 'thought', call: 1, reasoning: 'Need the results note.', text: 'Reading the note first.' },
    { type: 'thought', call: 2, reasoning: 'Enough to answer.', text: '' },
  ]);
});
