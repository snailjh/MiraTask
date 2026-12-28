import { randomInt, timingSafeEqual } from 'node:crypto';
import { hashToken } from './auth.ts';
import type { MailLimits } from './emailCodes.ts';
import type { Mailer } from './mail.ts';

/** How long a temporary password works. */
export const TEMP_MS = 30 * 60 * 1000;
/** Letters that are not taken for others when read off a mail: no 0/o, 1/l/i. */
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';

/** Twelve letters in three groups, like `k7mq-3xpe-9wrt`: some 59 bits, not to be guessed in the tries a login has. */
export function newTempPassword() {
  return [0, 1, 2].map(() => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-');
}

/**
 * Passwords for one login, mailed to who forgot theirs. Until one is used the password they had still works, so that
 * asking for one in someone else's name locks no one out; and the one used is at once replaced by a password of their
 * own. Kept in memory only, one per person, by its hash.
 */
export class TempPasswords {
  private byUser = new Map<number, { hash: string; expiresAt: number }>();
  private mail: Mailer;
  private limits: MailLimits;

  constructor(mail: Mailer, limits: MailLimits) {
    this.mail = mail;
    this.limits = limits;
  }

  /**
   * Mails a new one to `user`, when there is such an account, and forgets the one before. The answer is the same
   * either way, and comes before the mail is sent, so that it does not tell whether there is an account by the
   * address. Too many asked for one address or from one place throws, whether or not there is one.
   */
  ask(email: string, user: { id: number; name: string } | null, place: string | null) {
    this.limits.check(email, place);
    this.limits.count(email, place, !!user);
    if (!user) return;
    const password = newTempPassword();
    this.byUser.set(user.id, { hash: hashToken(password), expiresAt: Date.now() + TEMP_MS });
    const text = [
      `${user.name}님, Mira Task 임시 비밀번호입니다.`,
      '',
      `임시 비밀번호: ${password}`,
      '',
      '30분 안에 이 비밀번호로 로그인한 뒤 새 비밀번호를 정해 주세요. 한 번만 쓸 수 있습니다.',
      '직접 요청하지 않았다면 이 메일은 무시해 주세요. 지금 쓰는 비밀번호는 그대로입니다.',
      '',
      '- Mira Task',
    ].join('\n');
    this.mail.send(email, '[Mira Task] 임시 비밀번호', text).catch((e) => console.error('mail', e instanceof Error ? e.message : e));
  }

  /** Whether `password` is the one mailed to them and still works. If so, it is used up. */
  use(userId: number, password: string): boolean {
    const t = this.byUser.get(userId);
    if (!t) return false;
    if (t.expiresAt < Date.now()) {
      this.byUser.delete(userId);
      return false;
    }
    const given = Buffer.from(hashToken(password.trim().toLowerCase()));
    if (!timingSafeEqual(given, Buffer.from(t.hash))) return false;
    this.byUser.delete(userId);
    return true;
  }

  /** Their password was set some other way: the one mailed stops working. */
  forget(userId: number) {
    this.byUser.delete(userId);
  }
}
