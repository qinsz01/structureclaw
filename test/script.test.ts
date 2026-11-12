import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Session } from '../src/session.ts';
import { runTool } from '../src/tools.ts';
import { cantilever } from './fixtures.ts';

test('a script models, solves and queries through the same recorded handlers', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-script-'));
  const input = path.join(dir, 'model.json');
  writeFileSync(input, JSON.stringify(cantilever));
  const session = new Session(path.join(dir, 'session'), 'test');
  session.addInput('t1/model.json', input);
  const code = [
    'import sclaw',
    'version = sclaw.write_model(model=sclaw.read_json("model.json"), note="from a script")',
    'run = sclaw.run_analysis()',
    'tip = sclaw.results(run["runId"])["case:P"]["data"]["displacements"]["b"]["uz"]',
    '[queried] = sclaw.query(run["runId"], [{"id": "tip-uz", "location": {"kind": "node", "id": "b"}, "component": "uz"}])',
    'print(version["valid"], round(tip, 9), round(queried["value"], 9))',
  ].join('\n');
  const output = JSON.parse((await runTool('run_python', JSON.stringify({ code }), session)).text);
  assert.equal(output.exitCode, 0, output.stderr);
  assert.equal(output.stdout.trim(), 'True -0.0045 -0.0045');
  assert.equal(output.runs.length, 1);
  assert.deepEqual(output.modelVersions, [1]);
  assert.equal(session.queries[0].id, 'tip-uz');
  const kinds = readFileSync(path.join(dir, 'session', 'ledger.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line).kind);
  assert.deepEqual(kinds, ['input', 'read', 'model', 'run', 'query', 'script']);
});

test('a failing script returns its error output, and scripts cannot start scripts', async () => {
  const session = new Session(mkdtempSync(path.join(tmpdir(), 'sclaw-script-')), 'test');
  const failed = JSON.parse((await runTool('run_python', JSON.stringify({ code: 'raise SystemExit("boom")' }), session)).text);
  assert.equal(failed.exitCode, 1);
  assert.match(failed.stderr, /boom/);
  const nested = JSON.parse((await runTool('run_python', JSON.stringify({ code: 'import sclaw\nsclaw.call("run_python", code="print(1)")' }), session)).text);
  assert.match(nested.stderr, /Unknown tool run_python/);
});
