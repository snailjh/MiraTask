import { z } from 'zod';
import { cpSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isLanguage, type Language } from '../shared/locales.ts';
import type { UpdateSettings, UpdateStatus, UpdateStep } from '../shared/types.ts';
import { makeBackup } from './backup.ts';
import { type App, fail } from './core.ts';
import type { Ctx } from './ctx.ts';
import { SCHEMA } from './db.ts';
import { lastResult, type Pending, pendingFile, pendingUpdate, PREVIOUS_DIST, resultFile, type Runner, runIn } from './launcher.ts';

export type { Runner };
/** What the updater knows; the choices of the 슈퍼관리자 are kept in the database, and added by the routes. */
type Known = Omit<UpdateStatus, 'settings'>;

export interface UpdaterOptions {
  /** The version running, as package.json says. */
  version: string;
  /** The folder of Mira Task, a git checkout where it was installed with git clone. */
  appDir?: string;
  dataDir: string;
  /** owner/name on GitHub, whose newest release is looked for: UPDATE_REPO. */
  repo?: string;
  /** Where to ask for the newest release instead of GitHub's API: UPDATE_URL, for a mirror. */
  url?: string;
  /** False where UPDATE_CHECK=off: nothing is asked of GitHub. */
  checks?: boolean;
  /** How the server was put in place: docker in the image, or as found. */
  install?: string;
  /** Whether a service manager starts the server again when it stops. */
  supervised?: boolean;
  /** Windows, where a server runs by install.ps1's Scheduled Task and is not updated by the button. */
  windows?: boolean;
  /** Whose commands the page shows: PowerShell's on Windows, also for a Docker install made by install-docker.ps1. */
  shell?: 'sh' | 'powershell';
  fetch?: typeof fetch;
  run?: Runner;
  /** Stops the server, for the service manager to start the new version. */
  restart?: () => void;
}

const HOURS = 3600_000;
/** 1.2.10 after 1.2.9; what is not a version is older than any. */
export function isNewer(version: string, than: string) {
  const parts = (v: string) => v.replace(/^v/, '').split(/[.+-]/).slice(0, 3).map((n) => Number(n));
  const [a, b] = [parts(version), parts(than)];
  if (a.some(Number.isNaN)) return false;
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
}
/**
 * The notes of a release, and those in other languages: the release workflow puts each part of docs/changelog in the
 * body as a comment, `<!-- notes:ko` on a line, the notes, and `-->`, which GitHub does not show.
 */
export function notesOf(body: string): { notes: string; notesIn: Partial<Record<Language, string>> } {
  const notesIn: Partial<Record<Language, string>> = {};
  const notes = body.replace(/\r/g, '').replace(/<!--[ \t]*notes:([a-z]{2})[ \t]*\n([\s\S]*?)-->\n?/g, (_, language: string, text: string) => {
    if (isLanguage(language)) notesIn[language] = text.trim().slice(0, 20_000);
    return '';
  });
  return { notes: notes.replace(/\n{3,}/g, '\n\n').trim().slice(0, 20_000), notesIn };
}

/** owner/name of a remote's address, in lower case, so that an https and an ssh address of one repository are alike. */
/** The keys that sign the tags of releases, one per line as ssh-keygen's allowed signers: in the folder of the app. */
export const SIGNERS = 'release-signers';

/**
 * That the tag of `version` is signed by a key of release-signers as the version that runs has it, so that a release
 * put on GitHub by someone who got in there is not taken: it is checked before the code moves to the tag, and a new
 * version that changes the file changes it only for the releases after it. The signature has to be SSH's, from a key
 * named in the file; git verify-tag says no otherwise, and a GPG signature is held to a key trusted fully. Without the
 * file, as in a fork that took it out, nothing is asked.
 */
export async function verifyTag(run: Runner, appDir: string, version: string) {
  const signers = join(appDir, SIGNERS);
  if (!existsSync(signers)) return;
  const tag = `v${version}`;
  try {
    const raw = await run('git', ['cat-file', 'tag', tag]);
    if (!raw.includes('-----BEGIN SSH SIGNATURE-----')) throw new Error(`${tag}: no SSH signature`);
    await run('git', ['-c', 'gpg.format=ssh', '-c', `gpg.ssh.allowedSignersFile=${signers}`, '-c', 'gpg.minTrustLevel=fully', 'verify-tag', tag]);
  } catch (e) {
    throw new Error(`${tag}의 서명이 이 서버가 믿는 키(${SIGNERS})와 맞지 않아 설치하지 않았습니다. GitHub의 릴리스가 Mira Task가 만든 것이 아닐 수 있습니다.\n${(e as Error).message}`);
  }
}

