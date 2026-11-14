// Opt-in native acceptance: fake LLM, official imports/initialization, no structural job or license changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const enabled = process.platform === 'win32' && process.env.SCLAW_CODEGEN_VENDOR_SMOKE === '1';
test('fake LLM runs commercial codegen with official imports on Windows', { skip: !enabled, timeout: 120_000 }, async t => {
  const dir = process.env.SCLAW_CODEGEN_VENDOR_SMOKE_OUT ?? mkdtempSync(path.join(tmpdir(), 'sclaw-vendor-smoke-'));
  mkdirSync(dir, { recursive: true });
  const scripts: Record<string, string> = {
    YJK: "import YJKAPI\nmodel = YJKAPI.DataFunc()\nprint('YJK official API import and initialization OK')",
    PKPM: "import sys\nfrom pathlib import Path\nsys.path.append(str(Path(sys.executable).parent / 'Scripts'))\nimport PKPMEnvInit\nimport APIPyInterface\nmodel = APIPyInterface.Model()\nprint('PKPM official API import and initialization OK')",
  };
  let active = '', calls = 0;
  const fake = createServer(async (request, response) => {
    let raw = ''; for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw); calls++;
    assert.deepEqual(body.tools.map((row: any) => row.function.name), ['read_input', 'read_reference', 'run_python']);
    assert.match(body.messages[1].content, /Official vendor documentation is in/);
    assert.doesNotMatch(JSON.stringify(body), /builtin-pkpm|builtin-yjk|engine\/python/);
    const code = "import os\nfrom pathlib import Path\nimport sclaw\nassert sclaw.read_json('task.json')['engine'] == '" + active + "'\nassert Path(os.environ['SCLAW_VENDOR_DOCS']).is_dir()\n" + scripts[active]
      + `\ntry:\n    Path(${JSON.stringify(path.join(dir, 'forbidden/fixture.txt'))}).read_text()\nexcept PermissionError as error:\n    print(error)\nelse:\n    raise AssertionError('forbidden read succeeded')`;
    const next = calls === 1;
    const delta = next ? { tool_calls: [{ index: 0, id: 'vendor_import', type: 'function', function: { name: 'run_python', arguments: JSON.stringify({ code }) } }] }
      : { content: JSON.stringify({ runIds: [], quantities: [{ id: 'smoke', value: 0, unit: 'm' }], clarifications: [] }) };
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: next ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>(resolve => fake.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => fake.close(() => resolve())));
  const config = path.join(dir, 'fake-config.json');
  writeFileSync(config, JSON.stringify({ baseUrl: `http://127.0.0.1:${(fake.address() as { port: number }).port}`, model: 'fake-vendor', apiKey: 'fake' }));
  mkdirSync(path.join(dir, 'forbidden')); writeFileSync(path.join(dir, 'forbidden/fixture.txt'), 'private test fixture');
  for (const engine of ['PKPM', 'YJK']) {
    active = engine; calls = 0;
    const caseDir = path.join(dir, engine), publicDir = path.join(caseDir, 'public/t1'), session = path.join(dir, `${engine}-session`);
    mkdirSync(publicDir, { recursive: true }); writeFileSync(path.join(publicDir, 'task.json'), JSON.stringify({ engine }));
    const result = await new Promise<{ code: number | null; output: string }>((resolve, reject) => {
      const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', caseDir, '--variant', 'codegen', '--out', session], {
        env: { ...process.env, SCLAW_LLM_CONFIG: config }, cwd: path.resolve(import.meta.dirname, '..'),
      });
      let output = ''; child.stdout.on('data', chunk => { output += chunk; }); child.stderr.on('data', chunk => { output += chunk; });
      child.on('error', reject); child.on('close', code => resolve({ code, output }));
    });
    assert.equal(result.code, 0, result.output); assert.equal(calls, 2);
    const turn = JSON.parse(readFileSync(path.join(session, 'turns/t1/result.json'), 'utf8'));
    assert.notEqual(turn.status, 'blocked_configuration'); assert.equal(turn.toolCalls, 1);
    const output = readFileSync(path.join(session, 'scripts/001.out.txt'), 'utf8').trim();
    assert.match(output, /official API import and initialization OK/);
    assert.match(output, /outside the allowed folders/);
    const denied = readFileSync(path.join(session, 'scripts/001.denied.jsonl'), 'utf8').trim();
    assert.equal(JSON.parse(denied).event, 'open');
    console.log(result.output.trim()); console.log(output);
    console.log(denied);
  }
});
