// Starts Mira Task. The first start of a version that the Update button put in place is watched by launcher.ts, which
// puts the version before back where the new one does not answer; every other start is the server itself, as before.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pendingUpdate, superviseUpdate } from './launcher.ts';

const dataDir = process.env.DATA_DIR ?? './data';
const pending = pendingUpdate(dataDir);
if (!pending) {
  await import('./main.ts');
} else {
  const appDir = fileURLToPath(new URL('..', import.meta.url));
  const port = Number(process.env.PORT ?? 4000);
  const host = !process.env.HOST || ['0.0.0.0', '::'].includes(process.env.HOST) ? '127.0.0.1' : process.env.HOST;
  const base = `http://${host.includes(':') ? `[${host}]` : host}:${port}`;
  /** The version that answers, where it also serves the page just built, as install.sh checks. */
  const answering = async () => {
    const health = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json() as Promise<{ ok?: boolean; version?: string }>);
    if (!health.ok) return null;
    const asset = /assets\/index-[^"]*\.js/.exec(readFileSync(join(appDir, 'dist', 'index.html'), 'utf8'))?.[0];
    const page = await fetch(`${base}/`, { signal: AbortSignal.timeout(3000) }).then((r) => r.text());
    return asset && page.includes(asset) ? health.version ?? null : null;
  };
  const command = [process.execPath, ...process.execArgv, fileURLToPath(new URL('./main.ts', import.meta.url))];
  process.exitCode = await superviseUpdate(pending, { dataDir, appDir, command, answering });
}
