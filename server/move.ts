import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DatabaseSync } from 'node:sqlite';
import { makeBackup } from './backup.ts';
import { SCHEMA } from './db.ts';
import { SPACE_FLOOR } from './files.ts';
import type { MoveNotice } from '../shared/types.ts';
import { hasUsers, movingIn, restore, restoringIn, stopped } from './restore.ts';

export { movingIn };

/**
 * Moving a whole server to another: the database with all its history, and every attached file and picture, in one
 * file locked with a passphrase. That file is a short header, then the contents in pieces of up to a MiB, each sealed
 * with AES-256-GCM under a key that scrypt makes of the passphrase and a salt of its own. A piece cannot be changed,
 * dropped or moved without its seal breaking, and the last one says it is the last, so a file cut short is told too.
 * Inside, one entry after another: the manifest first, then the database, then the files.
 */

const MAGIC = Buffer.from('MIRA-MOVE\n');
const FORMAT = 1;
const PIECE = 1 << 20;
const TAG = 16;
/** About 128 MiB of memory and a fraction of a second, once for each file: costly to guess passphrases with. */
export const COST = { N: 2 ** 17, r: 8, p: 1 };
const KEEP = 60 * 60_000;

/** What went wrong, in words for whoever moves the server. */
export class MoveError extends Error {
  /** For a message with numbers in it, which the page says in its language. */
  readonly values?: Record<string, string | number>;
  constructor(message: string, values?: Record<string, string | number>) {
    super(message);
    this.values = values;
  }
}

const WRONG = '암호가 맞지 않거나 파일이 손상되었습니다.';
export const DAMAGED = '파일이 손상되었습니다. 기존 서버에서 다시 만들어 주세요.';
export const CUT = '파일이 끝까지 오지 않았습니다. 다시 내려받아 주세요.';
export const NOT_MOVE = 'Mira Task 이사용 파일이 아닙니다. 기존 서버의 관리 → 이사 → 다른 서버로 이사에서 만든 파일을 올려 주세요.';
const NEWER = '더 새 버전의 Mira Task에서 만든 파일입니다. 이 서버를 먼저 최신 버전으로 올려 주세요.';
const MAKING = '이사용 파일을 만드는 중입니다. 잠시 뒤에 다시 시도해 주세요.';
const NOT_MADE = '이사용 파일을 만들지 못했습니다. 다시 시도하고, 그래도 안 되면 서버 기록을 확인해 주세요.';

/** A file being made, or made, for the one who asked, as the page asks after it. */
export type MoveOutState = { making: boolean; made: (Omit<MoveManifest, 'kind' | 'format'> & { token: string; name: string; size: number }) | null; failed: string | null };
const WAITING = '가져온 자료가 이미 서버를 다시 시작하기를 기다리고 있습니다.';

export interface MoveManifest {
  kind: 'mira-move';
  format: number;
  /** Of the app that made it. */
  version: string;
  schema: number;
  at: string;
  users: number;
  boards: number;
  cards: number;
  files: number;
  /** Of the files, not the database. */
  bytes: number;
  /** Files the database names that were not on the disk any more. */
  missing: number;
}

export type Cost = typeof COST;

function keyOf(passphrase: string, salt: Buffer, { N, r, p }: Cost): Promise<Buffer> {
  return new Promise((done, fail) =>
    scrypt(passphrase.normalize('NFC'), salt, 32, { N, r, p, maxmem: 256 * N * r + (1 << 20) }, (e, key) => (e ? fail(e) : done(key))),
  );
}

function nonceOf(index: number): Buffer {
  const nonce = Buffer.alloc(12);
  nonce.writeBigUInt64BE(BigInt(index), 4);
  return nonce;
}

