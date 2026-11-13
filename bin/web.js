import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { createWebServer } from '../src/server.ts';
const server = createWebServer({ dataDir: process.env.SCLAW_WEB_DATA, staticDir: process.env.SCLAW_WEB_STATIC });
const port = Number(process.env.SCLAW_WEB_PORT);
server.listen(port, '127.0.0.1', () => {
  writeFileSync(path.join(process.env.SCLAW_DATA_DIR, 'server.pid'), JSON.stringify({ pid: process.pid, port, ready: true }), { mode: 0o600 });
  console.log(`StructureClaw: http://127.0.0.1:${port}`);
});
