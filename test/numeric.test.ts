import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { Session } from '../src/session.ts';
const require = createRequire(import.meta.url);
const { evaluateReported, compareOfficial } = require('../bench/grade-numeric.cjs');
const bench = process.env.SCLAW_BENCH_REPO ?? path.resolve(import.meta.dirname, '../../02structureclaw-bench');
const { evaluateDerivedQuantities } = require(path.join(bench, 'lib/requested-quantities.cjs'));

const requests = [1, 2].map(i => ({ id: `q${i}`, selection: { kind: 'case', id: 'D' }, location: { kind: 'node', id: `n${i}` },
  component: 'uz', unit: 'm', value: -i * .001, tolerance: { absolute: 1e-8, relative: 1e-6 } }));
const ref = { kind: 'static', requests, reportIds: ['q1', 'q2'], derived: [{ id: 'difference', operation: 'difference', operands: ['q1', 'q2'], unit: 'm' }] };
const answer = { quantities: [{ id: 'q1', value: -1, unit: 'mm' }, { id: 'q2', value: -2, unit: 'mm' }], derived: [{ id: 'difference', value: 1, unit: 'mm' }] };
const grade = (r: object, a: object) => evaluateReported(r, a, evaluateDerivedQuantities);

test('numeric scoring uses frozen derived values/tolerances and signed, unit-converted reported values', () => {
  const result = grade(ref, answer);
  assert.equal(result.status, 'passed'); assert.equal(result.comparisons.length, 3);
  assert.equal(result.comparisons[0].actual, -.001); assert.equal(result.comparisons[2].expected, .001);
  assert.deepEqual(result.comparisons[2].tolerance, evaluateDerivedQuantities(requests, ref.derived).values[0].tolerance);
  const bad = structuredClone(answer); bad.quantities[0].value = 1;
  assert.equal(grade(ref, bad).status, 'failed'); assert.equal(grade(ref, bad).comparisons[0].absoluteError, .002);
  bad.quantities[0] = { id: 'q1', value: -1, unit: 'kN' };
  assert.equal(grade(ref, bad).comparisons[0].actual, null);
  assert.equal(grade(ref, { ...answer, derived: [] }).status, 'failed');
  assert.equal(grade(ref, { ...answer, quantities: [answer.quantities[0], answer.quantities[0]] }).status, 'failed');
  assert.equal(grade({ ...ref, requests: requests.map(q => ({ ...q, tolerance: { absolute: 0, relative: 0 } })) }, answer).status, 'passed');
});

test('numeric scorer handles clarification, peak times and allowed tied signs without evidence', () => {
  const clarify = { kind: 'clarify', clarificationFields: ['/loads'] };
  assert.equal(grade(clarify, { clarifications: [{ field: '/loads', question: 'What load?' }], runIds: [] }).status, 'clarification');
  assert.equal(grade(clarify, { clarifications: [] }).status, 'failed');
  assert.equal(grade(clarify, { clarifications: [{ field: '/loads', question: 'What load?' }], quantities: [{ value: 1 }] }).status, 'failed');
  const peak = { kind: 'transient', requests: [{ ...requests[0], time: .4 }] };
  assert.equal(grade(peak, { quantities: [{ ...answer.quantities[0], time: .4 }] }).status, 'passed');
  assert.equal(grade(peak, { quantities: [{ ...answer.quantities[0], time: .5 }] }).status, 'failed');
  const tied = { ...ref, requests: [requests[0], { ...requests[1], value: .001 }], derived: [{ id: 'extreme', operation: 'max_abs', operands: ['q1', 'q2'], unit: 'm', tiePolicy: 'any' }] };
  const report = { quantities: [answer.quantities[0], { ...answer.quantities[1], value: 1 }], derived: [{ id: 'extreme', value: 1, unit: 'mm' }] };
  assert.equal(grade(tied, report).status, 'passed');
});

