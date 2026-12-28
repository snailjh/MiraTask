import { createReadStream, createWriteStream, mkdirSync, readdirSync, renameSync, rmSync, statfsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { randomBytes } from 'node:crypto';

const PART = '.part';

export class FileTooLarge extends Error {}
export class DiskFull extends Error {}

/** Room that uploads always leave on the disk, for the database and its backups. */
export const SPACE_FLOOR = 2 * 1024 ** 3;

/** Uploaded files, each kept under a random name that never changes or returns. */
export class FileStore {
  #dir: string;
  constructor(dir: string) {
    this.#dir = dir;
    mkdirSync(dir, { recursive: true });
    // Left over from uploads that were cut off when the server stopped.
    for (const name of readdirSync(dir)) if (name.endsWith(PART)) rmSync(join(dir, name));
  }

  /** How much room there is on the disk of the files, in bytes. */
  room(): { free: number; total: number } {
    const s = statfsSync(this.#dir);
    return { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
  }

  /**
   * Writes a stream to disk. `keep` runs once all of it has arrived, in the same step that makes the file final. Throws
   * DiskFull, before anything is written, where the file would leave the disk with less than SPACE_FLOOR.
   */
  async add(body: ReadableStream | null, max: number, keep: (id: string, size: number) => void, expected = 0): Promise<void> {
    if (this.room().free - expected < SPACE_FLOOR) throw new DiskFull();
    const id = randomBytes(16).toString('hex');
    const path = join(this.#dir, id);
    let size = 0;
    const count = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length;
        done(size > max ? new FileTooLarge() : null, chunk);
      },
    });
    try {
      await pipeline(body ? Readable.fromWeb(body) : Readable.from([]), count, createWriteStream(path + PART, { flags: 'wx' }));
      renameSync(path + PART, path);
      keep(id, size);
    } catch (e) {
      rmSync(path + PART, { force: true });
      rmSync(path, { force: true });
      throw e;
    }
  }

  /** Where a file lies on disk. */
  path(id: string): string {
    return join(this.#dir, id);
  }

  /** null when the file is missing on disk. */
  read(id: string): { size: number; stream: ReadableStream } | null {
    const path = join(this.#dir, id);
    const size = statSync(path, { throwIfNoEntry: false })?.size;
    return size === undefined ? null : { size, stream: Readable.toWeb(createReadStream(path)) };
  }

  /** Deletes every file that is not in use any more. */
  sweep(used: Set<string>) {
    for (const name of readdirSync(this.#dir)) {
      if (!name.endsWith(PART) && !used.has(name)) rmSync(join(this.#dir, name), { force: true });
    }
  }
}