/** Locks what comes from `plain`. `cost` is lower only in tests. */
export async function* seal(plain: AsyncIterable<Buffer>, passphrase: string, cost: Cost = COST): AsyncGenerator<Buffer> {
  const salt = randomBytes(16);
  const header = Buffer.from(JSON.stringify({ format: FORMAT, cipher: 'aes-256-gcm', kdf: 'scrypt', ...cost, salt: salt.toString('base64') }));
  const length = Buffer.alloc(4);
  length.writeUInt32BE(header.length);
  const prefix = Buffer.concat([MAGIC, length, header]);
  yield prefix;
  const key = await keyOf(passphrase, salt, cost);
  let index = 0;
  const box = (data: Buffer, isLast: boolean) => {
    const cipher = createCipheriv('aes-256-gcm', key, nonceOf(index++));
    cipher.setAAD(Buffer.concat([prefix, Buffer.from([isLast ? 1 : 0])]));
    const head = Buffer.alloc(5);
    head.writeUInt32BE(data.length);
    head[4] = isLast ? 1 : 0;
    return Buffer.concat([head, cipher.update(data), cipher.final(), cipher.getAuthTag()]);
  };
  let held: Buffer[] = [];
  let size = 0;
  for await (const part of plain) {
    held.push(part);
    size += part.length;
    if (size < PIECE) continue;
    let all = Buffer.concat(held);
    while (all.length >= PIECE) {
      yield box(all.subarray(0, PIECE), false);
      all = all.subarray(PIECE);
    }
    held = [all];
    size = all.length;
  }
  yield box(Buffer.concat(held), true);
}

/** Bytes as they arrive, taken in the sizes asked for. */
export class Bytes {
  #from: AsyncIterator<Uint8Array>;
  #held: Buffer[] = [];
  #size = 0;
  #isDone = false;
  constructor(from: AsyncIterable<Uint8Array>) {
    this.#from = from[Symbol.asyncIterator]();
  }

