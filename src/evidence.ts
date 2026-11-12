// Evidence ledger: what was read, which model versions existed, which runs and
// queries produced which numbers, and whether the answer's numbers trace back.
import { appendFileSync } from 'node:fs';

export class Ledger {
  private seq = 0;
  constructor(private readonly file: string) {}

  add(kind: string, entry: Record<string, unknown>) {
    appendFileSync(this.file, JSON.stringify({ seq: ++this.seq, time: new Date().toISOString(), kind, ...entry }) + '\n');
  }
}

export interface SourceNumber { source: string; pointer: string; value: number }

// A number not preceded by an identifier ("n0-1" and "Q355" are names, not values). Units may follow directly ("10kN").
const NUMBER = /(?<![\w.])(?<![\w.]-)-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?/g;

export function numbersInText(source: string, text: string, pointer = ''): SourceNumber[] {
  return [...text.matchAll(NUMBER)].map(match => ({ source, pointer: `${pointer}#${match.index}`, value: Number(match[0]) }));
}

export function numbersInJson(source: string, value: unknown, pointer = ''): SourceNumber[] {
  if (typeof value === 'number') return [{ source, pointer: pointer || '/', value }];
  if (typeof value === 'string') return numbersInText(source, value, pointer);
  if (Array.isArray(value)) return value.flatMap((item, index) => numbersInJson(source, item, `${pointer}/${index}`));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, item]) => numbersInJson(source, item, `${pointer}/${key}`));
  }
  return [];
}

/** A row or object in the inputs that names an entity, e.g. a node table row; CSV rows keep their header. */
export interface InputRecord { source: string; id: string; text: string; fields?: Record<string, string>; restrained?: boolean[] }

const DOFS = ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'];
const isDofList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length > 0 && value.every(item => typeof item === 'string' && DOFS.includes(item.toLowerCase()));

export function recordsInJson(source: string, value: unknown, key = ''): InputRecord[] {
  if (Array.isArray(value)) {
    const own = typeof value[0] === 'string' && value.length > 1 ? [{ source, id: value[0], text: JSON.stringify(value) }] : [];
    return [...own, ...value.flatMap(item => recordsInJson(source, item, key))];
  }
  if (value && typeof value === 'object') {
    const id = (value as Record<string, unknown>).id;
    const own: InputRecord[] = typeof id === 'string' ? [{ source, id, text: JSON.stringify(value) }] : [];
    // Support types listed by their restrained DOFs, e.g. {"restrainedGlobalDofs": {"K03": ["uy", "rx", "rz"]}}.
    if (/restr|fix/i.test(key) && !/free|releas/i.test(key)) {
      for (const [name, dofs] of Object.entries(value)) {
        if (isDofList(dofs)) own.push({ source, id: name, text: JSON.stringify(dofs), restrained: DOFS.map(dof => dofs.some(item => item.toLowerCase() === dof)) });
      }
    }
    return [...own, ...Object.entries(value).flatMap(([name, item]) => recordsInJson(source, item, name))];
  }
  return [];
}

function csvCells(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted && char === '"' && line[i + 1] === '"') { cell += '"'; i++; }
    else if (char === '"') quoted = !quoted;
    else if (char === ',' && !quoted) { cells.push(cell.trim()); cell = ''; }
    else cell += char;
  }
  return [...cells, cell.trim()];
}

export function recordsInText(source: string, text: string): InputRecord[] {
  const lines = text.split(/\r?\n/).filter(line => line.trim());
  const markdown = lines.flatMap(line => {
    const cells = line.split('|').map(cell => cell.trim()).filter(Boolean);
    return line.includes('|') && cells.length > 1 ? [{ source, id: cells[0], text: line }] : [];
  });
  // A CSV table: a header of names, then rows with as many cells.
  const rows = lines.map(csvCells);
  const header = rows[0];
  const csv = header && header.length > 1 && header.every(cell => cell && Number.isNaN(Number(cell))) && rows.slice(1).every(row => row.length === header.length)
    ? rows.slice(1).map((row, index) => ({ source, id: row[0], text: lines[index + 1], fields: Object.fromEntries(header.map((name, column) => [name, row[column]])) }))
    : [];
  return [...markdown, ...csv];
}

