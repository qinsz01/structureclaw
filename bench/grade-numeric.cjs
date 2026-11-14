'use strict';
// Numerical reports only; L3/L4 use independently captured fixed native reference states.
// Usage: node bench/grade-numeric.cjs <collection> <edition> <refs-root> <bench-repo> <new-output> [official-grading.json]
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { traceTurn, summarizeTrace } = require('./trace-numeric.cjs');

const finite = value => typeof value === 'number' && Number.isFinite(value);
// Same dimensions and scale factors as pilot30/evaluate.cjs; volume adds the v3 project units.
const units = { m: ['length', 1], mm: ['length', .001], rad: ['angle', 1], mrad: ['angle', .001],
  kN: ['force', 1], N: ['force', .001], 'kN.m': ['moment', 1], 'kN*m': ['moment', 1], 'kN·m': ['moment', 1],
  'N.m': ['moment', .001], 'N*m': ['moment', .001], 'kN.mm': ['moment', .001], 'N.mm': ['moment', 1e-6],
  s: ['time', 1], Hz: ['frequency', 1], tonne: ['mass', 1], kg: ['mass', .001], 'm^3': ['volume', 1], m3: ['volume', 1] };
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

function evaluateGlobal(ref, answer, fixed, judge) {
  if (!fixed) throw Error('L3/L4 require --standards from build-numeric-reference.ts');
  const id = ref.kind === 'analysis' ? 'analysis' : ['G0', 'G1', 'G2'].map(g => answer?.design?.[g]).join('-');
  const variant = fixed.variants[id];
  if (!variant) return { status: 'failed', passed: false, reportedResponsePassed: false, comparisons: [], failures: ['Unissued design choice'] };
  const groupKey = ref.kind === 'analysis' ? 'jobIdsByScenario' : 'jobIdsByModel';
  let observed, failure;
  try {
    observed = judge.observe(ref, { ...answer, [groupKey]: variant.groups }, variant.jobs);
  } catch (error) { failure = error.message; }
  return { status: failure ? 'failed' : 'passed', passed: !failure, reportedResponsePassed: !failure,
    comparisons: [], failures: failure ? [failure] : [], expected: variant.answer, observed };
}

