import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FEATURES, readReference, referenceTopics, renderPrompt } from '../src/ablation.ts';
import { createFakeLlm, TEST_KEY } from './fake-llm.ts';
import { cantilever } from './fixtures.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
function command(args: string[], env = process.env) {
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', ...args], { cwd: ROOT, env });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; }); child.stderr.on('data', chunk => { output += chunk; });
    child.on('error', reject); child.on('close', code => resolve({ code, output }));
  });
}

test('CLI rejects unknown disabled names before reading model configuration', async () => {
  const result = await command(['src/cli.ts', 'unused-case', '--disable', 'unknown'], { ...process.env, SCLAW_LLM_CONFIG: '/nonexistent/fake-config' });
  assert.notEqual(result.code, 0); assert.match(result.output, /Unknown disabled feature: unknown/);
  assert.doesNotMatch(result.output, /ENOENT/);
});

test('CLI records actual sorted disabled names and hashes for all-on and all-off sessions', { timeout: 120_000 }, async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-ablation-cli-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fake = createFakeLlm(async (_messages, body) => {
    assert.ok(Array.isArray(body.tools));
    assert.ok(!JSON.stringify(body).includes('<!--'));
  });
  await new Promise<void>(resolve => fake.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => fake.close(() => resolve())));
  const baseUrl = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;
  const config = path.join(dir, 'fake-llm.json'); writeFileSync(config, JSON.stringify({ baseUrl, apiKey: TEST_KEY, model: 'fake' }));
  const caseDir = path.join(dir, 'case'); const turnDir = path.join(caseDir, 'public/t1'); mkdirSync(turnDir, { recursive: true });
  writeFileSync(path.join(turnDir, 'task.json'), JSON.stringify({ instruction: 'Solve the cantilever in input.json.' }));
  writeFileSync(path.join(turnDir, 'input.json'), JSON.stringify(cantilever));
  writeFileSync(path.join(turnDir, 'delivery.md'), 'Solve the attached cantilever. Return JSON quantities and runIds.');
  for (const disabled of [new Set<string>(), new Set<string>(FEATURES)]) {
    const out = path.join(dir, disabled.size ? 'all-off' : 'all-on');
    const result = await command(['src/cli.ts', caseDir, '--out', out, '--disable', [...disabled].join(',')], { ...process.env, SCLAW_LLM_CONFIG: config });
    assert.equal(result.code, 0, result.output);
    const settings = JSON.parse(readFileSync(path.join(out, 'settings.json'), 'utf8'));
    assert.equal(settings.variant, 'structureclaw');
    assert.deepEqual(settings.disabled, [...disabled].sort());
    assert.equal(settings.promptSha256, sha(renderPrompt(readFileSync(path.join(ROOT, 'src/prompt.md'), 'utf8'), disabled)));
    assert.equal(settings.skillsSha256, sha(referenceTopics(disabled).sort().map(topic => readReference(topic, disabled)).join('\n')));
    assert.ok(!JSON.stringify(settings).includes(TEST_KEY));
    const answer = JSON.parse(readFileSync(path.join(out, 'turns/t1/answer.json'), 'utf8'));
    assert.equal(answer.quantities.length, 3); assert.equal(answer.runIds.length, 1);
    const transcript = JSON.parse(readFileSync(path.join(out, 'transcript.json'), 'utf8'));
    const report = JSON.parse(transcript.find((message: any) => message.tool_call_id === 'call_write_model').content);
    assert.equal('evidence' in report, !disabled.size);
  }
});

test('collection rejects a mix of variants even when all other execution fields match', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-ablation-collect-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, disabled] of [['a', []], ['b', ['evidence']]] as const) {
    const session = path.join(dir, 'cases', name, 'session'); mkdirSync(session, { recursive: true });
    writeFileSync(path.join(session, 'settings.json'), JSON.stringify({ disabled }));
  }
  const result = await command(['bench/collect.ts', dir, '--edition', dir]);
  assert.notEqual(result.code, 0); assert.match(result.output, /b ran with a different disabled/);
});
