import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// The first start of a version that the Update button put in place is watched: it has to answer as that version and
// keep running for a while, or the version before is put back. Only Node's own modules here, as this runs before the
// rest of the new version and has to work where the rest of it does not.

/** Runs a program in the folder of Mira Task and gives what it said, or throws with it. */
export type Runner = (command: string, args: string[]) => Promise<string>;

export function runIn(appDir: string): Runner {
  // A service starts with little on PATH: npm is beside the node that runs this.
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${dirname(process.execPath)}:${process.env.PATH ?? '/usr/bin:/bin'}` };
  // What builds the page is among the devDependencies, which npm leaves out where NODE_ENV is production.
  delete env.NODE_ENV;
  return (command, args) => new Promise((resolve, reject) => {
    execFile(command, args, { cwd: appDir, env, timeout: 20 * 60_000, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
      const said = `${stdout}${stderr}`.trim();
      if (error) reject(new Error(`${command} ${args.join(' ')}\n${said || error.message}`));
      else resolve(said);
    });
  });
}

/** What the Update button leaves for the first start of the new version: how to go back. */
export interface Pending {
  /** The commit and version that ran before, and the version put in place. */
  from: string;
  fromVersion: string;
  to: string;
  /** The schema of the database before, and the backup made just before the update. */
  schema: number;
  backup: string | null;
  at: string;
  /** Starts of the new version so far, which a computer turned off meanwhile makes more than one. */
  starts?: number;
  /** When it answered as itself, and how long it then has to keep running: for the update screen to show. */
  answeredAt?: string;
  probation?: number;
}

/** How the last update by the button ended, for Administration → Update; put back is `ok: false`. */
export interface UpdateResult {
  version: string;
  from: string;
  ok: boolean;
  /** That the database went back to the backup from before the update, as the new version had changed it. */
  restoredData: boolean;
  /** Why it was put back, with the last of what the new version said. */
  error: string | null;
  at: string;
}

export const pendingFile = (dataDir: string) => join(dataDir, 'update-pending.json');
export const resultFile = (dataDir: string) => join(dataDir, 'update-result.json');
/** The page of the version before, kept by the button while it builds the new one: put back without building. */
export const PREVIOUS_DIST = '.dist-previous';

const read = <T>(path: string): T | null => {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null;
  }
};
export const pendingUpdate = (dataDir: string) => read<Pending>(pendingFile(dataDir));
export const lastResult = (dataDir: string) => read<UpdateResult>(resultFile(dataDir));

export interface SuperviseOptions {
  dataDir: string;
  appDir: string;
  /** The program and its arguments that run the server itself. */
  command: string[];
  /** The version that answers on the server's address with the page just built, or null. */
  answering: () => Promise<string | null>;
  run?: Runner;
  /** How long the new version has to answer, and then to keep running. */
  answerWithin?: number;
  probation?: number;
  log?: (line: string) => void;
}

// Not what keeps the process: the server does, and once it has stopped, this ends without waiting.
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref());
const START_LIMIT = 3;

/**
 * Starts the server and watches it, as the first start of a new version: when it answers as that version and keeps
 * running, the update counts as done and this goes on as its parent until it stops. When it does not, the version
 * before is put back, and this ends for the service manager to start that one. Gives the code to exit with.
 */
export async function superviseUpdate(pending: Pending, o: SuperviseOptions): Promise<number> {
  const log = o.log ?? ((line: string) => console.log(line));
  const run = o.run ?? runIn(o.appDir);
  const answerWithin = o.answerWithin ?? 180_000;
  const probation = o.probation ?? 60_000;
  pending.starts = (pending.starts ?? 0) + 1;
  delete pending.answeredAt; // of a start before this one
  writeFileSync(pendingFile(o.dataDir), JSON.stringify(pending));
  if (pending.starts > START_LIMIT) return putBack(pending, o, run, log, `새 버전이 ${START_LIMIT}번 시작했지만 확인을 마치지 못했습니다.`, '');

  log(`새 버전 ${pending.to}을(를) 확인합니다: ${Math.round(answerWithin / 1000)}초 안에 응답하고 ${Math.round(probation / 1000)}초 동안 멈추지 않아야 합니다.`);
  // What the server says goes on to the log as before, and the last of it into the reason it was put back.
  let said = '';
  const keep = (chunk: Buffer, to: NodeJS.WriteStream) => {
    to.write(chunk);
    said = (said + chunk.toString()).slice(-6000);
  };
  // The pipe of messages closes where this is killed outright, and the server then stops too.
  const child = spawn(o.command[0], o.command.slice(1), { cwd: o.appDir, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  child.stdout!.on('data', (c: Buffer) => keep(c, process.stdout));
  child.stderr!.on('data', (c: Buffer) => keep(c, process.stderr));
  let code: number | null | undefined;
  const ended = new Promise<number>((resolve) => child.on('exit', (c, signal) => resolve((code = c ?? (signal ? 1 : 0)))));
  // Stopped by the service manager meanwhile: the server stops with it, and the next start watches again.
  let stopping = false;
  const stop = (signal: NodeJS.Signals) => { stopping = true; child.kill(signal); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);

  const fails = async (why: string) => {
    await end(child, ended);
    return stopping ? 0 : putBack(pending, o, run, log, why, said);
  };

  const until = Date.now() + answerWithin;
  let answered = false;
  while (Date.now() < until && code === undefined && !stopping) {
    const version = await o.answering().catch(() => null);
    if (version === pending.to) { answered = true; break; }
    await Promise.race([sleep(1000), ended]);
  }
  if (stopping) return end(child, ended).then(() => 0);
  if (!answered) {
    return fails(code !== undefined
      ? `새 버전이 응답하기 전에 멈췄습니다(종료 코드 ${code}).`
      : `새 버전이 ${Math.round(answerWithin / 1000)}초 안에 ${pending.to}(으)로 응답하지 않았습니다.`);
  }

  log(`새 버전 ${pending.to}이(가) 응답합니다. ${Math.round(probation / 1000)}초 동안 지켜봅니다.`);
  writeFileSync(pendingFile(o.dataDir), JSON.stringify({ ...pending, answeredAt: new Date().toISOString(), probation }));
  await Promise.race([sleep(probation), ended]);
  if (stopping) return end(child, ended).then(() => 0);
  if (code !== undefined && code !== 0) return fails(`새 버전이 시작한 뒤 ${Math.round(probation / 1000)}초 안에 멈췄습니다(종료 코드 ${code}).`);
  if (code === undefined && (await o.answering().catch(() => null)) !== pending.to) return fails('새 버전이 응답하다가 멈췄습니다.');

  done(pending, o.dataDir, o.appDir);
  log(`새 버전 ${pending.to}(으)로 업데이트를 마쳤습니다.`);
  return ended;
}

/** Stops the server, by asking first. */
async function end(child: ChildProcess, ended: Promise<number>) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  const killed = await Promise.race([ended.then(() => true), sleep(10_000).then(() => false)]);
  if (!killed) {
    child.kill('SIGKILL');
    await ended;
  }
}

function done(pending: Pending, dataDir: string, appDir: string) {
  const result: UpdateResult = { version: pending.to, from: pending.fromVersion, ok: true, restoredData: false, error: null, at: new Date().toISOString() };
  writeFileSync(resultFile(dataDir), JSON.stringify(result));
  rmSync(pendingFile(dataDir), { force: true });
  rmSync(join(appDir, PREVIOUS_DIST), { recursive: true, force: true });
}

const schemaOf = (path: string) => {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  } finally {
    db.close();
  }
};

/** Puts the version before back: its code, its packages where they differ, its page, and its data where it has to. */
async function putBack(pending: Pending, o: SuperviseOptions, run: Runner, log: (line: string) => void, why: string, said: string) {
  log(`${why} ${pending.fromVersion}(으)로 되돌립니다.`);
  const problems: string[] = [];
  const step = async (name: string, f: () => Promise<unknown> | unknown) => {
    try {
      await f();
    } catch (e) {
      problems.push(`${name}: ${(e as Error).message}`);
    }
  };
  let restoredData = false;
  await step('git', () => run('git', ['reset', '--keep', pending.from]));
  // The same packages are where both versions have one package-lock.json.
  const samePackages = await run('git', ['diff', '--quiet', pending.from, `refs/tags/v${pending.to}`, '--', 'package-lock.json']).then(() => true, () => false);
  if (!samePackages) await step('npm ci', () => run('npm', ['ci', '--no-audit', '--no-fund']));
  const previous = join(o.appDir, PREVIOUS_DIST);
  if (existsSync(previous)) {
    await step('dist', () => {
      rmSync(join(o.appDir, 'dist'), { recursive: true, force: true });
      renameSync(previous, join(o.appDir, 'dist'));
    });
  } else await step('npm run build', () => run('npm', ['run', 'build']));
  // A database that the new version changed may not open in the one before: it goes back to the backup made just
  // before the update, and how it was is backed up first. What was written meanwhile is in that backup.
  const db = join(o.dataDir, 'mira.db');
  if (pending.backup && existsSync(pending.backup) && existsSync(db) && schemaOf(db) > pending.schema) {
    await step('data', async () => {
      // The code before is in place now, and with it what puts a backup back.
      const { restore } = await import('./restore.ts');
      restore(o.dataDir, pending.backup!);
      restoredData = true;
    });
  }
  const error = [why, ...problems.map((p) => `되돌리는 중 실패한 것 - ${p}`), said.trim() && `--- 새 버전이 남긴 말\n${said.trim()}`].filter(Boolean).join('\n\n');
  const result: UpdateResult = { version: pending.to, from: pending.fromVersion, ok: false, restoredData, error: error.slice(-8000), at: new Date().toISOString() };
  writeFileSync(resultFile(o.dataDir), JSON.stringify(result));
  rmSync(pendingFile(o.dataDir), { force: true });
  log(problems.length ? `되돌렸지만 실패한 것이 있습니다: ${problems.join(' / ')}` : `${pending.fromVersion}(으)로 되돌렸습니다. 서비스가 다시 켭니다.`);
  return 1;
}
