// Drives the whole loop against a scripted OpenAI-compatible server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Session } from '../src/session.ts';
import { elideOldOutputs, runTurn } from '../src/agent.ts';
import { cantilever } from './fixtures.ts';

function sse(events: object[]) {
  return events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('') + 'data: [DONE]\n\n';
}

// Arguments arrive split across chunks, as real providers stream them.
function toolCall(name: string, args: object) {
  const text = JSON.stringify(args);
  const half = Math.floor(text.length / 2);
  return sse([
    { choices: [{ delta: { tool_calls: [{ index: 0, id: `call_${name}`, type: 'function', function: { name, arguments: text.slice(0, half) } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: text.slice(half) } }] }, finish_reason: 'tool_calls' }] },
  ]);
}

test('read, model, solve, query and answer with traced evidence', async () => {
  const steps: Array<(messages: any[]) => string> = [
    () => toolCall('read_input', { name: 't1/input.json' }),
    () => toolCall('write_model', { model: cantilever }),
    () => toolCall('run_analysis', {}),
    messages => toolCall('query_results', { runId: JSON.parse(messages.at(-1).content).runId,
      items: [{ id: 'tip-uz', location: { kind: 'node', id: 'b' }, component: 'uz' }] }),
    messages => {
      const query = JSON.parse(messages.at(-1).content);
      const answer = { runIds: [query.runId], quantities: [{ id: 'tip-uz', value: query.values[0].value, unit: 'm' }], derived: [], clarifications: [] };
      return sse([{ choices: [{ delta: { content: JSON.stringify(answer) }, finish_reason: 'stop' }], usage: { total_tokens: 1 } }]);
    },
  ];
  let call = 0;
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      const { messages } = JSON.parse(body);
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.end(steps[call++](messages));
    });
  });
  await new Promise<void>(resolve => server.listen(0, resolve));
  const port = (server.address() as { port: number }).port;

  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-test-'));
  const input = path.join(dir, 'input.json');
  writeFileSync(input, JSON.stringify({ span: 3, E: 200000, G: 76923.08, nu: 0.3, rho: 7850, A: 0.01, I: 0.0001, J: 0.0002, tipLoadKN: 10 }));
  const session = new Session(path.join(dir, 'session'), 'test system prompt');
  session.addInput('t1/input.json', input);
  try {
    const result = await runTurn(session, { baseUrl: `http://127.0.0.1:${port}`, apiKey: 'test', model: 'fake' }, 'Solve the cantilever.');
    assert.equal(result.llmCalls, 5);
    assert.equal(result.toolCalls, 4);
    assert.deepEqual([result.check.quantities, result.check.fromQueries, result.check.unbound.length], [1, 1, 0]);
    const ledger = readFileSync(path.join(dir, 'session', 'ledger.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(ledger.map(entry => entry.kind), ['input', 'read', 'model', 'run', 'query', 'answer']);
    assert.equal(ledger[2].trace.untraced, 0);
  } finally {
    server.close();
  }
});

test('images count by their token cost, and old ones are trimmed with old outputs', () => {
  const image = { role: 'user', content: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${'A'.repeat(100_000)}` } }] };
  const task = { role: 'tool', tool_call_id: 'call_task', content: 'T'.repeat(2_500) };
  const recent = Array.from({ length: 8 }, () => ({ role: 'user', content: 'ok' }));
  // Ten drawings are a megabyte of base64 but a modest prompt: nothing is trimmed.
  const drawings: any = { messages: [task, ...Array.from({ length: 10 }, () => structuredClone(image)), ...recent] };
  elideOldOutputs(drawings);
  assert.equal(drawings.messages[0].content.length, 2_500);
  assert.ok(Array.isArray(drawings.messages[1].content));
  // When the text itself is too long, old images go along with old outputs.
  const long: any = { messages: [task, structuredClone(image), { role: 'tool', tool_call_id: 'call_big', content: 'x'.repeat(400_000) }, ...recent] };
  elideOldOutputs(long);
  assert.match(long.messages[0].content, /elided/);
  assert.equal(typeof long.messages[1].content, 'string');
});
