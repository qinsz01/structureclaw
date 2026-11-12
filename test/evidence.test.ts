import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAnswer, loadTotals, numbersInJson, numbersInText, recordsInJson, recordsInText, supportConflicts, traceModel } from '../src/evidence.ts';
import { cantilever } from './fixtures.ts';

test('identifiers are not read as numbers', () => {
  const values = numbersInText('t', '节点 n0-1 采用 Q355，层高 3.6 m，荷载 -10 kN/m，跨度6m').map(item => item.value);
  assert.deepEqual(values, [3.6, -10, 6]);
});

test('model numbers are traced to inputs, declared, or reported', () => {
  const sources = [
    ...numbersInJson('input.json', { span: 3, E: 200000, G: 76923.08, nu: 0.3, rho: 7850, A: 0.01, I: 0.0001, J: 0.0002 }),
    ...numbersInText('message', 'tip load 10 kN downward'),
  ];
  const first = traceModel(cantilever, sources, []);
  assert.equal(first.untraced.length, 0, JSON.stringify(first.untraced));
  const moved = structuredClone(cantilever);
  moved.nodes[1].z = 7.2;
  const second = traceModel(moved, sources, []);
  assert.deepEqual(second.untraced, [{ path: 'nodes[1].z', value: 7.2 }]);
  assert.equal(traceModel(moved, sources, [{ path: 'nodes[*].z', reason: 'two storeys of 3.6 m' }]).untraced.length, 0);
});

test('answer numbers must come from queries under the same ID, and run IDs must exist', () => {
  const queries = [{ runId: 'r1', id: 'q1', selection: {}, location: {}, component: 'uz', value: -0.0045, unit: 'm' }];
  const good = checkAnswer('{"runIds":["r1"],"quantities":[{"id":"q1","value":-0.0045,"unit":"m"}]}', queries, ['r1'], []);
  assert.deepEqual([good.format, good.fromQueries, good.unbound.length, good.relabelled.length, good.unknownRunIds.length], ['json', 1, 0, 0, 0]);
  const bad = checkAnswer('```json\n{"runIds":["r9"],"quantities":[{"id":"q1","value":-0.0046,"unit":"m"}]}\n```', queries, ['r1'], []);
  assert.deepEqual([bad.unbound, bad.unknownRunIds], [['q1'], ['r9']]);
  const renamed = checkAnswer('{"runIds":["r1"],"quantities":[{"id":"q-other","value":-0.0045,"unit":"m"}]}', queries, ['r1'], []);
  assert.deepEqual(renamed.relabelled, [{ reported: 'q-other', queried: 'q1' }]);
  // A run of a superseded model that supplied no reported value is flagged.
  const rerun = [...queries, { runId: 'r2', id: 'q1', selection: {}, location: {}, component: 'uz', value: -0.0051, unit: 'm' }];
  const stale = checkAnswer('{"runIds":["r1","r2"],"quantities":[{"id":"q1","value":-0.0051,"unit":"m"}]}', rerun, ['r1', 'r2'], []);
  assert.deepEqual(stale.unusedRunIds, ['r1']);
});

test('restraints are compared with input rows that name the same node', () => {
  const records = [
    ...recordsInText('t1/input.md', '|a|0|0|[true, true, true, true, true, true]|\n|b|3|0|[false, true, true, true, true, true]|'),
    ...recordsInJson('t1/input.json', { nodeTable: { rows: [['a', 0, 0, 0, true, true, true, true, true, true]] } }),
  ];
  const model = { nodes: [{ id: 'a', restraints: [true, true, true, true, true, true] }, { id: 'b', restraints: [true, true, true, true, true, true] }] };
  assert.deepEqual(supportConflicts(model, records).map(item => [item.node, item.input[0], item.source]), [['b', false, 't1/input.md']]);
});

test('restraints in a CSV table are read from named 0/1 columns', () => {
  const records = recordsInText('t1/nodes.csv', 'node,x_m,z_m,ux_fixed,uy_fixed,uz_fixed,rx_fixed,ry_fixed,rz_fixed,note\nB2,11.7,0,1,1,1,1,0,1,"pinned, base"\n');
  assert.equal(records.length, 1);
  const swapped = { nodes: [{ id: 'B2', restraints: [true, true, true, false, true, true] }] };
  assert.deepEqual(supportConflicts(swapped, records).map(item => item.input), [[true, true, true, true, false, true]]);
  const right = { nodes: [{ id: 'B2', restraints: [true, true, true, true, false, true] }] };
  assert.equal(supportConflicts(right, records).length, 0);
});

test('restraints may come from a support type named in a joint table', () => {
  const records = [
    ...recordsInText('t1/joint-details.csv', 'joint_mark,detail\nB2,K02\nTIP,K03\n'),
    ...recordsInJson('t1/connection-details.json', { restrainedGlobalDofs: { K02: ['ux', 'uy', 'uz', 'rx', 'rz'], K03: ['uy', 'rx', 'rz'] } }),
  ];
  const swapped = { nodes: [{ id: 'B2', restraints: [true, true, true, false, true, false] }, { id: 'TIP', restraints: [false, true, false, false, true, false] }] };
  assert.deepEqual(supportConflicts(swapped, records).map(item => [item.node, item.input]),
    [['B2', [true, true, true, true, false, true]], ['TIP', [false, true, false, true, false, true]]]);
  const right = { nodes: [{ id: 'B2', restraints: [true, true, true, true, false, true] }, { id: 'TIP', restraints: [false, true, false, true, false, true] }] };
  assert.equal(supportConflicts(right, records).length, 0);
});

test('load totals add nodal loads and global line loads over their length', () => {
  const model = {
    nodes: [{ id: 'a', x: 0, y: 0, z: 0 }, { id: 'b', x: 4, y: 0, z: 3 }],
    elements: [{ id: 'e', nodes: ['a', 'b'] }],
    load_cases: [{ id: 'D', loads: [{ type: 'distributed', element: 'e', wz: -2 }, { type: 'nodal', node: 'b', fx: 3, fz: -1 },
      { type: 'distributed', element: 'e', wz: -1, reference_frame: 'element-local' }] }],
  };
  assert.deepEqual(loadTotals(model), { D: { fx: 3, fy: 0, fz: -11, localLoads: 1 } });
});
