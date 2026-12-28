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

/** How often the room left is looked at again while a file comes in. */
const CHECK_EVERY = 16 * 1024 ** 2;

/** Uploaded files, each kept under a random name that never changes or returns. */
export class FileStore {
  #dir: string;
  /** What uploads under way may still write: each holds its size, or the most a file may be where it does not say. */
  #pending = 0;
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
   * DiskFull where the file would leave the disk with less than SPACE_FLOOR: before anything is written, counting what
   * the other uploads under way may still write, and again on the way, as a file that says less than it is or other
   * writing on the disk could take the room.
   */
  async add(body: ReadableStream | null, max: number, keep: (id: string, size: number) => void, expected = 0): Promise<void> {
    let left = expected > 0 ? Math.min(expected, max) : max;
    if (this.room().free - this.#pending - left < SPACE_FLOOR) throw new DiskFull();
    this.#pending += left;
    const id = randomBytes(16).toString('hex');
    const path = join(this.#dir, id);
    let size = 0;
    let unchecked = 0;
    const store = this;
    const count = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length;
        if (size > max) return done(new FileTooLarge());
        const held = Math.min(chunk.length, left);
        left -= held;
        store.#pending -= held;
        unchecked += chunk.length;
        if (held < chunk.length || unchecked >= CHECK_EVERY) {
          unchecked = 0;
          if (store.room().free - store.#pending - chunk.length < SPACE_FLOOR) return done(new DiskFull());
        }
        done(null, chunk);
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
    } finally {
      this.#pending -= left;
      left = 0;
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
