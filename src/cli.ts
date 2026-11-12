// Runs a benchmark-style case directory (public/t1, public/t2, ...) turn by turn in one session.
// Usage: tsx src/cli.ts <case-dir> [--out <dir>] [--max-calls 30]
// LLM settings come from llm.local.json (or SCLAW_LLM_CONFIG): {"baseUrl", "apiKey", "model", ...}.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Session } from './session.ts';
import { runTurn } from './agent.ts';
import type { LlmConfig } from './llm.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { positionals, values } = parseArgs({ allowPositionals: true, options: { out: { type: 'string' }, 'max-calls': { type: 'string' } } });
const caseDir = positionals[0];
if (!caseDir) throw new Error('Usage: tsx src/cli.ts <case-dir> [--out <dir>] [--max-calls 30]');

const llm: LlmConfig = JSON.parse(readFileSync(process.env.SCLAW_LLM_CONFIG ?? path.join(ROOT, 'llm.local.json'), 'utf8'));
const out = path.resolve(values.out ?? path.join(ROOT, 'runs', `${path.basename(caseDir)}-${new Date().toISOString().replace(/[:.]/g, '-')}`));
const session = new Session(out, readFileSync(path.join(ROOT, 'src/prompt.md'), 'utf8'));
const publicDir = path.join(caseDir, 'public');
const turns = readdirSync(publicDir).filter(name => /^t\d+$/.test(name)).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));

for (const turn of turns) {
  const dir = path.join(publicDir, turn);
  const names = readdirSync(dir).sort();
  for (const name of names) if (name !== 'delivery.md') session.addInput(`${turn}/${name}`, path.join(dir, name));
  const delivery = existsSync(path.join(dir, 'delivery.md')) ? readFileSync(path.join(dir, 'delivery.md'), 'utf8').trim() : '';
  // Same wording the benchmark harness sent to the previous system.
  const message = `Execute the complete issued instructions and requests in ${turn}/task.json with its attached public inputs. `
    + `This is turn ${turn} of this same task. Read the unchanged instruction file and current attachments before acting. `
    + `Current workspace files: ${names.map(name => `${turn}/${name}`).join(', ')}.\n\n${delivery}`;
  const started = Date.now();
  const result = await runTurn(session, llm, message, Number(values['max-calls'] ?? 30));
  const turnDir = path.join(out, 'turns', turn);
  mkdirSync(turnDir, { recursive: true });
  writeFileSync(path.join(turnDir, 'answer.txt'), result.answer);
  writeFileSync(path.join(turnDir, 'result.json'), JSON.stringify({ ...result, answer: undefined, seconds: (Date.now() - started) / 1000 }, null, 2));
  console.log(`${turn}: ${result.llmCalls} LLM calls, ${result.toolCalls} tool calls, ${Math.round((Date.now() - started) / 1000)} s, `
    + `${result.check.quantities} quantities (${result.check.fromQueries} from queries, ${result.check.unbound.length} unbound)`);
}
console.log(`Session: ${out}`);
