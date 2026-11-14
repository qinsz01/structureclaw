// Bridge to the verified engine: Python workers for validation and analysis,
// TypeScript result recovery for member section forces.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { enrichResultData, queryPhysicalResponse } from '../engine/ts/result-data.ts';
import { contentHash, modelHash } from '../engine/ts/model-record.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VENV_PYTHON = path.join(ROOT, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');
// SCLAW_PYTHON may be the benchmark's capture launcher; scripts run on the plain interpreter.
const PYTHON = process.env.SCLAW_PYTHON ?? VENV_PYTHON;
export const SCRIPT_PYTHON = process.env.SCLAW_SCRIPT_PYTHON ?? process.env.SCLAW_BENCH_PYTHON ?? VENV_PYTHON;
export const PY_DIR = path.join(ROOT, 'src/py');
const ANALYSIS_WORKER = path.join(ROOT, 'engine/python/agent-skills/analysis/runtime/worker.py');
const NORMALIZE = path.join(PY_DIR, 'normalize.py');

export type Json = Record<string, any>;
export const ENGINES: Record<string, string> = { opensees: 'builtin-opensees', pkpm: 'builtin-pkpm', yjk: 'builtin-yjk' };
export interface Selection { key: string; kind: 'case' | 'combination' | 'analysis'; id: string }

