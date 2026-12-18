import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readValue, runAnalysis, selectionsFor, validateModel } from '../src/engine.ts';
import { cantilever } from './fixtures.ts';

test('a valid model passes and a broken reference is reported', async () => {
  assert.equal((await validateModel(cantilever)).valid, true);
  const broken = structuredClone(cantilever);
  broken.elements[0].nodes = ['a', 'missing'];
  const result = await validateModel(broken);
  assert.equal(result.valid, false);
  assert.ok(result.errors.length > 0);
});

test('a modulus written in kPa is rejected with a unit hint (issue #308)', async () => {
  // 200 GPa written as 2e8 used to solve with every displacement 1000x too small.
  const kpa = structuredClone(cantilever);
  kpa.materials[0] = { id: 'M1', name: 'Steel', E: 2e8, nu: 0.3, rho: 7850 } as typeof kpa.materials[0];
  const result = await validateModel(kpa);
  assert.equal(result.valid, false);
  assert.match(result.errors.join('\n'), /E is in MPa: 200 GPa is 200000/);
});

test('cantilever tip deflection and root forces match the closed form', async () => {
  const selections = selectionsFor(cantilever);
  assert.deepEqual(selections.map(item => item.key), ['case:P']);
  const archive = await runAnalysis(cantilever, 'builtin-opensees', 'static', {}, selections, '00000000-0000-4000-8000-000000000001');
  assert.equal(archive.success, true);
  const result = archive.results['case:P'];
  assert.deepEqual([result.meta.runId, result.meta.modelHash, archive.selectedResultKey], [archive.runId, archive.modelHash, 'case:P']);
  assert.deepEqual(result.meta.effectiveParameters, { loadCaseIds: ['P'] });
  const tip = readValue(cantilever, result, { kind: 'node', id: 'b' }, 'uz');
  assert.ok(Math.abs(tip.value + 0.0045) < 1e-9, `uz = ${tip.value}`);
  assert.equal(tip.unit, 'm');
  assert.ok(Math.abs(readValue(cantilever, result, { kind: 'node', id: 'a' }, 'Fz').value - 10) < 1e-9);
  const moment = readValue(cantilever, result, { kind: 'member', id: 'e1', positionM: 0, side: 'right' }, 'M2');
  assert.ok(Math.abs(Math.abs(moment.value) - 30) < 1e-9, `M2 = ${moment.value}`);
  const shear = readValue(cantilever, result, { kind: 'member', id: 'e1', positionM: 3, side: 'left' }, 'V3');
  assert.ok(Math.abs(Math.abs(shear.value) - 10) < 1e-9, `V3 = ${shear.value}`);
});

test('an omitted unit_system takes the schema default SI for member results', async () => {
  const { unit_system: _units, ...model } = cantilever;
  const archive = await runAnalysis(model, 'builtin-opensees', 'static', {}, selectionsFor(model), '00000000-0000-4000-8000-000000000002');
  const moment = readValue(model, archive.results['case:P'], { kind: 'member', id: 'e1', positionM: 0, side: 'right' }, 'M2');
  assert.ok(Math.abs(Math.abs(moment.value) - 30) < 1e-9, `M2 = ${moment.value}`);
});