/** Six restraint flags from a record: a support type's DOF list, named columns such as ux_fixed (1/0, true/false), or six true/false values in order. */
function restraintFlags(record: InputRecord): boolean[] | undefined {
  if (record.restrained) return record.restrained;
  if (record.fields) {
    const columns = DOFS.map(dof => Object.keys(record.fields!).find(name => name.toLowerCase().includes(dof) && /fix|restr|constr|support/i.test(name)));
    if (columns.every(Boolean)) return columns.map(column => /^(1|true|yes|y|fixed)$/i.test(record.fields![column!]));
  }
  const flags = record.text.match(/\b(true|false)\b/g) ?? [];
  return flags.length === 6 ? flags.map(flag => flag === 'true') : undefined;
}

export interface SupportConflict { node: string; model: boolean[]; input: boolean[]; source: string }

/** Restraints are booleans, so number tracing cannot see them; compare them with input rows naming the same node. */
export function supportConflicts(model: Record<string, any>, records: InputRecord[]): SupportConflict[] {
  const conflicts: SupportConflict[] = [];
  const nodeIds = new Set((model.nodes ?? []).map((node: Record<string, any>) => String(node.id)));
  for (const node of model.nodes ?? []) {
    const mine = Array.from({ length: 6 }, (_, index) => Boolean(node.restraints?.[index]));
    const rows = records.filter(record => record.id === node.id)
      .flatMap(record => {
        const flags = restraintFlags(record);
        if (flags) return [{ source: record.source, flags }];
        // A table row may name its support type instead, such as "B2,K02".
        return Object.values(record.fields ?? {}).filter(value => value !== record.id && !nodeIds.has(value))
          .flatMap(value => records.filter(other => other.id === value))
          .flatMap(other => { const flags = restraintFlags(other); return flags ? [{ source: `${record.source} -> ${other.source}`, flags }] : []; });
      });
    if (!rows.length || rows.some(row => row.flags.every((flag, index) => flag === mine[index]))) continue;
    const last = rows[rows.length - 1];
    conflicts.push({ node: String(node.id), model: mine, input: last.flags, source: last.source });
  }
  return conflicts;
}

/**
 * Resultant of each load case in global axes (kN): nodal and point loads plus global line loads
 * times their loaded length. Loads given in element-local axes are counted, not summed.
 */
export function loadTotals(model: Record<string, any>): Record<string, Record<string, number>> {
  const nodes = new Map<string, any>((model.nodes ?? []).map((node: any) => [node.id, node]));
  const elements = new Map<string, any>((model.elements ?? []).map((element: any) => [element.id, element]));
  const length = (element: any) => {
    const [a, b] = element.nodes.map((id: string) => nodes.get(id));
    return a && b ? Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) : 0;
  };
  const round = (value: number) => Number(value.toPrecision(8));
  const totals: Record<string, Record<string, number>> = {};
  for (const loadCase of model.load_cases ?? []) {
    const sum = { fx: 0, fy: 0, fz: 0, localLoads: 0 };
    for (const load of loadCase.loads ?? []) {
      if ((load.reference_frame ?? 'global') !== 'global') { sum.localLoads++; continue; }
      if (load.type === 'distributed') {
        const element = elements.get(load.element);
        const span = element ? (load.end ?? length(element)) - (load.start ?? 0) : 0;
        sum.fx += (load.wx ?? 0) * span; sum.fy += (load.wy ?? 0) * span; sum.fz += (load.wz ?? 0) * span;
      } else {
        sum.fx += load.fx ?? 0; sum.fy += load.fy ?? 0; sum.fz += load.fz ?? 0;
      }
    }
    totals[loadCase.id] = { fx: round(sum.fx), fy: round(sum.fy), fz: round(sum.fz), ...(sum.localLoads ? { localLoads: sum.localLoads } : {}) };
  }
  return totals;
}

export interface Assumption { path: string; reason: string }

export interface TraceReport {
  numbers: number;
  zero: number;
  traced: number;
  declared: number;
  untraced: Array<{ path: string; value: number }>;
}

const SCALES = [1, 1e3, 1e-3, 1e6, 1e-6];

function same(a: number, b: number) {
  return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
}

function traces(value: number, sources: SourceNumber[]) {
  return sources.some(source => SCALES.some(scale => same(Math.abs(value), Math.abs(source.value) * scale)));
}