function callWorker(worker: string, payload: Json, env: Record<string, string> = {}, timeoutMs = 15 * 60_000): Promise<Json> {
  return new Promise((resolve, reject) => {
    const child = spawn(PYTHON, [worker], { env: { ...process.env, ...env, PYTHONIOENCODING: 'utf-8' }, windowsHide: true });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    // Decode as a stream: a character split across chunks must not become U+FFFD.
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', () => {
      clearTimeout(timer);
      const last = stdout.trim().split('\n').pop() ?? '';
      try {
        resolve(JSON.parse(last));
      } catch {
        reject(new Error(`Worker returned no JSON. stderr: ${stderr.slice(-1500)}`));
      }
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

/**
 * Validates a model and returns it as the engine normalizes it (see src/py/normalize.py), so a
 * stored version is exactly what the engine solves. An invalid model comes back unchanged.
 */
export async function validateModel(model: Json): Promise<{ valid: boolean; errors: string[]; model: Json }> {
  const reply = await callWorker(NORMALIZE, { model }, {}, 120_000);
  if (reply.ok) return { valid: true, errors: [], model: reply.model };
  return { valid: false, errors: reply.errors.map((item: Json) => `${item.loc.join('.')}: ${item.msg}`), model };
}

export function selectionsFor(model: Json, loadCases?: string[], combinations?: string[]): Selection[] {
  const cases: string[] = (model.load_cases ?? []).map((item: Json) => String(item.id));
  const combos: string[] = (model.load_combinations ?? []).map((item: Json) => String(item.id));
  const pickCases = loadCases ?? (combinations ? [] : cases);
  const pickCombos = combinations ?? (loadCases ? [] : combos);
  for (const id of pickCases) if (!cases.includes(id)) throw new Error(`Load case not in model: ${id}`);
  for (const id of pickCombos) if (!combos.includes(id)) throw new Error(`Load combination not in model: ${id}`);
  const selections: Selection[] = [
    ...pickCases.map(id => ({ key: `case:${id}`, kind: 'case' as const, id })),
    ...pickCombos.map(id => ({ key: `combination:${id}`, kind: 'combination' as const, id })),
  ];
  return selections.length ? selections : [{ key: 'analysis:default', kind: 'analysis', id: 'default' }];
}

function executionStatus(result: Json): string {
  if (result.success !== false) return 'completed';
  const code = String(result.error_code ?? '');
  if (/ENGINE_UNAVAILABLE|SDK_UNAVAILABLE|SOLVER_UNAVAILABLE|NOT_INSTALLED|LICENSE|ENVIRONMENT/.test(code)) return 'environment_unavailable';
  if (/UNSUPPORTED|NOT_SUPPORTED|UNVERIFIED/.test(code)) return 'unsupported';
  if (/MISSING|REQUIRED|INVALID_MODEL|INPUT_INVALID|INSUFFICIENT/.test(code)) return 'insufficient_data';
  return 'failed';
}

function capabilityStatus(result: Json, data: Json): string {
  if (result.success === false) return 'unavailable';
  const partial = data.status === 'partial' || data.status === 'preliminary' || data.isPreliminary === true
    || data.missingCapabilities?.length > 0 || data.missingInputs?.length > 0;
  return partial ? 'partial' : 'complete';
}

const failure = (reply: Json): Json => ({ success: false, error_code: reply.errorCode, message: reply.message, detail: reply.detail, data: {} });

/**
 * PKPM and YJK solve every needed source case in one native job; each requested case or
 * combination is then taken from the job's native result set, as the original runtime did.
 */
async function commercialResults(model: Json, engineId: string, type: string, base: Json, selections: Selection[], env: Record<string, string>): Promise<Json[]> {
  const sourceCases = [...new Set(selections.flatMap(selection => selection.kind === 'case' ? [selection.id]
    : Object.keys(model.load_combinations.find((item: Json) => item.id === selection.id).factors)))];
  const reply = await callWorker(ANALYSIS_WORKER, { action: 'analyze', input: { type, model, engineId,
    parameters: { ...base, loadCaseIds: sourceCases, _internalResultSelections: selections } } }, env);
  const native: Json = reply.ok ? reply.data : failure(reply);
  const set = native.data?.nativeResultSet;
  return selections.map((selection, index) => {
    if (native.success === false) return structuredClone(native);
    const entry = set?.results?.[selection.key];
    if (set?.schema !== 'sclaw-native-result-set/v1' || typeof entry?.success !== 'boolean') {
      return { success: false, error_code: 'NATIVE_RESULT_SET_INCOMPLETE', message: `Missing native result: ${selection.key}`, data: {} };
    }
    const { data: _batch, ...envelope } = native;
    const result: Json = { ...structuredClone(envelope), ...structuredClone(entry), meta: native.meta };
    const chosen = result.data?.selectedResult ?? {};
    if (entry.success && (chosen.id !== selection.id || chosen.kind !== selection.kind)) throw new Error('NATIVE_RESULT_SELECTION_MISMATCH');
    if (index === 0 && result.data) Object.assign(result.data, { caseResults: native.data.caseResults, envelopeTables: native.data.envelopeTables });
    return result;
  });
}

/**
 * Solves one request and returns its immutable run record, in the archive format the
 * benchmark's evidence tools read. For OpenSees each load case or combination is a separate
 * engine call. When SCLAW_BENCH_CAPTURE_ROOT is set, each run's worker captures go to <root>/<runId>.
 */
export async function runAnalysis(model: Json, engineId: string, type: string, parameters: Json, selections: Selection[], runId: string): Promise<Json> {
  const startedAt = new Date().toISOString();
  const fingerprint = modelHash(model);
  const settingsHash = contentHash({ type, engineId, parameters });
  const captureRoot = process.env.SCLAW_BENCH_CAPTURE_ROOT;
  const env: Record<string, string> = captureRoot ? { SCLAW_BENCH_CAPTURE_ROOT: path.join(captureRoot, runId) } : {};
  const { loadCaseIds: _cases, loadCombinationIds: _combinations, ...base } = parameters;
  const commercial = engineId !== ENGINES.opensees && selections.every(selection => selection.kind !== 'analysis');
  const native = commercial ? await commercialResults(model, engineId, type, base, selections, env) : [];
  const results: Record<string, Json> = {};
  for (const [index, selection] of selections.entries()) {
    const effective = selection.kind === 'case' ? { ...base, loadCaseIds: [selection.id] }
      : selection.kind === 'combination' ? { ...base, loadCombinationId: selection.id } : base;
    let result: Json;
    if (commercial) result = native[index];
    else {
      const reply = await callWorker(ANALYSIS_WORKER, { action: 'analyze', input: { type, model, parameters: effective, engineId } }, env);
      result = reply.ok ? reply.data : failure(reply);
    }
    result.meta = { ...result.meta, runId, modelHash: fingerprint, settingsHash, effectiveParameters: effective, requestParameters: parameters };
    const data = result.success === false ? result.data ?? {} : enrichResultData(model, result, selection as unknown as Json);
    results[selection.key] = { ...result, data, selection, executionStatus: executionStatus(result), capabilityStatus: capabilityStatus(result, data), meta: result.meta };
  }
  const success = Object.values(results).every(item => item.success !== false);
  const request = { type, engineId, model, parameters };
  return {
    runId, requestHash: contentHash(request), startedAt, completedAt: new Date().toISOString(), modelHash: fingerprint, settingsHash,
    request, selections, results, selectedResultKey: selections[0].key, executionStatus: success ? 'completed' : 'incomplete',
    capabilityStatus: Object.values(results).every(item => item.capabilityStatus === 'complete') ? 'complete' : 'partial', success,
  };
}

const DISPLACEMENTS = ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'];
const REACTIONS = ['Fx', 'Fy', 'Fz', 'Mx', 'My', 'Mz'];
const SECTION_FORCES = ['N', 'V2', 'V3', 'T', 'M2', 'M3'];

export interface Location { kind: 'node' | 'member'; id: string; positionM?: number; side?: 'left' | 'right' }

/** Reads one value in the engine's native units: m, rad, kN, kN.m. */
export function readValue(model: Json, result: Json, location: Location, component: string): { value: number; unit: string; method: string } {
  const data = result.data ?? {};
  if (location.kind === 'node') {
    if (DISPLACEMENTS.includes(component)) {
      const value = data.displacements?.[location.id]?.[component];
      if (typeof value !== 'number') throw new Error(`No ${component} displacement at node ${location.id}`);
      return { value, unit: component.startsWith('u') ? 'm' : 'rad', method: 'solver-direct' };
    }
    if (REACTIONS.includes(component)) {
      const value = data.reactions?.[location.id]?.[component.toLowerCase()];
      if (typeof value !== 'number') throw new Error(`No ${component} reaction at node ${location.id} (is it restrained?)`);
      return { value, unit: component.startsWith('F') ? 'kN' : 'kN.m', method: 'solver-direct' };
    }
    throw new Error(`Unknown node component ${component}; use ${[...DISPLACEMENTS, ...REACTIONS].join(', ')}`);
  }
  if (!SECTION_FORCES.includes(component)) throw new Error(`Unknown member component ${component}; use ${SECTION_FORCES.join(', ')}`);
  if (typeof location.positionM !== 'number') throw new Error('Member queries need positionM (m from the first node)');
  const response = queryPhysicalResponse(model, result, location.id, location.positionM, location.side ?? 'right') as Json;
  const value = response.sample?.[component];
  if (typeof value !== 'number') throw new Error(`No ${component} at ${location.id} x=${location.positionM}`);
  return { value, unit: component.startsWith('M') || component === 'T' ? 'kN.m' : 'kN', method: `${response.method}/${response.state}` };
}

/**
 * Reads result data by path, with the semantics of the benchmark's public requests: '*' expands an
 * array, and 'max_abs' picks the largest magnitude keeping its sign (the first on ties). A peak over
 * timeHistory/* also returns the time of the winning row.
 */
export function readPath(data: Json, path: Array<string | number>, operation?: string): { value: number; time?: number } {
  const rows = path.reduce<unknown[]>((current, key) =>
    current.flatMap(row => key === '*' ? (Array.isArray(row) ? row : []) : [(row as Json)?.[key]]), [data]);
  const shown = path.join('/');
  if (!rows.length || !rows.every(value => typeof value === 'number' && Number.isFinite(value))) throw new Error(`No numeric value at ${shown}`);
  const values = rows as number[];
  if (operation === undefined) {
    if (values.length !== 1) throw new Error(`${values.length} values at ${shown}; use operation "max_abs" or a specific index`);
    return { value: values[0] };
  }
  if (operation !== 'max_abs') throw new Error(`Unknown operation ${operation}; only max_abs is supported`);
  let winner = 0;
  values.forEach((value, index) => { if (Math.abs(value) > Math.abs(values[winner])) winner = index; });
  const history = path[0] === 'timeHistory' && path[1] === '*' && values.length === data.timeHistory?.length;
  return { value: values[winner], ...(history ? { time: data.timeHistory[winner].time } : {}) };
}

const UNIT_SCALE: Record<string, [string, number]> = {
  m: ['m', 1], mm: ['m', 1000], rad: ['rad', 1], kN: ['kN', 1], N: ['kN', 1000],
  'kN.m': ['kN.m', 1], 'kN*m': ['kN.m', 1], 'kN·m': ['kN.m', 1], 'N.m': ['kN.m', 1000], 'N*m': ['kN.m', 1000],
};

export function convert(value: number, unit: string, wanted?: string): { value: number; unit: string } {
  if (!wanted || wanted === unit) return { value, unit };
  const rule = UNIT_SCALE[wanted];
  if (!rule || rule[0] !== unit) throw new Error(`Cannot convert ${unit} to ${wanted}`);
  return { value: value * rule[1], unit: wanted };
}
