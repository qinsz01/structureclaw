'use strict';
// Publishes each collected case with the frozen v3.2 publisher and grades every turn with the frozen
// v3.3 judge, including its independent native readback. Nothing here changes an answer or a result.
// Usage: node bench/grade.cjs <collection-dir> <edition-dir> <refs-root> <bench-repo> <new-output-dir>
//   <refs-root> is the directory that the edition's reference-map paths are relative to.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const [collection, edition, refsRoot, bench, output] = process.argv.slice(2).map(p => path.resolve(p));
if (!output) throw new Error('Usage: node bench/grade.cjs <collection-dir> <edition-dir> <refs-root> <bench-repo> <new-output-dir>');
const { publish } = require(path.join(bench, 'scripts/research300_v3/publish_capture_v32.cjs'));
const { loadControlledIndex } = require(path.join(bench, 'scripts/research300_v3/controlled-evidence-v32.cjs'));
const judge = require(path.join(bench, 'scripts/research300_v3/evaluate-v33.cjs'));

const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const manifest = read(path.join(edition, 'manifest.json'));
const refs = read(path.join(edition, 'reference-map.json'));
fs.mkdirSync(path.join(output, 'published'), { recursive: true });

const rows = [];
for (const name of fs.readdirSync(path.join(collection, 'inventories')).sort()) {
  const caseId = name.replace(/\.json$/, '');
  const inventoryPath = `inventories/${name}`;
  const raw = fs.readFileSync(path.join(collection, inventoryPath));
  const inventory = JSON.parse(raw);
  const entry = manifest.cases.find(item => item.id === caseId);
  let reader;
  let publishError;
  try {
    const published = publish({ sourceRoot: collection, inventoryPath, inventorySha256: sha(raw), edition, output: path.join(output, 'published', caseId) });
    reader = loadControlledIndex({
      root: published.output, indexPath: published.path, indexSha256: published.sha256,
      editionManifestSha256: inventory.editionManifestSha256, sutCommit: inventory.sutCommit,
      inputProtocol: inventory.inputProtocol, executionSpecificationSha256: inventory.executionSpecificationSha256,
    });
  } catch (error) {
    publishError = { code: error.code, message: error.message };
  }
  for (const turn of entry.turns) {
    const reference = refs[`${caseId}/${turn.id}`];
    const bytes = fs.readFileSync(path.join(refsRoot, reference.path));
    if (sha(bytes) !== reference.sha256) throw new Error(`Reference hash mismatch: ${caseId}/${turn.id}`);
    const row = { caseId, turnId: turn.id, family: entry.family };
    if (publishError) Object.assign(row, { passed: false, outcome: 'ungradable_evidence', error: publishError });
    else {
      try {
        const evidence = reader.readAnswer(caseId, turn.id);
        const result = judge.evaluate(JSON.parse(bytes), evidence.answer, evidence.jobs, evidence.currentJobIds);
        Object.assign(row, { passed: result.passed, outcome: result.outcome, result });
        if (result.passed) {
          try {
            // Scenario and project tasks read back the job groups the answer names, as qualify.cjs does.
            const groups = evidence.answer.jobIdsByModel ?? evidence.answer.jobIdsByScenario ?? {};
            judge.oracleAnswer(JSON.parse(bytes), evidence.jobs, groups);
            row.nativeReadback = 'passed';
          } catch (error) {
            Object.assign(row, { passed: false, outcome: 'native_readback_failed', error: { message: error.message } });
          }
        }
      } catch (error) {
        Object.assign(row, { passed: false, outcome: error.outcome || 'ungradable_evidence', error: { code: error.code, message: error.message } });
      }
    }
    rows.push(row);
  }
}

const byFamily = {};
for (const row of rows) {
  byFamily[row.family] ??= { passed: 0, turns: 0 };
  byFamily[row.family].turns++;
  if (row.passed) byFamily[row.family].passed++;
}
const outcomes = {};
for (const row of rows) outcomes[row.outcome] = (outcomes[row.outcome] ?? 0) + 1;
const summary = { scorer: 'evaluate-v33 via publish_capture_v32', turns: rows.length, passedTurns: rows.filter(row => row.passed).length, byFamily, outcomes };
fs.writeFileSync(path.join(output, 'grading.json'), JSON.stringify({ summary, rows }, null, 2) + '\n');
console.log(JSON.stringify(summary));