test('agreement distinguishes report rejection from an official stage that was never reached', () => {
  const rows = [
    { caseId: 'a', turnId: 't1', reportedResponsePassed: false },
    { caseId: 'b', turnId: 't1', reportedResponsePassed: true },
  ];
  const result = compareOfficial(rows, { rows: [
    { caseId: 'a', turnId: 't1', result: { metrics: [{ name: 'complete_valid_evidence', pass: false, detail: 'Reported request coverage differs' }] } },
    { caseId: 'b', turnId: 't1', result: { metrics: [{ name: 'complete_valid_evidence', pass: false, detail: 'No protected execution carries the complete current model' }] } },
  ] });
  assert.equal(result.compared, 1); assert.equal(result.rate, 1); assert.equal(result.notEvaluated.length, 1);
});

test('global agreement separates early physical rejection from a numerical report verdict', () => {
  const rows = ['physics', 'report', 'passed'].map(caseId => ({ caseId, turnId: 't1', referenceKind: 'analysis', passed: caseId === 'passed', reportedResponsePassed: caseId === 'passed' }));
  const result = compareOfficial(rows, { rows: rows.map(row => ({ caseId: row.caseId, turnId: 't1', passed: row.passed,
    result: { metrics: [{ name: row.passed ? 'physical_input_native_global_metrics_governors_and_decision' : 'complete_valid_evidence', pass: row.passed,
      detail: row.caseId === 'physics' ? 'No physically correct executed combination:SERVICE' : 'Reported location/selection is not globally governing' }] } })) });
  assert.equal(result.verdict.agreements, 3); assert.equal(result.compared, 2); assert.equal(result.rate, 1);
  assert.equal(result.notEvaluated.length, 1); assert.equal(result.notEvaluated[0].caseId, 'physics');
});

test('commercial numeric CLI requires both correct values and script stdout evidence', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-commercial-grade-'));
  try {
    const edition = path.join(dir, 'edition'), sessionDir = path.join(dir, 'collection/cases/vendor/session');
    mkdirSync(edition, { recursive: true });
    const session = new Session(sessionDir, '', new Set(), 'codegen');
    writeFileSync(path.join(sessionDir, 'settings.json'), JSON.stringify({ variant: 'codegen' }));
    mkdirSync(path.join(sessionDir, 'scripts'));
    const turn = path.join(sessionDir, 'turns/t1'); mkdirSync(turn, { recursive: true });
    writeFileSync(path.join(turn, 'answer.json'), JSON.stringify({ quantities: [answer.quantities[0]] }));
    session.ledger.add('script', { file: 'scripts/001.py' });
    session.ledger.add('delivery', { turn: 't1' });
    writeFileSync(path.join(edition, 'manifest.json'), JSON.stringify({ cases: [{ id: 'vendor', family: 'STD', turns: [{ id: 't1' }] }] }));
    for (const engine of ['PKPM', 'YJK']) {
      const reference = JSON.stringify({ kind: 'static', engine, requests: [requests[0]] });
      writeFileSync(path.join(edition, 'reference.json'), reference);
      writeFileSync(path.join(edition, 'reference-map.json'), JSON.stringify({ 'vendor/t1': { path: 'reference.json', sha256: createHash('sha256').update(reference).digest('hex') } }));
      for (const traced of [true, false]) {
        writeFileSync(path.join(sessionDir, 'scripts/001.out.txt'), `${traced ? '-0.001' : 'no response'}\n--- stderr ---\n-0.001`);
        const output = path.join(dir, `${engine}-${traced}`);
        require('../bench/grade-numeric.cjs').main([path.join(dir, 'collection'), edition, edition, bench, output]);
        const row = JSON.parse(readFileSync(path.join(output, 'grading.json'), 'utf8')).rows[0];
        assert.equal(row.reportedResponsePassed, true);
        assert.equal(row.passed, traced); assert.equal(row.traceability.rate, traced ? 1 : 0);
        if (!traced) assert.deepEqual(row.failures, ['Untraceable number /quantities/0/value: -1']);
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
