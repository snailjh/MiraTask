import { rmSync } from 'node:fs';

/** Takes away a test's folder. Windows keeps a file open by SQLite from being deleted, so there it may stay behind. */
export function removeTemp(dir: string) {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch (e) {
    if (process.platform !== 'win32') throw e;
  }
}
