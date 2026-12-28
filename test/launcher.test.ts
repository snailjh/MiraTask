import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { lastResult, type Pending, pendingFile, pendingUpdate, PREVIOUS_DIST, superviseUpdate } from '../server/launcher.ts';
import { removeTemp } from './temp.ts';

// The first start of a version put in place by the Update button: kept where it answers as that version and keeps
// running, else the version before is put back. A small program stands in for the server, and says it answers by a file.
const temps: string[] = [];
after(() => temps.forEach(removeTemp));

const SERVER = `
const [mode, answer, version] = process.argv.slice(2);
const fs = require('node:fs');
const say = (v) => fs.writeFileSync(answer, v);
if (mode === 'crash') { console.error('boom: the new version could not start'); process.exit(3); }
if (mode === 'wrong') say('0.1.0');
else say(version);
// Kept running past its first minute, which is 0.6 s here; or stopped in it, after the answer was seen at 1 s.
if (mode === 'late') setTimeout(() => process.exit(4), 1300);
if (mode === 'good') setTimeout(() => process.exit(0), 2000);
setInterval(() => {}, 1000);
`;

function setup(mode: 'good' | 'crash' | 'wrong' | 'late', pendingOver: Partial<Pending> = {}, runs: Record<string, 'fail'> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'mira-launcher-'));
  temps.push(root);
  const [appDir, dataDir] = [join(root, 'app'), join(root, 'data')];
  mkdirSync(join(appDir, 'dist'), { recursive: true });
  mkdirSync(dataDir);
  writeFileSync(join(appDir, 'dist', 'index.html'), 'new');
  mkdirSync(join(appDir, PREVIOUS_DIST));
  writeFileSync(join(appDir, PREVIOUS_DIST, 'index.html'), 'old');
  const script = join(root, 'server.cjs');
  writeFileSync(script, SERVER);
  const answer = join(root, 'answer');
  const pending: Pending = { from: 'abc123', fromVersion: '0.1.0', to: '0.2.0', schema: 3, backup: null, at: new Date().toISOString(), ...pendingOver };
  writeFileSync(pendingFile(dataDir), JSON.stringify(pending));
  const ran: string[] = [];
  const go = () => superviseUpdate(pendingUpdate(dataDir)!, {
    dataDir, appDir,
    command: [process.execPath, script, mode, answer, '0.2.0'],
    answering: async () => (existsSync(answer) ? readFileSync(answer, 'utf8') : null),
    run: async (command, args) => {
      const line = `${command} ${args.join(' ')}`;
      ran.push(line);
      if (Object.entries(runs).some(([start]) => line.startsWith(start))) throw new Error(`${line} failed`);
      return '';
    },
    answerWithin: 2500, probation: 600, log: () => {},
  });
  return { appDir, dataDir, ran, go };
}

test('a new version that answers as itself and keeps running is kept, and what was left to go back goes', async () => {
  const { appDir, dataDir, ran, go } = setup('good');
  assert.equal(await go(), 0);
  assert.deepEqual(ran, []);
  assert.equal(pendingUpdate(dataDir), null);
  assert.equal(existsSync(join(appDir, PREVIOUS_DIST)), false);
  assert.deepEqual([lastResult(dataDir)?.ok, lastResult(dataDir)?.version, lastResult(dataDir)?.from], [true, '0.2.0', '0.1.0']);
});

test('the pending file says when the new version answered and how long it is watched, for the update screen', async () => {
  const { dataDir, go } = setup('good');
  const running = go();
  let seen: Pending | null = null;
  while (!seen?.answeredAt) { await new Promise((r) => setTimeout(r, 50)); seen = pendingUpdate(dataDir); if (!seen) break; }
  assert.equal(seen?.probation, 600);
  assert.ok(Date.parse(seen!.answeredAt!) <= Date.now());
  assert.equal(await running, 0);
});

test('a new version that stops before it answers is put back: the code, the page kept, and why, with what it said', async () => {
  const { appDir, dataDir, ran, go } = setup('crash');
  assert.equal(await go(), 1);
  // The same package-lock.json in both: no npm ci, and the page of the version before without building.
  assert.deepEqual(ran, ['git reset --keep abc123', 'git diff --quiet abc123 refs/tags/v0.2.0 -- package-lock.json']);
  assert.equal(readFileSync(join(appDir, 'dist', 'index.html'), 'utf8'), 'old');
  assert.equal(pendingUpdate(dataDir), null);
  const result = lastResult(dataDir)!;
  assert.deepEqual([result.ok, result.restoredData], [false, false]);
  assert.match(result.error!, /응답하기 전에 멈췄습니다\(종료 코드 3\)/);
  assert.match(result.error!, /boom: the new version could not start/);
});

test('a new version that does not answer as itself in time is put back, with other packages and a page built again', async () => {
  const { appDir, dataDir, ran, go } = setup('wrong', {}, { 'git diff': 'fail' });
  // Where no page of the version before was kept, it is built.
  removeTemp(join(appDir, PREVIOUS_DIST));
  assert.equal(await go(), 1);
  assert.deepEqual(ran, ['git reset --keep abc123', 'git diff --quiet abc123 refs/tags/v0.2.0 -- package-lock.json', 'npm ci --no-audit --no-fund', 'npm run build']);
  assert.match(lastResult(dataDir)!.error!, /3초 안에 0\.2\.0\(으\)로 응답하지 않았습니다/);
});

test('a new version that answers and then stops in its first minute is put back too', async () => {
  const { dataDir, go } = setup('late');
  assert.equal(await go(), 1);
  assert.match(lastResult(dataDir)!.error!, /시작한 뒤 1초 안에 멈췄습니다\(종료 코드 4\)/);
});

test('a version started three times without being checked goes back without a fourth try', async () => {
  const { dataDir, ran, go } = setup('good', { starts: 3 });
  assert.equal(await go(), 1);
  assert.equal(ran[0], 'git reset --keep abc123');
  assert.match(lastResult(dataDir)!.error!, /3번 시작했지만/);
});

test('a database that the new version changed goes back to the backup from before the update, which was kept', async () => {
  const schema = (path: string) => (new DatabaseSync(path, { readOnly: true }).prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  const make = (path: string, version: number, note: string) => {
    const db = new DatabaseSync(path);
    db.exec(`CREATE TABLE users (id TEXT); INSERT INTO users VALUES ('${note}'); PRAGMA user_version = ${version}`);
    db.close();
  };
  const root = mkdtempSync(join(tmpdir(), 'mira-launcher-db-'));
  temps.push(root);
  const backup = join(root, 'before.db');
  make(backup, 3, 'before');
  const { dataDir, go } = setup('crash', { backup });
  make(join(dataDir, 'mira.db'), 5, 'after');
  assert.equal(await go(), 1);
  assert.equal(lastResult(dataDir)!.restoredData, true, lastResult(dataDir)!.error!);
  assert.equal(schema(join(dataDir, 'mira.db')), 3);
  // How it was, kept as a backup before it was put back.
  assert.equal(existsSync(join(dataDir, 'backups')), true);
});
