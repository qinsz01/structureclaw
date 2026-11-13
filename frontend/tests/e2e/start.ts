import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createWebServer } from '../../../src/server.ts';
import { createFakeLlm, TEST_KEY } from '../../../test/fake-llm.ts';

const dataDir = mkdtempSync(path.join(tmpdir(), 'sclaw-browser-'));
const fake = createFakeLlm(async () => { await new Promise(resolve => setTimeout(resolve, 150)); });
await new Promise<void>(resolve => fake.listen(0, '127.0.0.1', resolve));
const server = createWebServer({
  llm: { baseUrl: `http://127.0.0.1:${(fake.address() as { port: number }).port}`, apiKey: TEST_KEY, model: 'fake-browser-model' },
  dataDir, staticDir: path.resolve('out'),
});
server.listen(Number(process.env.SCLAW_E2E_PORT ?? 31515), '127.0.0.1');
function stop() {
  server.closeAllConnections(); fake.closeAllConnections();
  server.close(); fake.close(); rmSync(dataDir, { recursive: true, force: true });
  process.exit(0);
}
process.on('SIGINT', stop); process.on('SIGTERM', stop);
