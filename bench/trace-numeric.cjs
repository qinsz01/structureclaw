'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const finite = value => typeof value === 'number' && Number.isFinite(value);
function numbers(value, pointer = '') {
  if (finite(value)) return [{ pointer, value }];
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, item]) => numbers(item, `${pointer}/${key}`));
}
const readLines = file => fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
// Deliberately the same value-only rule for both groups: unknown raw OpenSees units cannot be inferred.
const scales = [1, .001, 1000, .000001, 1000000];
function match(reported, value) {
  if (reported === 0) return value === 0 ? 1 : undefined;
  for (const scale of scales) {
    const scaled = value * scale;
    if (reported === scaled) return scale;
    for (let digits = 4; digits <= 15; digits++) if (reported === Number(scaled.toPrecision(digits))) return scale;
  }
}
function traceReported(answer, sources) {
  const rows = numbers(answer).map(row => {
    for (const source of sources) {
      const scale = match(row.value, source.value);
      if (scale !== undefined) return { ...row, traced: true, source: source.source, sourcePointer: source.pointer, engineValue: source.value, scale };
    }
    return { ...row, traced: false };
  });
  const traced = rows.filter(row => row.traced).length;
  return { status: 'measured', numbers: rows.length, traced, rate: rows.length ? traced / rows.length : null, rows };
}
function traceTurn(session, turn, answer, engine) {
  const commercial = /^(PKPM|YJK)$/i.test(engine ?? '');
  const ledgerFile = path.join(session, 'ledger.jsonl');
  if (!fs.existsSync(ledgerFile)) return { status: 'unmeasurable', reason: 'No session ledger', rate: null };
  const ledger = readLines(ledgerFile), deliveries = ledger.filter(row => row.kind === 'delivery');
  const end = deliveries.find(row => row.turn === turn);
  if (!end) return { status: 'unmeasurable', reason: 'No turn boundary', rate: null };
  const current = ledger.filter(row => row.seq < end.seq);
  const settingsFile = path.join(session, 'settings.json');
  const variant = fs.existsSync(settingsFile) ? JSON.parse(fs.readFileSync(settingsFile, 'utf8')).variant ?? 'structureclaw' : 'structureclaw';
  if (commercial && variant !== 'codegen') return { status: 'unmeasurable', reason: 'Commercial interface calls are not captured', rate: null };
  const sources = [];
  if (variant === 'codegen') {
    const scripts = current.filter(row => row.kind === 'script');
    if (commercial) {
      for (const script of scripts) {
        const output = script.outputLog?.path ?? script.file?.replace(/\.py$/, '.out.txt');
        if (!output || !fs.existsSync(path.join(session, output))) return { status: 'unmeasurable', reason: 'No script output recording', rate: null };
        const bytes = fs.readFileSync(path.join(session, output));
        if (script.outputLog && crypto.createHash('sha256').update(bytes).digest('hex') !== script.outputLog.sha256) throw Error(`Script output hash mismatch: ${output}`);
        const text = bytes.toString('utf8'), boundary = text.lastIndexOf('\n--- stderr ---\n');
        if (boundary < 0) return { status: 'unmeasurable', reason: 'No stdout boundary', rate: null };
        for (const [index, token] of [...text.slice(0, boundary).matchAll(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g)].entries()) {
          const value = Number(token[0]);
          if (finite(value)) sources.push({ value, pointer: `/${index}`, source: output });
        }
      }
      return { variant, ...traceReported(answer, sources) };
    }
    if (scripts.some(row => !row.opsLog)) return { status: 'unmeasurable', reason: 'Script predates OpenSees call recording', rate: null };
    for (const script of scripts) {
      const bytes = fs.readFileSync(path.join(session, script.opsLog.path));
      if (crypto.createHash('sha256').update(bytes).digest('hex') !== script.opsLog.sha256) throw Error(`OpenSees log hash mismatch: ${script.opsLog.path}`);
      for (const [index, row] of readLines(path.join(session, script.opsLog.path)).entries()) {
        // Only actual response accessors: analyze() status, node IDs, command arguments, etc. are not responses.
        if (!/^(nodeDisp|nodeVel|nodeAccel|nodeReaction|nodeResponse|eleForce|eleResponse|localForce|basicForce|sectionForce|sectionDeformation|sectionStiffness|eigen|nodeEigenvector|modalProperties|getTime)$/.test(row.command)) continue;
        for (const value of numbers(row.result)) sources.push({ ...value, source: `${script.opsLog.path}:${index + 1}:${row.command}` });
      }
    }
  } else {
    for (const row of current.filter(row => row.kind === 'query')) for (const [index, value] of row.values.entries()) {
      if (value.error) continue;
      for (const key of ['value', 'time']) if (finite(value[key])) sources.push({ value: value[key], pointer: `/${index}/${key}`, source: `ledger.jsonl:${row.seq}:query_results` });
    }
  }
  return { variant, ...traceReported(answer, sources) };
}
function summarizeTrace(rows) {
  const byVariant = {};
  for (const row of rows) {
    const trace = row.traceability, variant = row.variant ?? trace.variant ?? 'structureclaw';
    const group = byVariant[variant] ??= { measuredTurns: 0, unmeasurableTurns: 0, numbers: 0, traced: 0, rate: null };
    if (trace.status !== 'measured') group.unmeasurableTurns++;
    else { group.measuredTurns++; group.numbers += trace.numbers; group.traced += trace.traced; }
    group.rate = group.numbers ? group.traced / group.numbers : null;
  }
  return byVariant;
}
module.exports = { numbers, traceReported, traceTurn, summarizeTrace };
