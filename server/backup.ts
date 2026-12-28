import { chmodSync, copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { localDay, utcDay } from '../shared/dates.ts';

/** Backups that the server made by itself. Only these are ever deleted again. */
const AUTO = 'auto-';
const MANUAL = 'mira-';
const DAYS = 14; // one of each day is kept, for this many days with one
const WEEKS = 12; // and one of each week before that

export interface Backup {
  /** Without `.db`. Attached files are in a folder of the same name with `-files`. */
  name: string;
  at: string;
  size: number;
  isAuto: boolean;
}

/** The backups in a folder, newest first. Unfinished ones are called something else. */
export function listBackups(dir: string): Backup[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .flatMap((file) => {
      const [, name, kind, date, h, m, s, ms] = /^((auto-|mira-)(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z)\.db$/.exec(file) ?? [];
      return name ? [{ name, at: `${date}T${h}:${m}:${s}.${ms}Z`, size: statSync(join(dir, file)).size, isAuto: kind === AUTO }] : [];
    })
    .sort((a, b) => b.at.localeCompare(a.at));
}

/** Files never change, so a second name for one is enough and takes no space. That only works on the same disk. */
export function takeFile(from: string[], to: string): boolean {
  for (const path of from) {
    try {
      linkSync(path, to);
      return true;
    } catch {
      // not there, or on another disk
    }
  }
  try {
    copyFileSync(from.at(-1)!, to);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; // deleted just now
    throw e; // such as a full disk
  }
}

/** Copies everything into `dir`, also while the server runs. What it gives has been opened and checked. */
export function makeBackup(dataDir: string, dir: string, isAuto = false): { backup: Backup; files: number; missing: number } {
  const last = listBackups(dir)[0];
  // Backups hold all the data and the secrets of two-step login: for the account the server runs as only. Some disks,
  // as those of other systems or on the network, keep no such rights, and back up all the same.
  try {
    chmodSync(dir, 0o700);
  } catch {}
  const at = new Date().toISOString();
  const name = `${isAuto ? AUTO : MANUAL}${at.replace(/[:.]/g, '-')}`;
  const [path, part] = [join(dir, name), join(dir, `${name}.part`)];
  let files = 0;
  let missing = 0;
  try {
    // Copying the .db file directly can miss recent changes.
    const source = new DatabaseSync(join(dataDir, 'mira.db'));
    try {
      source.exec('PRAGMA busy_timeout = 5000');
      source.prepare('VACUUM INTO ?').run(part);
    } finally {
      source.close();
    }
    const copy = new DatabaseSync(part, { readOnly: true });
    try {
      const { quick_check: found } = copy.prepare('PRAGMA quick_check').get() as { quick_check: string };
      if (found !== 'ok') throw new Error(`백업한 DB가 온전하지 않습니다: ${found}`);
      /** The server may not have brought an old database up to date yet. */
      const idsFrom = (table: string, column: string) =>
        copy.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get(table, column)
          ? (copy.prepare(`SELECT ${column} AS id FROM ${table} WHERE ${column} IS NOT NULL`).all() as { id: string }[])
          : [];
      const ids = [...idsFrom('files', 'id'), ...idsFrom('users', 'image')];
      if (ids.length) mkdirSync(`${path}-files`);
      for (const { id } of ids) {
        const before = last ? [join(dir, `${last.name}-files`, id)] : [];
        if (takeFile([...before, join(dataDir, 'files', id)], join(`${path}-files`, id))) files++;
        else missing++;
      }
    } finally {
      copy.close();
    }
    renameSync(part, `${path}.db`); // only now does it count as a backup
  } catch (e) {
    rmSync(part, { force: true });
    rmSync(`${path}-files`, { recursive: true, force: true });
    throw e;
  }
  return { backup: { name, at, size: statSync(`${path}.db`).size, isAuto }, files, missing };
}

const dayOf = (at: string) => localDay(new Date(at)); // where the server is
/** The Monday of its week. */
function weekOf(at: string): string {
  const date = new Date(`${dayOf(at)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return utcDay(date);
}

/** Those that are not needed any more. `backups` are the newest first. */
export function outdated(backups: Backup[]): Backup[] {
  const [days, weeks] = [new Set<string>(), new Set<string>()];
  return backups.filter((b) => {
    if (!b.isAuto) return false;
    if (days.has(dayOf(b.at))) return true;
    if (days.size < DAYS) {
      days.add(dayOf(b.at));
      return false;
    }
    if (weeks.has(weekOf(b.at)) || weeks.size >= WEEKS) return true;
    weeks.add(weekOf(b.at));
    return false;
  });
}

const CHECK = 10 * 60_000;

/** Makes a backup every day, and keeps some of the old ones. */
export class Backups {
  private dataDir: string;
  private places: { dir: string; error: string | null }[];

  /** `otherDir` is a folder on another disk, for when this one breaks. Admins can choose another one later. */
  constructor(dataDir: string, otherDir = process.env.BACKUP_DIR) {
    this.dataDir = dataDir;
    this.places = [{ dir: resolve(dataDir, 'backups'), error: null }];
    this.setOtherDir(otherDir || null);
  }

  /** The folder on another disk, or null for none. */
  get otherDir(): string | null {
    return this.places[1]?.dir ?? null;
  }

  setOtherDir(dir: string | null) {
    this.places = [this.places[0], ...(dir ? [{ dir: resolve(dir), error: null }] : [])];
  }

  /** Why backups cannot go to a folder, or null when they can. */
  troubleWith(dir: string): string | null {
    if (!isAbsolute(dir)) return '폴더의 전체 경로를 적어 주세요. 예: /Volumes/백업디스크/mira';
    if (resolve(dir) === this.places[0].dir) return '이미 기본 백업 폴더입니다. 다른 디스크의 폴더를 적어 주세요.';
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return '폴더를 찾을 수 없습니다. 디스크가 연결되어 있는지, 폴더를 먼저 만들었는지 확인해 주세요.';
    const probe = join(dir, `.mira-${process.pid}-${Date.now()}`);
    try {
      writeFileSync(probe, '');
      rmSync(probe);
    } catch {
      return '서버가 이 폴더에 쓸 수 없습니다. 폴더 권한을 확인해 주세요. macOS에서는 서버를 실행하는 node에 전체 디스크 접근 권한이 필요할 수 있습니다.';
    }
    return null;
  }

  /** Looks now and then whether there is one of today, as the computer may sleep at any time. */
  start() {
    setTimeout(() => this.runDue(), 30_000).unref();
    setInterval(() => this.runDue(), CHECK).unref();
  }

  runDue() {
    for (const place of this.places) {
      const last = this.list(place.dir).find((b) => b.isAuto);
      if (!last || dayOf(last.at) !== dayOf(new Date().toISOString())) this.run(place, true);
    }
  }

  /** One that someone has asked for, which stays until someone deletes it. */
  runNow() {
    for (const place of this.places) this.run(place, false);
  }

  private list(dir: string): Backup[] {
    try {
      return listBackups(dir);
    } catch {
      return []; // the next backup says what is wrong
    }
  }

  private run(place: { dir: string; error: string | null }, isAuto: boolean) {
    try {
      if (place === this.places[0]) mkdirSync(place.dir, { recursive: true });
      // A disk that is not connected must not become a folder on this one.
      else if (!existsSync(place.dir)) throw new Error('폴더를 찾을 수 없습니다. 디스크가 연결되어 있는지 확인해 주세요.');
      makeBackup(this.dataDir, place.dir, isAuto);
      place.error = null;
      for (const { name } of outdated(listBackups(place.dir))) {
        rmSync(join(place.dir, `${name}.db`), { force: true });
        rmSync(join(place.dir, `${name}-files`), { recursive: true, force: true });
      }
    } catch (e) {
      const message = (e as Error).message;
      if (place.error !== message) console.error(`백업 실패 (${place.dir}): ${message}`);
      place.error = message;
    }
  }

  status() {
    const diskOf = (path: string) => {
      try {
        return statSync(path).dev;
      } catch {
        return null;
      }
    };
    const own = diskOf(this.dataDir);
    return this.places.map(({ dir, error }) => {
      const backups = this.list(dir);
      const disk = diskOf(dir) ?? (dir === this.places[0].dir ? own : null);
      return { dir, error, isSameDisk: disk === own, count: backups.length, last: backups[0] ?? null, backups };
    });
  }
}

// `npm run backup`. With `--auto` it counts as one of the server's own and is deleted again like them, as before each deploy.
if (import.meta.main) {
  const dataDir = process.env.DATA_DIR ?? './data';
  if (!existsSync(join(dataDir, 'mira.db'))) {
    console.error(`DB 파일이 없습니다: ${join(dataDir, 'mira.db')}`);
    process.exit(1);
  }
  const dir = join(dataDir, 'backups');
  mkdirSync(dir, { recursive: true });
  const { backup, files, missing } = makeBackup(dataDir, dir, process.argv.includes('--auto'));
  console.log(`백업 완료: ${join(dir, backup.name)}.db`);
  if (files) console.log(`첨부 파일과 프로필 사진 ${files}개: ${join(dir, backup.name)}-files/`);
  if (missing) console.warn(`찾을 수 없는 파일 ${missing}개는 건너뛰었습니다.`);
}