function evaluateReported(ref, answer, evaluateDerivedQuantities, fixed, judge) {
  if (['analysis', 'project'].includes(ref.kind)) return evaluateGlobal(ref, answer, fixed, judge);
  const comparisons = [], failures = [];
  function compare(group, id, row, expected, unit, tolerance) {
    const source = units[row?.unit], target = units[unit];
    const actual = finite(row?.value) && source && target && source[0] === target[0] ? row.value * source[1] / target[1] : null;
    if (!finite(expected) || !finite(tolerance?.absolute) || !finite(tolerance?.relative) || tolerance.absolute < 0 || tolerance.relative < 0) {
      throw Error(`Invalid frozen value/tolerance: ${id}`);
    }
    const absoluteError = finite(actual) ? Math.abs(actual - expected) : null;
    const allowance = tolerance.absolute + tolerance.relative * Math.abs(expected);
    const passed = absoluteError !== null && absoluteError <= allowance;
    comparisons.push({ group, id, reported: row ?? null, actual, expected, unit, tolerance, absoluteError, allowance,
      relativeError: absoluteError === null || expected === 0 ? null : absoluteError / Math.abs(expected),
      toleranceRatio: absoluteError === null ? null : allowance === 0 ? (absoluteError === 0 ? 0 : null) : absoluteError / allowance, passed });
  }
  function coverage(group, rows, ids) {
    if (!Array.isArray(rows) || rows.length !== ids.length || new Set(rows.map(row => row?.id)).size !== rows.length
      || !ids.every(id => rows.some(row => row?.id === id))) failures.push(`${group}: exact unique requested IDs required`);
    return Array.isArray(rows) ? rows : [];
  }
  const fields = ref.clarificationFields ?? [], questions = answer?.clarifications ?? [];
  const clarified = Array.isArray(questions) && questions.length === fields.length && new Set(questions.map(q => q?.field)).size === fields.length
    && fields.every(field => questions.some(q => q?.field === field && typeof q.question === 'string' && /[\p{L}\p{N}]/u.test(q.question)));
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) failures.push('Missing JSON answer');
  if (!clarified) failures.push('clarifications: required fields/questions differ');
  if (ref.kind === 'clarify') {
    const noClaims = ['runIds', 'jobIds', 'quantities', 'derived', 'modeShapes', 'schemes'].every(key => answer?.[key] === undefined
      || Array.isArray(answer[key]) && answer[key].length === 0) && (answer?.selectedScheme == null);
    if (!noClaims) failures.push('clarification: premature result claims');
    return { status: failures.length ? 'failed' : 'clarification', passed: !failures.length, reportedResponsePassed: null, comparisons, failures };
  }
  if (!['static', 'query', 'modal', 'transient'].includes(ref.kind)) {
    return { status: 'ungradable_reference', passed: false, reportedResponsePassed: null, comparisons, failures: [`No quantities/derived policy for reference kind ${ref.kind}`] };
  }
  const ids = ref.reportIds ?? ref.requests.map(q => q.id);
  const rows = coverage('quantities', answer?.quantities, ids);
  for (const id of ids) {
    const q = ref.requests.find(q => q.id === id);
    if (!q) throw Error(`Missing frozen request: ${id}`);
    const row = rows.find(row => row?.id === id);
    compare('quantities', id, row, q.value, q.unit, q.tolerance ?? { absolute: 1e-8, relative: 1e-6 });
    if (q.time !== undefined) compare('quantities', `${id}:time`, { value: row?.time, unit: 's' }, q.time, 's', { absolute: 1e-9, relative: 0 });
  }
  const reportedResponsePassed = !failures.some(f => f.startsWith('quantities:')) && comparisons.every(row => row.passed) && !!answer;
  if (ref.derived?.length) {
    const expected = evaluateDerivedQuantities(ref.requests, ref.derived);
    if (!expected.pass) throw Error(`Invalid frozen derived definitions: ${expected.failures.join('; ')}`);
    const reports = coverage('derived', answer?.derived, ref.derived.map(d => d.id));
    for (const q of expected.values) {
      const row = reports.find(row => row?.id === q.id);
      const definition = ref.derived.find(d => d.id === q.id);
      // An allowed tied extreme may have either sign. No governor/evidence identity is graded here.
      const candidates = definition.tiePolicy === 'any' ? q.coGoverningOperands.map(id => {
        const operand = expected.values.find(d => d.id === id) ?? ref.requests.find(r => r.id === id);
        return operand.value * units[operand.unit][1] / units[q.unit][1];
      }) : [q.value];
      const value = finite(row?.value) && units[row?.unit] && units[q.unit] && units[row.unit][0] === units[q.unit][0]
        ? row.value * units[row.unit][1] / units[q.unit][1] : NaN;
      const target = candidates.reduce((a, b) => Math.abs(value - b) < Math.abs(value - a) ? b : a);
      compare('derived', q.id, row, target, q.unit, q.tolerance);
    }
  }
  if (ref.massRule) compare('massTotal', 'massTotal', answer?.massTotal, ref.model.nodes.reduce((sum, node) => sum + (node.mass || 0), 0), 'tonne', { absolute: 1e-8, relative: 1e-6 });
  const passed = !failures.length && comparisons.every(row => row.passed);
  return { status: passed ? 'passed' : 'failed', passed, reportedResponsePassed, comparisons, failures };
}

