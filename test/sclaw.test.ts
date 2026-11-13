import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
// @ts-expect-error The standalone Node entrypoint deliberately has no build step.
import { runtime } from '../bin/sclaw.js';

const ROOT = path.resolve(import.meta.dirname, '..');
test('sclaw resolves runtime paths and forwards interpreter, web and mirror environment', () => {
  const base = runtime({}, path.join(tmpdir(), 'user home'));
  assert.equal(base.dir, path.join(tmpdir(), 'user home/.structureclaw'));
  assert.ok(base.env.SCLAW_PYTHON.startsWith(base.dir));
  assert.equal(base.env.SCLAW_SCRIPT_PYTHON, base.env.SCLAW_PYTHON);
  assert.equal(base.env.SCLAW_WEB_PORT, '31415');
  assert.equal(base.env.SCLAW_LLM_CONFIG, path.join(base.web, 'llm.json'));
  const custom = runtime({ SCLAW_DATA_DIR: './custom data', SCLAW_WEB_DATA: './custom web', SCLAW_PYTHON: 'analysis-python',
    SCLAW_SCRIPT_PYTHON: 'script-python', SCLAW_WEB_PORT: '32100', SCLAW_PROFILE: 'cn', PATH: 'original-path', CUSTOM: 'forwarded' });
  assert.equal(custom.dir, path.resolve('custom data')); assert.equal(custom.web, path.resolve('custom web'));
  assert.equal(custom.env.SCLAW_PYTHON, 'analysis-python'); assert.equal(custom.env.SCLAW_SCRIPT_PYTHON, 'script-python');
  assert.equal(custom.env.SCLAW_WEB_PORT, '32100'); assert.equal(custom.env.CUSTOM, 'forwarded');
  assert.equal(custom.env.PYTHONDONTWRITEBYTECODE, '1');
  assert.equal(custom.env.NPM_CONFIG_REGISTRY, 'https://registry.npmmirror.com');
  assert.equal(custom.env.UV_DEFAULT_INDEX, 'https://pypi.tuna.tsinghua.edu.cn/simple');
  assert.equal(custom.env.UV_INSTALLER_GITHUB_BASE_URL, 'https://ghfast.top/https://github.com');
  assert.ok(custom.env.PATH.endsWith('original-path'));
  assert.equal(runtime({ SCLAW_PROFILE: 'cn', UV_DEFAULT_INDEX: 'custom' }).env.UV_DEFAULT_INDEX, 'custom');
});