function declaredBy(path: string, assumptions: Assumption[]) {
  return assumptions.some(({ path: pattern }) => {
    const regex = new RegExp('^' + pattern.replace(/[.+?^${}()|\\]/g, '\\$&').replace(/\[\*\]/g, '\\[\\d+\\]').replace(/\[(\d+)\]/g, '\\[$1\\]'));
    const match = path.match(regex);
    return Boolean(match && (match[0].length === path.length || '.['.includes(path[match[0].length])));
  });
}

function leaves(value: unknown, path: string, out: Array<{ path: string; value: number }>) {
  if (typeof value === 'number') out.push({ path, value });
  else if (Array.isArray(value)) value.forEach((item, index) => leaves(item, `${path}[${index}]`, out));
  else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) leaves(item, path ? `${path}.${key}` : key, out);
  }
  return out;
}

/** Checks every physical number in the model against the numbers present in the inputs. */
export function traceModel(model: Record<string, unknown>, sources: SourceNumber[], assumptions: Assumption[]): TraceReport {
  const physical = Object.fromEntries(Object.entries(model).filter(([key]) => !['coordinate_system', 'metadata', 'schema_version'].includes(key)));
  const report: TraceReport = { numbers: 0, zero: 0, traced: 0, declared: 0, untraced: [] };
  for (const leaf of leaves(physical, '', [])) {
    report.numbers++;
    if (leaf.value === 0) report.zero++;
    else if (traces(leaf.value, sources)) report.traced++;
    else if (declaredBy(leaf.path, assumptions)) report.declared++;
    else report.untraced.push(leaf);
  }
  return report;
}

export interface QueryRecord { runId: string; id?: string; selection: unknown; location: unknown; component: string; value: number; unit: string }

export interface AnswerCheck {
  format: 'json' | 'text';
  quantities: number;
  fromQueries: number;
  fromInputs: number;
  unbound: string[];
  /** Reported under a different ID than the query that produced the value. */
  relabelled: Array<{ reported: string; queried: string }>;
  unknownRunIds: string[];
  /** Listed run IDs that none of the reported quantities came from, e.g. runs of a superseded model. */
  unusedRunIds: string[];
}

/** The exact text of the answer's JSON object: the whole reply, a fenced block, or the outermost braces. */
export function answerJsonText(text: string): string | undefined {
  const candidates = [text.trim(), text.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1]?.trim(), text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)];
  return candidates.find(candidate => {
    if (!candidate) return false;
    try {
      const parsed = JSON.parse(candidate);
      return Boolean(parsed) && typeof parsed === 'object' && !Array.isArray(parsed);
    } catch {
      return false;
    }
  });
}

export function parseAnswerJson(text: string): Record<string, any> | undefined {
  const json = answerJsonText(text);
  return json === undefined ? undefined : JSON.parse(json);
}

/** Every reported quantity should equal a queried value (or an input value); every run ID should exist and supply a reported value. */
export function checkAnswer(text: string, queries: QueryRecord[], runIds: string[], sources: SourceNumber[]): AnswerCheck {
  const answer = parseAnswerJson(text);
  const check: AnswerCheck = { format: answer ? 'json' : 'text', quantities: 0, fromQueries: 0, fromInputs: 0, unbound: [], relabelled: [], unknownRunIds: [], unusedRunIds: [] };
  if (!answer) return check;
  for (const id of answer.runIds ?? []) if (!runIds.includes(String(id))) check.unknownRunIds.push(String(id));
  const usedRuns = new Set<string>();
  for (const item of answer.quantities ?? []) {
    check.quantities++;
    const value = Number(item?.value);
    const close = (query: QueryRecord) => Math.abs(query.value - value) <= 1e-6 * Math.abs(query.value) + 1e-12;
    const byId = queries.filter(query => query.id === item?.id);
    const match = byId.length ? byId.find(close) : queries.find(close);
    // Equal values from several runs all count, so a run is unused only if it supplied none of them.
    for (const query of byId.length ? byId : queries) if (close(query)) usedRuns.add(query.runId);
    if (match) {
      check.fromQueries++;
      if (!byId.length && match.id) check.relabelled.push({ reported: String(item?.id), queried: match.id });
    } else if (sources.some(source => same(source.value, value))) check.fromInputs++;
    else check.unbound.push(String(item?.id));
  }
  if (usedRuns.size) check.unusedRunIds = (answer.runIds ?? []).map(String).filter((id: string) => runIds.includes(id) && !usedRuns.has(id));
  return check;
}
