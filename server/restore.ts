import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { listBackups, makeBackup } from './backup.ts';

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
