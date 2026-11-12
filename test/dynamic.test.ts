import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readPath, runAnalysis } from '../src/engine.ts';
import { Session } from '../src/session.ts';
import { runTool } from '../src/tools.ts';
import { cantilever } from './fixtures.ts';

// The cantilever with a 2 t tip mass: k = 3EI/L^3 = 2222.2 kN/m, so T = 2*pi*sqrt(m/k) = 0.18850 s.
const massive = structuredClone(cantilever) as any;
massive.nodes[1].mass = 2;
massive.analysis_control = { ...massive.analysis_control, mass_source: 'nodal', mass_directions: ['z'] };
const modal = { method: 'modal', analysisType: 'modal', numModes: 1, direction: 'z', massSource: 'nodal', massDirections: ['z'] };

test('the modal period of a tip-mass cantilever matches the closed form', async () => {
  const archive = await runAnalysis(massive, 'builtin-opensees', 'dynamic', modal,
    [{ key: 'analysis:default', kind: 'analysis', id: 'default' }], '00000000-0000-4000-8000-000000000002');
  assert.equal(archive.success, true);
  const result = archive.results['analysis:default'];
  assert.deepEqual(result.meta.effectiveParameters, modal);
  const expected = 2 * Math.PI * Math.sqrt(2 / (3 * 2e8 * 1e-4 / 27));
  const { value } = readPath(result.data, ['modes', 0, 'period']);
  assert.ok(Math.abs(value - expected) < 1e-6 * expected, `T = ${value}, expected ${expected}`);
});

test('max_abs keeps the sign and reports the time of a time-history peak', () => {
  const data = { timeHistory: [0.1, 0.2, 0.3].map((time, index) => ({ time, nodes: { a: { ux: [0.5, -0.9, 0.9][index] } } })) };
  assert.deepEqual(readPath(data, ['timeHistory', '*', 'nodes', 'a', 'ux'], 'max_abs'), { value: -0.9, time: 0.2 });
  assert.throws(() => readPath(data, ['timeHistory', '*', 'nodes', 'a', 'ux']), /use operation/);
});

test('a time history reads its record from an attached file and queries a signed peak', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-dynamic-'));
  const record = path.join(dir, 'record.csv');
  writeFileSync(record, 'time,acc\n0,0\n0.01,1\n0.02,0\n0.03,-1\n0.04,0\n');
  const session = new Session(path.join(dir, 'session'), 'test');
  session.addInput('t1/record.csv', record);
  const write = JSON.parse((await runTool('write_model', JSON.stringify({ model: massive }), session)).text);
  assert.equal(write.valid, true);
  const run = JSON.parse((await runTool('run_analysis', JSON.stringify({ type: 'dynamic', method: 'time_history', settings: {
    timeStep: 0.01, duration: 0.04, dampingRatio: 0.05, direction: 'z', groundMotionFile: 'record.csv', groundMotionColumn: 'acc',
    groundMotionUnit: 'm/s2', massSource: 'nodal', massDirections: ['z'], monitorNodeIds: ['b'] } }), session)).text);
  assert.deepEqual(run.selections, [{ key: 'analysis:default', success: true }]);
  const query = JSON.parse((await runTool('query_results', JSON.stringify({ items: [
    { id: 'peak-uz', path: ['timeHistory', '*', 'nodes', 'b', 'uz'], operation: 'max_abs' },
  ] }), session)).text);
  const [peak] = query.values;
  assert.equal(typeof peak.value, 'number');
  assert.ok([0.01, 0.02, 0.03, 0.04].some(time => Math.abs(peak.time - time) < 1e-12), JSON.stringify(peak));
  assert.deepEqual(session.runs.get(run.runId)!.archive.request.parameters.groundMotion, [0, 1, 0, -1, 0]);
});
