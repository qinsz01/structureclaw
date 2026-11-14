import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Session } from '../src/session.ts';
import { runTool } from '../src/tools.ts';

// Keep the forbidden fixture outside the system temporary directory, which is explicitly allowed.
test('both script variants enforce file and process paths and record denials privately', async t => {
  const runs = path.resolve(import.meta.dirname, '../runs');
  mkdirSync(runs, { recursive: true });
  const dir = mkdtempSync(path.join(runs, 'script-policy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const forbidden = path.join(dir, 'forbidden'); mkdirSync(forbidden);
  writeFileSync(path.join(forbidden, 'secret.txt'), 'private fixture');
  for (const variant of ['structureclaw', 'codegen'] as const) {
    const session = new Session(path.join(dir, variant), '', new Set(), variant);
    session.addInput('input.txt', path.join(forbidden, 'secret.txt'));
    const code = `import os, sys, subprocess, tempfile
from pathlib import Path
import sclaw
assert 'SCLAW_SCRIPT_POLICY' not in os.environ
assert sclaw.read_text('input.txt') == 'private fixture'
Path('written.txt').write_text('work OK')
assert Path('written.txt').read_text() == 'work OK'
Path('cmd.exe').write_text('shell fixture')
Path('powershell.exe').write_text('shell fixture')
with tempfile.TemporaryFile() as file:
    file.write(b'temp OK')
if os.name != 'nt':
    Path('child').write_text('#!/bin/sh\\necho child OK\\n')
    os.chmod('child', 0o755)
    result = subprocess.run([str(Path('child').resolve())], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == 'child OK'
for action in [
    lambda: Path(${JSON.stringify(path.join(forbidden, 'secret.txt'))}).read_text(),
    lambda: os.listdir(${JSON.stringify(forbidden)}),
    lambda: list(os.scandir(${JSON.stringify(forbidden)})),
    lambda: os.chdir(${JSON.stringify(forbidden)}),
    lambda: Path(${JSON.stringify(path.join(forbidden, 'new.txt'))}).write_text('no'),
    lambda: Path(sclaw.input_path('input.txt')).write_text('no'),
    lambda: Path(${JSON.stringify(path.join(session.dir, 'scripts/001.denied.jsonl'))}).read_text(),
    lambda: subprocess.run([${JSON.stringify(path.join(forbidden, 'external.exe'))}]),
    lambda: subprocess.run([sys.executable, '-c', 'pass'], shell=True),
    lambda: subprocess.run([str(Path('cmd.exe').resolve())]),
    lambda: subprocess.run([str(Path('powershell.exe').resolve())]),
    lambda: os.system('echo no'),
    lambda: subprocess.run([sys.executable, '-c', 'pass']),
    lambda: subprocess.run(f'"{sys.executable}" -c "print(\\"no\\")"'),
]:
    try:
        action()
    except PermissionError as error:
        assert 'allowed' in str(error)
    else:
        raise AssertionError('access was allowed')
import linecache
assert linecache.getline(__file__, 1).startswith('import os'), 'the script can read its own lines'
print('14 denials; inputs, work, temporary files and allowed executable OK')
`;
    const result = JSON.parse((await runTool('run_python', JSON.stringify({ code }), session)).text);
    assert.equal(result.exitCode, 0, result.stderr);
    assert.match(result.stdout, /14 denials/);
    assert.doesNotMatch(JSON.stringify(result), /denied\.jsonl|SCLAW_SCRIPT_POLICY/);
    const ledger = readFileSync(path.join(session.dir, 'ledger.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
    const record = ledger.at(-1).deniedLog;
    const bytes = readFileSync(path.join(session.dir, record.path));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.sha256);
    const denied = bytes.toString().trim().split('\n').map(line => JSON.parse(line));
    assert.equal(denied.length, 14);
    assert.deepEqual(denied.map(row => row.event), ['open', 'os.listdir', 'os.scandir', 'os.chdir', 'open', 'open', 'open',
      'subprocess.Popen', 'subprocess.Popen', 'subprocess.Popen', 'subprocess.Popen', 'os.system', 'subprocess.Popen', 'subprocess.Popen']);
  }
});