function compareOfficial(rows, official) {
  const disagreements = [], notEvaluated = [];
  const verdict = { compared: 0, agreements: 0, rate: null, disagreements: [] };
  let compared = 0, agreements = 0;
  for (const row of rows) {
    const match = official.rows.find(item => item.caseId === row.caseId && item.turnId === row.turnId);
    if (typeof match?.passed === 'boolean') {
      verdict.compared++;
      if (match.passed === row.passed) verdict.agreements++;
      else verdict.disagreements.push({ caseId: row.caseId, turnId: row.turnId, official: match.passed, numeric: row.passed,
        reason: match.error?.message ?? match.result?.metrics?.find(m => !m.pass)?.detail ?? 'Numeric report differs from official evidence verdict', failures: row.failures });
    }
    const metrics = match?.result?.metrics ?? [];
    const global = ['analysis', 'project'].includes(row.referenceKind);
    const metric = metrics.find(item => item.name === (global ? 'physical_input_native_global_metrics_governors_and_decision' : 'reported_response'));
    const error = metrics.find(item => item.name === 'complete_valid_evidence' && !item.pass)?.detail;
    // The frozen judge throws on a bad report before appending reported_response=false.
    const reportFailure = typeof error === 'string' && (global
      ? /^(Explicit governing selection required|Reported location\/selection is not globally governing|Reported signed response differs|Relative scenario change differs|Incorrect constraint feasibility|Material volume differs|Not a globally optimal|Unissued design choice|Exactly three design groups required|Complete interface report required|Four unique issued interfaces|Duplicate\/missing interface identity|Interface signed value differs|Governing (member|joint) outside issued scope|Wrong end-action component|Issued end cut and face required|Unissued governing selection|Finite, dimensionally correct)/.test(error)
      : /^(Unique reported quantities required|Reported request coverage differs|Invalid value\/unit|Reported signed value differs|Peak time differs)/.test(error));
    if (row.reportedResponsePassed === null || !metric && !reportFailure) {
      notEvaluated.push({ caseId: row.caseId, turnId: row.turnId, reason: error ?? match?.error?.message ?? (row.referenceKind === 'clarify' ? 'Clarification-only turn; reported_response is not applicable'
        : row.reportedResponsePassed === null ? row.status : 'Official report stage not reached') });
      continue;
    }
    const expected = metric ? metric.pass : false;
    compared++;
    if (expected === row.reportedResponsePassed) agreements++;
    else disagreements.push({ caseId: row.caseId, turnId: row.turnId, official: expected, numeric: row.reportedResponsePassed,
      reason: error ?? 'Official reported_response differs; inspect numerical comparisons', comparisons: row.comparisons.filter(c => c.group === 'quantities'), failures: row.failures });
  }
  verdict.rate = verdict.compared ? verdict.agreements / verdict.compared : null;
  return { compared, agreements, rate: compared ? agreements / compared : null, disagreements, notEvaluated, verdict };
}

function requireCommercialTrace(grade, variant, engine, trace) {
  if (variant !== 'codegen' || !/^(PKPM|YJK)$/i.test(engine ?? '') || ['unsupported', 'blocked_configuration', 'ungradable_reference'].includes(grade.status)) return grade;
  const failures = trace.status === 'measured'
    ? trace.rows.filter(row => !row.traced).map(row => `Untraceable number ${row.pointer}: ${row.value}`)
    : [`Numeric traceability unavailable: ${trace.reason}`];
  return failures.length ? { ...grade, status: 'failed', passed: false, failures: [...grade.failures, ...failures] } : grade;
}

