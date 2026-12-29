import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import nodemailer from 'nodemailer';
import type { Db } from './db.ts';

/** Sends mail from the team's own address. */
export interface Mailer {
  /** The address it is sent from, for admins to see. */
  from: string;
  send(to: string, subject: string, text: string): Promise<void>;
}

/** An SMTP account to send from. */
export interface SmtpConfig {
  host: string;
  port: number;
  /** TLS from the start, as on port 465; otherwise STARTTLS if the server offers it. */
  secure: boolean;
  user: string;
  pass: string;
  /** When it is sent from another address than `user`. */
  from?: string;
}

/** A mailer that can also say, before it is used, whether the server takes it: the address, the account, the password. */
export type CheckedMailer = Mailer & { verify(): Promise<void> };
export type MakeMailer = (config: SmtpConfig) => CheckedMailer;

export const smtpMailer: MakeMailer = (config) => {
  const from = config.from?.trim() || config.user;
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.user, pass: config.pass },
    connectionTimeout: 15_000,
    socketTimeout: 20_000,
  });
  return {
    from,
    async send(to, subject, text) {
      await transport.sendMail({ from: `"Mira Task" <${from}>`, to, subject, text });
    },
    async verify() {
      await transport.verify();
    },
  };
};

export const SMTP_FAILED = 'SMTP 서버에 연결하지 못했습니다. 주소, 포트, 계정과 비밀번호를 확인해 주세요. ({0})';
export const SMTP_NO_ANSWER = 'SMTP 서버가 응답하지 않습니다. 이 서버에서 그 포트로 나가는 길이 방화벽에 막혀 있을 수 있습니다. 클라우드 서버는 25번을 막는 곳이 많고, 465나 587은 보안 그룹이나 방화벽에서 나가는 쪽을 열어야 할 수 있습니다. ({0})';
export const SMTP_NO_GREETING = 'SMTP 서버에 연결은 됐지만 인사가 오지 않았습니다. 465번이면 암호화를 SSL/TLS로, 587번이면 STARTTLS로 골라 주세요. ({0})';
export const SMTP_WRONG_TLS = 'SMTP 서버와 암호화 방식이 맞지 않습니다. 465번이면 SSL/TLS를, 587번이면 STARTTLS를 골라 주세요. ({0})';
export const SMTP_REFUSED = 'SMTP 서버가 그 포트에서 연결을 받지 않습니다. 포트 번호를 확인해 주세요. ({0})';
export const SMTP_NO_HOST = 'SMTP 서버 주소를 찾지 못했습니다. 주소의 철자와 이 서버의 DNS를 확인해 주세요. ({0})';
export const SMTP_LOGIN = 'SMTP 서버가 계정이나 비밀번호를 받지 않았습니다. Gmail과 Zoho처럼 앱 비밀번호를 따로 만들어 써야 하는 곳도 있습니다. ({0})';
export const SMTP_CERTIFICATE = 'SMTP 서버의 인증서를 믿을 수 없습니다. 회사망이 암호화된 연결을 검사하고 있다면 이 서버의 Node.js가 회사 인증서를 쓰게 해야 합니다. ({0})';

/** What to tell the 슈퍼관리자 when the SMTP server could not be reached or would not take the account, by what went wrong. */
export function smtpTrouble(e: unknown): string {
  const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown };
  const text = typeof message === 'string' ? message : '';
  if (/certificate|CERT_|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(text)) return SMTP_CERTIFICATE;
  if (code === 'EAUTH') return SMTP_LOGIN;
  if (code === 'EDNS' || /ENOTFOUND|EAI_AGAIN/.test(text)) return SMTP_NO_HOST;
  if (/ECONNREFUSED/.test(text)) return SMTP_REFUSED;
  if (/wrong version number|packet length too long|ssl3_get_record/i.test(text)) return SMTP_WRONG_TLS;
  if (code === 'ETIMEDOUT' && /greeting/i.test(text)) return SMTP_NO_GREETING;
  if (code === 'ETIMEDOUT' || /ETIMEDOUT|EHOSTUNREACH|ENETUNREACH/.test(text)) return SMTP_NO_ANSWER;
  return SMTP_FAILED;
}

/**
 * Mail through SMTP, as `.env` says: SMTP_HOST (Zoho by default), SMTP_PORT (465, with TLS from the start), SMTP_USER,
 * SMTP_PASS (an app password of that account), and MAIL_FROM when it is sent from another address than SMTP_USER.
 * Without a user and a password there is none, and nothing that needs mail asks for it.
 */
