import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type Backup, listBackups, makeBackup, takeFile } from './backup.ts';
import { SCHEMA } from './db.ts';
import { SPACE_FLOOR } from './files.ts';

/** Throws while the server has the database open, as nothing else may then change it. */
export function stopped(dataDir: string) {
  const path = join(dataDir, 'mira.db');
  if (!existsSync(path)) return;
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA journal_mode = DELETE'); // not possible while someone else has it open
  } catch {
    throw new Error('서버가 실행 중입니다. 서버를 멈춘 뒤 다시 실행해 주세요.');
  } finally {
    db.close();
  }
}

/** Whether anyone has an account in the database at `path`. */
export function hasUsers(path: string): boolean {
  if (!existsSync(path)) return false;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'").get() && !!db.prepare('SELECT 1 FROM users LIMIT 1').get();
  } finally {
    db.close();
  }
}

/**
 * Puts a backup in the place of what there is now, which is backed up first. Fails while the server runs.
 * Files that came later stay, as they do no harm. Gives the name of the backup of how it was.
 */
export function restore(dataDir: string, backup: string): string | null {
  const copy = new DatabaseSync(backup, { readOnly: true });
  const { quick_check: found } = copy.prepare('PRAGMA quick_check').get() as { quick_check: string };
  copy.close();
  if (found !== 'ok') throw new Error(`백업 파일이 온전하지 않습니다: ${found}`);

  const now = join(dataDir, 'mira.db');
  let before: string | null = null;
  if (existsSync(now)) {
    stopped(dataDir);
    // A server that nobody has set up yet holds nothing to keep.
    if (hasUsers(now)) {
      mkdirSync(join(dataDir, 'backups'), { recursive: true });
      before = makeBackup(dataDir, join(dataDir, 'backups')).backup.name;
    }
  }
  const part = `${now}.part`;
  copyFileSync(backup, part);
  const files = backup.replace(/\.db$/, '-files');
  if (existsSync(files)) {
    mkdirSync(join(dataDir, 'files'), { recursive: true });
    for (const id of readdirSync(files)) if (!existsSync(join(dataDir, 'files', id))) copyFileSync(join(files, id), join(dataDir, 'files', id));
  }
  for (const rest of ['-wal', '-shm']) rmSync(`${now}${rest}`, { force: true });
  renameSync(part, now);
  return before;
}

/** Where a server keeps what has come in from another, to be put in place when it starts next (server/move.ts). */
export const movingIn = (dataDir: string) => join(dataDir, 'move-in');
/** Where a server keeps a backup that the 슈퍼관리자 chose in the page, to be put in place when it starts next. */
export const restoringIn = (dataDir: string) => join(dataDir, 'restore-in');

/** What went wrong, in words for the 슈퍼관리자. */
export class RestoreError extends Error {}

/** Which backup it is and who chose it: by their address, as the backup may not hold their account by the same id. */
export interface RestoreNote {
  name: string;
  at: string;
  by: string;
}

const NO_BACKUP = '그 백업이 없습니다. 목록을 다시 불러와 주세요.';
const BROKEN = '백업 파일이 손상되었습니다. 다른 백업을 골라 주세요.';
const NEWER = '더 새 버전의 Mira Task에서 만든 백업입니다. 서버를 그 버전 이상으로 올린 뒤 복원해 주세요.';
const EMPTY = '계정이 하나도 없는 백업입니다. 다른 백업을 골라 주세요.';
export const WAITING = '가져온 자료나 고른 백업이 이미 서버를 다시 시작하기를 기다리고 있습니다.';

/**
 * Copies the backup `name` of `dir` into `restoringIn(dataDir)`, once it has been checked, so that the next start puts
 * it in place even when `dir` is on a disk that is gone by then. Nothing is left behind when anything is wrong.
 */
