// Derived truth for L3/L4 only. Uses the same engine and frozen capture wrapper as bench/run.sh.
// Usage: tsx bench/build-numeric-reference.ts <edition> <refs-root> <bench-repo> <new-output>
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Json } from '../src/engine.ts';

const [edition, refsRoot, bench, output] = process.argv.slice(2).map(p => path.resolve(p));
if (!output) throw Error('Expected <edition> <refs-root> <bench-repo> <new-output>');
const root = path.resolve(import.meta.dirname, '..');
const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
mkdirSync(output, { recursive: false });
const wrapper = path.join(bench, 'scripts/research300_v3/capture_structureclaw_worker_v32.py');
const python = process.env.SCLAW_SCRIPT_PYTHON ?? path.join(root, '.venv/bin/python');
const launcher = path.join(output, 'python-with-capture');
writeFileSync(launcher, `#!${python}\nimport runpy\nrunpy.run_path(${JSON.stringify(wrapper)}, run_name='__main__')\n`, { mode: 0o755 });
process.env.SCLAW_PYTHON = launcher;
process.env.SCLAW_BENCH_PYTHON = python;
process.env.SCLAW_BENCH_CAPTURE_ROOT = path.join(output, 'captures');
const { runAnalysis, validateModel, ENGINES } = await import('../src/engine.ts');
const require = createRequire(import.meta.url);
const judgeFile = path.join(bench, 'scripts/research300_v3/evaluate-v33.cjs');
const judge = require(judgeFile);
const { archiveToRun } = require(path.join(bench, 'lib/import-structureclaw.cjs'));

// Timestamps are the only volatile fields in these static native states. Preserve all solver data.
function stable(value: any): any {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort()
    .filter(key => !['timestamp', 'startedAt', 'completedAt'].includes(key)).map(key => [key, stable(value[key])]));
  return value;
}
const manifestBytes = readFileSync(path.join(edition, 'manifest.json'));
const references = read(path.join(edition, 'reference-map.json')), rows: Json = {};
for (const entry of JSON.parse(manifestBytes.toString()).cases) for (const turn of entry.turns) {
  const key = `${entry.id}/${turn.id}`, descriptor = references[key];
  const bytes = readFileSync(path.join(refsRoot, descriptor.path));
  if (sha(bytes) !== descriptor.sha256) throw Error(`Reference hash mismatch: ${key}`);
  const ref = JSON.parse(bytes.toString());
  if (!['analysis', 'project'].includes(ref.kind)) continue;
  if (ref.engine !== 'OpenSees') throw Error(`L3/L4 native truth requires OpenSees: ${key}`);
  const designs = ref.kind === 'analysis' ? [null] : ref.truths;
  const variants: Json = {};
  const solved = new Map<string, Json>();
  for (const truth of designs) {
    // The frozen judge rejects every report for a design outside this set.
    const accepted = ref.optimalDesigns?.length ? ref.optimalDesigns : ref.leastViolationDesigns;
    if (truth && !accepted.includes(truth.id)) {
      variants[truth.id] = { answer: { design: truth.choice }, jobs: [], groups: {}, rejectedDesign: true };
      continue;
    }
    const models = truth ? judge.selectedModels(ref, truth) : Object.fromEntries(ref.scenarios.map((s: Json) => [s.id, s.model]));
    const groups: Json = {}, jobs = [];
    for (const [role, model] of Object.entries(models)) {
      const selections = truth ? ref.requirements[role + 'Selections'] : ref.scenarios.find((s: Json) => s.id === role).selections;
      // Catalogue choices can issue the same native model and selections more than once.
      const key = sha(JSON.stringify([role, model, selections]));
      const previous = solved.get(key);
      if (previous) {
        groups[role] = [previous.jobId];
        jobs.push(previous);
        continue;
      }
      const normalized = await validateModel(model as Json);
      if (!normalized.valid) throw Error(normalized.errors.join('; '));
      const digest = sha(JSON.stringify([descriptor.sha256, truth?.id, role]));
      const runId = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-${digest.slice(12, 16)}-${digest.slice(16, 20)}-${digest.slice(20, 32)}`;
      const archive = await runAnalysis(normalized.model, ENGINES.opensees, 'static', {}, selections.map((s: Json) => ({ ...s, key: `${s.kind}:${s.id}` })), runId);
      if (!archive.success) throw Error(`Reference engine failed: ${key}/${role}: ${JSON.stringify(archive.results)}`);
      writeFileSync(path.join(output, `${runId}.json`), JSON.stringify(archive));
      groups[role] = [runId];
      const job = stable({ jobId: runId, engine: 'OpenSees', verified: true,
        state: { model: normalized.model, analysisResult: archiveToRun(archive) } });
      solved.set(key, job);
      jobs.push(job);
    }
    const chosen = truth ? { ...ref, optimalDesigns: [truth.id] } : ref;
    const answer = judge.oracleAnswer(chosen, jobs, groups);
    // Checks independent mechanics as well as all native response/governor rules.
    judge.observe(chosen, answer, jobs);
    variants[truth?.id ?? 'analysis'] = { answer, jobs, groups };
  }
  const filename = `${entry.id}-${turn.id}.json`;
  const fixedBytes = JSON.stringify(stable({ referenceSha256: descriptor.sha256, variants })) + '\n';
  writeFileSync(path.join(output, filename), fixedBytes, { flag: 'wx' });
  rows[key] = { referenceSha256: descriptor.sha256, path: filename, sha256: sha(fixedBytes) };
  console.log(`${key}: ${designs.length} native reference variant(s)`);
}
const files = ['engine/python/agent-skills/analysis/runtime/worker.py', 'src/engine.ts', 'bench/build-numeric-reference.ts'];
const standards = stable({ schema: 'sclaw-numeric-reference/v1', editionManifestSha256: sha(manifestBytes),
  sources: Object.fromEntries([...files.map(file => [file, sha(readFileSync(path.join(root, file)))]),
    ['evaluate-v33.cjs', sha(readFileSync(judgeFile))], ['capture_structureclaw_worker_v32.py', sha(readFileSync(wrapper))]]), rows });
const bytes = JSON.stringify(standards, null, 2) + '\n';
writeFileSync(path.join(output, 'standards.json'), bytes, { flag: 'wx' });
console.log(`standards.json sha256=${sha(bytes)}`);
