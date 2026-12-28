import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Db } from './db.ts';

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password.normalize('NFC'), salt, 64);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

// Compared against when the email is unknown, so both cases take equally long.
const dummyHash = await hashPassword(randomBytes(16).toString('hex'));

export async function verifyPassword(password: string, stored: string | undefined): Promise<boolean> {
  const [salt, key] = (stored ?? dummyHash).split(':').map((s) => Buffer.from(s, 'hex'));
  const actual = await scryptAsync(password.normalize('NFC'), salt, key.length);
  return timingSafeEqual(actual, key) && stored !== undefined;
}

export const newToken = () => randomBytes(24).toString('base64url');
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Makes the secret part of a link that sets a new password. It works once, for a day. */
export function createResetToken(db: Db, userId: number): string {
  const token = newToken();
  db.prepare('INSERT INTO invites (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(hashToken(token), userId, Date.now() + 24 * 60 * 60 * 1000);
  return token;
}

const MAX_KEYS = 10_000;

/** Blocks a key for a while after too many failures. Kept in memory only. */
export class Throttle {
  private fails = new Map<string, { count: number; resetAt: number }>();
  private max: number;
  private windowMs: number;

  constructor(max: number, windowMs: number) {
    this.max = max;
    this.windowMs = windowMs;
  }

  blocked(key: string): boolean {
    const f = this.fails.get(key);
    if (f && f.resetAt < Date.now()) this.fails.delete(key);
    return (this.fails.get(key)?.count ?? 0) >= this.max;
  }

  fail(key: string) {
    // Kept small by forgetting what has run out, and then the oldest. Never all at once, as that would let anyone
    // who fails often enough start over.
    if (this.fails.size >= MAX_KEYS) for (const [k, f] of this.fails) if (f.resetAt < Date.now()) this.fails.delete(k);
    for (const k of this.fails.keys()) {
      if (this.fails.size < MAX_KEYS) break;
      this.fails.delete(k);
    }
    const f = this.fails.get(key) ?? { count: 0, resetAt: Date.now() + this.windowMs };
    f.count++;
    this.fails.set(key, f);
  }

  clear(key: string) {
    this.fails.delete(key);
  }
}
