import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';
import { SCHEMA } from '../server/db.ts';
import { pendingFile, pendingUpdate, PREVIOUS_DIST } from '../server/launcher.ts';
import { inWindow, isNewer, notesOf, QUIET, type Runner, SIGNERS, startAutoUpdate, Updater, type UpdaterOptions, updateIsDue } from '../server/update.ts';
import type { AuditEntry, UpdateStatus } from '../shared/types.ts';
import { removeTemp } from './temp.ts';

const temp = mkdtempSync(join(tmpdir(), 'mira-update-'));
after(() => removeTemp(temp));
const admin = { name: '관리자', email: 'admin@example.com', password: 'password-1' };

/** A server with an updater that asks a GitHub of its own and runs nothing for real: what it would run is kept. */
async function setup(o: Partial<UpdaterOptions> & { release?: object | number; answers?: Record<string, string | Error> } = {}) {
  const appDir = mkdtempSync(join(temp, 'app-'));
  mkdirSync(join(appDir, '.git'));
  mkdirSync(join(appDir, 'dist'));
  writeFileSync(join(appDir, 'dist', 'index.html'), 'the page of 0.1.1');
  const dataDir = mkdtempSync(join(temp, 'data-'));
  const db = openDb(join(dataDir, 'mira.db'));
  const ran: string[] = [];
  const run: Runner = async (command, args) => {
    const line = [command, ...args].join(' ');
    ran.push(line);
    const answer = o.answers?.[line] ?? (line === 'git remote get-url origin' ? 'https://github.com/snailjh/MiraTask.git' : line === 'git rev-parse HEAD' ? 'abc123' : '');
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const asked: string[] = [];
  let restarted = 0;
  const release = o.release ?? { tag_name: 'v0.2.0', html_url: 'https://github.com/snailjh/MiraTask/releases/tag/v0.2.0', body: '- New things', published_at: '2027-01-05T00:00:00Z' };
  const updater = new Updater({
    version: '0.1.1', appDir, dataDir, supervised: true, run, restart: () => restarted++,
    fetch: (async (url: string) => {
      asked.push(String(url));
      return typeof release === 'number' ? new Response('', { status: release }) : Response.json(release);
    }) as typeof fetch,
    ...o,
  });
  const app = createApp(db, join(dataDir, 'files'), undefined, undefined, null, null, undefined, undefined, updater);
  const client = () => {
    let cookie = '';
    return async (method: string, path: string, body?: unknown) => {
      const res = await app.request(`/api${path}`, { method, headers: { 'x-mira': '1', cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      const set = res.headers.getSetCookie()[0];
      if (set) cookie = set.split(';')[0];
      return { status: res.status, data: await res.json() as any };
    };
  };
  const call = client();
  await call('POST', '/setup', admin);
  return { call, client, ran, asked, updater, appDir, dataDir, db, restarts: () => restarted };
}
/** Until the update stops, by restarting or failing. */
async function settled(call: Awaited<ReturnType<typeof setup>>['call']) {
  for (let i = 0; i < 100; i++) {
    const s = (await call('GET', '/update')).data as UpdateStatus;
    if (s.applying?.error || s.applying?.step === 'restart') return s;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('the update did not stop');
}

test('versions are told apart by their numbers', () => {
  assert.equal(isNewer('0.2.0', '0.1.1'), true);
  assert.equal(isNewer('v0.1.10', '0.1.9'), true);
  assert.equal(isNewer('0.1.1', '0.1.1'), false);
  assert.equal(isNewer('0.1.0', '0.1.1'), false);
  assert.equal(isNewer('nightly', '0.1.1'), false);
});

test('the notes of a release are split by language, and the English stays without the comments', () => {
  const body = '\n- New things\n\n<!-- notes:ko\n\n- 새로운 것\n-->\n\n<!-- notes:ja\n- 新しいもの\n-->\n<!-- notes:xx\n- other\n-->\n<!-- a comment of its own -->';
  const { notes, notesIn } = notesOf(body);
  assert.equal(notes, '- New things\n\n<!-- a comment of its own -->');
  assert.deepEqual(notesIn, { ko: '- 새로운 것', ja: '- 新しいもの' });
  assert.deepEqual(notesOf('- Only English\r\n'), { notes: '- Only English', notesIn: {} });
});

test('the 슈퍼관리자 is told of a new release on GitHub, and nobody else asks', async () => {
  const { call, client, asked } = await setup();
  const before = (await call('GET', '/update')).data as UpdateStatus;
  assert.deepEqual([before.current, before.latest, before.isNewer, before.how], ['0.1.1', null, false, 'button']);
  const checked = (await call('POST', '/update/check')).data as UpdateStatus;
  assert.deepEqual(asked, ['https://api.github.com/repos/snailjh/MiraTask/releases/latest']);
  assert.equal(checked.latest?.version, '0.2.0');
  assert.equal(checked.latest?.notes, '- New things');
  assert.equal(checked.isNewer, true);
  assert.ok(checked.checkedAt);
  // Another account of the team is not shown it, and cannot start it.
  const mate = client();
  const { token } = (await call('POST', '/invites')).data;
  await mate('POST', `/invites/${token}`, { name: '팀원', email: 'member@example.com', password: 'password-2' });
  assert.equal((await mate('GET', '/update')).status, 403);
  assert.equal((await mate('POST', '/update')).status, 403);
});

test('a release no newer, or GitHub not answering, is said so', async () => {
  const same = await setup({ release: { tag_name: 'v0.1.1', html_url: '', body: '' } });
  const s = (await same.call('POST', '/update/check')).data as UpdateStatus;
  assert.deepEqual([s.isNewer, s.failed], [false, false]);
  assert.equal((await same.call('POST', '/update')).status, 409);
  const down = await setup({ release: 503 });
  assert.equal(((await down.call('POST', '/update/check')).data as UpdateStatus).failed, true);
  const off = await setup({ checks: false });
  assert.equal(((await off.call('GET', '/update')).data as UpdateStatus).checks, false);
  assert.equal((await off.call('POST', '/update/check')).status, 409);
  assert.deepEqual(off.asked, []);
});

test('the button backs up, takes the code of the release, installs and builds it, and has the service start it', async () => {
  const { call, ran, appDir, dataDir, restarts } = await setup();
  await call('POST', '/update/check');
  assert.equal((await call('POST', '/update')).status, 202);
  const s = await settled(call);
  assert.equal(s.applying?.step, 'restart');
  assert.equal(s.applying?.error, null);
  assert.deepEqual(ran.filter((l) => !/status --porcelain|remote get-url/.test(l)), [
    'git rev-parse HEAD',
    'git fetch --force --tags origin',
    'git merge --ff-only refs/tags/v0.2.0',
    'npm ci --no-audit --no-fund',
    'npm run build',
  ]);
  assert.equal(readdirSync(join(dataDir, 'backups')).length, 1, 'a backup first');
  // How to go back, for the first start of the new version to be watched by: the code, the data, and the page.
  const pending = pendingUpdate(dataDir)!;
  assert.deepEqual([pending.from, pending.fromVersion, pending.to, pending.schema], ['abc123', '0.1.1', '0.2.0', SCHEMA]);
  assert.ok(pending.backup && existsSync(pending.backup));
  assert.equal(readFileSync(join(appDir, PREVIOUS_DIST, 'index.html'), 'utf8'), 'the page of 0.1.1');
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(restarts(), 1);
  assert.ok(((await call('GET', '/audit')).data as AuditEntry[]).some((e) => e.action === 'update' && e.detail === '0.1.1 → 0.2.0'));
});

test('a build that fails puts the code that runs back, and the server goes on', async () => {
  const { call, ran, appDir, dataDir, restarts } = await setup({ answers: { 'npm run build': new Error('npm run build\nvite: error') } });
  await call('POST', '/update/check');
  await call('POST', '/update');
  const s = await settled(call);
  assert.equal(s.applying?.step, 'build');
  assert.match(s.applying?.error ?? '', /vite: error/);
  assert.ok(ran.includes('git reset --keep abc123'));
  assert.equal(ran.filter((l) => l === 'npm ci --no-audit --no-fund').length, 2, 'the packages of the version that runs again');
  // Its page is the one kept, not built again, and nothing is left for a start to watch.
  assert.equal(ran.filter((l) => l === 'npm run build').length, 1);
  assert.equal(readFileSync(join(appDir, 'dist', 'index.html'), 'utf8'), 'the page of 0.1.1');
  assert.equal(existsSync(pendingFile(dataDir)), false);
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(restarts(), 0);
  // It may be tried again.
  assert.equal((await call('POST', '/update')).status, 202);
});

test('where the button cannot update, it says how it is done', async () => {
  const docker = await setup({ install: 'docker' });
  assert.equal(((await docker.call('GET', '/update')).data as UpdateStatus).how, 'docker');
  const fork = await setup({ answers: { 'git remote get-url origin': 'git@github.com:someone/fork.git' } });
  assert.deepEqual(((await fork.call('GET', '/update')).data as UpdateStatus).reason, 'remote');
  const ssh = await setup({ answers: { 'git remote get-url origin': 'git@github.com:SnailJH/MiraTask.git' } });
  assert.equal(((await ssh.call('GET', '/update')).data as UpdateStatus).how, 'button', 'the same repository by ssh');
  const changed = await setup({ answers: { 'git status --porcelain --untracked-files=no': ' M server/app.ts' } });
  assert.equal(((await changed.call('GET', '/update')).data as UpdateStatus).reason, 'changed');
  await changed.call('POST', '/update/check');
  assert.equal((await changed.call('POST', '/update')).status, 409);
  const loose = await setup({ supervised: false });
  assert.equal(((await loose.call('GET', '/update')).data as UpdateStatus).reason, 'service');
  // On Windows, by install.ps1 again, with the commands of PowerShell; and so for Docker there, as install-docker.ps1 says.
  const windows = (await (await setup({ windows: true })).call('GET', '/update')).data as UpdateStatus;
  assert.deepEqual([windows.how, windows.reason, windows.shell], ['manual', 'windows', 'powershell']);
  assert.equal((((await docker.call('GET', '/update')).data) as UpdateStatus).shell, 'sh');
  const dockerOnWindows = (await (await setup({ install: 'docker', shell: 'powershell' })).call('GET', '/update')).data as UpdateStatus;
  assert.deepEqual([dockerOnWindows.how, dockerOnWindows.shell], ['docker', 'powershell']);
});

test('an update by itself: in the hours chosen, also across midnight, nobody at work, and not a version that went back', () => {
  assert.deepEqual([inWindow(3, 3, 5), inWindow(4, 3, 5), inWindow(5, 3, 5), inWindow(2, 3, 5)], [true, true, false, false]);
  assert.deepEqual([inWindow(23, 23, 2), inWindow(1, 23, 2), inWindow(2, 23, 2), inWindow(12, 23, 2)], [true, true, false, false]);
  const s = { releaseNotice: false, autoUpdate: true, from: 3, to: 5 };
  const status = { how: 'button', isNewer: true, latest: { version: '0.2.0' }, applying: null, verifying: null, lastUpdate: null } as never as Parameters<typeof updateIsDue>[1];
  const quiet = { hour: 3, quietFor: QUIET };
  assert.equal(updateIsDue(s, status, quiet), true);
  assert.equal(updateIsDue({ ...s, autoUpdate: false }, status, quiet), false, 'not chosen');
  assert.equal(updateIsDue(s, status, { hour: 9, quietFor: QUIET }), false, 'out of the hours');
  assert.equal(updateIsDue(s, status, { hour: 3, quietFor: QUIET - 1 }), false, 'someone at work');
  assert.equal(updateIsDue(s, { ...status, how: 'docker' }, quiet), false, 'not by the button');
  assert.equal(updateIsDue(s, { ...status, isNewer: false }, quiet), false, 'nothing new');
  assert.equal(updateIsDue(s, { ...status, lastUpdate: { version: '0.2.0', from: '0.1.1', ok: false, restoredData: false, error: null, at: '' } }, quiet), false, 'went back before');
  assert.equal(updateIsDue(s, { ...status, lastUpdate: { version: '0.1.9', from: '0.1.1', ok: false, restoredData: false, error: null, at: '' } }, quiet), true, 'another one did');
});

test('the 슈퍼관리자 chooses the notice of a new version and an update by itself, which is kept and logged', async () => {
  const { call, client } = await setup();
  assert.deepEqual(((await call('GET', '/update')).data as UpdateStatus).settings, { releaseNotice: false, autoUpdate: false, from: 3, to: 5 });
  const changed = (await call('PATCH', '/update/settings', { releaseNotice: true, autoUpdate: true, from: 23, to: 2 })).data as UpdateStatus;
  assert.deepEqual(changed.settings, { releaseNotice: true, autoUpdate: true, from: 23, to: 2 });
  assert.deepEqual(((await call('GET', '/update')).data as UpdateStatus).settings, changed.settings);
  assert.equal((await call('PATCH', '/update/settings', { to: 23 })).status, 400, 'no hours between');
  assert.equal((await call('PATCH', '/update/settings', { from: 24 })).status, 400);
  const mate = client();
  const { token } = (await call('POST', '/invites')).data;
  await mate('POST', `/invites/${token}`, { name: '팀원', email: 'member@example.com', password: 'password-2' });
  assert.equal((await mate('PATCH', '/update/settings', { autoUpdate: false })).status, 403);
  const log = ((await call('GET', '/audit')).data as AuditEntry[]).filter((e) => e.action === 'feature').map((e) => e.detail);
  assert.deepEqual(log.sort(), ['autoUpdate on 23-2', 'releaseNotice on']);
});

test('with release-signers, the tag is checked before the code moves to it, and one not signed is not taken', async () => {
  const signed = await setup({ answers: { 'git cat-file tag v0.2.0': 'object abc\n-----BEGIN SSH SIGNATURE-----\n...' } });
  writeFileSync(join(signed.appDir, SIGNERS), 'mira-task-release namespaces="git" ssh-ed25519 AAAA\n');
  await signed.call('POST', '/update/check');
  await signed.call('POST', '/update');
  assert.equal((await settled(signed.call)).applying?.error, null);
  const order = signed.ran.filter((l) => /fetch|cat-file|verify-tag|merge/.test(l)).map((l) => l.replace(/allowedSignersFile=\S+/, 'allowedSignersFile=…'));
  assert.deepEqual(order, [
    'git fetch --force --tags origin',
    'git cat-file tag v0.2.0',
    'git -c gpg.format=ssh -c gpg.ssh.allowedSignersFile=… -c gpg.minTrustLevel=fully verify-tag v0.2.0',
    'git merge --ff-only refs/tags/v0.2.0',
  ]);
  const forged = await setup({ answers: { 'git cat-file tag v0.2.0': 'object abc\ntag v0.2.0\n\nno signature' } });
  writeFileSync(join(forged.appDir, SIGNERS), 'mira-task-release namespaces="git" ssh-ed25519 AAAA\n');
  await forged.call('POST', '/update/check');
  await forged.call('POST', '/update');
  const s = await settled(forged.call);
  assert.match(s.applying?.error ?? '', /v0\.2\.0의 서명이/);
  assert.ok(!forged.ran.some((l) => l.startsWith('git merge')), 'the code stays');
  assert.ok(!forged.ran.some((l) => l.startsWith('npm')));
  assert.equal(forged.restarts(), 0);
});

test('in the hours chosen, with nobody at work, the server asks GitHub and updates by itself', async () => {
  const { call, ran, updater, db, restarts } = await setup();
  const hour = new Date().getHours();
  await call('PATCH', '/update/settings', { autoUpdate: true, from: hour, to: (hour + 1) % 24 });
  // Someone changed something just now: it waits.
  let last = Date.now();
  const said: string[] = [];
  const x = { get: (sql: string, ...args: never[]) => db.prepare(sql).get(...args), audit: (_: null, __: string, ___: null, detail: string) => said.push(detail) };
  const stop = startAutoUpdate(x as never, updater, () => last, 20);
  await new Promise((r) => setTimeout(r, 120));
  assert.ok(!ran.some((l) => l.startsWith('git fetch')), 'not while someone is at work');
  last = 0;
  for (let i = 0; i < 150 && !restarts(); i++) await new Promise((r) => setTimeout(r, 20));
  stop();
  assert.ok(ran.includes('git merge --ff-only refs/tags/v0.2.0'), ran.join('\n'));
  assert.equal(restarts(), 1);
  assert.deepEqual(said, ['0.1.1 → 0.2.0 auto'], 'logged as done by itself');
});