const repoOf = (address: string) =>
  address.trim().replace(/\.git$/, '').replace(/^(?:https?:\/\/|ssh:\/\/)?(?:[^@/]+@)?github\.com[:/]/i, '').toLowerCase();

/**
 * Looks for a new release of Mira Task on GitHub twice a day, for the 슈퍼관리자 to see, and puts it in place where the
 * server was installed with git clone and runs as a service: the code of the release, then the packages and the page,
 * after a backup; the service then starts the new version. Elsewhere it says how it is done by hand.
 */
export class Updater {
  readonly version: string;
  private readonly o: UpdaterOptions;
  private readonly appDir: string;
  private readonly run: Runner;
  private latest: UpdateStatus['latest'] = null;
  private checkedAt: string | null = null;
  private failed = false;
  private applying: UpdateStatus['applying'] = null;
  private way: Pick<UpdateStatus, 'how' | 'reason'> | null = null;
  private timer: NodeJS.Timeout | undefined;

  constructor(o: UpdaterOptions) {
    this.o = o;
    this.version = o.version;
    this.appDir = o.appDir ?? fileURLToPath(new URL('..', import.meta.url));
    this.run = o.run ?? runIn(this.appDir);
  }

  get checks() { return this.o.checks !== false; }

  start() {
    if (!this.checks) return;
    const check = () => void this.check().catch(() => {});
    setTimeout(check, 60_000).unref();
    this.timer = setInterval(check, 12 * HOURS);
    this.timer.unref();
  }

  /** How this server is updated: by the button, by install-docker.sh, or by hand, and why not by the button. */
  private async how(): Promise<Pick<UpdateStatus, 'how' | 'reason'>> {
    if (this.way) return this.way;
    const found = await (async (): Promise<Pick<UpdateStatus, 'how' | 'reason'>> => {
      if (this.o.install === 'docker') return { how: 'docker', reason: null };
      if (this.o.windows) return { how: 'manual', reason: 'windows' };
      if (!existsSync(join(this.appDir, '.git'))) return { how: 'manual', reason: 'git' };
      const remote = await this.run('git', ['remote', 'get-url', 'origin']).catch(() => '');
      if (repoOf(remote) !== repoOf(this.repo)) return { how: 'manual', reason: 'remote' };
      if (!this.o.supervised) return { how: 'manual', reason: 'service' };
      return { how: 'button', reason: null };
    })();
    this.way = found;
    return found;
  }

  private get repo() { return this.o.repo || 'snailjh/MiraTask'; }

  async status(): Promise<Known> {
    let way = await this.how();
    // Whether files of the folder were changed is asked each time: they may be put back.
    if (way.how === 'button' && !this.applying) {
      const changed = await this.run('git', ['status', '--porcelain', '--untracked-files=no']).catch(() => 'unknown');
      if (changed) way = { how: 'manual', reason: 'changed' };
    }
    return {
      current: this.version,
      checks: this.checks,
      latest: this.latest,
      isNewer: !!this.latest && isNewer(this.latest.version, this.version),
      checkedAt: this.checkedAt,
      failed: this.failed,
      ...way,
      shell: this.o.shell ?? (this.o.windows ? 'powershell' : 'sh'),
      applying: this.applying,
      // The first minutes of a new version, which go back by themselves where it does not hold up.
      verifying: this.verifying(),
      lastUpdate: lastResult(this.o.dataDir),
    };
  }

  private verifying(): UpdateStatus['verifying'] {
    const pending = this.applying ? null : pendingUpdate(this.o.dataDir);
    return pending && { since: pending.at, answeredAt: pending.answeredAt ?? null, seconds: Math.round((pending.probation ?? 60_000) / 1000) };
  }

  /** That the version running is still watched, and may go back: a page is not asked to load it again until it holds. */
  get settling() {
    return !this.applying && existsSync(pendingFile(this.o.dataDir));
  }

  /** Puts away how the last update ended, once the 슈퍼관리자 has read it. */
  forget() {
    rmSync(resultFile(this.o.dataDir), { force: true });
  }