  async #fill(n: number) {
    while (this.#size < n && !this.#isDone) {
      const next = await this.#from.next();
      if (next.done) this.#isDone = true;
      else if (next.value.length) {
        this.#held.push(Buffer.from(next.value.buffer, next.value.byteOffset, next.value.length));
        this.#size += next.value.length;
      }
    }
  }

  /** Exactly `n` bytes, or null when there were none left. Fewer than `n` is a file cut short. */
  async take(n: number): Promise<Buffer | null> {
    await this.#fill(n);
    if (this.#size === 0 && n > 0) return null;
    if (this.#size < n) throw new MoveError(CUT);
    const all = this.#held.length === 1 ? this.#held[0] : Buffer.concat(this.#held);
    const taken = all.subarray(0, n);
    const rest = all.subarray(n);
    this.#held = rest.length ? [rest] : [];
    this.#size = rest.length;
    return taken;
  }

  /** Exactly `n` bytes, where there have to be some. */
  async need(n: number): Promise<Buffer> {
    const taken = await this.take(n);
    if (!taken) throw new MoveError(CUT);
    return taken;
  }

  /** The next `n` bytes, given out in the parts they come in. */
  async *stream(n: number): AsyncGenerator<Buffer> {
    while (n > 0) {
      await this.#fill(1);
      if (!this.#size) throw new MoveError(CUT);
      const part = await this.take(Math.min(n, this.#held[0].length));
      n -= part!.length;
      yield part!;
    }
  }

  async isAtEnd(): Promise<boolean> {
    await this.#fill(1);
    return this.#size === 0;
  }
}

/** Unlocks what `seal` locked. Nothing comes out of a piece before its seal has been checked. */
export async function* unseal(sealed: AsyncIterable<Uint8Array>, passphrase: string): AsyncGenerator<Buffer> {
  const bytes = new Bytes(sealed);
  const magic = await bytes.take(MAGIC.length).catch(() => null);
  if (!magic?.equals(MAGIC)) throw new MoveError(NOT_MOVE);
  const length = (await bytes.need(4)).readUInt32BE();
  if (length < 2 || length > 4096) throw new MoveError(DAMAGED);
  const raw = await bytes.need(length);
  let header: { format: number; N: number; r: number; p: number; salt: string };
  try {
    header = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new MoveError(DAMAGED);
  }
  if (header.format !== FORMAT) throw new MoveError(NEWER);
  // A file that asked for much more would take the server's memory.
  const { N, r, p } = header;
  if (![N, r, p].every(Number.isInteger) || N < 2 ** 10 || N > 2 ** 18 || (N & (N - 1)) !== 0 || r < 1 || r > 16 || p < 1 || p > 4) throw new MoveError(DAMAGED);
  const salt = Buffer.from(String(header.salt), 'base64');
  if (salt.length !== 16) throw new MoveError(DAMAGED);
  const prefix = Buffer.concat([MAGIC, Buffer.from([length >>> 24, (length >>> 16) & 255, (length >>> 8) & 255, length & 255]), raw]);
  const key = await keyOf(passphrase, salt, { N, r, p });
  for (let index = 0; ; index++) {
    const head = await bytes.take(5);
    if (!head) throw new MoveError(CUT);
    const size = head.readUInt32BE(0);
    const isLast = head[4] === 1;
    if (size > PIECE || head[4] > 1) throw new MoveError(DAMAGED);
    const body = await bytes.need(size + TAG);
    const decipher = createDecipheriv('aes-256-gcm', key, nonceOf(index));
    decipher.setAAD(Buffer.concat([prefix, Buffer.from([isLast ? 1 : 0])]));
    decipher.setAuthTag(body.subarray(size));
    let plain: Buffer;
    try {
      plain = Buffer.concat([decipher.update(body.subarray(0, size)), decipher.final()]);
    } catch {
      throw new MoveError(index === 0 ? WRONG : DAMAGED);
    }
    yield plain;
    if (isLast) {
      if (!(await bytes.isAtEnd())) throw new MoveError(DAMAGED);
      return;
    }
  }
}

export type Entry = { name: string; data: Buffer } | { name: string; path: string };

/** One entry after another: the length of its name, the name, its size in eight bytes, and what it holds. */
export async function* pack(entries: Entry[]): AsyncGenerator<Buffer> {
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    let file: FileHandle | null = null;
    try {
      if ('path' in entry) file = await open(entry.path, 'r');
      const size = 'data' in entry ? entry.data.length : (await file!.stat()).size;
      const head = Buffer.alloc(2 + name.length + 8);
      head.writeUInt16BE(name.length);
      name.copy(head, 2);
      head.writeBigUInt64BE(BigInt(size), 2 + name.length);
      yield head;
      if ('data' in entry) yield entry.data;
      else {
        let sent = 0;
        for await (const part of file!.createReadStream({ autoClose: false })) {
          sent += part.length;
          yield part as Buffer;
        }
        if (sent !== size) throw new Error(`파일 크기가 바뀌었습니다: ${entry.name}`);
      }
    } finally {
      await file?.close();
    }
  }
  yield Buffer.alloc(2);
}

const FILE_NAME = /^files\/[A-Za-z0-9_-]{1,100}$/;

/** What a database holds, for the manifest and for saying what came over. */
function countsOf(path: string): Pick<MoveManifest, 'schema' | 'users' | 'boards' | 'cards'> {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    return {
      schema: (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version,
      // Accounts of AIs came in a later version.
      users: (db.prepare(db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'is_agent'").get() ? 'SELECT COUNT(*) AS n FROM users WHERE is_agent = 0' : 'SELECT COUNT(*) AS n FROM users').get() as { n: number }).n,
      boards: count('boards'),
      cards: count('cards'),
    };
  } finally {
    db.close();
  }
}

/**
 * Writes all of the server at `dataDir` into `to`, locked with `passphrase`. The server may run meanwhile: the data
 * is taken as it is at one moment, in the way backups are.
 */
export async function moveOut(dataDir: string, to: string, passphrase: string, version: string, cost: Cost = COST): Promise<MoveManifest> {
  const work = `${to}.work`;
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  try {
    const { backup, missing } = makeBackup(dataDir, work);
    const db = join(work, `${backup.name}.db`);
    const filesDir = join(work, `${backup.name}-files`);
    const ids = existsSync(filesDir) ? readdirSync(filesDir).sort() : [];
    const manifest: MoveManifest = {
      kind: 'mira-move', format: FORMAT, version, at: backup.at, ...countsOf(db),
      files: ids.length, bytes: ids.reduce((sum, id) => sum + statSync(join(filesDir, id)).size, 0), missing,
    };
    const entries: Entry[] = [
      { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) },
      { name: 'mira.db', path: db },
      ...ids.map((id) => ({ name: `files/${id}`, path: join(filesDir, id) })),
    ];
    const part = `${to}.part`;
    try {
      await pipeline(Readable.from(seal(pack(entries), passphrase, cost)), createWriteStream(part, { mode: 0o600 }));
      renameSync(part, to);
    } catch (e) {
      rmSync(part, { force: true });
      throw e;
    }
    return manifest;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}


/**
 * Unlocks a file of `moveOut` and checks all of it, into `movingIn(dataDir)`, which the next start of the server, or
 * `settleMoveIn`, puts in place. Nothing is left behind when anything is wrong.
 */
export async function receive(dataDir: string, sealed: AsyncIterable<Uint8Array>, passphrase: string): Promise<MoveManifest> {
  const done = movingIn(dataDir);
  if (existsSync(done) || existsSync(restoringIn(dataDir))) throw new MoveError(WAITING);
  const part = `${done}.part`;
  rmSync(part, { recursive: true, force: true });
  mkdirSync(join(part, 'mira-files'), { recursive: true, mode: 0o700 });
  try {
    const bytes = new Bytes(unseal(sealed, passphrase));
    let manifest: MoveManifest | null = null;
    let hasDb = false;
    let [files, total] = [0, 0];
    const seen = new Set<string>();
    for (;;) {
      const length = (await bytes.need(2)).readUInt16BE();
      if (length === 0) break;
      const name = (await bytes.need(length)).toString('utf8');
      const size = Number((await bytes.need(8)).readBigUInt64BE());
      if (seen.has(name)) throw new MoveError(DAMAGED);
      seen.add(name);
      if (!manifest) {
        if (name !== 'manifest.json' || size > 64 * 1024) throw new MoveError(DAMAGED);
        manifest = JSON.parse((await bytes.need(size)).toString('utf8')) as MoveManifest;
        if (manifest.kind !== 'mira-move' || manifest.format !== FORMAT) throw new MoveError(DAMAGED);
        if (manifest.schema > SCHEMA) {
          throw new MoveError(`이 파일은 더 새 버전(${manifest.version})의 Mira Task에서 만들었습니다. 이 서버를 먼저 그 버전 이상으로 올린 뒤 다시 가져와 주세요.`);
        }
        const free = (() => {
          const s = statfsSync(part);
          return s.bavail * s.bsize;
        })();
        if (free - manifest.bytes < SPACE_FLOOR) throw new MoveError(`디스크 공간이 모자랍니다. 첨부파일만 ${Math.ceil(manifest.bytes / 1024 ** 2)} MB이고, 서버 디스크에는 그보다 ${Math.round(SPACE_FLOOR / 1024 ** 3)} GB 넘게 남아 있어야 합니다.`);
        writeFileSync(join(part, 'manifest.json'), JSON.stringify(manifest));
        continue;
      }
      let path: string;
      if (name === 'mira.db') {
        path = join(part, 'mira.db');
        hasDb = true;
      } else if (FILE_NAME.test(name)) {
        path = join(part, 'mira-files', name.slice('files/'.length));
        files++;
        total += size;
        if (files > manifest.files || total > manifest.bytes) throw new MoveError(DAMAGED);
      } else throw new MoveError(DAMAGED);
      await pipeline(Readable.from(bytes.stream(size)), createWriteStream(path, { flags: 'wx', mode: 0o600 }));
    }
    if (!(await bytes.isAtEnd()) || !manifest || !hasDb || files !== manifest.files || total !== manifest.bytes) throw new MoveError(DAMAGED);
    const copy = new DatabaseSync(join(part, 'mira.db'), { readOnly: true });
    try {
      const { quick_check: found } = copy.prepare('PRAGMA quick_check').get() as { quick_check: string };
      if (found !== 'ok') throw new MoveError(DAMAGED);
    } finally {
      copy.close();
    }
    const counts = countsOf(join(part, 'mira.db'));
    if (counts.schema !== manifest.schema || counts.users < 1) throw new MoveError(DAMAGED);
    renameSync(part, done);
    return manifest;
  } catch (e) {
    rmSync(part, { recursive: true, force: true });
    // What the file says is not to be taken for an error of the server.
    if (e instanceof SyntaxError) throw new MoveError(DAMAGED);
    throw e;
  }
}

/**
 * Puts in place what `receive` brought in, while the server is stopped, as it starts. What was there before is backed
 * up first if anyone had an account in it. Gives the manifest, or null when nothing was waiting.
 */
export function settleMoveIn(dataDir: string): { manifest: MoveManifest; before: string | null } | null {
  const dir = movingIn(dataDir);
  if (!existsSync(join(dir, 'mira.db'))) {
    rmSync(`${dir}.part`, { recursive: true, force: true }); // cut off when the server stopped
    return null;
  }
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as MoveManifest;
  const before = restore(dataDir, join(dir, 'mira.db'));
  rmSync(dir, { recursive: true, force: true });
  return { manifest, before };
}

/** Keeps in the database that it came from elsewhere, which the 슈퍼관리자 sees under 관리 → 이사 till they dismiss it. */
export function noteMoveIn(db: DatabaseSync, m: MoveManifest) {
  const notice: MoveNotice = { at: m.at, movedAt: new Date().toISOString(), version: m.version, users: m.users, boards: m.boards, cards: m.cards, files: m.files, bytes: m.bytes };
  db.prepare("INSERT INTO settings VALUES ('movedIn', ?) ON CONFLICT DO UPDATE SET value = excluded.value").run(JSON.stringify(notice));
}

/** Files of `moveOut` that wait to be downloaded, each for an hour. */
export class MoveOuts {
  #dir: string;
  #made = new Map<string, { path: string; userId: number; name: string; size: number; until: number }>();
  constructor(dataDir: string) {
    this.#dir = join(dataDir, 'move-out');
    rmSync(this.#dir, { recursive: true, force: true }); // from before the server started again
  }

  /** Makes one for `userId`, in place of one that they made before. Only one is made at a time. */
  #busy = false;
  async make(dataDir: string, userId: number, passphrase: string, version: string, cost?: Cost) {
    if (this.#busy) throw new MoveError(MAKING);
    this.#busy = true;
    try {
      this.#sweep(userId);
      mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
      const token = randomBytes(24).toString('base64url');
      const path = join(this.#dir, `${token}.mira`);
      const manifest = await moveOut(dataDir, path, passphrase, version, cost);
      const name = `mira-move-${manifest.at.slice(0, 10)}.mira`;
      const size = statSync(path).size;
      this.#made.set(token, { path, userId, name, size, until: Date.now() + KEEP });
      setTimeout(() => this.#sweep(), KEEP + 1000).unref();
      return { token, name, size, manifest };
    } finally {
      this.#busy = false;
    }
  }

  /**
   * Makes one in the background, as a large server takes longer than a proxy in front of it waits for an answer: the
   * page asks after it with `state`. `done` is told of one that was made.
   */
  #states = new Map<number, MoveOutState>();
  start(dataDir: string, userId: number, passphrase: string, version: string, done: (m: MoveManifest) => void, cost?: Cost) {
    if (this.#busy) throw new MoveError(MAKING);
    const state: MoveOutState = { making: true, made: null, failed: null };
    this.#states.set(userId, state);
    const making = this.make(dataDir, userId, passphrase, version, cost).then(
      ({ token, name, size, manifest }) => {
        const { kind: _, format: __, ...shown } = manifest;
        Object.assign(state, { making: false, made: { ...shown, token, name, size } });
        done(manifest);
      },
      (e: unknown) => {
        console.error('move-out failed:', e);
        Object.assign(state, { making: false, failed: e instanceof MoveError ? e.message : NOT_MADE });
      },
    );
    return making;
  }

  /** How the one of `userId` is coming along; a made one only while it can still be downloaded. */
  state(userId: number): MoveOutState {
    const state = this.#states.get(userId);
    if (!state) return { making: false, made: null, failed: null };
    if (state.made && !this.get(state.made.token, userId)) this.#states.delete(userId);
    return this.#states.get(userId) ?? { making: false, made: null, failed: null };
  }

  /** The file behind `token`, for the one who made it. */
  get(token: string, userId: number) {
    const made = this.#made.get(token);
    return made && made.userId === userId && made.until > Date.now() && existsSync(made.path) ? made : null;
  }

  #sweep(userId?: number) {
    for (const [token, made] of this.#made) {
      if (made.until > Date.now() && made.userId !== userId) continue;
      rmSync(made.path, { force: true });
      this.#made.delete(token);
    }
  }
}

/** What a new server takes from its own setting rather than the file: to be looked at after moving. */
const CHECKLIST = [
  '.env의 메일(SMTP_*, MAIL_FROM), 회사 계정 로그인(OIDC_*), AI 서버(LLM_URL, LLM_TOKEN)는 파일에 들어 있지 않습니다. 기존 서버의 .env에서 옮겨 적으세요.',
  '관리 → AI 설정에서 AI 서버 주소가 새 서버에서도 닿는지 확인하세요.',
  '관리 → 백업의 다른 디스크 폴더는 기존 서버의 경로입니다. 새 서버에서 다시 정하세요.',
  '주소(도메인)가 바뀌었다면 OIDC의 돌아올 주소, 캘린더 구독 주소, API를 쓰는 프로그램과 웹훅을 받는 곳의 설정도 바꾸세요.',
];

/** Asks on the terminal without showing what is typed, one question after another. MIRA_MOVE_PASSPHRASE answers them all. */
async function askPassphrase(...questions: string[]): Promise<string[]> {
  const given = process.env.MIRA_MOVE_PASSPHRASE;
  if (given) return questions.map(() => given);
  const { createInterface } = await import('node:readline');
  const isTerminal = !!process.stdin.isTTY;
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: isTerminal });
  // What is typed is not shown; only that it ended.
  (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
    if (/[\r\n]/.test(s)) process.stdout.write('\n');
  };
  // Lines in the order they come, also when they come all at once from a pipe.
  const lines = rl[Symbol.asyncIterator]();
  const answers: string[] = [];
  try {
    for (const question of questions) {
      process.stdout.write(question);
      const next = await lines.next();
      answers.push(next.done ? '' : next.value);
      if (!isTerminal) process.stdout.write('\n');
    }
  } finally {
    rl.close();
  }
  return answers;
}

const sizeOf = (bytes: number) => (bytes < 1024 ** 2 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`);
const said = (m: MoveManifest) => `계정 ${m.users}개, 보드 ${m.boards}개, 카드 ${m.cards}개, 첨부파일과 사진 ${m.files}개(${sizeOf(m.bytes)})`;

// `npm run move-out -- [파일]` on the old server, while it runs; `npm run move-in -- <파일>` on the new one, stopped.
if (import.meta.main) {
  const dataDir = process.env.DATA_DIR ?? './data';
  const [what, file, ...rest] = process.argv.slice(2);
  try {
    if (what === 'out') {
      if (!existsSync(join(dataDir, 'mira.db'))) throw new MoveError(`DB 파일이 없습니다: ${join(dataDir, 'mira.db')}`);
      const to = resolve(file ?? `mira-move-${new Date().toISOString().slice(0, 10)}.mira`);
      if (existsSync(to)) throw new MoveError(`이미 있는 파일입니다: ${to}`);
      const [passphrase, again] = await askPassphrase('파일 암호(8자 이상): ', '파일 암호 확인: ');
      if (passphrase.length < 8) throw new MoveError('암호는 8자 이상이어야 합니다.');
      if (again !== passphrase) throw new MoveError('두 암호가 서로 다릅니다.');
      const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
      const manifest = await moveOut(dataDir, to, passphrase, version);
      console.log(`이사용 파일을 만들었습니다: ${to} (${sizeOf(statSync(to).size)})`);
      console.log(said(manifest));
      if (manifest.missing) console.warn(`찾을 수 없는 파일 ${manifest.missing}개는 건너뛰었습니다.`);
      console.log('이 암호를 잊으면 아무도 파일을 열 수 없습니다. 옮긴 뒤에는 파일을 지워 주세요.');
    } else if (what === 'in' && file) {
      if (!existsSync(file)) throw new MoveError(`파일이 없습니다: ${file}`);
      stopped(dataDir);
      if (hasUsers(join(dataDir, 'mira.db')) && !rest.includes('--replace')) {
        throw new MoveError('이 서버에는 이미 자료가 있습니다. 바꾸려면 --replace를 붙여 다시 실행하세요. 지금 자료는 먼저 백업합니다.');
      }
      const [passphrase] = await askPassphrase('파일 암호: ');
      const { createReadStream } = await import('node:fs');
      mkdirSync(dataDir, { recursive: true });
      await receive(dataDir, createReadStream(file), passphrase);
      const { manifest, before } = settleMoveIn(dataDir)!;
      const { openDb } = await import('./db.ts');
      const db = openDb(join(dataDir, 'mira.db'));
      noteMoveIn(db, manifest);
      db.close();
      console.log(`가져왔습니다: ${basename(file)} (${manifest.at.slice(0, 10)}, 버전 ${manifest.version})`);
      console.log(said(manifest));
      if (before) console.log(`가져오기 전 자료는 백업해 두었습니다: ${join(dataDir, 'backups', before)}.db`);
      console.log(`\n서버를 시작한 뒤 기존 계정으로 로그인하세요. 확인할 것:\n${CHECKLIST.map((line) => `- ${line}`).join('\n')}`);
    } else {
      console.log('기존 서버에서: npm run move-out -- [만들 파일]\n새 서버에서(서버를 멈추고): npm run move-in -- <파일> [--replace]');
      process.exitCode = what ? 1 : 0;
    }
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  }
}

export { CHECKLIST as MOVE_CHECKLIST };
