import { createHmac, randomBytes } from 'node:crypto';

// One-time codes as authenticator apps such as Google Authenticator make them (RFC 6238): six digits from a shared
// secret and the time, new every 30 seconds.

const STEP_SECONDS = 30;
const DIGITS = 6;
/** Steps either side of now that still count, for clocks a little apart and codes typed just as they change. */
const DRIFT = 1;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function toBase32(bytes: Buffer): string {
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  let out = '';
  for (let i = 0; i < bits.length; i += 5) out += ALPHABET[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  return out;
}

export function fromBase32(text: string): Buffer {
  let bits = '';
  for (const c of text.toUpperCase().replace(/[\s=]/g, '')) {
    const v = ALPHABET.indexOf(c);
    if (v < 0) throw new Error('base32가 아닙니다.');
    bits += v.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

/** A new secret, as the app is given it. */
export const newSecret = () => toBase32(randomBytes(20));

/** The step of time a code belongs to. */
export const stepAt = (ms: number) => Math.floor(ms / 1000 / STEP_SECONDS);

/** The code of one step. */
export function codeAt(secret: Buffer, step: number, digits = DIGITS): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const at = mac[mac.length - 1] & 0x0f;
  const value = (mac.readUInt32BE(at) & 0x7fffffff) % 10 ** digits;
  return String(value).padStart(digits, '0');
}

/**
 * The step whose code was typed, or null. `after` is the step of the code used last: a code works once, so one seen
 * over someone's shoulder is of no use.
 */
export function matchCode(secret: string, typed: string, now = Date.now(), after = -1): number | null {
  const code = typed.replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) return null;
  const key = fromBase32(secret);
  const step = stepAt(now);
  for (let s = step - DRIFT; s <= step + DRIFT; s++) if (s > after && codeAt(key, s) === code) return s;
  return null;
}

/** What the app reads from the QR code: the secret, and the names it shows. */
export const otpUri = (secret: string, account: string, issuer = 'Mira Task') =>
  `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
