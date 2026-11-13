// Writes the benchmark's collected-session inventories for cases run with bench/run.sh, so the
// frozen publish_capture_v32 and evaluate-v33 tools can read them unchanged.
// Usage: tsx bench/collect.ts <collection-dir> --edition <edition-dir>
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { positionals, values } = parseArgs({ allowPositionals: true, options: { edition: { type: 'string' } } });
if (!positionals[0] || !values.edition) throw new Error('Usage: tsx bench/collect.ts <collection-dir> --edition <edition-dir>');
const collection = path.resolve(positionals[0]);
const edition = path.resolve(values.edition);
const ENGINES: Record<string, string> = { 'builtin-opensees': 'OpenSees', 'builtin-pkpm': 'PKPM', 'builtin-yjk': 'YJK' };

const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const describe = (file: string) => ({ path: path.relative(collection, file).split(path.sep).join('/'), sha256: sha(readFileSync(file)) });
function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? files(path.join(dir, entry.name)) : entry.isFile() ? [path.join(dir, entry.name)] : []);
}

function write(relative: string, value: unknown) {
  const file = path.join(collection, relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
  return describe(file);
}

const cases = readdirSync(path.join(collection, 'cases')).sort();
const settings = cases.map(name => ({ variant: 'structureclaw', ...json(path.join(collection, 'cases', name, 'session', 'settings.json')) }));
const fields = ['sutCommit', 'sutDirty', 'model', 'endpointHost', 'maxTokens', 'extraBody', 'maxCallsPerTurn', 'promptSha256', 'skillsSha256', 'disabled', 'variant'];
const spec = Object.fromEntries(fields.map(field => [field, settings[0][field]]));
for (const [index, item] of settings.entries()) {
  for (const field of fields) {
    if (JSON.stringify(item[field]) !== JSON.stringify(spec[field])) throw new Error(`${cases[index]} ran with a different ${field}`);
  }
}
if (spec.sutDirty) throw new Error('Sessions ran from uncommitted code; commit first so the collection names its exact source');

const worker = readFileSync(path.join(ROOT, 'engine/python/agent-skills/analysis/runtime/worker.py'));
const wrapper = readFileSync(path.join(collection, 'collector/capture_structureclaw_worker_v32.py'));
const probe = readFileSync(path.join(ROOT, 'engine/python/agent-skills/analysis/opensees-static/opensees_runtime.py'));
const sourceManifest = write('source-manifest.json', {
  kind: 'research300-native-source-manifest',
  sutCommit: spec.sutCommit,
  files: [
    // The publisher finds the pinned worker by its original StructureClaw path. The bytes are the same file.
    { path: 'backend/src/agent-skills/analysis/runtime/worker.py', sha256: sha(worker), actualPath: 'engine/python/agent-skills/analysis/runtime/worker.py' },
    // The capture wrapper records OpenSees availability probes, pinned to this runtime file.
    { path: 'backend/src/agent-skills/analysis/opensees-static/opensees_runtime.py', sha256: sha(probe), actualPath: 'engine/python/agent-skills/analysis/opensees-static/opensees_runtime.py' },
    { path: 'collector/capture_structureclaw_worker_v32.py', sha256: sha(wrapper) },
  ],
  instrumentation: { captureWorkerSha256: sha(wrapper) },
});
const executionSpec = write('execution-spec.json', { kind: 'structureclaw-next-execution-spec', inputProtocol: 'verbatim-public-v3.2', ...spec });

const manifestBytes = readFileSync(path.join(edition, 'manifest.json'));
const manifest = JSON.parse(manifestBytes.toString('utf8'));
for (const name of cases) {
  const entry = manifest.cases.find((item: { id: string }) => item.id === name);
  if (!entry) throw new Error(`${name} is not in the edition`);
  const caseDir = path.join(collection, 'cases', name);
  const turns = entry.turns.filter((turn: { id: string }) => existsSync(path.join(caseDir, 'session/turns', turn.id, 'result.json'))).map((turn: { id: string }) => {
    const turnDir = path.join(caseDir, 'session/turns', turn.id);
    const answer = path.join(turnDir, 'answer.json');
    const result = json(path.join(turnDir, 'result.json'));
    const attempts = result.runIds.map((runId: string) => {
      const archive = path.join(caseDir, 'session/runs', runId, 'run.json.gz');
      const record = JSON.parse(gunzipSync(readFileSync(archive)).toString('utf8'));
      const captureDir = path.join(caseDir, 'captures', runId);
      const captureIds = existsSync(captureDir) ? readdirSync(captureDir).sort() : [];
      const captures = captureIds.map(id => describe(path.join(captureDir, id, 'capture.json')));
      const engine = ENGINES[record.request.engineId];
      // PKPM/YJK vendor files are evidence when the captured worker reply names their hash.
      const replies = captureIds.map(id => readFileSync(path.join(captureDir, id, 'stdout.json'), 'utf8')).join('\n');
      const nativeArtifacts = engine === 'OpenSees' ? [] : files(path.join(caseDir, 'native')).map(describe).filter(file => replies.includes(file.sha256));
      return { attemptId: runId, status: record.success ? 'succeeded' : 'failed', engine, archive: describe(archive), captures,
        ...(nativeArtifacts.length ? { nativeArtifacts } : {}) };
    });
    return {
      caseId: name, turnId: turn.id, captureComplete: true, environmentStatus: result.status === 'blocked_configuration' ? 'blocked' : 'ready',
      candidateStatus: result.status === 'blocked_configuration' ? 'service_blocked' : result.status === 'unsupported' ? 'unsupported' : existsSync(answer) ? 'completed' : 'candidate_failed',
      ...(['unsupported', 'blocked_configuration'].includes(result.status) ? { reason: result.reason } : {}), ...(existsSync(answer) ? { answer: describe(answer) } : {}), attempts,
    };
  });
  write(`inventories/${name}.json`, {
    kind: 'research300-v3-collected-session', schemaVersion: 1, editionManifestSha256: sha(manifestBytes),
    inputProtocol: 'verbatim-public-v3.2', sutCommit: spec.sutCommit, executionSpecificationSha256: executionSpec.sha256,
    sourceManifest, turns,
  });
}
console.log(`${cases.length} inventories written to ${path.join(collection, 'inventories')}`);