export function stageRestore(dataDir: string, dir: string, name: string, by: string): Backup {
  const done = restoringIn(dataDir);
  if (existsSync(done) || existsSync(movingIn(dataDir))) throw new RestoreError(WAITING);
  const backup = listBackups(dir).find((b) => b.name === name);
  if (!backup) throw new RestoreError(NO_BACKUP);
  const path = join(dir, `${name}.db`);
  const copy = new DatabaseSync(path, { readOnly: true });
  try {
    const { quick_check: found } = copy.prepare('PRAGMA quick_check').get() as { quick_check: string };
    if (found !== 'ok') throw new RestoreError(BROKEN);
    const { user_version: schema } = copy.prepare('PRAGMA user_version').get() as { user_version: number };
    if (schema > SCHEMA) throw new RestoreError(NEWER);
  } finally {
    copy.close();
  }
  if (!hasUsers(path)) throw new RestoreError(EMPTY);
  const files = join(dir, `${name}-files`);
  const ids = existsSync(files) ? readdirSync(files) : [];
  const part = `${done}.part`;
  rmSync(part, { recursive: true, force: true });
  mkdirSync(join(part, 'mira-files'), { recursive: true, mode: 0o700 });
  try {
    // From the same disk they take no room, as each file is a second name for the same one; from another they do.
    const bytes = backup.size + ids.reduce((n, id) => n + statSync(join(files, id)).size, 0);
    const { bavail, bsize } = statfsSync(part);
    if (bavail * bsize - bytes < SPACE_FLOOR) throw new RestoreError(`디스크 공간이 모자랍니다. 백업이 ${Math.ceil(bytes / 1024 ** 2)} MB이고, 서버 디스크에는 그보다 ${Math.round(SPACE_FLOOR / 1024 ** 3)} GB 넘게 남아 있어야 합니다.`);
    copyFileSync(path, join(part, 'mira.db'));
    for (const id of ids) takeFile([join(files, id)], join(part, 'mira-files', id));
    writeFileSync(join(part, 'about.json'), JSON.stringify({ name, at: backup.at, by } satisfies RestoreNote));
    renameSync(part, done);
    return backup;
  } catch (e) {
    rmSync(part, { recursive: true, force: true });
    throw e;
  }
}

/**
 * Puts in place the backup that `stageRestore` set aside, while the server is stopped, as it starts. What there is now
 * is backed up first. Gives which backup it was and when that of how it was is from, or null when none was waiting.
 * One that cannot be put in place is dropped, so that the server starts with what it has.
 */
export function settleRestore(dataDir: string): { note: RestoreNote; before: string | null } | null {
  const dir = restoringIn(dataDir);
  if (!existsSync(join(dir, 'mira.db'))) {
    rmSync(`${dir}.part`, { recursive: true, force: true }); // cut off when the server stopped
    return null;
  }
  try {
    const note = JSON.parse(readFileSync(join(dir, 'about.json'), 'utf8')) as RestoreNote;
    const before = restore(dataDir, join(dir, 'mira.db'));
    const beforeAt = before ? (listBackups(join(dataDir, 'backups')).find((b) => b.name === before)?.at ?? null) : null;
    return { note, before: beforeAt };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Keeps in the log of the restored database who put it back, and where how it was before has gone. */
export function noteRestore(db: DatabaseSync, { note, before }: { note: RestoreNote; before: string | null }) {
  const by = db.prepare('SELECT id FROM users WHERE email = ?').get(note.by) as { id: number } | undefined;
  db.prepare("INSERT INTO audit_log (at, actor_id, action, user_id, detail) VALUES (?, ?, 'backup-restore', NULL, ?)").run(new Date().toISOString(), by?.id ?? null, `${note.at} ${before ?? ''}`.trim());
}

/** The folder on another disk that admins have chosen: empty for none, undefined when they have not chosen. */
function chosenDir(dataDir: string): string | undefined {
  try {
    const db = new DatabaseSync(join(dataDir, 'mira.db'), { readOnly: true });
    const row = db.prepare("SELECT value FROM settings WHERE key = 'backupDir'").get() as { value: string } | undefined;
    db.close();
    return row?.value;
  } catch {
    return undefined;
  }
}

// `npm run restore`, with the path of a backup, or nothing to see which ones there are
if (import.meta.main) {
  const dataDir = process.env.DATA_DIR ?? './data';
  const path = process.argv[2];
  if (!path) {
    const other = chosenDir(dataDir) ?? process.env.BACKUP_DIR;
    const dirs = [join(dataDir, 'backups'), ...(other ? [other] : [])];
    const found = dirs.flatMap((dir) => listBackups(dir).map((b) => `${new Date(b.at).toLocaleString('ko-KR')}  ${join(dir, b.name)}.db`));
    console.log(found.length ? `복원할 백업을 골라 npm run restore -- <파일> 로 실행하세요.\n\n${found.join('\n')}` : '백업이 없습니다.');
  } else if (!existsSync(path)) {
    console.error(`파일이 없습니다: ${path}`);
    process.exitCode = 1;
  } else {
    try {
      const before = restore(dataDir, path);
      console.log(`복원 완료: ${basename(path)}`);
      if (before) console.log(`복원하기 전 자료도 백업해 두었습니다: ${join(dataDir, 'backups', before)}.db`);
    } catch (e) {
      console.error((e as Error).message);
      process.exitCode = 1;
    }
  }
}
