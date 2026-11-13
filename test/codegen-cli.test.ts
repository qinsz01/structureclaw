import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Session } from '../src/session.ts';
import { runTool } from '../src/tools.ts';
import { cantilever } from './fixtures.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const BENCH = process.env.SCLAW_BENCH_REPO ?? path.resolve(ROOT, '../02structureclaw-bench');
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
function command(args: string[], env = process.env) {
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', ...args], { cwd: ROOT, env });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; }); child.stderr.on('data', chunk => { output += chunk; });
    child.on('error', reject); child.on('close', code => resolve({ code, output }));
  });
}
const script = `import json
import sclaw
import openseespy.opensees as ops
model = sclaw.read_json('input.json')
ops.wipe()
ops.model('basic', '-ndm', 2, '-ndf', 3)
for i, node in enumerate(model['nodes'], 1):
    ops.node(i, node['x'], node['z'])
ops.fix(1, 1, 1, 1)
ops.geomTransf('Linear', 1)
section = model['sections'][0]['properties']
ops.element('elasticBeamColumn', 1, 1, 2, section['A'], model['materials'][0]['E'] * 1000, section['Iy'], 1)
ops.timeSeries('Linear', 1)
ops.pattern('Plain', 1, 1)
ops.load(2, 0, model['load_cases'][0]['loads'][0]['fz'], 0)
ops.constraints('Plain')
ops.numberer('Plain')
ops.system('BandGeneral')
ops.test('NormDispIncr', 1e-12, 10)
ops.algorithm('Linear')
ops.integrator('LoadControl', 1)
ops.analysis('Static')
assert ops.analyze(1) == 0
ops.reactions()
print('OpenSees ' + ops.version())
answer = {'runIds': [], 'quantities': [{'id': 'tip-uz', 'value': ops.nodeDisp(2, 2), 'unit': 'm'},
    {'id': 'root-fz', 'value': ops.nodeReaction(1, 2), 'unit': 'kN'}], 'derived': [], 'clarifications': []}
with open('answer.json', 'w') as file:
    json.dump(answer, file)
print(json.dumps(answer))
`;

test('CLI rejects codegen with any --disable and unknown variants before reading configuration', async () => {
  for (const args of [['--variant', 'codegen', '--disable', 'evidence'], ['--variant', 'codegen', '--disable', ''], ['--variant', 'wrong']]) {
    const result = await command(['src/cli.ts', 'unused', ...args], { ...process.env, SCLAW_LLM_CONFIG: '/nonexistent/fake-config' });
    assert.notEqual(result.code, 0); assert.match(result.output, /cannot be combined|Unknown variant/); assert.doesNotMatch(result.output, /ENOENT/);
  }
});