export function smtpFromEnv(env: NodeJS.ProcessEnv = process.env): SmtpConfig | null {
  const user = env.SMTP_USER?.trim();
  const pass = env.SMTP_PASS;
  if (!user || !pass) return null;
  const port = Number(env.SMTP_PORT) || 465;
  return {
    host: env.SMTP_HOST?.trim() || 'smtp.zoho.com',
    port,
    secure: env.SMTP_SECURE ? env.SMTP_SECURE !== '0' : port === 465,
    user,
    pass,
    from: env.MAIL_FROM?.trim() || undefined,
  };
}

export function mailFromEnv(env: NodeJS.ProcessEnv = process.env): Mailer | null {
  const config = smtpFromEnv(env);
  return config && smtpMailer(config);
}

/** Where the SMTP account that the 슈퍼관리자 gives is kept. */
const KEY = 'smtp';
/** What the password is bound to, so that a sealed one put under another setting does not open. */
const AAD = Buffer.from('smtp-pass');

/**
 * Locks what must not be read from the database or a backup of it, such as the SMTP password, with a key kept in a
 * file of the data folder, apart from the database: whoever has a copy of the database alone cannot open it. Moved to
 * another server without that file, it cannot be opened there either, and is given again.
 */
export class SecretBox {
  private path: string;
  constructor(dataDir: string) {
    this.path = join(dataDir, 'secrets.key');
  }
  private key(create: boolean): Buffer {
    if (create) {
      try {
        writeFileSync(this.path, randomBytes(32), { flag: 'wx', mode: 0o600 });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      }
    }
    return readFileSync(this.path);
  }
  seal(text: string, aad: Buffer): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key(true), iv);
    cipher.setAAD(aad);
    const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
  }
  /** Null when the key is not there or is another one. */
  open(sealed: string, aad: Buffer): string | null {
    try {
      const bytes = Buffer.from(sealed, 'base64');
      const decipher = createDecipheriv('aes-256-gcm', this.key(false), bytes.subarray(0, 12));
      decipher.setAAD(aad);
      decipher.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
    } catch {
      return null;
    }
  }
}

/** As it is kept: all but the password as it is, and the password sealed. */
type KeptSmtp = Omit<SmtpConfig, 'pass'> & { sealed?: string; pass?: string };

/**
 * The mail of the server as it is now: the SMTP account that the 슈퍼관리자 gave under 관리 › 보안, or else the one of
 * `.env`. It changes without a restart, and whatever sends mail asks it each time whether there is any.
 */
export class MailSwitch implements Mailer {
  private chosen: CheckedMailer | null = null;
  private db: Db;
  private fallback: Mailer | null;
  private make: MakeMailer;
  private box: SecretBox;
  constructor(db: Db, fallback: Mailer | null, box: SecretBox, make: MakeMailer = smtpMailer) {
    this.db = db;
    this.fallback = fallback;
    this.make = make;
    this.box = box;
    const kept = this.kept();
    // Kept before passwords were sealed: sealed now.
    if (kept?.pass) this.keep({ ...kept, pass: kept.pass });
    const config = this.config();
    if (config) this.chosen = make(config);
    else if (kept) console.error('관리 › 보안의 SMTP 비밀번호를 열 수 없습니다(secrets.key가 없거나 다릅니다). 다시 입력해 주세요.');
  }

  private kept(): KeptSmtp | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY) as { value: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.value) as KeptSmtp;
    } catch {
      return null;
    }
  }
  private keep(config: SmtpConfig) {
    const { pass, ...rest } = config;
    const kept: KeptSmtp = { ...rest, sealed: this.box.seal(pass, AAD) };
    this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(KEY, JSON.stringify(kept));
  }

  /** What the 슈퍼관리자 gave, with its password; null also when the password cannot be opened. */
  config(): SmtpConfig | null {
    const kept = this.kept();
    if (!kept) return null;
    const { sealed, pass: plain, ...rest } = kept;
    const pass = sealed ? this.box.open(sealed, AAD) : (plain ?? null);
    return pass ? { ...rest, pass } : null;
  }
  private get current(): Mailer | null {
    return this.chosen ?? this.fallback;
  }
  isOn() {
    return !!this.current;
  }
  /** Where the mail comes from: chosen in the page, from `.env`, or none. */
  get source(): 'admin' | 'env' | null {
    return this.chosen ? 'admin' : this.fallback ? 'env' : null;
  }
  get from() {
    return this.current?.from ?? '';
  }
  async send(to: string, subject: string, text: string) {
    if (!this.current) throw new Error('mail is off');
    await this.current.send(to, subject, text);
  }

  /** Takes an account once the server has taken it: a wrong address or password is told, and nothing changes. */
  async choose(config: SmtpConfig) {
    const next = this.make(config);
    await next.verify();
    this.keep(config);
    this.chosen = next;
  }
  /** Back to `.env`, if it has one. */
  forget() {
    this.db.prepare('DELETE FROM settings WHERE key = ?').run(KEY);
    this.chosen = null;
  }
}
