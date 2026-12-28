import { randomInt, timingSafeEqual } from 'node:crypto';
import { hashToken, newToken, Throttle } from './auth.ts';
import { fail } from './core.ts';
import type { Mailer } from './mail.ts';

/** How long a code works, how soon another may be sent, and how many wrong ones end it. */
export const CODE_MS = 10 * 60 * 1000;
export const RESEND_MS = 60 * 1000;
export const MAX_TRIES = 5;
const HOUR = 60 * 60 * 1000;

/** What the code is for, in the words of the mail. */
export type CodeFor = '가입' | '이메일 변경';

interface Pending<T> {
  email: string;
  why: CodeFor;
  codeHash: string;
  expiresAt: number;
  sentAt: number;
  tries: number;
  data: T;
}

/**
 * How much mail goes out: per address, per place and per day, so that the account it is sent from stays in good
 * standing. One for all that is sent.
 */
export class MailLimits {
  private perEmail = new Throttle(5, HOUR);
  private perPlace = new Throttle(20, HOUR);
  private perDay = new Throttle(400, 24 * HOUR);

  /** Throws when another mail to `email`, asked for from `place`, would be too many. */
  check(email: string, place: string | null) {
    if (this.perEmail.blocked(email.toLowerCase()) || (place && this.perPlace.blocked(place))) throw fail(429, '메일을 너무 자주 보냈습니다. 한 시간 뒤에 다시 시도해 주세요.');
    if (this.perDay.blocked('all')) throw fail(429, '오늘 보낼 수 있는 메일을 다 보냈습니다. 내일 다시 시도하거나 관리자에게 알려 주세요.');
  }

  /** One more asked for. `isSent`: one more gone out too, which alone counts for the day. */
  count(email: string, place: string | null, isSent = true) {
    this.perEmail.fail(email.toLowerCase());
    if (place) this.perPlace.fail(place);
    if (isSent) this.perDay.fail('all');
  }
}

/**
 * Six digits sent to an address, which show that whoever gives them back reads its mail. Kept in memory only, by the
 * hash of a ticket that the browser holds: a restart asks them to start again, and nothing of it is left on disk.
 */
export class EmailCodes {
  private pending = new Map<string, Pending<unknown>>();
  private mail: Mailer;
  private limits: MailLimits;

  constructor(mail: Mailer, limits = new MailLimits()) {
    this.mail = mail;
    this.limits = limits;
  }

  /** Sends a code to `email` and gives the ticket to give it back with. `data` comes back when it is right. */
  async start<T>(email: string, why: CodeFor, data: T, place: string | null): Promise<string> {
    this.sweep();
    const ticket = newToken();
    const p: Pending<T> = { email, why, codeHash: '', expiresAt: 0, sentAt: 0, tries: 0, data };
    await this.send(p, place);
    this.pending.set(hashToken(ticket), p);
    return ticket;
  }

  /** Another code for the same ticket, after a while. The one before stops working. */
  async resend(ticket: string, place: string | null) {
    const p = this.live(ticket);
    const wait = p.sentAt + RESEND_MS - Date.now();
    if (wait > 0) throw fail(429, '{0}초 뒤에 다시 보낼 수 있습니다.', { 0: Math.ceil(wait / 1000) });
    await this.send(p, place);
  }

  /**
   * What the ticket was for, when the code is right; then it is used up. Too many wrong ones end it too. `isFor` says
   * whether it was for this request, asked first, so that someone else's request does not use it up.
   */
  check<T>(ticket: string, code: string, isFor: (data: T) => boolean): { email: string; data: T } {
    const key = hashToken(ticket);
    const p = this.live(ticket) as Pending<T>;
    if (!isFor(p.data)) throw fail(400, '다른 요청의 인증번호입니다.');
    const given = Buffer.from(hashToken(code.replace(/\D/g, '')));
    if (!timingSafeEqual(given, Buffer.from(p.codeHash))) {
      p.tries++;
      if (p.tries >= MAX_TRIES) {
        this.pending.delete(key);
        throw fail(401, '인증번호를 너무 많이 틀렸습니다. 처음부터 다시 해 주세요.');
      }
      throw fail(401, '인증번호가 맞지 않습니다. {0}번 더 입력할 수 있습니다.', { 0: MAX_TRIES - p.tries });
    }
    this.pending.delete(key);
    return { email: p.email, data: p.data };
  }

  private live(ticket: string) {
    const key = hashToken(ticket);
    const p = this.pending.get(key);
    if (!p || p.expiresAt < Date.now()) {
      this.pending.delete(key);
      throw fail(400, '인증번호가 만료되었습니다. 처음부터 다시 해 주세요.');
    }
    return p;
  }

  private async send(p: Pending<unknown>, place: string | null) {
    this.limits.check(p.email, place);
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    try {
      await this.mail.send(
        p.email,
        `[Mira Task] ${p.why} 인증번호 ${code}`,
        [
          `Mira Task ${p.why} 인증번호: ${code}`,
          '',
          '10분 안에 화면에 입력해 주세요.',
          '직접 요청하지 않았다면 이 메일은 무시해 주세요.',
          '',
          '- Mira Task',
        ].join('\n'),
      );
    } catch (e) {
      console.error('mail', e instanceof Error ? e.message : e);
      throw fail(502, '인증 메일을 보내지 못했습니다. 이메일 주소를 확인하거나 잠시 뒤에 다시 시도해 주세요.');
    }
    // Counted once sent, so that a slip of the server does not use them up.
    this.limits.count(p.email, place);
    const at = Date.now();
    Object.assign(p, { codeHash: hashToken(code), sentAt: at, expiresAt: at + CODE_MS, tries: 0 });
  }

  private sweep() {
    for (const [k, p] of this.pending) if (p.expiresAt < Date.now()) this.pending.delete(k);
  }
}