test('fake provider solves a real OpenSees cantilever, CLI records codegen and numeric CLI grades it', { timeout: 120_000 }, async t => {
  const dir = process.env.SCLAW_CODEGEN_SMOKE_OUT ?? mkdtempSync(path.join(tmpdir(), 'sclaw-codegen-cli-'));
  if (!process.env.SCLAW_CODEGEN_SMOKE_OUT) t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(dir, { recursive: true });
  let calls = 0;
  const fake = createServer(async (request, response) => {
    let raw = ''; for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw); calls++;
    assert.deepEqual(body.tools.map((tool: any) => tool.function.name), ['read_input', 'read_reference', 'run_python']);
    const plan = [
      ['read_input', { name: 'task.json' }], ['read_input', { name: 'input.json' }], ['read_reference', { topic: 'conventions' }], ['run_python', { code: script }],
    ] as const;
    const next = plan[calls - 1];
    const delta = next ? { tool_calls: [{ index: 0, id: `call_${calls}`, type: 'function', function: { name: next[0], arguments: JSON.stringify(next[1]) } }] }
      : { content: 'The requested answer is in answer.json.' };
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: next ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>(resolve => fake.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => fake.close(() => resolve())));
  const config = path.join(dir, 'fake-config.json');
  writeFileSync(config, JSON.stringify({ baseUrl: `http://127.0.0.1:${(fake.address() as { port: number }).port}`, model: 'fake-codegen', apiKey: 'fake' }));
  const env = { ...process.env, SCLAW_LLM_CONFIG: config, SCLAW_VARIANT: 'codegen' };
  const edition = path.join(dir, 'edition'), caseDir = path.join(edition, 'cases/V3-STD-899'), publicDir = path.join(caseDir, 'public/t1');
  mkdirSync(publicDir, { recursive: true });
  writeFileSync(path.join(publicDir, 'task.json'), JSON.stringify({ engine: 'OpenSees', instruction: 'Solve the cantilever in input.json. Report tip-uz (m) and root-fz (kN).' }));
  writeFileSync(path.join(publicDir, 'input.json'), JSON.stringify(cantilever));
  writeFileSync(path.join(publicDir, 'delivery.md'), 'Write answer.json as one JSON object: runIds, quantities [{id,value,unit}], derived, clarifications. Unneeded lists are empty.');
  const collection = path.join(dir, 'collection'), session = path.join(collection, 'cases/V3-STD-899/session');
  // Use the public benchmark launcher, including SCLAW_VARIANT, rather than invoking a second agent.
  const run = await new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn('bash', ['bench/run.sh', caseDir, collection, BENCH], { cwd: ROOT, env });
    let output = ''; child.stdout.on('data', chunk => { output += chunk; }); child.stderr.on('data', chunk => { output += chunk; });
    child.on('error', reject); child.on('close', code => resolve({ code, output }));
  });
  assert.equal(run.code, 0, run.output); assert.equal(calls, 5);
  const settings = JSON.parse(readFileSync(path.join(session, 'settings.json'), 'utf8'));
  assert.equal(settings.variant, 'codegen'); assert.deepEqual(settings.disabled, []); assert.equal(settings.maxCallsPerTurn, 30);
  assert.equal(settings.promptSha256, sha(readFileSync(path.join(ROOT, 'src/prompt-codegen.md'), 'utf8')));
  assert.equal(settings.skillsSha256, sha(readFileSync(path.join(ROOT, 'skills/conventions.md'), 'utf8')));
  const answerFile = path.join(session, 'turns/t1/answer.json'), answer = JSON.parse(readFileSync(answerFile, 'utf8'));
  assert.deepEqual(answer.runIds, []); assert.ok(Math.abs(answer.quantities[0].value + .0045) < 1e-12); assert.ok(Math.abs(answer.quantities[1].value - 10) < 1e-12);
  const result = JSON.parse(readFileSync(path.join(session, 'turns/t1/result.json'), 'utf8'));
  assert.equal(result.answerSource, 'work/answer.json'); assert.equal(result.llmCalls, 5); assert.equal(result.toolCalls, 4);
  assert.match(readFileSync(path.join(session, 'ledger.jsonl'), 'utf8'), /"kind":"script"/);
  const ref = { kind: 'static', engine: 'OpenSees', requests: answer.quantities.map((q: any) => ({ ...q,
    value: q.id === 'tip-uz' ? -.0045 : 10, selection: { kind: 'case', id: 'P' }, location: { kind: 'node', id: q.id === 'tip-uz' ? 'b' : 'a' },
    component: q.id === 'tip-uz' ? 'uz' : 'Fz', tolerance: { absolute: 1e-8, relative: 1e-6 } })), derived: [] };
  writeFileSync(path.join(edition, 'reference.json'), JSON.stringify(ref));
  writeFileSync(path.join(edition, 'reference-map.json'), JSON.stringify({ 'V3-STD-899/t1': { path: 'reference.json', sha256: sha(JSON.stringify(ref)) } }));
  writeFileSync(path.join(edition, 'manifest.json'), JSON.stringify({ cases: [{ id: 'V3-STD-899', family: 'STD', turns: [{ id: 't1' }] }] }));
  const grading = await command(['bench/grade-numeric.cjs', collection, edition, edition, BENCH, path.join(dir, 'numeric-pass')]);
  assert.equal(grading.code, 0, grading.output); assert.equal(JSON.parse(grading.output).passedTurns, 1);
  assert.equal(JSON.parse(grading.output).traceability.codegen.rate, 1);
  const ops = readFileSync(path.join(session, 'scripts/001.ops.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.ok(ops.some(row => row.command === 'nodeDisp'));
  console.log('OpenSees capture:', JSON.stringify(ops.filter(row => ['nodeDisp', 'nodeReaction'].includes(row.command))));
  // A changed report must fail, even with the successful script still on disk.
  const original = readFileSync(answerFile, 'utf8'); answer.quantities[0].value *= -1; writeFileSync(answerFile, JSON.stringify(answer));
  const failed = await command(['bench/grade-numeric.cjs', collection, edition, edition, BENCH, path.join(dir, 'numeric-fail')]);
  writeFileSync(answerFile, original);
  assert.equal(failed.code, 0, failed.output); assert.equal(JSON.parse(failed.output).outcomes.failed, 1);
  const baselineDir = path.join(dir, 'baseline/cases/V3-STD-899/session');
  const baseline = new Session(baselineDir, '');
  writeFileSync(path.join(baselineDir, 'settings.json'), JSON.stringify({ variant: 'structureclaw' }));
  const tool = async (name: string, args: object) => JSON.parse((await runTool(name, JSON.stringify(args), baseline)).text);
  assert.equal((await tool('write_model', { model: cantilever })).valid, true);
  const native = await tool('run_analysis', {});
  const query = await tool('query_results', { runId: native.runId, items: ref.requests });
  assert.ok(query.values.every((row: any) => typeof row.value === 'number'));
  baseline.ledger.add('delivery', { turn: 't1' });
  const baselineTurn = path.join(baselineDir, 'turns/t1'); mkdirSync(baselineTurn, { recursive: true });
  writeFileSync(path.join(baselineTurn, 'answer.json'), original);
  const baselineGrade = await command(['bench/grade-numeric.cjs', path.join(dir, 'baseline'), edition, edition, BENCH, path.join(dir, 'numeric-baseline')]);
  assert.equal(baselineGrade.code, 0, baselineGrade.output);
  assert.equal(JSON.parse(baselineGrade.output).traceability.structureclaw.rate, 1);
  console.log(baselineGrade.output.trim());
  console.log(run.output.trim()); console.log(readFileSync(path.join(session, 'scripts/001.out.txt'), 'utf8').trim()); console.log(grading.output.trim());
});

