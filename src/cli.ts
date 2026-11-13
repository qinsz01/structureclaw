// Runs a benchmark-style case directory (public/t1, public/t2, ...) turn by turn in one session.
// Usage: tsx src/cli.ts <case-dir> [--out <dir>] [--max-calls 30] [--disable evidence,versions]
// LLM settings come from llm.local.json (or SCLAW_LLM_CONFIG): {"baseUrl", "apiKey", "model", ...}.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { codegenRuntime } from './codegen.ts';
import { Session } from './session.ts';
import { runTurn } from './agent.ts';
import { answerJsonText } from './evidence.ts';
import type { LlmConfig } from './llm.ts';
import { parseDisabled, parseVariant, readReference, referenceTopics } from './ablation.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { positionals, values } = parseArgs({ allowPositionals: true, options: { out: { type: 'string' }, 'max-calls': { type: 'string' }, disable: { type: 'string' }, variant: { type: 'string' } } });
const caseDir = positionals[0];
if (!caseDir) throw new Error('Usage: tsx src/cli.ts <case-dir> [--out <dir>] [--max-calls 30] [--variant structureclaw|codegen] [--disable evidence,versions]');

const variant = parseVariant(values.variant);
if (variant === 'codegen' && values.disable !== undefined) throw new Error('codegen cannot be combined with --disable');
const disabled = parseDisabled(values.disable ? values.disable.split(',').map(name => name.trim()) : []);
const llm: LlmConfig = JSON.parse(readFileSync(process.env.SCLAW_LLM_CONFIG ?? path.join(ROOT, 'llm.local.json'), 'utf8'));
const out = path.resolve(values.out ?? path.join(ROOT, 'runs', `${path.basename(caseDir)}-${new Date().toISOString().replace(/[:.]/g, '-')}`));
const maxCalls = Number(values['max-calls'] ?? 30);
const session = new Session(out, readFileSync(path.join(ROOT, variant === 'codegen' ? 'src/prompt-codegen.md' : 'src/prompt.md'), 'utf8'), disabled, variant);
const prompt = String(session.messages[0].content);
// What produced this session (never the API key), so a collection can state its execution specification.
// An installed package has no Git checkout, so its commit is unknown.
const fromGit = existsSync(path.join(ROOT, '.git'));
const git = (...args: string[]) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
writeFileSync(path.join(out, 'settings.json'), JSON.stringify({
  sutCommit: fromGit ? git('rev-parse', 'HEAD') : null, sutDirty: fromGit ? git('status', '--porcelain', '--untracked-files=no') !== '' : null,
  model: llm.model, endpointHost: new URL(llm.baseUrl).host, maxTokens: llm.maxTokens ?? null, extraBody: llm.extraBody ?? null, maxCallsPerTurn: maxCalls,
  variant, disabled: [...disabled], promptSha256: sha(prompt), skillsSha256: sha(referenceTopics(disabled, variant).sort().map(topic => readReference(topic, disabled, variant)).join('\n')),
  startedAt: new Date().toISOString(),
}, null, 2));
const publicDir = path.join(caseDir, 'public');
const turns = readdirSync(publicDir).filter(name => /^t\d+$/.test(name)).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
let engine: string | undefined;

for (const turn of turns) {
  const dir = path.join(publicDir, turn);
  // Files in sub-folders (such as a drawing set) keep their relative path in the name.
  const names = (readdirSync(dir, { recursive: true }) as string[]).filter(name => statSync(path.join(dir, name)).isFile())
    .map(name => name.split(path.sep).join('/')).sort();
  for (const name of names) if (name !== 'delivery.md') session.addInput(`${turn}/${name}`, path.join(dir, name));
  const delivery = existsSync(path.join(dir, 'delivery.md')) ? readFileSync(path.join(dir, 'delivery.md'), 'utf8').trim() : '';
  // Same wording the benchmark harness sent to the previous system.
  let message = `Execute the complete issued instructions and requests in ${turn}/task.json with its attached public inputs. `
    + `This is turn ${turn} of this same task. Read the unchanged instruction file and current attachments before acting. `
    + `Current workspace files: ${names.map(name => `${turn}/${name}`).join(', ')}.\n\n${delivery}`;
  const started = Date.now();
  const runsBefore = new Set(session.runs.keys());
  const written = path.join(out, 'work', 'answer.json');
  const writtenBefore = existsSync(written) ? readFileSync(written, 'utf8') : undefined;
  if (variant === 'codegen') engine = JSON.parse(readFileSync(path.join(dir, 'task.json'), 'utf8')).engine ?? engine;
  const commercial = variant === 'codegen' && /^(pkpm|yjk)$/i.test(engine ?? '');
  if (variant === 'codegen') session.scriptEngine = engine;
  const runtime = variant === 'codegen' ? codegenRuntime(engine) : undefined;
  if (commercial && runtime?.docs) message += `\n\nUse the task's ${engine} official Python interface. Official vendor documentation is in ${runtime.docs}; run_python can search it via SCLAW_VENDOR_DOCS. Follow the vendor's setup instructions. Run scripts with the configured vendor Python.`;
  const blocked = runtime?.problem;
  const result = blocked
    ? { status: 'blocked_configuration', reason: blocked, answer: '', check: { quantities: 0, fromQueries: 0, unbound: [] }, llmCalls: 0, toolCalls: 0, budgetExhausted: false }
    : await runTurn(session, llm, message, maxCalls);
  if (blocked) session.ledger.add('blocked_configuration', { turn, engine, variant, reason: blocked });
  const turnDir = path.join(out, 'turns', turn);
  mkdirSync(turnDir, { recursive: true });
  writeFileSync(path.join(turnDir, 'answer.txt'), result.answer);
  // The delivery format is one JSON object; keep its exact text when the reply wraps it in prose.
  // A task may instead name an answer file, which a script writes to the work folder during the turn.
  let json = answerJsonText(result.answer);
  let answerSource = json === undefined ? undefined : 'final message';
  // Compared by content: file times on a network share are not reliable against this clock.
  const text = existsSync(written) ? readFileSync(written, 'utf8') : undefined;
  if (!blocked && !disabled.has('scripting') && json === undefined && text !== undefined && text !== writtenBefore) {
    if (answerJsonText(text) === text.trim()) [json, answerSource] = [text.trim(), 'work/answer.json'];
  }
  if (json !== undefined) writeFileSync(path.join(turnDir, 'answer.json'), json);
  session.ledger.add('delivery', { turn, answerSource: answerSource ?? 'none' });
  const runIds = [...session.runs.keys()].filter(id => !runsBefore.has(id));
  writeFileSync(path.join(turnDir, 'result.json'), JSON.stringify({ ...result, answer: undefined, answerSource, runIds, seconds: (Date.now() - started) / 1000 }, null, 2));
  console.log(`${turn}: ${result.llmCalls} LLM calls, ${result.toolCalls} tool calls, ${Math.round((Date.now() - started) / 1000)} s, `
    + (blocked ? `blocked_configuration (${blocked})` : `${result.check.quantities} quantities (${result.check.fromQueries} from queries, ${result.check.unbound.length} unbound)`));
}
console.log(`Session: ${out}`);