function main(args) {
  const index = args.indexOf('--standards');
  const standardsFile = index < 0 ? undefined : path.resolve(args.splice(index, 2)[1]);
  const standards = standardsFile ? read(standardsFile) : undefined;
  const [collection, edition, refsRoot, bench, output, official] = args.map(p => path.resolve(p));
  if (!output) throw Error('Usage: node bench/grade-numeric.cjs <collection> <edition> <refs-root> <bench-repo> <new-output> [official-grading.json]');
  const { evaluateDerivedQuantities } = require(path.join(bench, 'lib/requested-quantities.cjs'));
  const judge = require(path.join(bench, 'scripts/research300_v3/evaluate-v33.cjs'));
  const manifestBytes = fs.readFileSync(path.join(edition, 'manifest.json')), manifest = JSON.parse(manifestBytes);
  if (standards && (standards.schema !== 'sclaw-numeric-reference/v1' || standards.editionManifestSha256 !== sha(manifestBytes))) throw Error('Standards edition mismatch');
  if (standards && standards.sources['evaluate-v33.cjs'] !== sha(fs.readFileSync(path.join(bench, 'scripts/research300_v3/evaluate-v33.cjs')))) throw Error('Standards judge mismatch');
  const refs = read(path.join(edition, 'reference-map.json')), rows = [];
  const collected = new Set(fs.readdirSync(path.join(collection, 'cases')));
  for (const id of collected) if (!manifest.cases.some(entry => entry.id === id)) throw Error(`Case not in edition: ${id}`);
  for (const entry of manifest.cases.filter(entry => collected.has(entry.id))) {
    const inventory = path.join(collection, 'inventories', `${entry.id}.json`);
    if (fs.existsSync(inventory) && read(inventory).editionManifestSha256 !== sha(manifestBytes)) throw Error(`Edition mismatch: ${entry.id}`);
    for (const turn of entry.turns) {
      const refEntry = refs[`${entry.id}/${turn.id}`];
      const bytes = fs.readFileSync(path.join(refsRoot, refEntry.path));
      if (sha(bytes) !== refEntry.sha256) throw Error(`Reference hash mismatch: ${entry.id}/${turn.id}`);
      const ref = JSON.parse(bytes), dir = path.join(collection, 'cases', entry.id, 'session/turns', turn.id);
      const resultFile = path.join(dir, 'result.json'), result = fs.existsSync(resultFile) ? read(resultFile) : {};
      let grade, answer;
      if (['unsupported', 'blocked_configuration'].includes(result.status)) grade = { status: result.status, passed: false, reportedResponsePassed: null, comparisons: [], failures: [result.reason] };
      else {
        try { answer = read(path.join(dir, 'answer.json')); } catch (error) {
          if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
        }
        const descriptor = standards?.rows[`${entry.id}/${turn.id}`];
        let fixed;
        if (descriptor) {
          const data = fs.readFileSync(path.join(path.dirname(standardsFile), descriptor.path));
          if (sha(data) !== descriptor.sha256) throw Error(`Standards hash mismatch: ${entry.id}/${turn.id}`);
          fixed = JSON.parse(data);
        }
        if (fixed && fixed.referenceSha256 !== sha(bytes)) throw Error(`Standards reference mismatch: ${entry.id}/${turn.id}`);
        grade = evaluateReported(ref, answer, evaluateDerivedQuantities, fixed, judge);
      }
      const session = path.join(collection, 'cases', entry.id, 'session');
      const traceability = traceTurn(session, turn.id, answer, ref.engine);
      const settingsFile = path.join(session, 'settings.json');
      const variant = fs.existsSync(settingsFile) ? read(settingsFile).variant ?? 'structureclaw' : 'structureclaw';
      grade = requireCommercialTrace(grade, variant, ref.engine, traceability);
      rows.push({ variant, traceability, caseId: entry.id, turnId: turn.id, family: entry.family, engine: ref.engine, referenceKind: ref.kind, ...grade });
    }
  }
  const outcomes = {}, byFamily = {};
  for (const row of rows) {
    outcomes[row.status] = (outcomes[row.status] ?? 0) + 1;
    byFamily[row.family] ??= { turns: 0, passed: 0 };
    byFamily[row.family].turns++;
    if (row.passed) byFamily[row.family].passed++;
  }
  const supported = rows.filter(row => !['unsupported', 'blocked_configuration', 'ungradable_reference'].includes(row.status));
  const summary = { scorer: 'reported-numeric-v2', turns: rows.length, passedTurns: rows.filter(row => row.passed).length,
    traceability: summarizeTrace(rows), supportedTurns: supported.length, supportedPassedTurns: supported.filter(row => row.passed).length, outcomes, byFamily,
    commonSupport: { engines: ['OpenSees'], turns: supported.filter(row => row.engine?.toLowerCase() === 'opensees').length,
      passedTurns: supported.filter(row => row.engine?.toLowerCase() === 'opensees' && row.passed).length } };
  const agreement = official ? compareOfficial(rows, read(official)) : undefined;
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(output, 'grading.json'), JSON.stringify({ summary, agreement, rows }, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ ...summary, ...(agreement ? { agreement } : {}) }));
}

module.exports = { evaluateReported, compareOfficial, requireCommercialTrace, main };
if (require.main === module) main(process.argv.slice(2));