test('unconfigured PKPM/YJK codegen turns are blocked without LLM calls and collector preserves variant/status', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-codegen-unsupported-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = path.join(dir, 'fake-config.json'); writeFileSync(config, JSON.stringify({ baseUrl: 'http://127.0.0.1:1', model: 'fake', apiKey: 'fake' }));
  const cases = ['PKPM', 'YJK'].map(engine => ({ id: engine, family: 'STD', turns: [{ id: 't1' }] }));
  const refs: Record<string, object> = {};
  for (const entry of cases) {
    const publicDir = path.join(dir, 'edition/cases', entry.id, 'public/t1'); mkdirSync(publicDir, { recursive: true });
    writeFileSync(path.join(publicDir, 'task.json'), JSON.stringify({ engine: entry.id }));
    const session = path.join(dir, 'collection/cases', entry.id, 'session');
    const result = await command(['src/cli.ts', path.resolve(publicDir, '../..'), '--out', session, '--variant', 'codegen'], { ...process.env, SCLAW_LLM_CONFIG: config, SCLAW_VENDOR_DOCS: '', SCLAW_CODEGEN_PKPM_PYTHON: '', SCLAW_CODEGEN_YJK_PYTHON: '' });
    assert.equal(result.code, 0, result.output); assert.match(result.output, /blocked_configuration/);
    const turn = JSON.parse(readFileSync(path.join(session, 'turns/t1/result.json'), 'utf8'));
    assert.equal(turn.status, 'blocked_configuration'); assert.equal(turn.llmCalls, 0); assert.deepEqual(turn.runIds, []);
    // Synthetic collection fixture: independent of whether the developer is testing uncommitted edits.
    const settingsFile = path.join(session, 'settings.json'), settings = JSON.parse(readFileSync(settingsFile, 'utf8'));
    writeFileSync(settingsFile, JSON.stringify({ ...settings, sutDirty: false }));
    const reference = JSON.stringify({ kind: 'static', engine: entry.id });
    writeFileSync(path.join(dir, `edition/${entry.id}.json`), reference);
    refs[`${entry.id}/t1`] = { path: `${entry.id}.json`, sha256: sha(reference) };
  }
  writeFileSync(path.join(dir, 'edition/manifest.json'), JSON.stringify({ cases }));
  writeFileSync(path.join(dir, 'edition/reference-map.json'), JSON.stringify(refs));
  mkdirSync(path.join(dir, 'collection/collector')); writeFileSync(path.join(dir, 'collection/collector/capture_structureclaw_worker_v32.py'), '# synthetic collector fixture');
  const collected = await command(['bench/collect.ts', path.join(dir, 'collection'), '--edition', path.join(dir, 'edition')]);
  assert.equal(collected.code, 0, collected.output);
  assert.equal(JSON.parse(readFileSync(path.join(dir, 'collection/execution-spec.json'), 'utf8')).variant, 'codegen');
  assert.equal(JSON.parse(readFileSync(path.join(dir, 'collection/inventories/PKPM.json'), 'utf8')).turns[0].candidateStatus, 'service_blocked');
  const grade = await command(['bench/grade-numeric.cjs', path.join(dir, 'collection'), path.join(dir, 'edition'), path.join(dir, 'edition'), BENCH, path.join(dir, 'numeric')]);
  assert.equal(grade.code, 0, grade.output); const summary = JSON.parse(grade.output);
  assert.deepEqual(summary.outcomes, { blocked_configuration: 2 }); assert.equal(summary.supportedTurns, 0);
});

test('collector rejects mixed codegen/structureclaw execution specifications', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-mixed-variants-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const variant of ['codegen', 'structureclaw']) {
    const session = path.join(dir, 'cases', variant, 'session'); mkdirSync(session, { recursive: true });
    writeFileSync(path.join(session, 'settings.json'), JSON.stringify({ variant, disabled: [] }));
  }
  const result = await command(['bench/collect.ts', dir, '--edition', dir]);
  assert.notEqual(result.code, 0); assert.match(result.output, /ran with a different variant/);
});
