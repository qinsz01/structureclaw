import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const bench = process.env.SCLAW_BENCH_REPO ?? path.resolve(root, '../02structureclaw-bench');
const python = process.env.SCLAW_SCRIPT_PYTHON ?? path.join(root, '.venv/bin/python');
const require = createRequire(import.meta.url);
const judge = require(path.join(bench, 'scripts/research300_v3/evaluate-v33.cjs'));
const { evaluateReported } = require('../bench/grade-numeric.cjs');
const sha = (bytes: string) => createHash('sha256').update(bytes).digest('hex');
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
async function command(bin: string, args: string[]) {
  const result = await new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn(bin, args, { cwd: root, env: { ...process.env, SCLAW_SCRIPT_PYTHON: python } });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; }); child.stderr.on('data', chunk => { output += chunk; });
    child.on('error', reject); child.on('close', code => resolve({ code, output }));
  });
  assert.equal(result.code, 0, result.output);
}

test('fixed native L3/L4 references reproduce and apply frozen governor, units, change and decision rules', { timeout: 300_000 }, async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-fixed-truth-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const level of ['l3', 'l4']) {
    const edition = path.join(dir, level);
    await command(python, [`bench/probes/build_${level}.py`, bench, edition]);
    const mapping = read(path.join(edition, 'reference-map.json')), key = Object.keys(mapping)[0];
    const file = path.join(edition, mapping[key].path), ref = read(file);
    if (level === 'l4') {
      // Exercise a valid optimum and a rejected catalogue choice without solving the whole catalogue in every test.
      ref.truths = [ref.truths.find((row: any) => row.id === ref.optimalDesigns[0]),
        ref.truths.find((row: any) => !ref.optimalDesigns.includes(row.id))];
      const bytes = JSON.stringify(ref);
      writeFileSync(file, bytes); mapping[key].sha256 = sha(bytes);
      writeFileSync(path.join(edition, 'reference-map.json'), JSON.stringify(mapping));
    }
    const build = async (suffix: string) => {
      const output = path.join(dir, level + suffix);
      await command(process.execPath, ['--import', 'tsx', 'bench/build-numeric-reference.ts', edition, edition, bench, output]);
      return readFileSync(path.join(output, 'standards.json'), 'utf8');
    };
    const bytes = await build('-a');
    if (level === 'l3') assert.equal(await build('-b'), bytes);
    const fixed = read(path.join(dir, level + '-a', JSON.parse(bytes).rows[key].path));
    const variant = fixed.variants[level === 'l3' ? 'analysis' : ref.optimalDesigns[0]];
    const answer = structuredClone(variant.answer);
    delete answer.jobIdsByModel; delete answer.jobIdsByScenario;
    const grade = (a: any) => evaluateReported(ref, a, undefined, fixed, judge);
    assert.equal(grade(answer).passed, true);
    if (level === 'l3') {
      const metric = answer.metrics.baseline.uz;
      metric.value *= 1000; metric.unit = 'mm';
      assert.equal(grade(answer).passed, true);
      const bad = structuredClone(answer); bad.metrics.baseline.uz.governingJoint = 'missing';
      assert.equal(grade(bad).passed, false);
      bad.metrics = structuredClone(answer.metrics); bad.relativeChangeWhenRequested.uz += .1;
      assert.equal(grade(bad).passed, false);
      metric.value *= -1; assert.equal(grade(answer).passed, false);
    } else {
      const bad = structuredClone(answer); bad.transfers[0].values[0].fz += 1;
      assert.equal(grade(bad).passed, false);
      bad.transfers = answer.transfers; bad.feasible = !answer.feasible;
      assert.equal(grade(bad).passed, false);
      bad.feasible = answer.feasible; bad.volume.value *= 2;
      assert.equal(grade(bad).passed, false);
      const other = fixed.variants[ref.truths[1].id];
      assert.equal(grade(other.answer).passed, false);
    }
  }
});
