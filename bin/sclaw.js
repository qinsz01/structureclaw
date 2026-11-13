#!/usr/bin/env node
import { chmodSync, closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { parseArgs } from 'node:util';

const ROOT = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const WINDOWS = process.platform === 'win32';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

export function runtime(env = process.env, home = homedir()) {
  const dir = path.resolve(env.SCLAW_DATA_DIR || path.join(home, '.structureclaw'));
  const web = path.resolve(env.SCLAW_WEB_DATA || path.join(dir, 'web-data'));
  const python = path.join(dir, '.venv', WINDOWS ? 'Scripts/python.exe' : 'bin/python');
  const childEnv = { ...env, SCLAW_DATA_DIR: dir, SCLAW_WEB_DATA: web,
    SCLAW_LLM_CONFIG: path.join(web, 'llm.json'), SCLAW_WEB_PORT: env.SCLAW_WEB_PORT || '31415',
    SCLAW_PYTHON: env.SCLAW_PYTHON || python, SCLAW_SCRIPT_PYTHON: env.SCLAW_SCRIPT_PYTHON || python,
    PYTHONDONTWRITEBYTECODE: '1', UV_CACHE_DIR: path.join(dir, 'cache/uv'),
    UV_PYTHON_INSTALL_DIR: path.join(dir, 'python'), UV_INSTALL_DIR: path.join(dir, 'uv'), UV_NO_MODIFY_PATH: '1' };
  childEnv.PATH = `${childEnv.UV_INSTALL_DIR}${path.delimiter}${env.PATH || ''}`;
  if (env.SCLAW_PROFILE === 'cn') {
    childEnv.NPM_CONFIG_REGISTRY ||= 'https://registry.npmmirror.com';
    childEnv.PIP_INDEX_URL ||= 'https://pypi.tuna.tsinghua.edu.cn/simple';
    childEnv.UV_DEFAULT_INDEX ||= childEnv.PIP_INDEX_URL;
    childEnv.UV_INSTALLER_GITHUB_BASE_URL ||= 'https://ghfast.top/https://github.com';
    childEnv.UV_PYTHON_INSTALL_MIRROR ||= 'https://ghfast.top/https://github.com/astral-sh/python-build-standalone/releases/download';
  }
  return { dir, web, python, env: childEnv, pid: path.join(dir, 'server.pid'), log: path.join(dir, 'server.log') };
}

function run(file, args, r, options = {}) {
  const result = spawnSync(file, args, { cwd: r.dir, env: r.env, stdio: 'inherit', windowsHide: true, ...options });
  if (result.error || result.status !== 0) throw new Error(`${path.basename(file)} failed; check the preceding output.`);
}
function npm(args, r) {
  if (!WINDOWS) return run('npm', args, r);
  const located = spawnSync('where.exe', ['npm.cmd'], { env: r.env, encoding: 'utf8', windowsHide: true }).stdout?.trim().split(/\r?\n/)[0];
  if (!located) throw new Error('npm.cmd is missing from PATH.');
  return run(process.execPath, [path.join(path.dirname(located), 'node_modules/npm/bin/npm-cli.js'), ...args], r);
}
function configured(r) {
  try {
    const config = JSON.parse(readFileSync(r.env.SCLAW_LLM_CONFIG, 'utf8'));
    const url = new URL(config.baseUrl);
    return typeof config.model === 'string' && config.model.trim() && typeof config.apiKey === 'string' && config.apiKey.trim()
      && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
}
async function configure(r) {
  if (!existsSync(r.env.SCLAW_LLM_CONFIG)) {
    let config;
    if (process.env.SCLAW_LLM_CONFIG) {
      try { config = JSON.parse(readFileSync(process.env.SCLAW_LLM_CONFIG, 'utf8')); }
      catch { throw new Error('Cannot read SCLAW_LLM_CONFIG.'); }
    } else if (process.env.SCLAW_LLM_BASE_URL && process.env.SCLAW_LLM_MODEL && process.env.SCLAW_LLM_API_KEY) {
      config = { baseUrl: process.env.SCLAW_LLM_BASE_URL, model: process.env.SCLAW_LLM_MODEL, apiKey: process.env.SCLAW_LLM_API_KEY };
    } else {
      if (!process.stdin.isTTY) throw new Error('Model settings missing. Run sclaw doctor in a terminal, or provide SCLAW_LLM_CONFIG.');
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      let baseUrl, model;
      try { baseUrl = await rl.question('API base URL: '); model = await rl.question('Model: '); } finally { rl.close(); }
      const hidden = createInterface({ input: process.stdin, output: new Writable({ write(_chunk, _encoding, done) { done(); } }), terminal: true });
      process.stdout.write('API key: ');
      let apiKey;
      try { apiKey = await hidden.question(''); } finally { hidden.close(); process.stdout.write('\n'); }
      config = { baseUrl: baseUrl.trim(), model: model.trim(), apiKey: apiKey.trim() };
    }
    writeFileSync(r.env.SCLAW_LLM_CONFIG, JSON.stringify(config, null, 2), { mode: 0o600 });
  }
  chmodSync(r.env.SCLAW_LLM_CONFIG, 0o600);
  if (!configured(r)) throw new Error('Invalid model settings; edit web-data/llm.json (HTTP(S) URL, model and API key required).');
  console.log('模型配置：已设置；密钥：已设置');
}
async function doctor(r) {
  console.log(`Node ${process.version} (${pkg.engines.node})`);
  if (spawnSync('uv', ['--version'], { env: r.env, windowsHide: true }).status !== 0) {
    const response = await fetch(`https://astral.sh/uv/install.${WINDOWS ? 'ps1' : 'sh'}`);
    if (!response.ok) throw new Error('Cannot download the uv installer.');
    const installer = path.join(r.dir, WINDOWS ? 'install-uv.ps1' : 'install-uv.sh');
    writeFileSync(installer, await response.text());
    try { run(WINDOWS ? 'powershell.exe' : 'sh', WINDOWS ? ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', installer] : [installer], r); }
    finally { rmSync(installer, { force: true }); }
  }
  run('uv', ['--version'], r);
  if (!existsSync(r.python)) run('uv', ['venv', '--python', '3.12', path.join(r.dir, '.venv')], r);
  run('uv', ['pip', 'install', '--python', r.python, '-r', path.join(ROOT, 'engine/python/agent-skills/analysis/runtime/requirements.txt')], r);
  run(r.python, ['-c', 'import sys, openseespy.opensees as ops; print("Python " + sys.version.split()[0] + "; OpenSees " + ops.version())'], r);
  await configure(r);
  if (spawnSync('pdftotext', ['-v'], { env: r.env, windowsHide: true }).status !== 0) console.log('提示：未找到 pdftotext；PDF 文本提取需要安装 Poppler。');
  if (spawnSync('git', ['--version'], { env: r.env, windowsHide: true }).status !== 0) console.log('提示：sclaw run 需要 Git。');
  console.log(`Doctor OK: ${r.dir}`);
}
function record(r) {
  try { const value = JSON.parse(readFileSync(r.pid, 'utf8')); process.kill(value.pid, 0); return value; }
  catch { return undefined; }
}
async function serving(r, state) {
  if (!state) return false;
  try {
    const response = await fetch(`http://127.0.0.1:${state.port}/api/settings`, { signal: AbortSignal.timeout(1000) });
    return response.ok && (await response.json()).dataDir === r.web;
  } catch { return false; }
}
function frontend(r) {
  const built = path.join(ROOT, 'frontend/out');
  if (existsSync(path.join(built, 'index.html'))) return built;
  const dest = path.join(r.dir, 'frontend');
  if (!existsSync(path.join(ROOT, 'frontend/package.json'))) throw new Error('Frontend assets missing; reinstall StructureClaw.');
  cpSync(path.join(ROOT, 'frontend'), dest, { recursive: true, filter: source => !['node_modules', '.next', 'out', '.git'].includes(path.basename(source)) });
  npm(['--prefix', dest, 'ci'], r);
  npm(['--prefix', dest, 'run', 'build'], r);
  return path.join(dest, 'out');
}
async function start(r, port) {
  const lock = path.join(r.dir, 'start.lock');
  try { mkdirSync(lock); } catch { throw new Error('Another start is in progress; if interrupted, remove start.lock in the runtime directory.'); }
  try {
    const state = record(r);
    if (await serving(r, state)) { console.log(`Already running: http://127.0.0.1:${state.port}`); return; }
    if (state) throw new Error('Recorded process is alive but the service is unavailable; inspect sclaw logs.');
    if (!configured(r) || spawnSync(r.env.SCLAW_PYTHON, ['--version'], { env: r.env, windowsHide: true }).status !== 0) throw new Error('Run sclaw doctor first.');
    rmSync(r.pid, { force: true });
    const staticDir = frontend(r);
    const log = openSync(r.log, 'a', 0o600);
    let child;
    try {
      child = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'bin/web.js')], { cwd: ROOT,
        env: { ...r.env, SCLAW_WEB_PORT: String(port), SCLAW_WEB_STATIC: staticDir }, detached: true, stdio: ['ignore', log, log], windowsHide: true });
    } finally { closeSync(log); }
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', () => reject(new Error('Cannot start the web service.'))); });
    const next = { pid: child.pid, port };
    child.unref();
    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null || child.signalCode) break;
      if (record(r)?.ready && await serving(r, next)) { console.log(`Started: http://127.0.0.1:${port}`); return; }
      await pause(100);
    }
    try { child.kill(); } catch {}
    rmSync(r.pid, { force: true });
    throw new Error('Web service failed to start; inspect sclaw logs.');
  } finally { rmSync(lock, { recursive: true, force: true }); }
}
async function stop(r) {
  const state = record(r);
  if (state) {
    if (!await serving(r, state)) throw new Error('Cannot verify the recorded service; refusing to stop an unrelated process.');
    if (WINDOWS) run('taskkill.exe', ['/PID', String(state.pid), '/T', '/F'], r);
    else process.kill(-state.pid, 'SIGTERM');
    for (let attempt = 0; attempt < 50 && await serving(r, state); attempt++) await pause(100);
    if (await serving(r, state)) throw new Error('Service did not stop.');
  }
  rmSync(r.pid, { force: true }); console.log('Stopped.');
}
function logs(r, follow) {
  let offset = 0;
  const print = () => {
    if (!existsSync(r.log)) return;
    if (statSync(r.log).size < offset) offset = 0;
    const bytes = readFileSync(r.log); let value = bytes.subarray(offset).toString(); offset = bytes.length;
    try { const { apiKey } = JSON.parse(readFileSync(r.env.SCLAW_LLM_CONFIG, 'utf8')); if (apiKey) value = value.replaceAll(apiKey, '[redacted]'); } catch {}
    process.stdout.write(value);
  };
  print(); if (follow) setInterval(print, 250);
}
function task(r, args) {
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options: { out: { type: 'string' }, 'max-calls': { type: 'string' } } });
  if (positionals.length !== 1) throw new Error('Usage: sclaw run <case-dir> [--out <dir>] [--max-calls <n>]');
  const input = path.resolve(positionals[0]);
  const output = path.resolve(values.out || path.join(r.dir, 'runs', `${path.basename(input)}-${new Date().toISOString().replace(/[:.]/g, '-')}`));
  if (!configured(r)) throw new Error('Run sclaw doctor first.');
  if (!existsSync(path.join(ROOT, '.git'))) {
    // The unchanged benchmark CLI needs Git. Track the installed source in runtime storage.
    r.env.GIT_DIR = path.join(r.dir, 'package.git'); r.env.GIT_WORK_TREE = ROOT;
    if (!existsSync(path.join(r.env.GIT_DIR, 'HEAD'))) run('git', ['init', '--bare', r.env.GIT_DIR], r, { stdio: 'pipe', cwd: ROOT, env: { ...r.env, GIT_WORK_TREE: undefined } });
    run('git', ['add', 'src', 'engine', 'skills', 'package.json'], r, { stdio: 'pipe', cwd: ROOT });
    const head = spawnSync('git', ['rev-parse', '--verify', 'HEAD'], { env: r.env, cwd: ROOT });
    const dirty = spawnSync('git', ['diff', '--cached', '--quiet'], { env: r.env, cwd: ROOT });
    if (head.status !== 0 || dirty.status !== 0) run('git', ['-c', 'user.name=StructureClaw', '-c', 'user.email=local@structureclaw.invalid',
      '-c', 'core.hooksPath=', 'commit', '--no-gpg-sign', '-m', `Installed StructureClaw ${pkg.version}`], r, { stdio: 'pipe', cwd: ROOT });
  }
  const child = spawnSync(process.execPath, ['--import', 'tsx', path.join(ROOT, 'src/cli.ts'), input, '--out', output,
    ...(values['max-calls'] ? ['--max-calls', values['max-calls']] : [])], { cwd: ROOT, env: r.env, stdio: 'inherit', windowsHide: true });
  process.exitCode = child.status ?? 1;
}
export async function main(args = process.argv.slice(2)) {
  const minimum = Number(pkg.engines.node.match(/^>=(\d+)/)?.[1]);
  if (!minimum || Number(process.versions.node.split('.')[0]) < minimum) throw new Error(`Node ${pkg.engines.node} required (current ${process.version}).`);
  const [command = 'help', ...rest] = args;
  if (command === 'help' || command === '--help') {
    console.log('sclaw doctor | start [--port <n>] | stop | status | logs [--follow]\nsclaw run <case-dir> [--out <dir>] [--max-calls <n>]\nsclaw help | version\nRuntime: SCLAW_DATA_DIR or ~/.structureclaw; sclaw_cn uses China mirrors.'); return;
  }
  if (command === 'version' || command === '--version') { console.log(pkg.version); return; }
  if (!['doctor', 'start', 'stop', 'status', 'logs', 'run'].includes(command)) throw new Error('Unknown command; run sclaw help.');
  const r = runtime();
  if (command === 'run') { mkdirSync(path.join(r.dir, 'runs'), { recursive: true }); task(r, rest); return; }
  const { values, positionals } = parseArgs({ args: rest, options: command === 'start' ? { port: { type: 'string' } } : command === 'logs' ? { follow: { type: 'boolean' } } : {} });
  if (positionals.length) throw new Error('Unexpected arguments.');
  const port = Number(values.port ?? r.env.SCLAW_WEB_PORT);
  if (command === 'start' && (!Number.isInteger(port) || port < 1 || port > 65535)) throw new Error('Port must be between 1 and 65535.');
  if (command === 'doctor' || command === 'start') for (const dir of [r.dir, r.web]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (command === 'doctor') await doctor(r);
  if (command === 'start') await start(r, port);
  if (command === 'stop') await stop(r);
  if (command === 'logs') logs(r, values.follow);
  if (command === 'status') {
    const state = record(r);
    console.log(await serving(r, state) ? `Running: http://127.0.0.1:${state.port}` : 'Stopped.');
    console.log(`Runtime: ${r.dir}\n模型配置：${configured(r) ? '已设置；密钥：已设置' : '未设置'}`);
  }
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
