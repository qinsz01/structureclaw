// The tools. Each returns compact JSON text; read_input may also return images.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { ToolSpec } from './llm.ts';
import { codegenRuntime } from './codegen.ts';
import type { Session } from './session.ts';
import { ENGINES, PY_DIR, SCRIPT_PYTHON, convert, readPath, readValue, runAnalysis, selectionsFor, validateModel, type Json, type Location, type Selection } from './engine.ts';
import { loadTotals, supportConflicts, traceModel } from './evidence.ts';
import { modelHash } from '../engine/ts/model-record.ts';
import { readReference, referenceTopics, type Variant } from './ablation.ts';

const PAGE = 12_000;
const MAX_OUTPUT = 16_000;
// Analysis switches a task fixes; left unset, the engine applies its own defaults.
const SWITCHES = ['self_weight', 'p_delta', 'rigid_floor', 'rigid_offsets', 'construction_stage'];

export interface ToolOutput { text: string; images?: string[] }
type Handler = (args: Json, session: Session) => Promise<Json | ToolOutput>;

/** The tools a session offers; a disabled feature takes its tool and the sentences about it. */
export function toolSpecs(disabled: ReadonlySet<string>, variant: Variant = 'structureclaw'): ToolSpec[] {
  if (variant === 'codegen') return [
    spec('read_input', 'Read an attached file by name (JSON and text are paged; images are shown to you).', {
      name: { type: 'string' }, offset: { type: 'integer', description: 'Character offset for the next page' },
    }, ['name']),
    spec('read_reference', 'Read a reference note. Topics: conventions.', { topic: { type: 'string' } }, ['topic']),
    spec('run_python', 'Run a Python script using the task engine: numpy/openseespy for OpenSees, or the configured vendor Python and official interface for PKPM/YJK. The script can import sclaw only to read attachments: read_json(name), read_text(name), input_path(name). Printed output is returned.', {
      code: { type: 'string', description: 'Python 3 source' },
      timeoutS: { type: 'integer', description: 'Default 600, at most 3600' },
    }, ['code']),
  ];
  const on = (feature: string) => !disabled.has(feature);
  return [
    spec('read_input', `Read an attached file by name (JSON and text are paged; images are shown to you). Use name "model" for the current model${on('versions') ? ', or "model:v3" for a saved version' : ''}.`, {
      name: { type: 'string' }, offset: { type: 'integer', description: 'Character offset for the next page' },
    }, ['name']),
    spec('read_reference', `Read a StructureClaw reference note. Topics: ${referenceTopics(disabled).join(', ')}.`, {
      topic: { type: 'string' },
    }, ['topic']),
    spec('write_model', 'Create the model (pass `model`, a complete StructureModelV2 object) or change it (pass `patch`, JSON Patch operations on the current model). The result is validated and saved as a new version.'
      + (on('evidence') ? ' Numbers that cannot be found in the inputs are reported; declare derived or assumed ones in `assumptions`.' : ''), {
      model: { type: 'object', description: 'Complete StructureModelV2 model' },
      patch: { type: 'array', description: 'JSON Patch operations: {op: add|replace|remove, path: "/nodes/0/x", value}', items: { type: 'object' } },
      assumptions: { type: 'array', description: 'Values not taken from the inputs: {path: "nodes[*].z", reason}', items: { type: 'object' } },
      note: { type: 'string', description: 'What this version changes' },
    }, []),
    ...on('versions') ? [spec('restore_model', 'Make an earlier model version current again (for undo or restore requests).', {
      version: { type: 'integer' },
    }, ['version'])] : [],
    spec('run_analysis', 'Solve the current model. Returns an immutable runId. Static: without loadCases/combinations, every case and combination is solved. Dynamic: pass type "dynamic", method and settings (see the engines reference).', {
      engine: { type: 'string', enum: Object.keys(ENGINES), description: 'Default opensees' },
      type: { type: 'string', enum: ['static', 'dynamic', 'seismic', 'nonlinear'], description: 'Default static' },
      loadCases: { type: 'array', items: { type: 'string' } },
      combinations: { type: 'array', items: { type: 'string' } },
      method: { type: 'string', enum: ['modal', 'time_history'], description: 'Dynamic only' },
      settings: { type: 'object', description: 'Dynamic only: numModes, direction, massSource, massDirections, timeStep, duration, dampingRatio, groundMotionFile (+ groundMotionColumn) or groundMotion, groundMotionUnit, monitorNodeIds, monitorElementIds, monitorSupportNodeIds' },
    }, []),
    spec('query_results', 'Read values from a run. Static items use location + component. Node components: ux uy uz rx ry rz (displacement), Fx Fy Fz Mx My Mz (reaction). Member components: N V2 V3 T M2 M3 (signed section force at positionM from the first node; side "right" at the start, "left" at the end). Dynamic items use path (+ operation), as in the results reference.', {
      runId: { type: 'string', description: 'Default: the latest run' },
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Your label, e.g. the requested quantity ID' },
            selection: { type: 'object', description: '{kind: case|combination, id}; may be omitted when the run has one' },
            location: { type: 'object', description: '{kind: node, id} or {kind: member, id, positionM, side}' },
            component: { type: 'string' },
            unit: { type: 'string', description: 'Wanted unit for static items, e.g. m, mm, kN, kN.m' },
            path: { type: 'array', items: { type: ['string', 'integer'] }, description: 'Result data path, e.g. ["modes", 0, "period"] or ["timeHistory", "*", "nodes", "N3", "ux"]' },
            operation: { type: 'string', enum: ['max_abs'], description: 'Largest magnitude, sign kept; a timeHistory peak also returns its time' },
          },
        },
      },
    }, ['items']),
    ...on('scripting') ? [spec('run_python', 'Run a Python script for bulk work: generating models or loads, many analyses, envelopes over results, design searches. The script can `import sclaw` (see the scripting reference); its write_model, run_analysis and query calls are recorded exactly like tool calls. Printed output is returned.', {
      code: { type: 'string', description: 'Python 3 source' },
      timeoutS: { type: 'integer', description: 'Default 600, at most 3600' },
    }, ['code'])] : [],
  ];
}

