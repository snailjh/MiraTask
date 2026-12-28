// The server itself, as index.ts starts it: in its own process, or in a child of it after an update by the button.
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp, VERSION } from './app.ts';
import { mkdirSync } from 'node:fs';
import { Backups, makeBackup } from './backup.ts';
import { llmFromEnv } from './llm.ts';
import { isBehind, openDb } from './db.ts';
import { noteMoveIn, settleMoveIn } from './move.ts';
import { updaterFromEnv } from './update.ts';

const port = Number(process.env.PORT ?? 4000);
// Only this computer by default: Cloudflare's tunnel runs here, and others on the network would come in by plain HTTP.
// In Docker it is HOST=0.0.0.0, as the container is reached from outside it.
const hostname = process.env.HOST || '127.0.0.1';
const dataDir = process.env.DATA_DIR ?? './data';

// All of another server, brought in on the first page of this one: put in place before anything opens the database.
const moved = settleMoveIn(dataDir);
if (moved) console.log(`다른 서버에서 가져왔습니다: 보드 ${moved.manifest.boards}개, 카드 ${moved.manifest.cards}개, 파일 ${moved.manifest.files}개`);

// A new version that changes the schema is backed up from first, so that an upgrade can always be taken back. It is
// kept like one made by hand, not thinned out with the daily ones.
if (isBehind(join(dataDir, 'mira.db'))) {
  mkdirSync(join(dataDir, 'backups'), { recursive: true });
  console.log(`업그레이드 전 백업: ${makeBackup(dataDir, join(dataDir, 'backups')).backup.name}`);
}
const db = openDb(join(dataDir, 'mira.db'));
if (moved) noteMoveIn(db, moved.manifest);
const backups = new Backups(dataDir);
// A new release put in place by the button: the service manager starts it when this one stops.
const updater = updaterFromEnv(dataDir, VERSION, () => {
  console.log('새 버전을 받았습니다. 서버를 다시 시작합니다.');
  shutdown();
});
// Stopping is all it takes: launchd and Docker start the server again, which then puts what came in in place.
const app = createApp(db, join(dataDir, 'files'), llmFromEnv(), backups, undefined, undefined, () => {
  console.log('다른 서버의 자료를 받았습니다. 서버를 다시 시작합니다.');
  shutdown();
}, undefined, updater);
backups.start();
updater.start();
app.repeats.start();
app.noticeMail.start();
const refreshCalendars = () => void app.syncCalendars().catch(() => console.error('캘린더 자동 동기화 실패'));
refreshCalendars();
setInterval(refreshCalendars, 60_000).unref();

app.use('/assets/*', async (c, next) => {
  await next();
  if (c.res.ok) c.header('Cache-Control', 'public, max-age=31536000, immutable');
});
app.use('*', serveStatic({ root: './dist' }));
// A part of an older version, asked for by a page left open while this one was put in place: not the page instead,
// which the browser would keep for a year under that name, and which it cannot run.
app.get('/assets/*', (c) => c.text('Not found', 404));
app.get('*', serveStatic({ root: './dist', path: 'index.html' })); // client-side routes

const server = serve({ fetch: app.fetch, port, hostname }, () => console.log(`Mira Task: http://${hostname}:${port}`));

function shutdown() {
  server.close();
  db.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
// Started by index.ts to be watched after an update: it stops with it, also where that is killed outright.
if (process.send) process.on('disconnect', shutdown);
