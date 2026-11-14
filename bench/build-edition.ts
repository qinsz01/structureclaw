// Builds the formal grading edition from a frozen corpus; paths stay relative to that corpus.
// Usage: tsx bench/build-edition.ts <corpus-dir> <new-output-dir>
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [corpus, output] = process.argv.slice(2).map(p => path.resolve(p));
if (!output) throw Error('Expected <corpus-dir> <new-output-dir>');
const bytes = readFileSync(path.join(corpus, 'manifest.json'));
const manifest = JSON.parse(bytes.toString('utf8'));
const hashes = new Map<string, string>(manifest.files.map((file: { path: string; sha256: string }) => [file.path, file.sha256]));
const references: Record<string, { path: string; sha256: string }> = {};
const ids = new Set<string>();
for (const entry of manifest.cases) for (const turn of entry.turns) {
  const key = `${entry.id}/${turn.id}`;
  if (ids.has(key)) throw Error(`Duplicate turn: ${key}`);
  ids.add(key);
  const relative = turn.private;
  if (typeof relative !== 'string' || path.posix.isAbsolute(relative) || relative.split('/').includes('..') || relative.includes('\\')) {
    throw Error(`Invalid reference path: ${key}`);
  }
  const sha256 = hashes.get(relative);
  if (!sha256 || createHash('sha256').update(readFileSync(path.join(corpus, relative))).digest('hex') !== sha256) {
    throw Error(`Reference hash mismatch: ${key}`);
  }
  references[key] = { path: relative, sha256 };
}
mkdirSync(output, { recursive: false });
writeFileSync(path.join(output, 'manifest.json'), bytes, { flag: 'wx' });
writeFileSync(path.join(output, 'reference-map.json'), JSON.stringify(references, null, 2) + '\n', { flag: 'wx' });
console.log(`${manifest.cases.length} cases, ${ids.size} turns written to ${output}`);