function spec(name: string, description: string, properties: Json, required: string[]): ToolSpec {
  return { type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } };
}

const handlers: Record<string, Handler> = {
  async read_input({ name, offset = 0 }, session) {
    if (name === 'model' || String(name).startsWith('model:v')) {
      if (session.variant === 'codegen') throw new Error('Model reads are unavailable in codegen');
      if (name !== 'model' && session.disabled.has('versions')) throw new Error('Historical models are disabled');
      const version = name === 'model' ? session.model() : session.versions.find(item => `model:v${item.version}` === name);
      if (!version) throw new Error('No such model version yet');
      return page(`model:v${version.version}`, JSON.stringify(version.model), offset);
    }
    const file = findFile(session, String(name));
    session.ledger.add('read', { name: file.name, sha256: file.sha256, offset });
    if (file.kind === 'image') {
      const mime = `image/${path.extname(file.name).slice(1).toLowerCase().replace('jpg', 'jpeg')}`;
      return { text: JSON.stringify({ name: file.name, sha256: file.sha256, note: 'Image shown in the next message.' }),
        images: [`data:${mime};base64,${readFileSync(file.path).toString('base64')}`] };
    }
    if (file.kind === 'binary') throw new Error(`${file.name} is a binary file that cannot be read as text`);
    const raw = readFileSync(file.path, 'utf8');
    return page(file.name, file.kind === 'json' ? JSON.stringify(JSON.parse(raw)) : raw, offset);
  },

  async read_reference({ topic }, session) {
    return { text: readReference(String(topic), session.disabled, session.variant) };
  },

  async write_model({ model, patch, assumptions, note }, session) {
    if ((model === undefined) === (patch === undefined)) throw new Error('Pass exactly one of model or patch');
    const base = session.model();
    let next: Json;
    if (model !== undefined) next = typeof model === 'string' ? JSON.parse(model) : model;
    else {
      if (!base) throw new Error('No current model to patch; pass a complete model first');
      next = applyPatch(structuredClone(base.model), typeof patch === 'string' ? JSON.parse(patch) : patch);
    }
    // Without a version the engine reads a model as V1 and migrates it; models written here are V2.
    next.schema_version ??= '2.2.0';
    // Empty load lists are part of a complete model even when a task has no loads or combinations.
    next.load_cases ??= [];
    next.load_combinations ??= [];
    for (const item of assumptions ?? []) {
      if (item && typeof item.path === 'string') session.assumptions.push({ path: item.path, reason: String(item.reason ?? '') });
    }
    // A valid model is stored as the engine normalizes it, so the saved version is what gets solved.
    const { valid, errors, model: stored } = await validateModel(next);
    const version = { version: session.versions.length + 1, model: stored, hash: modelHash(stored), valid, errors, note };
    session.saveVersion(version);
    session.current = version.version;
    const trace = traceModel(stored, session.sources, session.assumptions);
    const supports = supportConflicts(stored, session.records);
    const sectionNotes = (stored.sections ?? []).flatMap((section: Json) => (section.extra?.section_diagnostics ?? [])
      .map((row: Json) => `${section.id}: ${row.message?.en ?? row.code}`));
    session.ledger.add('model', { version: version.version, hash: version.hash, valid, errors: errors.length, note,
      trace: { ...trace, untraced: trace.untraced.length }, supportConflicts: supports, sectionNotes, assumptions: session.assumptions });
    const unsetSwitches = SWITCHES.filter(key => typeof stored.analysis_control?.[key] !== 'boolean');
    const count = (key: string) => (stored[key] ?? []).length;
    const report: Json = {
      version: version.version, valid, errors: errors.slice(0, 15), modelHash: version.hash.slice(0, 16),
      stats: { nodes: count('nodes'), elements: count('elements'), materials: count('materials'), sections: count('sections'),
        loadCases: count('load_cases'), loadCombinations: count('load_combinations') },
      ...(sectionNotes.length ? { sectionNotes: sectionNotes.slice(0, 15) } : {}),
      ...(unsetSwitches.length ? { analysisControlNote: `analysis_control does not set ${unsetSwitches.join(', ')}, so engine defaults apply (rigid_floor is on). Set every switch explicitly, as the task states.` } : {}),
      loadTotals: loadTotals(stored),
      evidence: { numbers: trace.numbers, traced: trace.traced, declared: trace.declared, zero: trace.zero,
        untracedCount: trace.untraced.length, untraced: trace.untraced.slice(0, 30),
        ...(supports.length ? { supportConflicts: supports.slice(0, 10), note: 'These restraints differ from input rows for the same node. Fix them unless the task changed them.' } : {}) },
    };
    if (session.disabled.has('hints')) {
      for (const key of ['sectionNotes', 'analysisControlNote', 'loadTotals']) delete report[key];
      delete report.evidence.supportConflicts;
      delete report.evidence.note;
    }
    if (session.disabled.has('evidence')) {
      for (const key of ['numbers', 'traced', 'declared', 'zero', 'untracedCount', 'untraced']) delete report.evidence[key];
      if (!Object.keys(report.evidence).length) delete report.evidence;
    }
    return report;
  },

  async restore_model({ version }, session) {
    if (session.disabled.has('versions')) throw new Error('Model restore is disabled');
    const target = session.versions.find(item => item.version === Number(version));
    if (!target) throw new Error(`No version ${version}; versions: ${session.versions.map(item => item.version).join(', ')}`);
    session.current = target.version;
    session.ledger.add('restore', { version: target.version, hash: target.hash });
    return { version: target.version, valid: target.valid, modelHash: target.hash.slice(0, 16), note: target.note };
  },

  async run_analysis({ engine = 'opensees', type = 'static', loadCases, combinations, method, settings }, session) {
    const current = session.model();
    if (!current) throw new Error('No model yet; use write_model first');
    if (!current.valid) throw new Error(`Model v${current.version} is invalid; fix it with write_model first: ${current.errors.slice(0, 5).join('; ')}`);
    const engineId = ENGINES[String(engine)];
    if (!engineId) throw new Error(`Unknown engine ${engine}`);
    let selections: Selection[];
    let parameters: Json;
    if (type === 'dynamic') {
      if (!['modal', 'time_history'].includes(method)) throw new Error('A dynamic analysis needs method "modal" or "time_history"');
      selections = [{ key: 'analysis:default', kind: 'analysis', id: 'default' }];
      parameters = { method, analysisType: method, ...dynamicSettings(settings ?? {}, session) };
    } else {
      selections = selectionsFor(current.model, loadCases, combinations);
      parameters = { ...(loadCases ? { loadCaseIds: loadCases } : {}), ...(combinations ? { loadCombinationIds: combinations } : {}) };
    }
    const runId = randomUUID();
    const archive = await runAnalysis(current.model, engineId, String(type), parameters, selections, runId);
    session.saveRun({ modelVersion: current.version, archive });
    const results: Record<string, Json> = archive.results;
    const outcome = selections.map(({ key }) => ({ key, success: results[key].success !== false,
      ...(results[key].success === false ? { error: `${results[key].error_code}: ${results[key].message}` } : {}) }));
    const execution = Object.values(results).find(result => result.data?.execution)?.data.execution ?? {};
    session.ledger.add('run', { runId, modelVersion: current.version, modelHash: current.hash, engineId, type, selections: outcome,
      solver: execution.solver, solverVersion: execution.solverVersion });
    return { runId, modelVersion: current.version, engine: engineId, type, selections: outcome,
      solver: { name: execution.solver, version: execution.solverVersion } };
  },

  async query_results({ runId, items }, session) {
    const run = runId ? session.runs.get(String(runId)) : [...session.runs.values()].at(-1);
    if (!run) throw new Error(runId ? `Unknown runId ${runId}` : 'No runs yet');
    if (!Array.isArray(items) || !items.length) throw new Error('items must be a non-empty array');
    if (items.length > 300) throw new Error('At most 300 items per call');
    const { runId: id, request, selections, results } = run.archive;
    const values = items.map((item: Json) => {
      try {
        const selection = item.selection ?? (selections.length === 1 ? selections[0] : undefined);
        if (!selection) throw new Error(`selection required; this run has ${selections.map((s: Json) => s.key).join(', ')}`);
        const result = results[`${selection.kind}:${selection.id}`];
        if (!result) throw new Error(`Run has no ${selection.kind}:${selection.id}`);
        if (result.success === false) throw new Error(`That selection failed: ${result.message}`);
        if (item.path !== undefined) {
          const keys = (Array.isArray(item.path) ? item.path : String(item.path).replace(/^\//, '').split(/[/.]/))
            .map((key: string | number) => /^\d+$/.test(String(key)) ? Number(key) : key);
          const { value, time } = readPath(result.data, keys, item.operation);
          session.queries.push({ runId: id, id: item.id, selection: { kind: selection.kind, id: selection.id },
            location: { path: keys, operation: item.operation }, component: 'path', value, unit: item.unit ?? '' });
          return { id: item.id, value, ...(time === undefined ? {} : { time }) };
        }
        const raw = readValue(request.model, result, item.location as Location, String(item.component));
        const { value, unit } = convert(raw.value, raw.unit, item.unit);
        session.queries.push({ runId: id, id: item.id, selection: { kind: selection.kind, id: selection.id },
          location: item.location, component: item.component, value, unit });
        return { id: item.id, value, unit };
      } catch (error) {
        return { id: item.id, error: (error as Error).message };
      }
    });
    session.ledger.add('query', { runId: id, values });
    return { runId: id, modelVersion: run.modelVersion, values };
  },

  async run_python({ code, timeoutS = 600 }, session) {
    if (session.disabled.has('scripting')) throw new Error('Python scripting is disabled');
    return runScript(String(code), Math.min(Math.max(Number(timeoutS) || 600, 1), 3600), session);
  },
};

/** Reachable only from scripts, through the sclaw helper. */
const scriptHandlers: Record<string, Handler> = {
  async locate_input({ name }, session) {
    const file = findFile(session, String(name));
    session.ledger.add('read', { name: file.name, sha256: file.sha256, by: 'script' });
    return { path: file.path };
  },
  async get_model({ version }, session) {
    if (version !== undefined && session.disabled.has('versions')) throw new Error('Historical models are disabled');
    const found = version === undefined ? session.model() : session.versions.find(item => item.version === Number(version));
    if (!found) throw new Error('No such model version');
    return { version: found.version, valid: found.valid, model: found.model };
  },
  async get_results({ runId }, session) {
    const run = session.runs.get(String(runId));
    if (!run) throw new Error(`Unknown runId ${runId}`);
    return { results: run.archive.results };
  },
};

const tail = (text: string, limit: number) => text.length > limit ? `…[earlier output trimmed]\n${text.slice(-limit)}` : text;

/**
 * Runs model-written Python. A local endpoint guarded by a one-time token dispatches the sclaw
 * helper's calls to the same handlers as tool calls, so a script's models, runs and queries are
 * recorded like any others. The code and its output are kept in the session; secrets are not
 * passed in the environment. Network access is not isolated.
 */
async function runScript(code: string, timeoutS: number, session: Session): Promise<Json> {
  const vendor = codegenRuntime(session.scriptEngine);
  const runtime = session.variant === 'codegen' ? vendor : { python: SCRIPT_PYTHON };
  if (runtime.problem) throw new Error(runtime.problem);
  const scripts = path.join(session.dir, 'scripts');
  const work = path.join(session.dir, 'work');
  mkdirSync(scripts, { recursive: true });
  mkdirSync(work, { recursive: true });
  const name = `${String(readdirSync(scripts).filter(item => item.endsWith('.py')).length + 1).padStart(3, '0')}`;
  const file = path.join(scripts, `${name}.py`);
  writeFileSync(file, code);
  const token = randomUUID();
  const before = { runs: new Set(session.runs.keys()), versions: session.versions.length, queries: session.queries.length };

  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    let reply: Json;
    try {
      if (request.headers['x-sclaw-token'] !== token) throw new Error('Bad token');
      const { tool, args } = JSON.parse(body);
      if (session.variant === 'codegen' && tool !== 'locate_input') throw new Error(`Tool ${tool} is unavailable in codegen scripts`);
      const handler = scriptHandlers[tool] ?? (tool === 'run_python' ? undefined : handlers[tool]);
      if (!handler) throw new Error(`Unknown tool ${tool}`);
      reply = { result: await handler(args ?? {}, session) };
    } catch (error) {
      reply = { error: (error as Error).message };
    }
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(reply));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const env: Record<string, string> = Object.fromEntries(Object.entries(process.env)
    .filter((entry): entry is [string, string] => entry[1] !== undefined && entry[0] !== 'SCLAW_VENDOR_DOCS' && !entry[0].startsWith('SCLAW_CODEGEN_') && !/KEY|TOKEN|SECRET|PASSWORD/i.test(entry[0])));
  const opsLog = session.variant === 'codegen' && !runtime.docs ? path.join(scripts, `${name}.ops.jsonl`) : undefined;
  if (opsLog) writeFileSync(opsLog, '');
  const deniedLog = path.join(scripts, `${name}.denied.jsonl`);
  writeFileSync(deniedLog, '');
  const policy = { denied: deniedLog, read: [work, path.join(session.dir, 'inputs'), PY_DIR, vendor.docs, vendor.root], write: vendor.writes ?? [] };
  const started = Date.now();
  const outcome = await new Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }>(resolve => {
    // Vendor embedded Python may ignore PYTHONPATH; insert the helper/official SDK paths explicitly.
    const args = ['-c', `import sys;sys.path[:0]=${JSON.stringify([PY_DIR, ...(runtime.pythonPath?.split(path.delimiter) ?? [])])};from run_script import main;main()`, file];
    const child = spawn(runtime.python, args, { cwd: work, windowsHide: true, env: { ...env, PYTHONPATH: [opsLog ? path.join(PY_DIR, 'codegen') : '', PY_DIR, runtime.pythonPath ?? ''].filter(Boolean).join(path.delimiter),
      ...(runtime.docs ? { SCLAW_VENDOR_DOCS: runtime.docs } : {}),
      ...(opsLog ? { SCLAW_OPS_LOG: opsLog } : {}),
      SCLAW_SCRIPT_POLICY: JSON.stringify(policy), PYTHONDONTWRITEBYTECODE: '1',
      PYTHONIOENCODING: 'utf-8', SCLAW_RPC_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, SCLAW_RPC_TOKEN: token } });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutS * 1000);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', error => { stderr += String(error); });
    child.on('close', exitCode => { clearTimeout(timer); resolve({ exitCode, stdout, stderr, timedOut }); });
  });
  server.close();
  const output = `${outcome.stdout}\n--- stderr ---\n${outcome.stderr}`;
  writeFileSync(path.join(scripts, `${name}.out.txt`), output);
  const runs = [...session.runs.keys()].filter(id => !before.runs.has(id));
  const versions = session.versions.slice(before.versions).map(item => item.version);
  session.ledger.add('script', { file: `scripts/${name}.py`, sha256: createHash('sha256').update(code).digest('hex'), exitCode: outcome.exitCode,
    python: runtime.python, outputLog: { path: `scripts/${name}.out.txt`, sha256: createHash('sha256').update(output).digest('hex') },
    deniedLog: { path: `scripts/${name}.denied.jsonl`, sha256: createHash('sha256').update(readFileSync(deniedLog)).digest('hex') },
    ...(opsLog ? { opsLog: { path: `scripts/${name}.ops.jsonl`, sha256: createHash('sha256').update(readFileSync(opsLog)).digest('hex') } } : {}),
    timedOut: outcome.timedOut, durationMs: Date.now() - started, runs, modelVersions: versions, queries: session.queries.length - before.queries });
  return { exitCode: outcome.exitCode, timedOut: outcome.timedOut, seconds: (Date.now() - started) / 1000, runs, modelVersions: versions,
    stdout: tail(outcome.stdout, 10_000), stderr: tail(outcome.stderr, 4_000) };
}

