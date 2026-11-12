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
  unknownRunIds: string[];
}

export function parseAnswerJson(text: string): Record<string, any> | undefined {
  const candidates = [text.trim(), text.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1], text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch { /* try the next candidate */ }
  }
  return undefined;
}

/** Every reported quantity should equal a queried value (or an input value); every run ID should exist. */
export function checkAnswer(text: string, queries: QueryRecord[], runIds: string[], sources: SourceNumber[]): AnswerCheck {
  const answer = parseAnswerJson(text);
  const check: AnswerCheck = { format: answer ? 'json' : 'text', quantities: 0, fromQueries: 0, fromInputs: 0, unbound: [], unknownRunIds: [] };
  if (!answer) return check;
  for (const id of answer.runIds ?? []) if (!runIds.includes(String(id))) check.unknownRunIds.push(String(id));
  for (const item of answer.quantities ?? []) {
    check.quantities++;
    const value = Number(item?.value);
    const close = (query: QueryRecord) => Math.abs(query.value - value) <= 1e-6 * Math.abs(query.value) + 1e-12;
    const byId = queries.filter(query => query.id === item?.id);
    if (byId.length ? byId.some(close) : queries.some(close)) check.fromQueries++;
    else if (sources.some(source => same(source.value, value))) check.fromInputs++;
    else check.unbound.push(String(item?.id));
  }
  return check;
}
