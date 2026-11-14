import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Session } from '../src/session.ts';
import { runTool } from '../src/tools.ts';
import { SCRIPT_PYTHON } from '../src/engine.ts';
const require = createRequire(import.meta.url);
const { traceReported, traceTurn } = require('../bench/trace-numeric.cjs');

test('automatic recording preserves actual OpenSees return values, errors and output', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-ops-trace-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const session = new Session(dir, '', new Set(), 'codegen');
  writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ variant: 'codegen' }));
  const code = `import json
import os
import openseespy.opensees as ops
assert 'SCLAW_OPS_LOG' not in os.environ
ops.wipe()
ops.model('basic', '-ndm', 2, '-ndf', 3)
ops.node(1, 0, 0)
ops.node(2, 3, 0)
ops.fix(1, 1, 1, 1)
ops.mass(2, 1, 1, 1)
ops.geomTransf('Linear', 1)
ops.element('elasticBeamColumn', 1, 1, 2, .01, 2e8, .0001, 1)
ops.timeSeries('Linear', 1)
ops.pattern('Plain', 1, 1)
ops.load(2, 0, -10, 0)
ops.constraints('Plain')
ops.numberer('Plain')
ops.system('BandGeneral')
ops.algorithm('Linear')
ops.integrator('LoadControl', 1)
ops.analysis('Static')
status = ops.analyze(1)
ops.reactions()
a = [status, ops.nodeDisp(2), ops.nodeReaction(1), ops.eleForce(1), ops.eleResponse(1, 'localForce'),
     ops.sectionForce(1, 1), ops.eigen('-fullGenLapack', 1), ops.nodeEigenvector(2, 1)]
try:
    ops.nodeDisp(999)
except Exception as error:
    a.append([type(error).__name__, str(error)])
print(json.dumps(a))
`;
  const recorded = JSON.parse((await runTool('run_python', JSON.stringify({ code }), session)).text);
  assert.equal(recorded.exitCode, 0, recorded.stderr);
  assert.doesNotMatch(recorded.stdout + recorded.stderr, /ops.jsonl|SCLAW_OPS_LOG/);
  const plain = await new Promise<{ stdout: string; stderr: string; code: number | null }>((resolve, reject) => {
    const child = spawn(SCRIPT_PYTHON, [path.join(dir, 'scripts/001.py')]);
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; }); child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject); child.on('close', code => resolve({ stdout, stderr, code }));
  });
  assert.equal(plain.code, recorded.exitCode); assert.equal(plain.stdout, recorded.stdout); assert.equal(plain.stderr, recorded.stderr);
  const log = readFileSync(path.join(dir, 'scripts/001.ops.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  for (const command of ['model', 'analyze', 'nodeDisp', 'nodeReaction', 'eleForce', 'eleResponse', 'sectionForce', 'eigen', 'nodeEigenvector']) assert.ok(log.some(row => row.command === command), command);
  assert.deepEqual(log.find(row => row.command === 'nodeDisp').result, JSON.parse(plain.stdout)[1]);
  assert.match(log.at(-1).error, /OpenSeesError/);
  session.ledger.add('delivery', { turn: 't1' });
  const answer = { quantities: [{ value: -.0045, unit: 'm' }, { value: 10, unit: 'kN' }] };
  assert.equal(traceTurn(dir, 't1', answer, 'OpenSees').rate, 1);
  session.ledger.add('delivery', { turn: 't2' });
  assert.equal(traceTurn(dir, 't2', answer, 'OpenSees').rate, 1);
  // Future queries must not count for a previous turn.
  session.ledger.add('query', { values: [{ value: 987654321 }] });
  assert.equal(traceTurn(dir, 't1', { value: 987654321 }, 'OpenSees').rate, 0);
});

test('both groups use signed equality, allowed scale factors and 4–15 significant digit rounding', () => {
  const source = [{ source: 'engine', pointer: '/0', value: -.004567891234567 }];
  const grade = (values: number[]) => traceReported(values, source);
  assert.equal(grade([-4.567891, -.004568]).rate, 1);
  assert.equal(grade([4.567891, 0, -.0046]).rate, 0);
  assert.equal(traceReported([0], [{ source: 'engine', pointer: '', value: -0 }]).rate, 1);
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-query-trace-'));
  try {
    const session = new Session(dir, '');
    session.ledger.add('query', { values: [{ value: source[0].value }, { error: 'not a response', value: 123 }] });
    session.ledger.add('delivery', { turn: 't1' });
    assert.equal(traceTurn(dir, 't1', [-4.567891, -.004568], 'OpenSees').rate, 1);
    assert.equal(traceTurn(dir, 't1', [123], 'OpenSees').rate, 0);
    assert.equal(traceTurn(dir, 't1', [1], 'YJK').status, 'unmeasurable');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});


test('commercial codegen traces only stdout delivered so far and requires traceability to pass', () => {
  const { requireCommercialTrace } = require('../bench/grade-numeric.cjs');
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-vendor-trace-'));
  try {
    const session = new Session(dir, '', new Set(), 'codegen');
    writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ variant: 'codegen' }));
    mkdirSync(path.join(dir, 'scripts'));
    writeFileSync(path.join(dir, 'scripts/001.out.txt'), '-0.004567891234567 0\n--- stderr ---\n987654321');
    session.ledger.add('script', { file: 'scripts/001.py' });
    session.ledger.add('delivery', { turn: 't1' });
    writeFileSync(path.join(dir, 'scripts/002.out.txt'), '987654321\n--- stderr ---\n');
    session.ledger.add('script', { file: 'scripts/002.py' });
    session.ledger.add('delivery', { turn: 't2' });
    const numeric = { status: 'passed', passed: true, failures: [] };
    for (const engine of ['PKPM', 'YJK']) {
      const trace = traceTurn(dir, 't1', [-4.567891, -.004568, 0], engine);
      assert.equal(trace.rate, 1);
      assert.equal(requireCommercialTrace(numeric, 'codegen', engine, trace).passed, true);
      const missing = traceTurn(dir, 't1', [987654321, 4.567891], engine);
      assert.equal(missing.traced, 0);
      const failed = requireCommercialTrace(numeric, 'codegen', engine, missing);
      assert.equal(failed.passed, false); assert.equal(failed.status, 'failed');
      assert.deepEqual(failed.failures, ['Untraceable number /0: 987654321', 'Untraceable number /1: 4.567891']);
      assert.equal(traceTurn(dir, 't2', [987654321], engine).rate, 1);
      assert.equal(requireCommercialTrace(numeric, 'structureclaw', engine, missing).passed, true);
      assert.equal(requireCommercialTrace(numeric, 'codegen', 'OpenSees', missing).passed, true);
      assert.equal(requireCommercialTrace({ ...numeric, status: 'failed', passed: false }, 'codegen', engine, trace).passed, false);
    }
    unlinkSync(path.join(dir, 'scripts/001.out.txt'));
    const old = traceTurn(dir, 't1', [1], 'YJK');
    assert.equal(old.status, 'unmeasurable');
    assert.equal(requireCommercialTrace(numeric, 'codegen', 'YJK', old).passed, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