export async function runTool(name: string, rawArgs: string, session: Session): Promise<ToolOutput> {
  if (session.variant === 'codegen' && !['read_input', 'read_reference', 'run_python'].includes(name)) {
    return { text: JSON.stringify({ error: `Tool ${name} is unavailable in codegen` }) };
  }
  const handler = handlers[name];
  if (!handler) return { text: JSON.stringify({ error: `Unknown tool ${name}` }) };
  let args: Json;
  try {
    args = rawArgs.trim() ? JSON.parse(rawArgs) : {};
  } catch (error) {
    return { text: JSON.stringify({ error: `Arguments are not valid JSON: ${(error as Error).message}` }) };
  }
  try {
    const result = await handler(args, session);
    const output: ToolOutput = 'text' in result && typeof result.text === 'string' ? result as ToolOutput : { text: JSON.stringify(result) };
    if (output.text.length > MAX_OUTPUT) output.text = output.text.slice(0, MAX_OUTPUT) + '…[truncated]';
    return output;
  } catch (error) {
    return { text: JSON.stringify({ error: (error as Error).message }) };
  }
}

/** Dynamic settings as given, except that a ground motion in an attached file is read here, row by row. */
function dynamicSettings(settings: Json, session: Session): Json {
  const { groundMotionFile, groundMotionColumn, ...rest } = settings;
  if (groundMotionFile === undefined) return rest;
  const file = findFile(session, String(groundMotionFile));
  const cells = readFileSync(file.path, 'utf8').split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => line.split(/[,;\t ]+/));
  const header = cells[0].some(cell => Number.isNaN(Number(cell))) ? cells.shift() : undefined;
  const column = typeof groundMotionColumn === 'string' && header ? header.indexOf(groundMotionColumn)
    : groundMotionColumn === undefined ? cells[0].length - 1 : Number(groundMotionColumn);
  if (!(column >= 0 && column < cells[0].length)) throw new Error(`No column ${groundMotionColumn} in ${file.name}; header: ${header?.join(', ') ?? 'none'}`);
  const groundMotion = cells.map(row => Number(row[column]));
  if (groundMotion.some(value => !Number.isFinite(value))) throw new Error(`Non-numeric ground motion values in ${file.name}`);
  session.ledger.add('ground-motion', { name: file.name, sha256: file.sha256, column, header: header?.[column], samples: groundMotion.length });
  return { ...rest, groundMotion };
}