test('sclaw doctor imports private settings without leaking secrets; saved web settings take priority', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const web = path.join(dir, 'web-data'); const fakeBin = path.join(dir, 'fake-bin');
  mkdirSync(web); mkdirSync(fakeBin);
  const source = path.join(dir, 'source.json');
  const fakeSecret = 'fake-private-cli-test';
  writeFileSync(source, JSON.stringify({ baseUrl: 'http://127.0.0.1:9', model: 'fake', apiKey: fakeSecret }));
  // Fake only dependency setup; all settings, permissions and process handling are real.
  const python = path.join(dir, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  mkdirSync(path.dirname(python), { recursive: true }); writeFileSync(python, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const isWindows = process.platform === 'win32';
  if (isWindows) { t.skip('POSIX dependency stubs; runtime path test is portable'); return; }
  writeFileSync(path.join(fakeBin, 'uv'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  writeFileSync(path.join(fakeBin, 'python'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const env = { ...process.env, SCLAW_DATA_DIR: dir, SCLAW_LLM_CONFIG: source,
    SCLAW_PYTHON: path.join(fakeBin, 'python'), PATH: `${fakeBin}${path.delimiter}${process.env.PATH}` };
  const cli = (...args: string[]) => spawnSync(process.execPath, [path.join(ROOT, 'bin/sclaw.js'), ...args], { env, encoding: 'utf8' });
  const doctor = cli('doctor');
  assert.equal(doctor.status, 0, doctor.stderr);
  assert.match(doctor.stdout, /密钥：已设置/); assert.ok(!(doctor.stdout + doctor.stderr).includes(fakeSecret));
  const config = path.join(web, 'llm.json');
  assert.equal(statSync(config).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(config, 'utf8')).apiKey, fakeSecret);
  const updated = { baseUrl: 'http://127.0.0.1:8', model: 'updated', apiKey: 'fake-updated-cli-test' };
  writeFileSync(config, JSON.stringify(updated));
  assert.equal(cli('doctor').status, 0);
  assert.deepEqual(JSON.parse(readFileSync(config, 'utf8')), updated);
  const status = cli('status');
  assert.equal(status.status, 0); assert.match(status.stdout, /密钥：已设置/);
  assert.ok(!(status.stdout + status.stderr).includes(updated.apiKey));
  writeFileSync(path.join(dir, 'server.log'), `Provider echoed ${updated.apiKey}\n`);
  assert.equal(cli('logs').stdout, 'Provider echoed [redacted]\n');
  const untouched = path.join(dir, 'untouched');
  const invalid = spawnSync(process.execPath, [path.join(ROOT, 'bin/sclaw.js'), 'start', '--port', '0'],
    { env: { ...env, SCLAW_DATA_DIR: untouched }, encoding: 'utf8' });
  assert.equal(invalid.status, 1); assert.equal(existsSync(untouched), false);
  assert.ok(!invalid.stderr.includes(fakeSecret));
});


test('packaged run forwards runtime settings and creates Git metadata outside the package', t => {
  if (process.platform === 'win32' || spawnSync('git', ['--version']).status !== 0) { t.skip('Needs POSIX symlinks and Git'); return; }
  const dir = mkdtempSync(path.join(tmpdir(), 'sclaw-package-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const installed = path.join(dir, 'package'); const data = path.join(dir, 'data');
  for (const name of ['bin', 'src', 'engine', 'skills']) mkdirSync(path.join(installed, name), { recursive: true });
  mkdirSync(path.join(data, 'web-data'), { recursive: true });
  cpSync(path.join(ROOT, 'bin/sclaw.js'), path.join(installed, 'bin/sclaw.js'));
  cpSync(path.join(ROOT, 'package.json'), path.join(installed, 'package.json'));
  symlinkSync(path.join(ROOT, 'node_modules'), path.join(installed, 'node_modules'), 'dir');
  for (const name of ['engine', 'skills']) writeFileSync(path.join(installed, name, 'fixture'), 'fixture');
  writeFileSync(path.join(data, 'web-data/llm.json'), JSON.stringify({ baseUrl: 'http://127.0.0.1:9', model: 'fake', apiKey: 'fake-packaged-run' }), { mode: 0o600 });
  writeFileSync(path.join(installed, 'src/cli.ts'), `import { writeFileSync } from 'node:fs';
    writeFileSync(process.env.SCLAW_DATA_DIR + '/observed.json', JSON.stringify({ args: process.argv.slice(2),
      python: process.env.SCLAW_PYTHON, scriptPython: process.env.SCLAW_SCRIPT_PYTHON,
      config: process.env.SCLAW_LLM_CONFIG, web: process.env.SCLAW_WEB_DATA }));`);
  const result = spawnSync(process.execPath, [path.join(installed, 'bin/sclaw.js'), 'run', './case'],
    { cwd: dir, env: { ...process.env, SCLAW_DATA_DIR: data, SCLAW_WEB_DATA: '', SCLAW_PYTHON: 'analysis-python', SCLAW_SCRIPT_PYTHON: 'script-python' }, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const observed = JSON.parse(readFileSync(path.join(data, 'observed.json'), 'utf8'));
  assert.equal(observed.args[0], path.join(dir, 'case')); assert.equal(observed.args[1], '--out');
  assert.ok(observed.args[2].startsWith(path.join(data, 'runs') + path.sep));
  assert.equal(observed.python, 'analysis-python'); assert.equal(observed.scriptPython, 'script-python');
  assert.equal(observed.config, path.join(data, 'web-data/llm.json')); assert.equal(observed.web, path.join(data, 'web-data'));
  assert.ok(existsSync(path.join(data, 'package.git/HEAD'))); assert.equal(existsSync(path.join(installed, '.git')), false);
});
