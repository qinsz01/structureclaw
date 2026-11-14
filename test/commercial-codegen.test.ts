import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { codegenRuntime } from '../src/codegen.ts';
import { Session } from '../src/session.ts';
import { runTool } from '../src/tools.ts';

test('commercial codegen selects the designated vendor Python/docs and reports configuration failures', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-vendor-config-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env: NodeJS.ProcessEnv = { SCLAW_VENDOR_DOCS: dir };
  for (const engine of ['PKPM', 'YJK']) {
    const python = path.join(dir, `${engine}.exe`); writeFileSync(python, 'fixture');
    mkdirSync(path.join(dir, engine.toLowerCase()));
    env[`SCLAW_CODEGEN_${engine}_PYTHON`] = python;
    env[`SCLAW_CODEGEN_${engine}_PYTHONPATH`] = path.join(dir, 'official-sdk');
    const runtime = codegenRuntime(engine, env, 'win32');
    assert.equal(runtime.problem, undefined); assert.equal(runtime.python, python);
    assert.equal(runtime.docs, path.join(dir, engine.toLowerCase())); assert.equal(runtime.pythonPath, path.join(dir, 'official-sdk'));
    assert.equal(runtime.root, dir);
    assert.equal(codegenRuntime(engine, { ...env, [`SCLAW_CODEGEN_${engine}_ROOT`]: path.join(dir, 'install') }, 'win32').root, path.join(dir, 'install'));
    assert.match(codegenRuntime(engine, env, 'linux').problem!, /Windows/);
    assert.match(codegenRuntime(engine, { ...env, SCLAW_VENDOR_DOCS: '' }, 'win32').problem!, /official-docs/);
    assert.match(codegenRuntime(engine, { ...env, [`SCLAW_CODEGEN_${engine}_PYTHON`]: '' }, 'win32').problem!, /vendor Python/);
  }
});

test('StructureClaw and OpenSees codegen scripts do not receive vendor documentation', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-vendor-hidden-'));
  const previous = process.env.SCLAW_VENDOR_DOCS; process.env.SCLAW_VENDOR_DOCS = dir;
  t.after(() => { if (previous === undefined) delete process.env.SCLAW_VENDOR_DOCS; else process.env.SCLAW_VENDOR_DOCS = previous; rmSync(dir, { recursive: true, force: true }); });
  for (const variant of ['structureclaw', 'codegen'] as const) {
    const session = new Session(path.join(dir, variant), '', new Set(), variant);
    const result = JSON.parse((await runTool('run_python', JSON.stringify({ code: "import os\nassert 'SCLAW_VENDOR_DOCS' not in os.environ\nprint('vendor docs hidden')" }), session)).text);
    assert.equal(result.exitCode, 0, result.stderr); assert.match(result.stdout, /vendor docs hidden/);
    assert.doesNotMatch(JSON.stringify(session.messages), /SCLAW_VENDOR_DOCS/);
  }
});
