import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseVariant, readReference, referenceTopics, renderPrompt } from '../src/ablation.ts';
import { runTurn } from '../src/agent.ts';
import { Session } from '../src/session.ts';
import { toolSpecs, runTool } from '../src/tools.ts';

const prompt = readFileSync(new URL('../src/prompt-codegen.md', import.meta.url), 'utf8');
const tool = async (session: Session, name: string, args: object) => JSON.parse((await runTool(name, JSON.stringify(args), session)).text);

test('codegen prompt and tools share working rules and expose only input, conventions and Python', () => {
  assert.equal(parseVariant(), 'structureclaw'); assert.equal(parseVariant('codegen'), 'codegen');
  assert.throws(() => parseVariant('other'), /Unknown variant/);
  const original = renderPrompt(readFileSync(new URL('../src/prompt.md', import.meta.url), 'utf8'), new Set());
  for (const sentence of [
    'Read the task and every relevant attachment first. Use the given values exactly; never replace them with textbook or remembered values.',
    'Model in the units and conventions of the reference notes, and keep the ids used by the inputs.',
    'If an essential physical input is missing or contradictory, do not guess: ask a targeted clarification question instead of solving.',
    "Your final message, the one without tool calls, is the answer; if the task names an answer file instead, write it as answer.json in the work folder (a script's current directory). Follow the delivery format the user gives.",
  ]) { assert.ok(original.includes(sentence)); assert.ok(prompt.includes(sentence)); }
  assert.match(prompt, /OpenSeesPy/); assert.match(prompt, /set runIds to \[\]/);
  assert.match(prompt, /change only what is asked/); assert.match(prompt, /with its sign and unit/);
  const specs = toolSpecs(new Set(), 'codegen');
  assert.deepEqual(specs.map(t => t.function.name), ['read_input', 'read_reference', 'run_python']);
  assert.doesNotMatch(JSON.stringify(specs), /model:v|write_model|restore_model|run_analysis|query_results/);
  assert.deepEqual(referenceTopics(new Set(), 'codegen'), ['conventions']);
  assert.equal(readReference('conventions', new Set(), 'codegen'), readReference('conventions', new Set()));
  assert.throws(() => readReference('results', new Set(), 'codegen'), /Unknown topic/);
  const python = (variant: 'structureclaw' | 'codegen') => toolSpecs(new Set(), variant).find(t => t.function.name === 'run_python')!.function.parameters;
  assert.deepEqual(python('codegen'), python('structureclaw'));
});

test('codegen restrictions hold for direct calls and raw sclaw RPC, while input readers work', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-codegen-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const session = new Session(dir, prompt, new Set(), 'codegen');
  assert.throws(() => new Session(dir, prompt, new Set(['evidence']), 'codegen'), /cannot be combined/);
  writeFileSync(path.join(dir, 'fixture.json'), '{"value":7}'); session.addInput('t1/fixture.json', path.join(dir, 'fixture.json'));
  for (const name of ['write_model', 'restore_model', 'run_analysis', 'query_results']) assert.match((await tool(session, name, {})).error, /unavailable in codegen/);
  for (const name of ['model', 'model:v1']) assert.match((await tool(session, 'read_input', { name })).error, /unavailable in codegen/);
  for (const topic of ['structure-model', 'engines', 'scripting', 'results']) assert.match((await tool(session, 'read_reference', { topic })).error, /Unknown topic/);
  const result = await tool(session, 'run_python', { code: `import sclaw
assert sclaw.read_json('fixture.json')['value'] == 7
assert '7' in sclaw.read_text('fixture.json')
assert sclaw.input_path('fixture.json').endswith('fixture.json')
for name in ['get_model', 'get_results', 'write_model', 'restore_model', 'run_analysis', 'query_results', 'run_python', 'read_input', 'read_reference']:
    try:
        sclaw.call(name)
    except sclaw.ToolError as error:
        assert 'unavailable in codegen' in str(error), str(error)
    else:
        raise AssertionError(name)
for call in [lambda: sclaw.model(), lambda: sclaw.results('x'), lambda: sclaw.write_model(model={}), lambda: sclaw.run_analysis(), lambda: sclaw.query('x', [])]:
    try:
        call()
    except sclaw.ToolError:
        pass
    else:
        raise AssertionError('sclaw bypass')
print('codegen RPC restrictions enforced')` });
  assert.equal(result.exitCode, 0, result.stderr); assert.match(result.stdout, /restrictions enforced/);
  assert.equal(session.versions.length, 0); assert.equal(session.runs.size, 0); assert.equal(session.queries.length, 0);
  session.saveState(); assert.equal(Session.open(dir).variant, 'codegen');
});

test('codegen accepts the answer once without evidence checking and still logs it', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-codegen-answer-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  let calls = 0;
  const fake = createServer(async (_req, res) => {
    calls++;
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: '{"quantities":[{"id":"q","value":12345}],"runIds":[]}' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>(resolve => fake.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => fake.close(() => resolve())));
  const result = await runTurn(new Session(dir, prompt, new Set(), 'codegen'), {
    baseUrl: `http://127.0.0.1:${(fake.address() as { port: number }).port}`, model: 'fake', apiKey: 'fake',
  }, 'Report a quantity');
  assert.equal(calls, 1); assert.equal(result.check.quantities, 1); assert.deepEqual(result.check.unbound, ['q']);
  assert.match(readFileSync(path.join(dir, 'ledger.jsonl'), 'utf8'), /"kind":"answer"/);
});