  /** Asks GitHub for the newest release. */
  async check(): Promise<Known> {
    if (!this.checks) throw fail(409, '업데이트 확인이 꺼져 있습니다(UPDATE_CHECK=off).');
    const url = this.o.url || `https://api.github.com/repos/${this.repo}/releases/latest`;
    try {
      const res = await (this.o.fetch ?? fetch)(url, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': `MiraTask/${this.version}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const r = await res.json() as { tag_name?: string; html_url?: string; body?: string; published_at?: string };
      const version = String(r.tag_name ?? '').replace(/^v/, '');
      if (!/^\d+\.\d+\.\d+/.test(version)) throw new Error('no version');
      this.latest = { version, url: String(r.html_url ?? ''), ...notesOf(String(r.body ?? '')), publishedAt: r.published_at ?? null };
      this.failed = false;
    } catch {
      this.failed = true;
    }
    this.checkedAt = new Date().toISOString();
    return this.status();
  }

  /** Puts the newest release in place, on and on while the server goes on answering; then the service starts it. */
  async apply() {
    const now = await this.status();
    if (this.applying && !this.applying.error) throw fail(409, '이미 업데이트하고 있습니다.');
    if (!now.isNewer || !this.latest) throw fail(409, '새 버전이 없습니다.');
    if (now.how !== 'button') throw fail(409, '이 서버는 버튼으로 업데이트할 수 없습니다. 안내대로 직접 업데이트해 주세요.');
    const version = this.latest.version;
    const step = (name: UpdateStep) => { this.applying = { version, step: name, startedAt: this.applying?.startedAt ?? new Date().toISOString(), error: null }; };
    step('backup');
    void (async () => {
      let before = '';
      try {
        const dir = join(this.o.dataDir, 'backups');
        mkdirSync(dir, { recursive: true });
        const backup = join(dir, `${makeBackup(this.o.dataDir, dir).backup.name}.db`);
        step('download');
        before = await this.run('git', ['rev-parse', 'HEAD']);
        await this.run('git', ['fetch', '--force', '--tags', 'origin']);
        await verifyTag(this.run, this.appDir, version);
        await this.run('git', ['merge', '--ff-only', `refs/tags/v${version}`]);
        step('build');
        // The page of this version, to put back without building where the new one fails.
        const [dist, previous] = [join(this.appDir, 'dist'), join(this.appDir, PREVIOUS_DIST)];
        rmSync(previous, { recursive: true, force: true });
        if (existsSync(dist)) cpSync(dist, previous, { recursive: true });
        await this.run('npm', ['ci', '--no-audit', '--no-fund']);
        await this.run('npm', ['run', 'build']);
        step('restart');
        // How to go back, for the first start of the new version, which is watched: see launcher.ts.
        const pending: Pending = { from: before, fromVersion: this.version, to: version, schema: SCHEMA, backup, at: new Date().toISOString() };
        writeFileSync(pendingFile(this.o.dataDir), JSON.stringify(pending));
        setTimeout(() => (this.o.restart ?? (() => process.exit(0)))(), 500).unref();
      } catch (e) {
        const failedAt = this.applying!.step;
        // The code of the version that runs goes back, so that the server starts as it is when it is started again.
        if (before) await this.run('git', ['reset', '--keep', before]).catch(() => {});
        if (failedAt === 'build') {
          await this.run('npm', ['ci', '--no-audit', '--no-fund']).catch(() => {});
          const previous = join(this.appDir, PREVIOUS_DIST);
          if (existsSync(previous)) {
            rmSync(join(this.appDir, 'dist'), { recursive: true, force: true });
            renameSync(previous, join(this.appDir, 'dist'));
          } else await this.run('npm', ['run', 'build']).catch(() => {});
        }
        rmSync(pendingFile(this.o.dataDir), { force: true });
        this.applying = { ...this.applying!, error: String((e as Error).message).slice(-4000) };
      }
    })();
    return this.status();
  }
}

export function updaterFromEnv(dataDir: string, version: string, restart: () => void) {
  return new Updater({
    version,
    dataDir,
    repo: process.env.UPDATE_REPO,
    url: process.env.UPDATE_URL,
    checks: process.env.UPDATE_CHECK !== 'off',
    install: process.env.MIRA_INSTALL,
    // launchd names the job it runs; systemd gives each start an id.
    supervised: !!(process.env.XPC_SERVICE_NAME && process.env.XPC_SERVICE_NAME !== '0') || !!process.env.INVOCATION_ID,
    windows: process.platform === 'win32',
    // install-docker.ps1 writes it to .env, which reaches the container: there the host is not to be seen.
    shell: process.env.MIRA_SHELL === 'powershell' || process.platform === 'win32' ? 'powershell' : 'sh',
    restart,
  });
}

const SETTINGS_KEY = 'autoUpdate';
/** By default, between 3 and 5 at night by the clock of the server. */
const DEFAULT_SETTINGS: UpdateSettings = { releaseNotice: false, autoUpdate: false, from: 3, to: 5 };

export function updateSettings(x: Pick<Ctx, 'get'>): UpdateSettings {
  const saved = x.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', SETTINGS_KEY)?.value;
  let auto: Partial<UpdateSettings> = {};
  try { auto = saved ? JSON.parse(saved) : {}; } catch {}
  return { ...DEFAULT_SETTINGS, ...auto, releaseNotice: x.get<{ value: string }>("SELECT value FROM settings WHERE key = 'releaseNotice'")?.value === '1' };
}

/** Whether an hour is between `from` and `to`, also across midnight, as from 23 to 2. */
export function inWindow(hour: number, from: number, to: number) {
  return from === to ? false : from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

/** People at work hold an update back: who changed anything this long ago or less. A tab left open does not. */
export const QUIET = 15 * 60_000;

/**
 * Whether to put the newest version in place now, by itself: chosen so, by the button, in the hours chosen, nobody at
 * work, nothing under way, and not a version that went back before, which would only go back again every night.
 */
export function updateIsDue(s: UpdateSettings, status: Known, at: { hour: number; quietFor: number }) {
  if (!s.autoUpdate || status.how !== 'button' || !status.isNewer || !status.latest) return false;
  if ((status.applying && !status.applying.error) || status.verifying) return false;
  if (status.lastUpdate && !status.lastUpdate.ok && status.lastUpdate.version === status.latest.version) return false;
  return inWindow(at.hour, s.from, s.to) && at.quietFor >= QUIET;
}

/**
 * Looks every minute whether to update by itself, asking GitHub first in the hours chosen where it has not lately: the
 * newest release is asked for only twice a day otherwise.
 */
export function startAutoUpdate(x: Pick<Ctx, 'get' | 'audit'>, updater: Updater, lastChange: () => number, every = 60_000) {
  let busy = false;
  const look = async () => {
    const s = updateSettings(x);
    const hour = new Date().getHours();
    if (busy || !s.autoUpdate || !inWindow(hour, s.from, s.to)) return;
    busy = true;
    try {
      let status = await updater.status();
      if (updater.checks && (!status.checkedAt || Date.now() - Date.parse(status.checkedAt) > 6 * HOURS)) status = await updater.check();
      if (!updateIsDue(s, status, { hour, quietFor: Date.now() - lastChange() })) return;
      x.audit(null, 'update', null, `${updater.version} → ${status.latest!.version} auto`);
      await updater.apply();
    } catch (e) {
      console.error('자동 업데이트를 시작하지 못했습니다.', (e as Error).message);
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => void look(), every);
  timer.unref();
  return () => clearInterval(timer);
}

export function updateRoutes(app: App, x: Ctx, updater: Updater | undefined) {
  const off = (): Known => ({ current: '', checks: false, latest: null, isNewer: false, checkedAt: null, failed: false, how: 'manual', reason: null, shell: process.platform === 'win32' ? 'powershell' : 'sh', applying: null, verifying: null, lastUpdate: null });
  const withSettings = (s: Known): UpdateStatus => ({ ...s, settings: updateSettings(x) });
  app.get('/api/update', async (c) => {
    x.requireSuper(c);
    return c.json(withSettings(updater ? await updater.status() : off()));
  });
  app.post('/api/update/check', async (c) => {
    x.requireSuper(c);
    if (!updater) throw fail(409, '업데이트 확인이 꺼져 있습니다(UPDATE_CHECK=off).');
    return c.json(withSettings(await updater.check()));
  });
  app.patch('/api/update/settings', async (c) => {
    x.requireSuper(c);
    const hour = z.number().int().min(0).max(23);
    const p = await x.body(c, z.object({ releaseNotice: z.boolean(), autoUpdate: z.boolean(), from: hour, to: hour }).partial());
    const before = updateSettings(x);
    const next = { ...before, ...p };
    if (next.from === next.to) throw fail(400, '시작과 끝 시각이 같습니다.');
    if (p.releaseNotice !== undefined) x.run("INSERT INTO settings VALUES ('releaseNotice', ?) ON CONFLICT DO UPDATE SET value = excluded.value", p.releaseNotice ? '1' : '0');
    const { releaseNotice: _, ...auto } = next;
    x.run('INSERT INTO settings VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value', SETTINGS_KEY, JSON.stringify(auto));
    const me = c.get('user').id;
    if (p.releaseNotice !== undefined && p.releaseNotice !== before.releaseNotice) x.audit(me, 'feature', null, `releaseNotice ${p.releaseNotice ? 'on' : 'off'}`);
    if (next.autoUpdate !== before.autoUpdate || next.from !== before.from || next.to !== before.to) x.audit(me, 'feature', null, `autoUpdate ${next.autoUpdate ? `on ${next.from}-${next.to}` : 'off'}`);
    return c.json(withSettings(updater ? await updater.status() : off()));
  });
  app.post('/api/update', async (c) => {
    x.requireSuper(c);
    if (!updater) throw fail(409, '새 버전이 없습니다.');
    const status = await updater.apply();
    x.audit(c.get('user').id, 'update', null, `${updater.version} → ${status.latest?.version}`);
    return c.json(withSettings(status), 202);
  });
  app.delete('/api/update/result', async (c) => {
    x.requireSuper(c);
    updater?.forget();
    return c.json(withSettings(updater ? await updater.status() : off()));
  });
}
