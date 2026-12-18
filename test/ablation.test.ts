import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FEATURES, parseDisabled, readReference, referenceTopics, renderPrompt } from '../src/ablation.ts';
import { runTurn } from '../src/agent.ts';
import { Session } from '../src/session.ts';
import { toolSpecs, runTool } from '../src/tools.ts';
import { cantilever } from './fixtures.ts';

const template = readFileSync(new URL('../src/prompt.md', import.meta.url), 'utf8');
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
function session(t: TestContext, disabled: string[] = []) {
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-ablation-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return new Session(dir, template, parseDisabled(disabled));
}
const tool = async (s: Session, name: string, args: object = {}) => JSON.parse((await runTool(name, JSON.stringify(args), s)).text);
const ledger = (s: Session) => readFileSync(path.join(s.dir, 'ledger.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));

// Hashes captured from bf52b66, before the change; includes every description and parameter.
// The prompt hash was updated on 2026-12-18 for the language and suggested-check rules (issue #309).
test('all enabled: original tool contract and exact prompt except the conventions topic', async t => {
  assert.equal(sha(JSON.stringify(toolSpecs(new Set())).replace('Topics: conventions, ', 'Topics: ')), '75323ce8835e308b3abbd04e96cdd7930fc44ef0c9009e2fb36f53d044d8720b');
  assert.equal(sha(renderPrompt(template, new Set()).replace('"structure-model" and "conventions"', '"structure-model"')), '9098e35876ce4505bf40e184e9d90f4b385aca5e7095ae1c6e6b387c15f2d47d');
  const report = await tool(session(t), 'write_model', { model: cantilever });
  assert.equal(report.valid, true);
  assert.deepEqual(Object.keys(report), ['version', 'valid', 'errors', 'modelHash', 'stats', 'loadTotals', 'evidence']);
  assert.deepEqual(report.stats, { nodes: 2, elements: 1, materials: 1, sections: 1, loadCases: 1, loadCombinations: 0 });
  assert.deepEqual(report.loadTotals, { P: { fx: 0, fy: 0, fz: -10 } });
  assert.equal(sha(JSON.stringify(report)), '41b2a087f4ab441c26d4718ab3f968ebec14c3c72bdb523dbce9034c2f5eef16');
});

test('disabled names are validated, deduplicated and sorted', () => {
  assert.deepEqual([...parseDisabled(['versions', 'evidence', 'versions'])], ['evidence', 'versions']);
  assert.throws(() => parseDisabled(['unknown']), /Unknown disabled feature: unknown/);
  assert.throws(() => parseDisabled(['']), /Unknown disabled feature/);
});

test('evidence: removes number feedback while keeping hints, assumptions and the model ledger', async t => {
  const s = session(t, ['evidence']);
  s.records.push({ source: 'input', id: 'b', text: '', restrained: [true, true, true, true, true, true] });
  const report = await tool(s, 'write_model', { model: cantilever, assumptions: [{ path: 'nodes[*].x', reason: 'derived' }] });
  assert.deepEqual(Object.keys(report.evidence), ['supportConflicts', 'note']);
  assert.equal(report.evidence.supportConflicts.length, 1);
  assert.equal(s.assumptions.length, 1);
  assert.ok(ledger(s)[0].trace.numbers > 0);
  assert.equal(ledger(s)[0].supportConflicts.length, 1);
  const specs = toolSpecs(s.disabled);
  assert.equal(specs.length, toolSpecs(new Set()).length);
  const write = specs.find(tool => tool.function.name === 'write_model')!.function;
  assert.doesNotMatch(write.description, /cannot be found|declare derived/);
  assert.ok((write.parameters as { properties: Record<string, unknown> }).properties.assumptions);
  const prompt = String(s.messages[0].content);
  assert.doesNotMatch(prompt, /write_model lists|declare it in `assumptions`/);
  assert.match(prompt, /missing or contradictory/);
  assert.match(prompt, /numbers must come from query_results or the inputs, and its runIds must be real/);
});

test('hints: keeps validation and tracing, but removes all four hints and retains ledger diagnostics', async t => {
  const s = session(t, ['hints']);
  s.records.push({ source: 'input', id: 'b', text: '', restrained: [true, true, true, true, true, true] });
  const model: any = structuredClone(cantilever);
  delete model.analysis_control;
  model.sections[0].type = 'rectangular';
  model.sections[0].shape = { kind: 'rectangular', B: 200, H: 500 };
  const report = await tool(s, 'write_model', { model });
  for (const key of ['sectionNotes', 'analysisControlNote', 'loadTotals']) assert.ok(!(key in report), key);
  assert.ok(!('supportConflicts' in report.evidence)); assert.ok(!('note' in report.evidence));
  assert.equal(report.valid, true); assert.deepEqual(report.errors, []); assert.ok(report.stats); assert.ok(report.evidence.numbers);
  const record = ledger(s)[0];
  assert.equal(record.supportConflicts.length, 1);
  assert.ok(record.sectionNotes.length > 0);
  const enabled = await tool(session(t), 'write_model', { model });
  assert.ok(enabled.sectionNotes.length > 0); assert.ok(enabled.analysisControlNote); assert.ok(enabled.loadTotals);
  assert.deepEqual(toolSpecs(s.disabled), toolSpecs(new Set()));
  assert.equal(String(s.messages[0].content), renderPrompt(template, new Set()));
});

test('versions: hides restore and rejects history reads while saving versions and allowing patches', async t => {
  const s = session(t, ['versions']);
  await tool(s, 'write_model', { model: cantilever });
  const patch = await tool(s, 'write_model', { patch: [{ op: 'replace', path: '/nodes/1/x', value: 4 }] });
  assert.equal(patch.version, 2); assert.equal(s.versions.length, 2);
  assert.equal((await tool(s, 'read_input', { name: 'model' })).name, 'model:v2');
  assert.match((await tool(s, 'read_input', { name: 'model:v1' })).error, /disabled/);
  assert.match((await tool(s, 'restore_model', { version: 1 })).error, /disabled/);
  assert.ok(!toolSpecs(s.disabled).some(tool => tool.function.name === 'restore_model'));
  assert.doesNotMatch(JSON.stringify(toolSpecs(s.disabled)), /model:v3/);
  assert.doesNotMatch(String(s.messages[0].content), /restore_model/);
  assert.match(String(s.messages[0].content), /a patch/);
});

test('conventions: unavailable through references, other documents remain readable verbatim', async t => {
  const s = session(t, ['conventions']);
  assert.ok(!referenceTopics(s.disabled).includes('conventions'));
  assert.match((await tool(s, 'read_reference', { topic: 'conventions' })).error, /Unknown topic/);
  assert.doesNotMatch(String(s.messages[0].content), /"conventions"/);
  for (const topic of ['structure-model', 'engines', 'results', 'scripting']) {
    assert.equal((await runTool('read_reference', JSON.stringify({ topic }), s)).text, readReference(topic, new Set()));
  }
  const conventions = readReference('conventions', new Set());
  for (const line of conventions.split('\n').filter(line => line.startsWith('- '))) {
    const sentence = line.slice(2);
    for (const topic of referenceTopics(s.disabled)) assert.ok(!readReference(topic, s.disabled).includes(sentence), sentence);
  }
  assert.match(readReference('structure-model', s.disabled), /Units: m, kN/);
});

test('scripting: tool is absent and cannot be called directly; final message is the answer', async t => {
  const s = session(t, ['scripting']);
  assert.ok(!toolSpecs(s.disabled).some(tool => tool.function.name === 'run_python'));
  assert.match((await tool(s, 'run_python', { code: 'print(1)' })).error, /disabled/);
  assert.match((await tool(s, 'read_reference', { topic: 'scripting' })).error, /Unknown topic/);
  assert.doesNotMatch(String(s.messages[0].content), /run_python|script|answer.json/);
  assert.match(String(s.messages[0].content), /final message, the one without tool calls, is the answer\./);
});

test('sclaw cannot bypass evidence/hints filtering or versions/conventions restrictions', async t => {
  const s = session(t, ['evidence', 'hints', 'versions', 'conventions']);
  const input = path.join(s.dir, 'fixture.json'); writeFileSync(input, JSON.stringify(cantilever)); s.addInput('fixture.json', input);
  const result = await tool(s, 'run_python', { code: `import sclaw
report = sclaw.write_model(model=sclaw.read_json('fixture.json'))
assert report['valid'] and 'evidence' not in report and 'loadTotals' not in report
assert sclaw.model()['nodes']
for name, args in [('get_model', {'version': 1}), ('restore_model', {'version': 1}), ('read_input', {'name': 'model:v1'}), ('read_reference', {'topic': 'conventions'})]:
    try:
        sclaw.call(name, **args)
    except sclaw.ToolError:
        pass
    else:
        raise AssertionError(name)
print('restrictions enforced')` });
  assert.equal(result.exitCode, 0, result.stderr);
  assert.match(result.stdout, /restrictions enforced/);
  assert.equal(s.versions.length, 1);
  assert.ok(ledger(s).some(entry => entry.kind === 'model' && entry.trace.numbers > 0));
});

for (const disabled of [[], ['evidence']]) test(`answer retry and ledger with disabled=${disabled}`, async t => {
  const s = session(t, disabled);
  let calls = 0;
  const fake = createServer(async (request, response) => {
    let body = ''; for await (const chunk of request) body += chunk;
    const payload = JSON.parse(body); calls++;
    if (calls === 2) assert.match(payload.messages.at(-1).content, /Evidence check before your answer is accepted/);
    const answer = JSON.stringify({ quantities: [{ id: 'invented', value: 12345 }], runIds: ['nonexistent-run'] });
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.end(`data: ${JSON.stringify({ choices: [{ delta: { content: answer }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>(resolve => fake.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => fake.close(() => resolve())));
  const result = await runTurn(s, { baseUrl: `http://127.0.0.1:${(fake.address() as { port: number }).port}`, apiKey: 'fake', model: 'fake' }, 'Report results');
  assert.equal(calls, disabled.length ? 1 : 2);
  assert.deepEqual(result.check.unbound, ['invented']);
  assert.deepEqual(ledger(s).at(-1).check, result.check);
}
);

test('all disabled: only five tools, no exposed numbers/hints, state survives restart and legacy state defaults on', async t => {
  const s = session(t, [...FEATURES]);
  assert.deepEqual(toolSpecs(s.disabled).map(tool => tool.function.name), ['read_input', 'read_reference', 'write_model', 'run_analysis', 'query_results']);
  const report = await tool(s, 'write_model', { model: cantilever });
  assert.deepEqual(Object.keys(report), ['version', 'valid', 'errors', 'modelHash', 'stats']);
  s.saveState();
  assert.deepEqual([...Session.open(s.dir).disabled], [...s.disabled]);
  const state = JSON.parse(readFileSync(path.join(s.dir, 'session.json'), 'utf8')); delete state.disabled;
  writeFileSync(path.join(s.dir, 'session.json'), JSON.stringify(state));
  assert.equal(Session.open(s.dir).disabled.size, 0);
});