function findFile(session: Session, name: string) {
  const exact = session.files.get(name);
  if (exact) return exact;
  const matches = [...session.files.values()].filter(file => path.basename(file.name) === path.basename(name));
  if (matches.length === 1) return matches[0];
  throw new Error(`No unique file "${name}". Files: ${[...session.files.keys()].join(', ')}`);
}

function page(name: string, content: string, offset: number): Json {
  const start = Math.max(0, Number(offset) || 0);
  const end = Math.min(content.length, start + PAGE);
  return { name, totalChars: content.length, offset: start, nextOffset: end < content.length ? end : null, content: content.slice(start, end) };
}

function applyPatch(document: Json, operations: Json[]): Json {
  for (const operation of operations) {
    const keys = String(operation.path).split('/').slice(1).map(key => key.replace(/~1/g, '/').replace(/~0/g, '~'));
    const last = keys.pop();
    if (last === undefined) throw new Error('Patch path cannot be the root');
    let parent: any = document;
    for (const key of keys) {
      parent = parent?.[Array.isArray(parent) ? Number(key) : key];
      if (parent === undefined) throw new Error(`Patch path not found: ${operation.path}`);
    }
    if (Array.isArray(parent)) {
      const index = last === '-' ? parent.length : Number(last);
      if (!Number.isInteger(index) || index < 0 || index > parent.length) throw new Error(`Bad array index in ${operation.path}`);
      if (operation.op === 'add') parent.splice(index, 0, operation.value);
      else if (operation.op === 'replace' && index < parent.length) parent[index] = operation.value;
      else if (operation.op === 'remove' && index < parent.length) parent.splice(index, 1);
      else throw new Error(`Cannot ${operation.op} ${operation.path}`);
    } else {
      if (operation.op === 'add' || (operation.op === 'replace' && last in parent)) parent[last] = operation.value;
      else if (operation.op === 'remove' && last in parent) delete parent[last];
      else throw new Error(`Cannot ${operation.op} ${operation.path}`);
    }
  }
  return document;
}
