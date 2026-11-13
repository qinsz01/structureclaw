// One conversation: its inputs, model versions, runs, queries and messages,
// persisted under a single directory so the whole trail can be audited.
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { CallLog, type Message } from './llm.ts';
import { Ledger, numbersInJson, numbersInText, recordsInJson, recordsInText, type Assumption, type InputRecord, type QueryRecord, type SourceNumber } from './evidence.ts';
import type { Json } from './engine.ts';
import { parseDisabled, renderPrompt, type Variant } from './ablation.ts';

export interface InputFile { name: string; path: string; sha256: string; bytes: number; kind: 'json' | 'text' | 'image' | 'binary' }
export interface ModelVersion { version: number; model: Json; hash: string; valid: boolean; errors: string[]; note?: string }
/** `archive` is the immutable run record from engine.runAnalysis; `modelVersion` is the session version it solved. */
export interface RunRecord { modelVersion: number; archive: Json }

const IMAGE = /\.(png|jpe?g|webp|gif)$/i;
const TEXT = /\.(txt|md|csv|tsv|ya?ml|xml|svg|dxf)$/i;

export class Session {
  readonly ledger: Ledger;
  readonly log: CallLog;
  files = new Map<string, InputFile>();
  sources: SourceNumber[] = [];
  records: InputRecord[] = [];
  assumptions: Assumption[] = [];
  versions: ModelVersion[] = [];
  current?: number;
  runs = new Map<string, RunRecord>();
  queries: QueryRecord[] = [];
  messages: Message[];
  scriptEngine?: string;

  constructor(readonly dir: string, systemPrompt: string, readonly disabled = new Set<string>(), readonly variant: Variant = 'structureclaw') {
    if (variant === 'codegen' && disabled.size) throw new Error('codegen cannot be combined with --disable');
    for (const sub of ['inputs', 'models', 'runs']) mkdirSync(path.join(dir, sub), { recursive: true });
    this.ledger = new Ledger(path.join(dir, 'ledger.jsonl'));
    this.log = new CallLog(path.join(dir, 'llm-calls.jsonl'));
    this.messages = [{ role: 'system', content: renderPrompt(systemPrompt, disabled) }];
  }

  /** Explicit web checkpoints leave CLI transcripts and benchmark artifacts unchanged. */
  saveState() {
    const { files, sources, records, assumptions, versions, current, runs, queries, messages } = this;
    const file = path.join(this.dir, 'session.json');
    writeFileSync(`${file}.tmp`, JSON.stringify({ files: [...files], sources, records, assumptions,
      versions, current, runs: [...runs], queries, messages, disabled: [...this.disabled].sort(), variant: this.variant, scriptEngine: this.scriptEngine }));
    renameSync(`${file}.tmp`, file);
  }

  static open(dir: string): Session {
    const state = JSON.parse(readFileSync(path.join(dir, 'session.json'), 'utf8'));
    const session = new Session(dir, '');
    Object.assign(session, state, { files: new Map(state.files), runs: new Map(state.runs), disabled: parseDisabled(state.disabled ?? []) });
    // Resume the append-only writers without restarting their counters.
    const lines = (name: string): Json[] => existsSync(path.join(dir, name))
      ? readFileSync(path.join(dir, name), 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
    Object.assign(session.ledger, { seq: lines('ledger.jsonl').at(-1)?.seq ?? 0 });
    Object.assign(session.log, { logged: lines('llm-calls.jsonl').reduce((sum, line) => sum + line.messagesAdded.length, 0) });
    return session;
  }

  addInput(name: string, file: string) {
    const bytes = readFileSync(file);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const kind = name.endsWith('.json') ? 'json' : IMAGE.test(name) ? 'image' : TEXT.test(name) ? 'text' : 'binary';
    const archived = path.join(this.dir, 'inputs', name);
    mkdirSync(path.dirname(archived), { recursive: true });
    copyFileSync(file, archived);
    this.files.set(name, { name, path: archived, sha256, bytes: bytes.length, kind });
    if (kind === 'json' || kind === 'text') this.index(name, bytes.toString('utf8'));
    this.ledger.add('input', { name, sha256, bytes: bytes.length });
  }

  /** Numbers and named records available for tracing. Text is indexed line by line; a JSON body inside it is indexed as JSON too. */
  private index(name: string, text: string) {
    const json = (candidate: string) => {
      try {
        const parsed = JSON.parse(candidate);
        return parsed !== null && typeof parsed === 'object' ? parsed : undefined;
      } catch {
        return undefined;
      }
    };
    const whole = json(text);
    if (whole) {
      this.sources.push(...numbersInJson(name, whole));
      this.records.push(...recordsInJson(name, whole));
      return;
    }
    this.sources.push(...numbersInText(name, text));
    this.records.push(...recordsInText(name, text));
    const body = text.includes('{') ? json(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) : undefined;
    if (body) {
      this.sources.push(...numbersInJson(name, body));
      this.records.push(...recordsInJson(name, body));
    }
  }

  addUserText(text: string) {
    this.sources.push(...numbersInText(`message:${this.messages.length}`, text));
    this.messages.push({ role: 'user', content: text });
  }

  model(): ModelVersion | undefined {
    return this.versions.find(item => item.version === this.current);
  }

  saveVersion(version: ModelVersion) {
    this.versions.push(version);
    writeFileSync(path.join(this.dir, 'models', `v${version.version}.json`), JSON.stringify(version.model, null, 2));
  }

  /** Each run is written once, as runs/<runId>/run.json.gz, the archive layout the benchmark reads. */
  saveRun(run: RunRecord) {
    const runId = run.archive.runId;
    this.runs.set(runId, run);
    mkdirSync(path.join(this.dir, 'runs', runId));
    writeFileSync(path.join(this.dir, 'runs', runId, 'run.json.gz'), gzipSync(JSON.stringify(run.archive)), { flag: 'wx' });
  }

  saveTranscript() {
    writeFileSync(path.join(this.dir, 'transcript.json'), JSON.stringify(this.messages, null, 1));
  }
}
