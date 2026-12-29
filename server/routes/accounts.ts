import { isLanguage, LANGUAGE_IDS } from '../../shared/locales.ts';
import { announcementsFor } from './announcement.ts';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { setKoreanHolidays } from '../../shared/holidays.ts';
import { AI_FEATURES, type AiFeatures, type ApiToken, canManageBoardSharing, type AuditEntry, type Features, type Invite, isAdmin, isSuper, type LoginPlace, type Me, type PendingInvite, type Role, ROLE_NAMES, ROLES, type ServerEvent, type Settings, type User } from '../../shared/types.ts';
import { createResetToken, ENDED, hashPassword, hashToken, newToken, Throttle, verifyPassword } from '../auth.ts';
import { matchCode, newSecret, otpUri } from '../otp.ts';
import { type App, AGENT_GONE, MEMBER_GONE, DAY, type Env, fail, INSIDE, type Row } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import { tx } from '../db.ts';
import { AI_FEATURE_OFF, aiOn } from '../llm.ts';
import { EmailCodes, MailLimits } from '../emailCodes.ts';
import { TempPasswords } from '../tempPasswords.ts';
import { MailSwitch, SMTP_FAILED, smtpTrouble, type SmtpConfig } from '../mail.ts';
import { type Oidc, OidcClient, OidcError, type OidcPerson } from '../oidc.ts';
import { DiskFull } from '../files.ts';
import { clientAddress, trustedProxies } from '../clientAddress.ts';
import { seenPeople } from '../access.ts';
import type { ApiTokenRow, BoardRow, SessionRow, UserRow } from '../rows.ts';
import { account, email, password, text } from '../schemas.ts';

const SESSION_MS = 30 * DAY;
/** How long a link to join works. It works for one person only. */
const JOIN_MS = 3 * DAY;
const COOKIE = 'mira_session';
/** Whether 도움말 opens by itself for who is new. HELP_GREETING=off does without, as the tests of the screen need. */
const greetsWithHelp = () => process.env.HELP_GREETING !== 'off';
/** How long the step for the code from the app waits, once the password was right. */
const OTP_TICKET_MS = 5 * 60 * 1000;
/** How long the step for a new password waits, once a temporary one let them in. */
const NEW_PASSWORD_MS = 15 * 60 * 1000;
/** What stands for the password of who joined by SSO: the hash of one that nobody was ever told. */
const unusable = await hashPassword(newToken());

/** The login a request came by: a session, or an API token. */
type Login = { userId: number; session: string | null; tokenId: number | null };
const loginOf = (c: Context<Env>): Login => {
  const cookie = getCookie(c, COOKIE);
  return { userId: c.get('user').id, session: cookie ? hashToken(cookie) : null, tokenId: c.get('token')?.id ?? null };
};
function holdsLogin(get: Ctx['get'], l: Login) {
  const at = Date.now();
  if (l.tokenId !== null) return !!get('SELECT 1 FROM api_tokens t JOIN users u ON u.id = t.user_id WHERE t.id = ? AND (t.expires_at IS NULL OR t.expires_at > ?) AND u.active = 1', l.tokenId, at);
  if (l.session !== null) return !!get('SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1', l.session, at);
  return false;
}
/**
 * Whether the login a request came by still works, for a request that may outlast it, as a long upload. One from
 * inside, as of an AI, came by none: its account is on.
 */
export function stillIn(get: Ctx['get'], c: Context<Env>): boolean {
  const l = loginOf(c);
  return l.session === null && l.tokenId === null && c.req.header(INSIDE)
    ? !!get('SELECT 1 FROM users WHERE id = ? AND active = 1', l.userId)
    : holdsLogin(get, l);
}

/**
 * What an API token may do: the work on boards and cards, as its owner may, and reading who is on the team. Not the
 * account, the team or the server, nor the webhooks, nor making more tokens: someone who got hold of one gets no
 * further than the work. One that only reads, only GET.
 */
export function tokenMay(method: string, path: string, canWrite: boolean): boolean {
  if (method !== 'GET' && !canWrite) return false;
  if (/^\/api\/boards\/\d+\/webhooks/.test(path)) return false;
  const [, , part] = path.split('/');
  if (['boards', 'cards', 'columns', 'labels', 'comments', 'versions', 'notices', 'processes', 'files', 'report-notes', 'report-items', 'search', 'card-notes'].includes(part)) return true;
  return method === 'GET' && (path === '/api/me' || ['users', 'groups', 'holidays', 'images', 'calendar'].includes(part));
}

/**
 * Signing up and in, and the team. Everything registered after these needs a login. With `mail`, an address is taken
 * only once a code sent to it has come back: on joining, and on changing one's address. Who forgot their password gets
 * one for a single login by mail, and sets one of their own right after.
 */
export function accountRoutes(app: App, x: Ctx, mail: MailSwitch, oidc: Oidc | null = null) {
  const { db, inside, listeners, get, all, run, insert, emit, now, audit, files, sweepFiles, patch, body, row, rowOf, toUser, requireAdmin, requireSuper, actsAsAdmin, looksAfter, owns } = x;

  const loginThrottle = new Throttle(10, 15 * 60 * 1000);
  /** Of codes from the app, per person: six digits are guessed sooner than a password. */
  const otpThrottle = new Throttle(5, 15 * 60 * 1000);
  /**
   * Who got the password right and is yet to give the code from the app (`otp`), or to set a new password, having
   * come in with a temporary one (`password`, and `otp` with `isTemp` before that). By the hash of what their browser
   * holds. In memory only.
   */
  const tickets = new Map<string, { userId: number; expiresAt: number; stage: 'otp' | 'password'; isTemp?: boolean }>();
  const newTicket = (t: { userId: number; stage: 'otp' | 'password'; isTemp?: boolean }) => {
    const ticket = newToken();
    for (const [k, old] of tickets) if (old.expiresAt < Date.now()) tickets.delete(k);
    tickets.set(hashToken(ticket), { ...t, expiresAt: Date.now() + (t.stage === 'otp' ? OTP_TICKET_MS : NEW_PASSWORD_MS) });
    return ticket;
  };
  /**
   * The logins of someone that are under way, waiting for the code from the app or for a new password, and the
   * password mailed to them: they go when the password, the app or the account changes, as what let them start did.
   */
  const forgetWaiting = (userId: number) => {
    for (const [k, t] of tickets) if (t.userId === userId) tickets.delete(k);
    temps.forget(userId);
  };
  /** The ticket for that stage, when it still works. */
  const ticketOf = (ticket: string, stage: 'otp' | 'password') => {
    const key = hashToken(ticket);
    const t = tickets.get(key);
    if (!t || t.expiresAt < Date.now() || t.stage !== stage) {
      if (t && t.expiresAt < Date.now()) tickets.delete(key);
      throw fail(401, '로그인한 지 오래되었습니다. 이메일과 비밀번호부터 다시 입력해 주세요.');
    }
    return { key, ...t };
  };
  const otpCode = z.string().trim().max(20);
  const mailLimits = new MailLimits();
  const codes = new EmailCodes(mail, mailLimits);
  const temps = new TempPasswords(mail, mailLimits);
  /** Whether the server sends mail now: what needs it is there only then. */
  const mailOn = () => mail.isOn();
  /** What joining holds until the address is shown to be theirs: never the password itself. */
  type Joining = { kind: 'join'; inviteHash: string; name: string; hash: string };
  type NewEmail = { kind: 'email'; userId: number };
  const ticketCode = z.object({ ticket: z.string().max(100), code: otpCode });

  /**
   * Checks a code from the person's app against their secret, or the one being set up, and marks it used. Throws
   * when it is wrong, and when there were too many wrong ones.
   */
  function checkCode(userId: number, code: string, which: 'otp_secret' | 'otp_pending') {
    const key = `user ${userId}`;
    if (otpThrottle.blocked(key)) throw fail(429, '코드를 너무 많이 틀렸습니다. 15분 뒤에 다시 시도해 주세요.');
    const u = get<UserRow>('SELECT * FROM users WHERE id = ?', userId)!;
    const secret = u[which];
    const step = secret ? matchCode(secret, code, Date.now(), u.otp_step) : null;
    if (step === null) {
      otpThrottle.fail(key);
      throw fail(401, '인증 코드가 맞지 않습니다. 앱에 지금 보이는 6자리를 입력해 주세요.');
    }
    otpThrottle.clear(key);
    run('UPDATE users SET otp_step = ? WHERE id = ?', step, userId);
  }
  /** Of the places that logins come from. A whole office may share one. */
  const placeThrottle = new Throttle(30, 15 * 60 * 1000);
  /** The proxies whose word is taken for whom they pass on: this computer's, and those of TRUSTED_PROXIES. */
  const isTrusted = trustedProxies();
  /** Who is connected: a proxy, or someone straight from the network. */
  const remoteOf = (c: Context) => (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress;
  /** Where a request comes from: through a trusted proxy, the address it passes on (server/clientAddress.ts). */
  const ipOf = (c: Context) => clientAddress(remoteOf(c), (name) => c.req.header(name), isTrusted)?.slice(0, 64) ?? null;
  /** The country Cloudflare finds the address in, which it says through a trusted proxy only. Not for unknown or Tor. */
  const countryOf = (c: Context) => {
    const code = isTrusted(remoteOf(c)) ? c.req.header('cf-ipcountry')?.toUpperCase() : undefined;
    return code && /^[A-Z]{2}$/.test(code) && code !== 'XX' && code !== 'T1' ? code : null;
  };
  const placeOf = (c: Context) => {
    const ip = ipOf(c);
    return ip ? `ip ${ip}` : null;
  };
  /** How seldom it is noted that a login is still used, so that not every request writes. */
  const SEEN_EVERY = 5 * 60 * 1000;
  function startSession(c: Context, userId: number) {
    const token = newToken();
    const at = Date.now();
    run('DELETE FROM sessions WHERE expires_at < ?', at);
    run(
      'INSERT INTO sessions (token_hash, user_id, expires_at, created_at, seen_at, browser, ip, country) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      hashToken(token), userId, at + SESSION_MS, at, at, c.req.header('user-agent')?.slice(0, 300) ?? null, ipOf(c), countryOf(c),
    );
    keepCookie(c, token);
    // Where the team reaches the page, for the links of the mails sent by themselves, such as 알림 메일. Only as a
    // 슈퍼관리자 comes in: the address is the Host the browser sent, which anyone else who can log in could make up,
    // to send the links of everyone's mails to a site of their own.
    if (get("SELECT 1 FROM users WHERE id = ? AND role = 'super'", userId)) {
      run("INSERT INTO settings (key, value) VALUES ('origin', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", x.webhooks.originOf(c));
    }
  }
  /** The cookie of a login, which lasts as long as the login does. */
  const keepCookie = (c: Context, token: string) =>
    setCookie(c, COOKIE, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'Lax',
      secure: c.req.header('x-forwarded-proto') === 'https',
      maxAge: SESSION_MS / 1000,
    });

  function currentUser(c: Context<Env>): User | null {
    const [secret, as] = c.req.header(INSIDE)?.split(' ') ?? [];
    if (secret === inside) {
      const r = get<UserRow>('SELECT * FROM users WHERE id = ? AND active = 1', Number(as) || 0);
      return r ? toUser(r) : null;
    }
    const bearer = c.req.header('authorization')?.match(/^Bearer\s+(\S+)$/)?.[1];
    if (bearer) return tokenUser(c, bearer);
    const token = getCookie(c, COOKIE);
    if (!token) return null;
    const hash = hashToken(token);
    const at = Date.now();
    const r = get<UserRow & { seen_at: number | null; session_ends: number }>(
      // An account that an AI works with is used from inside only, where it is on every board.
      'SELECT u.*, s.seen_at, s.expires_at AS session_ends FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1 AND u.is_agent = 0',
      hash,
      at,
    );
    if (!r) return null;
    if ((r.seen_at ?? 0) < at - SEEN_EVERY) run('UPDATE sessions SET seen_at = ?, ip = ?, country = ? WHERE token_hash = ?', at, ipOf(c), countryOf(c), hash);
    // A login in use goes on: it ends 30 days after it was last used, not after it began. Once a day at most.
    if (r.session_ends < at + SESSION_MS - DAY) {
      run('UPDATE sessions SET expires_at = ? WHERE token_hash = ?', at + SESSION_MS, hash);
      keepCookie(c, token);
    }
    return toUser(r);
  }

  /**
   * The streams of events, each with the login it came by. One whose login has ended, by logging out, by the account
   * being turned off, a password set anew or the login taken away elsewhere, is closed at once: it would go on telling
   * of what changes, as of pages being written, to someone who may no longer see them.
   */
  const connections = new Map<(e: ServerEvent) => void, Login & { end: () => void }>();
  /**
   * Whether what lets someone into the account changed while their password was being worked out, as when an SSO login
   * took the account over: the check then went by what was there before.
   */
  const changedSince = (u: Record<string, unknown>) => {
    const now = get('SELECT password_hash, otp_secret FROM users WHERE id = ? AND active = 1', u.id);
    return !now || now.password_hash !== u.password_hash || now.otp_secret !== u.otp_secret;
  };
  const holds = (l: Login) => holdsLogin(get, l);
  const endGone = () => { for (const k of connections.values()) if (!holds(k)) k.end(); };

  /** Who an API token is for, while it works, and what it may do, which the request keeps. */
  function tokenUser(c: Context<Env>, token: string): User | null {
    const at = Date.now();
    const r = get<UserRow & { token_id: number; can_write: number; used_at: number | null }>(
      `SELECT u.*, t.id AS token_id, t.can_write, t.used_at FROM api_tokens t JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ? AND (t.expires_at IS NULL OR t.expires_at > ?) AND u.active = 1 AND u.is_agent = 0`,
      hashToken(token), at,
    );
    if (!r) throw fail(401, 'API 토큰이 맞지 않거나 만료되었습니다.');
    if ((r.used_at ?? 0) < at - SEEN_EVERY) run('UPDATE api_tokens SET used_at = ? WHERE id = ?', at, r.token_id);
    c.set('token', { id: r.token_id, canWrite: !!r.can_write });
    return toUser(r);
  }

  /** Whether an AI's account goes by this name: a person by it would pass for the AI, in comments and in mentions. */
  const isAgentName = (name: string) => !!get('SELECT 1 FROM users WHERE is_agent = 1 AND lower(name) = lower(?)', name.trim());
  const AGENT_NAME = 'AI 에이전트가 쓰는 이름입니다. 다른 이름을 써 주세요.';

  /**
   * `by`: who brought them in, and looks after them. `boardId`: the one board a guest from outside goes into; who joins
   * the team instead works on its public boards.
   */
  function createUser(a: z.infer<typeof account>, hash: string, role: User['role'], into: { by?: number | null; boardId?: number | null; verified?: boolean } = {}): number {
    if (get('SELECT 1 FROM users WHERE email = ?', a.email)) throw fail(409, '이미 가입된 이메일입니다.');
    if (isAgentName(a.name)) throw fail(409, AGENT_NAME);
    const id = insert(
      'INSERT INTO users (name, email, password_hash, role, created_at, invited_by, guest, email_verified, help_seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      a.name, a.email, hash, role, now(), into.by ?? null, Number(!!into.boardId), Number(!!into.verified), Number(!greetsWithHelp()),
    );
    if (into.boardId) run('INSERT INTO board_members (board_id, user_id) VALUES (?, ?)', into.boardId, id);
    return id;
  }

  const hasUsers = () => !!get('SELECT 1 FROM users LIMIT 1');
  /** Where a link to join goes, in words. */
  const placeName = (i: { role?: string; board_id?: number | null }) =>
    i.board_id
      ? `${get('SELECT name FROM boards WHERE id = ?', i.board_id)?.name ?? '지워진'} 보드`
      : `팀(${ROLE_NAMES[(i.role ?? 'member') as Role] ?? ROLE_NAMES.member})`;
  /** Off unless turned on: the 주간업무 form. On unless turned off: what a server had before these were features. */
  const featuresNow = (): Features => {
    const is = (key: string) => get('SELECT value FROM settings WHERE key = ?', key)?.value as string | undefined;
    return { workReport: is('workReport') === '1', koreanHolidays: is('koreanHolidays') !== '0', naverCalendar: is('naverCalendar') !== '0',
      googleCalendar: is('googleCalendar') !== '0', icloudCalendar: is('icloudCalendar') !== '0' };
  };
  setKoreanHolidays(featuresNow().koreanHolidays);
  const isAdminOtpRequired = () => get("SELECT value FROM settings WHERE key = 'adminOtp'")?.value === '1';
  const needsOtp = (u: User) => isAdmin(u) && !u.hasOtp && isAdminOtpRequired();
  // ---- Public ----

  app.get('/api/me', (c) => {
    const user = currentUser(c);
    const announcements = announcementsFor(x, user?.id ?? null);
    return c.json<Me>({
      user,
      aiEnabled: x.llm.enabled !== false,
      needsSetup: !hasUsers(),
      ...(user && { settings: settingsOf(user.id), features: featuresNow(), aiFeatures: Object.fromEntries(AI_FEATURES.map((f) => [f, !x.llm.off?.has(f)])) as AiFeatures }),
      ...(user && needsOtp(user) && { needsOtp: true }),
      ...(user && !get<{ help_seen: number }>('SELECT help_seen FROM users WHERE id = ?', user.id)?.help_seen && { greet: true }),
      ...(announcements.length > 0 && { announcements }),
      ...(!user && mailOn() && { canMailPassword: true }),
      ...(user && mailOn() && { canMailNotices: true }),
      ...(!user && sso && { sso: sso.name }),
    });
  });

  /** Only what is known, so that a setting that is no more, or a broken one, is not chosen. */
  const settings = z.object({
    language: z.enum(['auto', ...LANGUAGE_IDS]),
    autoTranslate: z.boolean(),
    theme: z.enum(['auto', 'light', 'dark']),
    palette: z.enum(['basic', 'brand']),
    reportScope: z.enum(['all', 'mine']),
    reportForm: z.enum(['cards', 'work']),
    processView: z.enum(['flow', 'time']),
    aiSummaries: z.boolean(),
    noticeMail: z.boolean(),
  }).partial();
  const settingsOf = (userId: number): Settings => {
    try {
      return settings.parse(JSON.parse(get<{ settings: string }>('SELECT settings FROM users WHERE id = ?', userId)!.settings));
    } catch {
      return {};
    }
  };


  app.post('/api/setup', async (c) => {
    const a = await body(c, account.extend({ language: z.string().max(10).optional() }));
    // Not worked out for a server that is set up already: anyone can ask this, as often as they like.
    if (hasUsers()) throw fail(409, '이미 설정이 끝났습니다. 로그인해 주세요.');
    const hash = await hashPassword(a.password);
    const id = tx(db, () => {
      if (hasUsers()) throw fail(409, '이미 설정이 끝났습니다. 로그인해 주세요.');
      // What is made for Korea is there from the start where the server is set up in Korean, and turned on later elsewhere.
      if (a.language && a.language !== 'ko') {
        for (const key of ['koreanHolidays', 'naverCalendar']) run("INSERT INTO settings VALUES (?, '0') ON CONFLICT DO UPDATE SET value = excluded.value", key);
      }
      // And the AI writes what the whole team reads in that language.
      if (isLanguage(a.language)) run("INSERT INTO settings VALUES ('aiLanguage', ?) ON CONFLICT DO UPDATE SET value = excluded.value", a.language);
      // Who sets up the server runs it: the first 슈퍼관리자.
      return createUser(a, hash, 'super', { verified: true });
    });
    setKoreanHolidays(featuresNow().koreanHolidays);
    startSession(c, id);
    return c.json({ ok: true });
  });

  app.post('/api/login', async (c) => {
    const a = await body(c, z.object({ email, password: z.string().max(200) }));
    const place = placeOf(c);
    if (loginThrottle.blocked(a.email) || (place && placeThrottle.blocked(place))) {
      throw fail(429, '로그인 시도가 너무 많습니다. 15분 뒤에 다시 시도해 주세요.');
    }
    // Counted as wrong before the password is worked out, and given back if it is right: many sent at once are not
    // all let through before the first of them is known to be wrong.
    loginThrottle.fail(a.email);
    if (place) placeThrottle.fail(place);
    // Not an account that an AI works with: it never logs in, and sees every board.
    const u = get('SELECT * FROM users WHERE email = ? AND active = 1 AND is_agent = 0', a.email);
    const isRight = (await verifyPassword(a.password, u?.password_hash)) && !changedSince(u!);
    // A password mailed for one login lets them in only to set one of their own.
    const isTemp = !isRight && !!u && temps.use(u.id, a.password);
    if (!isRight && !isTemp) throw fail(401, '이메일 또는 비밀번호가 맞지 않습니다.');
    // Not the place: logging in to one's own account must not make up for guessing at others; this one only is undone.
    loginThrottle.clear(a.email);
    if (place) placeThrottle.undo(place);
    // The code from the app comes next, and then the new password. Till then there is no session.
    if (u!.otp_secret) return c.json({ otp: true, ticket: newTicket({ userId: u!.id, stage: 'otp', isTemp }) });
    if (isTemp) return c.json({ newPassword: true, ticket: newTicket({ userId: u!.id, stage: 'password' }) });
    startSession(c, u!.id);
    return c.json({ ok: true });
  });

  /** The second step of logging in: the code from the authenticator app. */
  app.post('/api/login/otp', async (c) => {
    const a = await body(c, z.object({ ticket: z.string().max(100), code: otpCode }));
    const t = ticketOf(a.ticket, 'otp');
    checkCode(t.userId, a.code, 'otp_secret');
    tickets.delete(t.key);
    if (!get('SELECT 1 FROM users WHERE id = ? AND active = 1 AND is_agent = 0', t.userId)) throw fail(401, '로그인할 수 없는 계정입니다.');
    if (t.isTemp) return c.json({ newPassword: true, ticket: newTicket({ userId: t.userId, stage: 'password' }) });
    startSession(c, t.userId);
    return c.json({ ok: true });
  });

  /**
   * A password for one login, to the address of an account. The answer does not say whether there is one: only that
   * if there is, the mail is on its way.
   */
  app.post('/api/password/forgot', async (c) => {
    if (!mailOn()) throw fail(404, '메일을 보낼 수 없어 관리자에게 비밀번호 재설정 링크를 요청해야 합니다.');
    const a = await body(c, z.object({ email }));
    const u = get<UserRow>('SELECT * FROM users WHERE email = ? AND active = 1 AND is_agent = 0', a.email);
    temps.ask(a.email, u ? { id: u.id, name: u.name } : null, placeOf(c));
    return c.json({ ok: true });
  });

  /** After a temporary password, and the code from the app if they use one: a password of their own, and the app. */
  app.post('/api/login/password', async (c) => {
    const a = await body(c, z.object({ ticket: z.string().max(100), password }));
    ticketOf(a.ticket, 'password');
    const hash = await hashPassword(a.password);
    const t = ticketOf(a.ticket, 'password'); // checked again: it may have been used while hashing
    tickets.delete(t.key);
    const id = tx(db, () => {
      if (!get('SELECT 1 FROM users WHERE id = ? AND active = 1 AND is_agent = 0', t.userId)) throw fail(401, '로그인할 수 없는 계정입니다.');
      run('UPDATE users SET password_hash = ? WHERE id = ?', hash, t.userId);
      // Whoever was logged in with the password before is not any more, and reset links end.
      run('DELETE FROM sessions WHERE user_id = ?', t.userId);
      endGone();
      run('DELETE FROM invites WHERE user_id = ?', t.userId);
      forgetWaiting(t.userId);
      return t.userId;
    });
    audit(id, 'password-mail', id);
    startSession(c, id);
    return c.json({ ok: true });
  });

  app.post('/api/logout', (c) => {
    const token = getCookie(c, COOKIE);
    if (token) run('DELETE FROM sessions WHERE token_hash = ?', hashToken(token));
    endGone();
    deleteCookie(c, COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  // ---- Logging in with an account of the team elsewhere, by OpenID Connect ----

  const sso = oidc && new OidcClient(oidc);
  const SSO_COOKIE = 'mira_oidc';
  /** Where this server is, as the browser reached it: where the provider sends it back to. */
  const originOf = (c: Context) => {
    const url = new URL(c.req.url);
    return `${c.req.header('x-forwarded-proto') ?? url.protocol.slice(0, -1)}://${c.req.header('host') ?? url.host}`;
  };
  /**
   * Sends the browser to log in there. `invite`: the link to join that they came from, which makes their account when
   * the provider vouches for an address nobody has yet.
   */
  app.get('/api/oidc/start', async (c) => {
    if (!sso) throw fail(404, 'SSO 로그인을 쓰지 않습니다.');
    const token = c.req.query('invite');
    if (token && joinInvite(token) === null) return c.redirect('/#sso-error=invite');
    let started: { url: string; state: string };
    try {
      started = await sso.start(originOf(c), token ?? null);
    } catch (e) {
      if (!(e instanceof OidcError)) throw e;
      console.error(`SSO 로그인 시작 실패: ${e.message}`);
      return c.redirect('/#sso-error=provider');
    }
    setCookie(c, SSO_COOKIE, started.state, { path: '/api/oidc', httpOnly: true, sameSite: 'Lax', secure: c.req.header('x-forwarded-proto') === 'https', maxAge: 10 * 60 });
    return c.redirect(started.url);
  });

  /** The link to join behind a token, when it still works and is one; null otherwise. */
  const joinInvite = (token: string) =>
    get('SELECT * FROM invites WHERE token_hash = ? AND expires_at > ? AND user_id IS NULL', hashToken(token), Date.now()) ?? null;

  /**
   * Whose account it is that the provider says logged in: who logged in with it before, else whose address it vouches
   * for, who is linked to it from now on; else, with a link to join, someone new. A reason in a word when nobody.
   */
  function ssoUser(person: OidcPerson, token: string | null): { id: number } | { error: 'inactive' | 'email' | 'unknown' | 'invite' } {
    const linked = get('SELECT u.id, u.active, u.is_agent FROM user_logins l JOIN users u ON u.id = l.user_id WHERE l.issuer = ? AND l.subject = ?', person.issuer, person.subject);
    if (linked) return linked.active && !linked.is_agent ? { id: linked.id as number } : { error: 'inactive' };
    if (!person.email) return { error: 'email' };
    const link = (userId: number) => {
      run('INSERT INTO user_logins (user_id, issuer, subject, created_at) VALUES (?, ?, ?, ?)', userId, person.issuer, person.subject, now());
      audit(userId, 'sso-link', userId, sso!.name);
    };
    const known = get('SELECT id, active, is_agent, email_verified FROM users WHERE email = ?', person.email);
    if (known) {
      if (!known.active || known.is_agent) return { error: 'inactive' };
      const id = known.id as number;
      // An address nobody showed was theirs could have been taken by someone else, to be let into the account of who
      // logs in with it here later. The login server vouches for it now: the account is theirs, and whatever let anyone
      // else in goes, the password, the logins, the API tokens and the app's codes. They set a password again if they like.
      tx(db, () => {
        if (!known.email_verified) {
          run('UPDATE users SET password_hash = ?, otp_secret = NULL, otp_pending = NULL, email_verified = 1 WHERE id = ?', unusable, id);
          run('DELETE FROM sessions WHERE user_id = ?', id);
          run('DELETE FROM api_tokens WHERE user_id = ?', id);
          run('DELETE FROM invites WHERE user_id = ?', id);
          run('DELETE FROM user_logins WHERE user_id = ?', id);
          forgetWaiting(id);
          audit(id, 'sso-takeover', id, sso!.name);
        }
        link(id);
      });
      if (!known.email_verified) endGone();
      return { id };
    }
    if (!token) return { error: 'unknown' };
    const i = joinInvite(token);
    if (!i) return { error: 'invite' };
    // As joining with a password does, with a password nobody knows: they log in here, or set one if they forgot it.
    const local = person.email.split('@')[0].slice(0, 40);
    const name = person.name && !isAgentName(person.name) ? person.name.slice(0, 40) : local;
    const id = tx(db, () => {
      run('DELETE FROM invites WHERE token_hash = ?', i.token_hash);
      const by = get("SELECT id FROM users WHERE id = ? AND active = 1 AND role IN ('admin', 'super')", i.created_by)?.id
        ?? get("SELECT id FROM users WHERE role = 'super' AND active = 1 ORDER BY id LIMIT 1")?.id;
      const id = createUser({ name, email: person.email!, password: '' }, unusable, i.board_id ? 'member' : (i.role as Role), { by: by as number | undefined, boardId: i.board_id, verified: true });
      audit(i.created_by, 'join', id, placeName(i));
      link(id);
      return id;
    });
    emit({ type: 'users' });
    return { id };
  }

  /** Where the provider sends the browser back, with a code for who logged in, or why not. */
  app.get('/api/oidc/callback', async (c) => {
    if (!sso) throw fail(404, 'SSO 로그인을 쓰지 않습니다.');
    const held = getCookie(c, SSO_COOKIE);
    deleteCookie(c, SSO_COOKIE, { path: '/api/oidc' });
    const back = (error: string) => c.redirect(`/#sso-error=${error}`);
    const { code, state, error } = c.req.query();
    if (error) return back(error === 'access_denied' ? 'cancel' : 'provider');
    let found: Awaited<ReturnType<OidcClient['finish']>>;
    try {
      found = await sso.finish(state ?? '', code ?? '', held);
    } catch (e) {
      if (!(e instanceof OidcError)) throw e;
      if (e.code === 'provider') console.error(`SSO 로그인 실패: ${e.message}`);
      return back(e.code);
    }
    const who = ssoUser(found.person, found.data);
    if ('error' in who) return back(who.error);
    // The provider is one step; the code from the app, for who set one up here, is still the other.
    if (get('SELECT otp_secret FROM users WHERE id = ?', who.id)?.otp_secret) return c.redirect(`/#sso-otp=${newTicket({ userId: who.id, stage: 'otp' })}`);
    startSession(c, who.id);
    return c.redirect('/');
  });

  function invite(c: Context): Row {
    const r = get(
      `SELECT i.*, u.name, u.email FROM invites i LEFT JOIN users u ON u.id = i.user_id
       WHERE i.token_hash = ? AND i.expires_at > ? AND (i.user_id IS NULL OR (u.active = 1 AND u.is_agent = 0))`,
      hashToken(c.req.param('token') ?? ''),
      Date.now(),
    );
    if (!r) throw fail(404, '만료되었거나 이미 사용한 링크입니다. 관리자에게 새 링크를 요청해 주세요.');
    return r;
  }

  app.get('/api/invites/:token', (c) => {
    const i = invite(c);
    if (i.user_id) return c.json<Invite>({ kind: 'reset', name: i.name });
    // The board they join, so that they know; the team is just the team.
    const to = i.board_id ? get('SELECT name FROM boards WHERE id = ?', i.board_id)?.name : undefined;
    return c.json<Invite>({ kind: 'join', ...(to && { to: String(to), isBoard: !!i.board_id }) });
  });

  app.post('/api/invites/:token', async (c) => {
    if (invite(c).user_id) {
      const a = await body(c, z.object({ password }));
      const hash = await hashPassword(a.password);
      const i = invite(c); // checked again: the link may have been used while hashing
      tx(db, () => {
        run('UPDATE users SET password_hash = ? WHERE id = ?', hash, i.user_id);
        run('DELETE FROM sessions WHERE user_id = ?', i.user_id);
        endGone();
        run('DELETE FROM invites WHERE user_id = ?', i.user_id);
      });
      loginThrottle.clear(i.email);
      forgetWaiting(i.user_id);
      audit(i.user_id, 'password-reset', i.user_id);
      // A new password is not the code from the app: with that, they log in again.
      if (get('SELECT otp_secret FROM users WHERE id = ?', i.user_id)?.otp_secret) return c.json({ ok: true, login: true });
      startSession(c, i.user_id);
    } else {
      const a = await body(c, account);
      if (mailOn()) {
        // The link stays as it is till the code comes back, so a mail that never comes does not use it up.
        const i = invite(c);
        if (get('SELECT 1 FROM users WHERE email = ?', a.email)) throw fail(409, '이미 가입된 이메일입니다.');
        if (isAgentName(a.name)) throw fail(409, AGENT_NAME);
        const joining: Joining = { kind: 'join', inviteHash: i.token_hash, name: a.name, hash: await hashPassword(a.password) };
        const ticket = await codes.start(a.email, '가입', joining, placeOf(c));
        return c.json({ verify: true, ticket, email: a.email });
      }
      join(c, a, await hashPassword(a.password));
    }
    return c.json({ ok: true });
  });

  /** Makes the account of who joins by a link, and logs them in. */
  function join(c: Context, a: z.infer<typeof account>, hash: string, verified = false) {
    const id = tx(db, () => {
      // One person per link. Checked again: it may have been used while hashing. If joining fails, it still works.
      const i = invite(c);
      run('DELETE FROM invites WHERE token_hash = ?', i.token_hash);
      // Whose link it was looks after them, if they still can; else the 슈퍼관리자.
      const by = get("SELECT id FROM users WHERE id = ? AND active = 1 AND role IN ('admin', 'super')", i.created_by)?.id
        ?? get("SELECT id FROM users WHERE role = 'super' AND active = 1 ORDER BY id LIMIT 1")?.id;
      const id = createUser(a, hash, i.board_id ? 'member' : (i.role as Role), { by: by as number | undefined, boardId: i.board_id, verified });
      audit(i.created_by, 'join', id, placeName(i));
      return id;
    });
    startSession(c, id);
    emit({ type: 'users' });
  }

  /** The code from the mail, and with it the account. */
  app.post('/api/invites/:token/verify', async (c) => {
    if (!mailOn()) throw fail(404, '이메일 인증을 쓰지 않습니다.');
    const a = await body(c, ticketCode);
    const inviteHash = hashToken(c.req.param('token'));
    const { email, data } = codes.check<Joining | NewEmail>(a.ticket, a.code, (d) => d.kind === 'join' && d.inviteHash === inviteHash);
    if (data.kind !== 'join') throw fail(400, '다른 요청의 인증번호입니다.');
    join(c, { name: data.name, email, password: '' }, data.hash, true);
    return c.json({ ok: true });
  });

  /** Another code, to whom the ticket was for. */
  app.post('/api/email-codes/resend', async (c) => {
    if (!mailOn()) throw fail(404, '이메일 인증을 쓰지 않습니다.');
    const a = await body(c, z.object({ ticket: z.string().max(100) }));
    await codes.resend(a.ticket, placeOf(c));
    return c.json({ ok: true });
  });

  // ---- Everything below needs a login ----

  app.use('/api/*', async (c, next) => {
    const user = currentUser(c);
    if (!user) throw fail(401, '로그인이 필요합니다.');
    c.set('user', user);
    const token = c.get('token');
    if (token && !tokenMay(c.req.method, c.req.path, token.canWrite)) {
      throw fail(403, token.canWrite || c.req.method === 'GET' ? 'API 토큰으로는 할 수 없는 일입니다. 화면에서 해 주세요.' : '읽기 전용 API 토큰입니다. 읽기와 쓰기 토큰을 만들어 주세요.');
    }
    await next();
  });

  const disconnected = new Map<number, number>();
  const grace = 30_000;
  app.get('/api/presence', (c) => {
    const connected = new Set(listeners.values());
    const now = Date.now();
    for (const [id, until] of disconnected) {
      if (until <= now) disconnected.delete(id);
      else connected.add(id);
    }
    const seen = seenPeople(c.get('user').id);
    const people = all<{ id: number }>(`SELECT u.id FROM users u WHERE u.active=1 AND u.is_agent=0 AND ${seen.sql}`, ...seen.args);
    c.header('Cache-Control', 'no-store');
    return c.json({ online: people.filter((u) => connected.has(u.id)).map((u) => u.id) });
  });

  app.get('/api/events', (c) =>
    streamSSE(c, async (stream) => {
      const id = c.get('user').id;
      const login = loginOf(c);
      // Nothing more goes out once the login has run out, however it did.
      const send = (e: ServerEvent) => {
        if (stream.aborted) return;
        if (!holds(login)) return end();
        void stream.writeSSE({ data: JSON.stringify(e) });
      };
      const remove = () => {
        connections.delete(send);
        if (!listeners.delete(send)) return;
        if (![...listeners.values()].includes(id)) disconnected.set(id, Date.now() + grace);
      };
      const end = () => { stream.abort(); void stream.close(); };
      listeners.set(send, id);
      connections.set(send, { ...login, end });
      disconnected.delete(id);
      stream.onAbort(remove);
      try {
        while (!stream.aborted) {
          await stream.writeSSE({ event: 'ping', data: '' }); // keeps proxies from closing the connection
          await stream.sleep(25_000);
          // A login that ended some other way, as by running out, ends here too.
          if (!stream.aborted && !holds(login)) end();
        }
      } finally {
        remove();
      }
    }),
  );

  // ---- Team ----

  /** Changes the user's own account. A new email or password also needs the current password. */
  /** Changes some of the user's settings and keeps the others. */
  app.patch('/api/me/settings', async (c) => {
    const me = c.get('user');
    const incoming = await body(c, settings.strict());
    const next = { ...settingsOf(me.id), ...incoming };
    run('UPDATE users SET settings = ? WHERE id = ?', JSON.stringify(next), me.id);
    emit({ type: 'account-settings', userId: me.id });
    return c.json<Settings>(next);
  });

  /** 도움말 has opened by itself for who is new, and does not again. */
  app.post('/api/me/greeted', (c) => {
    run('UPDATE users SET help_seen = 1 WHERE id = ?', c.get('user').id);
    return c.json({ ok: true });
  });

  app.patch('/api/me', async (c) => {
    const me = c.get('user');
    const p = await body(c, z.object({
      name: text(40).optional(),
      email: email.optional(),
      password: password.optional(),
      currentPassword: z.string().max(200).optional(),
    }));
    if (p.name !== undefined && p.name.toLowerCase() !== me.name.toLowerCase() && isAgentName(p.name)) throw fail(409, AGENT_NAME);
    const isNewEmail = p.email !== undefined && p.email !== me.email;
    const before = get('SELECT id, password_hash, otp_secret FROM users WHERE id = ?', me.id)!;
    if (isNewEmail || p.password !== undefined) {
      const key = `account ${me.id}`;
      if (loginThrottle.blocked(key)) throw fail(429, '비밀번호를 너무 많이 틀렸습니다. 15분 뒤에 다시 시도해 주세요.');
      if (!(await verifyPassword(p.currentPassword ?? '', before.password_hash))) {
        loginThrottle.fail(key);
        throw fail(400, '현재 비밀번호가 맞지 않습니다.');
      }
      loginThrottle.clear(key);
    }
    const hash = p.password === undefined ? undefined : await hashPassword(p.password);
    if (isNewEmail && get('SELECT 1 FROM users WHERE email = ?', p.email)) throw fail(409, '다른 계정에서 쓰는 이메일입니다.');
    // A new address is taken once the code sent to it comes back. What else changes, changes now.
    const ticket = isNewEmail && mailOn() ? await codes.start(p.email!, '이메일 변경', { kind: 'email', userId: me.id } satisfies NewEmail, placeOf(c)) : null;
    // Not if the account was taken over, or this login ended, while that was worked out.
    if (changedSince(before) || !holds(loginOf(c))) throw fail(401, ENDED);
    patch('users', me.id, { name: p.name, email: ticket ? undefined : p.email, password_hash: hash, email_verified: isNewEmail && !ticket ? 0 : undefined });
    if (hash) {
      // Signs out every other browser, and ends reset links that are still around.
      run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', me.id, hashToken(getCookie(c, COOKIE)!));
      endGone();
      run('DELETE FROM invites WHERE user_id = ?', me.id);
      forgetWaiting(me.id);
    }
    emit({ type: 'users' });
    return c.json(ticket ? { verify: true, ticket, email: p.email } : { ok: true });
  });

  /** The code sent to a new address, and with it the address. */
  app.post('/api/me/email', async (c) => {
    if (!mailOn()) throw fail(404, '이메일 인증을 쓰지 않습니다.');
    const me = c.get('user');
    const a = await body(c, ticketCode);
    const { email } = codes.check<Joining | NewEmail>(a.ticket, a.code, (d) => d.kind === 'email' && d.userId === me.id);
    if (get('SELECT 1 FROM users WHERE email = ? AND id != ?', email, me.id)) throw fail(409, '다른 계정에서 쓰는 이메일입니다.');
    patch('users', me.id, { email, email_verified: 1 });
    emit({ type: 'users' });
    return c.json({ ok: true });
  });

  /** Whether addresses are checked by mail, and from which one it is sent. */
  const mailState = () => {
    const config = mail.config();
    return {
      from: mail.isOn() ? mail.from : null,
      source: mail.source,
      smtp: config && { host: config.host, port: config.port, secure: config.secure, user: config.user, from: config.from ?? null },
    };
  };
  app.get('/api/admin/mail', (c) => {
    requireSuper(c);
    return c.json(mailState());
  });

  /**
   * The SMTP account to send from, which the server is asked to take before it is kept: a wrong one changes nothing.
   * The password may be left out to keep the one there is, for the same server and account.
   */
  app.put('/api/admin/mail', async (c) => {
    requireSuper(c);
    const me = c.get('user');
    const p = await body(c, z.object({
      host: z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9.-]+$/),
      port: z.number().int().min(1).max(65535),
      secure: z.boolean(),
      user: z.string().trim().min(1).max(200),
      pass: z.string().min(1).max(500).optional(),
      from: z.string().trim().max(200).optional(),
    }));
    const was = mail.config();
    const pass = p.pass ?? (was && was.host === p.host && was.user === p.user ? was.pass : undefined);
    if (!pass) throw fail(400, 'SMTP 비밀번호를 입력해 주세요.');
    if (p.from && !email.safeParse(p.from).success) throw fail(400, '보내는 주소가 이메일 주소가 아닙니다.');
    const config: SmtpConfig = { host: p.host, port: p.port, secure: p.secure, user: p.user, pass, ...(p.from && { from: p.from }) };
    try {
      await mail.choose(config);
    } catch (e) {
      const why = e instanceof Error ? e.message.slice(0, 200) : String(e);
      throw fail(400, smtpTrouble(e), { 0: why });
    }
    audit(me.id, 'mail-server', null, `${config.user} @ ${config.host}:${config.port}`);
    return c.json(mailState());
  });

  /** Back to the account of `.env`, or to none. */
  app.delete('/api/admin/mail', (c) => {
    requireSuper(c);
    mail.forget();
    audit(c.get('user').id, 'mail-server', null);
    return c.json(mailState());
  });

  /** A mail to the 슈퍼관리자 themselves, to see that it comes. */
  app.post('/api/admin/mail/test', async (c) => {
    requireSuper(c);
    const me = c.get('user');
    if (!mail.isOn()) throw fail(400, '메일 설정이 없습니다.');
    try {
      await mail.send(me.email, '[Mira Task] 테스트 메일', [`${me.name}님, Mira Task에서 보낸 테스트 메일입니다.`, '', '이 메일이 왔다면 메일 설정이 잘 되어 있습니다.', '', '- Mira Task'].join('\n'));
    } catch (e) {
      const why = e instanceof Error ? e.message.slice(0, 200) : String(e);
      const trouble = smtpTrouble(e);
      throw fail(502, trouble === SMTP_FAILED ? '테스트 메일을 보내지 못했습니다. ({0})' : trouble, { 0: why });
    }
    return c.json({ to: me.email });
  });

  // ---- Where one is logged in ----

  /** Where the user is logged in: this browser first, then the others by when they were last used. */
  app.get('/api/me/sessions', (c) => {
    const mine = hashToken(getCookie(c, COOKIE) ?? '');
    const rows = all('SELECT rowid AS id, * FROM sessions WHERE user_id = ? AND expires_at > ?', c.get('user').id, Date.now()) as (SessionRow & { id: number })[];
    const time = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
    const list = rows.map((r): LoginPlace => ({
      id: r.id, isThis: r.token_hash === mine, browser: r.browser, ip: r.ip, country: r.country, createdAt: time(r.created_at), seenAt: time(r.seen_at),
    }));
    return c.json(list.sort((a, b) => Number(b.isThis) - Number(a.isThis) || (b.seenAt ?? '').localeCompare(a.seenAt ?? '')));
  });

  /** Logs out every other browser. */
  app.delete('/api/me/sessions/others', (c) => {
    run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', c.get('user').id, hashToken(getCookie(c, COOKIE) ?? ''));
    endGone();
    return c.json({ ok: true });
  });

  /** Logs out one other browser, as with a computer left logged in somewhere. */
  app.delete('/api/me/sessions/:id', (c) => {
    const mine = hashToken(getCookie(c, COOKIE) ?? '');
    const id = Number(c.req.param('id')) || 0;
    const r = get<SessionRow>('SELECT * FROM sessions WHERE rowid = ? AND user_id = ?', id, c.get('user').id);
    if (!r) throw fail(404, '이미 로그아웃된 기기입니다.');
    if (r.token_hash === mine) throw fail(400, '이 브라우저는 로그아웃 버튼으로 나가 주세요.');
    run('DELETE FROM sessions WHERE token_hash = ?', r.token_hash);
    endGone();
    return c.json({ ok: true });
  });

  // ---- API tokens, with which other programs use the API as the user ----

  const toToken = (r: ApiTokenRow): ApiToken => ({
    id: r.id, name: r.name, canWrite: !!r.can_write, createdAt: r.created_at,
    expiresAt: r.expires_at === null ? null : new Date(r.expires_at).toISOString(),
    usedAt: r.used_at === null ? null : new Date(r.used_at).toISOString(),
  });
  app.get('/api/me/tokens', (c) =>
    c.json(all<ApiTokenRow>('SELECT * FROM api_tokens WHERE user_id = ? ORDER BY id DESC', c.get('user').id).map(toToken)));

  /** A new token, shown this once: only its hash is kept. `days`: how long it works; null, till it is deleted. */
  app.post('/api/me/tokens', async (c) => {
    const me = c.get('user').id;
    const p = await body(c, z.object({ name: text(60), canWrite: z.boolean(), days: z.union([z.literal(30), z.literal(90), z.literal(365), z.null()]) }));
    if ((get('SELECT count(*) AS n FROM api_tokens WHERE user_id = ?', me)!.n as number) >= 20) throw fail(400, 'API 토큰은 20개까지 만들 수 있습니다. 쓰지 않는 토큰을 지워 주세요.');
    const token = `mira_${newToken()}`;
    const id = insert(
      'INSERT INTO api_tokens (user_id, name, token_hash, can_write, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
      me, p.name, hashToken(token), Number(p.canWrite), now(), p.days === null ? null : Date.now() + p.days * DAY,
    );
    audit(me, 'token-add', me, p.name);
    return c.json({ ...toToken(rowOf('api_tokens', id)!), token }, 201);
  });

  /** What used it stops working at once. */
  app.delete('/api/me/tokens/:id', (c) => {
    const me = c.get('user').id;
    const r = get<ApiTokenRow>('SELECT * FROM api_tokens WHERE id = ? AND user_id = ?', Number(c.req.param('id')) || 0, me);
    if (!r) throw fail(404, '이미 지운 토큰입니다.');
    run('DELETE FROM api_tokens WHERE id = ?', r.id);
    endGone();
    audit(me, 'token-delete', me, r.name);
    return c.json({ ok: true });
  });

  // ---- Accounts elsewhere that one logs in with ----

  app.get('/api/me/logins', (c) =>
    c.json(all('SELECT id, created_at FROM user_logins WHERE user_id = ? ORDER BY id', c.get('user').id).map((r) => ({ id: r.id as number, name: sso?.name ?? 'SSO', createdAt: r.created_at as string }))));

  /** Logging in with it ends; with the password, or one mailed to them, it goes on. */
  app.delete('/api/me/logins/:id', (c) => {
    const me = c.get('user').id;
    if (!run('DELETE FROM user_logins WHERE id = ? AND user_id = ?', Number(c.req.param('id')) || 0, me).changes) throw fail(404, '이미 연결이 끊긴 계정입니다.');
    audit(me, 'sso-unlink', me, sso?.name ?? 'SSO');
    return c.json({ ok: true });
  });

  // ---- Two-step login ----

  /** A new secret for the app, shown as a QR code. It is used once a code from it has been typed. */
  app.post('/api/me/otp/setup', (c) => {
    const me = c.get('user');
    if (me.hasOtp) throw fail(409, '이미 2단계 인증을 쓰고 있습니다.');
    const secret = newSecret();
    run('UPDATE users SET otp_pending = ? WHERE id = ?', secret, me.id);
    return c.json({ secret, uri: otpUri(secret, me.email) });
  });

  app.post('/api/me/otp', async (c) => {
    const me = c.get('user');
    const { code } = await body(c, z.object({ code: otpCode }));
    if (!get('SELECT otp_pending FROM users WHERE id = ?', me.id)?.otp_pending) throw fail(409, 'QR 코드부터 다시 만들어 주세요.');
    checkCode(me.id, code, 'otp_pending');
    run('UPDATE users SET otp_secret = otp_pending, otp_pending = NULL WHERE id = ?', me.id);
    // The other logins were made with the password alone: they log in again, with the code. Where an admin has to use
    // one, a login that was let do no admin work would be let do it, being of an account that now has the code.
    run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', me.id, hashToken(getCookie(c, COOKIE) ?? ''));
    endGone();
    forgetWaiting(me.id);
    emit({ type: 'users' });
    return c.json({ ok: true });
  });

  /** Turning it off takes a code too, so that a browser left logged in cannot. */
  app.post('/api/me/otp/off', async (c) => {
    const me = c.get('user');
    const { code } = await body(c, z.object({ code: otpCode }));
    if (!me.hasOtp) return c.json({ ok: true });
    if (isAdmin(me) && isAdminOtpRequired()) throw fail(400, '관리자는 2단계 인증을 꼭 써야 해서 끌 수 없습니다.');
    checkCode(me.id, code, 'otp_secret');
    run('UPDATE users SET otp_secret = NULL, otp_pending = NULL WHERE id = ?', me.id);
    forgetWaiting(me.id);
    emit({ type: 'users' });
    return c.json({ ok: true });
  });

  app.post('/api/me/image', async (c) => {
    const picture = new Uint8Array(await c.req.arrayBuffer());
    if (picture[0] !== 0xff || picture[1] !== 0xd8 || picture[2] !== 0xff) throw fail(400, '사진으로 쓸 수 없는 파일입니다.');
    await files.add(new Blob([picture]).stream() as any, picture.length, (id) => patch('users', c.get('user').id, { image: id })).catch((e) => {
      throw e instanceof DiskFull ? fail(507, '서버 디스크 공간이 모자라 사진을 올릴 수 없습니다. 관리자에게 알려 주세요.') : e;
    });
    sweepFiles();
    emit({ type: 'users' });
    return c.json({ ok: true }, 201);
  });

  app.delete('/api/me/image', (c) => {
    patch('users', c.get('user').id, { image: null });
    sweepFiles();
    emit({ type: 'users' });
    return c.json({ ok: true });
  });

  app.get('/api/images/:id', (c) => {
    const id = c.req.param('id');
    const file = get('SELECT 1 FROM users WHERE image = ?', id) && files.read(id);
    if (!file) throw fail(404, '사진을 찾을 수 없습니다.');
    return c.body(file.stream as any, 200, {
      'content-type': 'image/jpeg',
      'content-length': String(file.size),
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, max-age=31536000, immutable',
    });
  });

  /** The people the user knows of, as seenPeople says: not the whole team for who is in one board only. */
  app.get('/api/users', (c) => {
    const seen = seenPeople(c.get('user').id);
    return c.json(all<UserRow>(`SELECT * FROM users u WHERE ${seen.sql} ORDER BY name`, ...seen.args).map(toUser));
  });

  /**
   * A link to join, for one person, whom who made it looks after. 서브관리자 and 슈퍼관리자 make them: into the team, as
   * someone a step below themselves at most (a 슈퍼관리자 brings in 서브관리자 or 일반멤버, a 서브관리자 일반멤버);
   * or into one board they run, for a guest from outside who works on it only.
   */
  app.post('/api/invites', async (c) => {
    const p = await body(c, z.object({ boardId: z.number().int().optional(), role: z.enum(['admin', 'member']).optional() }).nullable());
    requireAdmin(c);
    const me = c.get('user');
    let board: number | null = null;
    let role: Role = 'member';
    if (p?.boardId) {
      const b = get<BoardRow>('SELECT * FROM boards WHERE id = ?', p.boardId);
      if (!b || b.personal_of) throw fail(404, '보드를 찾을 수 없습니다.');
      if (!owns(b, me.id)) throw fail(403, '보드 오너만 이 보드로 초대할 수 있습니다.');
      if (!canManageBoardSharing({ createdBy: b.created_by, isPublic: !!b.is_public }, me)) throw fail(403, '다른 사람이 만든 비공개 보드로 초대할 수 없습니다.');
      board = b.id;
    } else {
      role = p?.role ?? 'member'; // the screen offers a 슈퍼관리자 서브관리자 first; by itself the least
      if (role === 'admin' && !isSuper(me)) throw fail(403, '서브관리자는 슈퍼관리자만 초대할 수 있습니다.');
    }
    const token = newToken();
    // Each link is for one person, so earlier ones keep working for the others.
    run('DELETE FROM invites WHERE expires_at < ?', Date.now());
    const made = { token_hash: hashToken(token), role, board_id: board };
    run('INSERT INTO invites (token_hash, user_id, expires_at, board_id, created_by, created_at, role) VALUES (?, NULL, ?, ?, ?, ?, ?)', made.token_hash, Date.now() + JOIN_MS, board, me.id, now(), role);
    audit(me.id, 'invite', null, placeName(made));
    return c.json({ token });
  });

  /** Links to join that nobody has used yet: all of them for 슈퍼관리자, their own for 서브관리자, those into one board for its owners. */
  app.get('/api/invites', (c) => {
    const me = c.get('user');
    const boardId = Number(c.req.query('board')) || null;
    if (boardId) {
      const b = get<BoardRow>('SELECT * FROM boards WHERE id = ?', boardId);
      if (!b || (!owns(b, me.id) && !actsAsAdmin(me))) throw fail(403, '보드 오너만 볼 수 있습니다.');
    } else requireAdmin(c);
    // A 서브관리자 sees the links they made: whom those bring in they will look after.
    const by = boardId || isSuper(me) ? null : me.id;
    const rows = all(
      `SELECT i.*, b.name AS board_name FROM invites i LEFT JOIN boards b ON b.id = i.board_id
       WHERE i.user_id IS NULL AND i.expires_at > ? AND (? IS NULL OR i.board_id = ?) AND (? IS NULL OR i.created_by = ?) ORDER BY i.expires_at DESC`,
      Date.now(), boardId, boardId, by, by,
    );
    return c.json<PendingInvite[]>(rows.map((r) => ({
      id: r.token_hash, createdBy: r.created_by, createdAt: r.created_at, expiresAt: new Date(r.expires_at).toISOString(),
      boardId: r.board_id, boardName: r.board_name, role: r.role,
    })));
  });

  /** Takes back a link to join: 슈퍼관리자 any, owners of a board those into it, and anyone their own. */
  app.delete('/api/invites/:id', (c) => {
    const me = c.get('user');
    const i = get('SELECT * FROM invites WHERE token_hash = ? AND user_id IS NULL', c.req.param('id'));
    if (!i) throw fail(404, '이미 쓰였거나 없어진 링크입니다.');
    const board = i.board_id ? get<BoardRow>('SELECT * FROM boards WHERE id = ?', i.board_id) : undefined;
    // A 슈퍼관리자 any, as they look after everyone; others their own, and those into a board they run.
    if (!(isSuper(me) && actsAsAdmin(me)) && i.created_by !== me.id && !(board && owns(board, me.id) && canManageBoardSharing({ createdBy: board.created_by, isPublic: !!board.is_public }, me))) throw fail(403, '이 링크를 취소할 수 없습니다.');
    run('DELETE FROM invites WHERE token_hash = ?', i.token_hash);
    audit(me.id, 'invite-cancel', null, placeName(i));
    return c.json({ ok: true });
  });

  /** Turns on or off, for everyone, a part made for some places only. */
  app.put('/api/features', async (c) => {
    requireSuper(c);
    const p = await body(c, z.object({ workReport: z.boolean(), koreanHolidays: z.boolean(), naverCalendar: z.boolean(), googleCalendar: z.boolean(), icloudCalendar: z.boolean() }).partial());
    for (const [key, on] of Object.entries(p)) {
      if (on === undefined) continue;
      run('INSERT INTO settings VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value', key, on ? '1' : '0');
      audit(c.get('user').id, 'feature', null, `${key} ${on ? 'on' : 'off'}`);
    }
    setKoreanHolidays(featuresNow().koreanHolidays);
    emit({ type: 'users' });
    emit({ type: 'holidays' });
    return c.json(featuresNow());
  });

  /** Whether admins have to log in with a code from an app too. */
  app.get('/api/admin/otp', (c) => {
    requireAdmin(c);
    return c.json({ required: isAdminOtpRequired() });
  });

  /** Only an admin who uses it may require it, or they would lock themselves out of admin work. */
  app.put('/api/admin/otp', async (c) => {
    requireSuper(c);
    const { required } = await body(c, z.object({ required: z.boolean() }));
    if (required && !c.get('user').hasOtp) throw fail(400, '먼저 내 계정 → 보안에서 2단계 인증을 켠 뒤에 필수로 바꿀 수 있습니다.');
    run("INSERT INTO settings VALUES ('adminOtp', ?) ON CONFLICT DO UPDATE SET value = excluded.value", required ? '1' : '0');
    audit(c.get('user').id, 'admin-otp', null, required ? 'on' : 'off');
    emit({ type: 'users' });
    return c.json({ ok: true });
  });

  /** What admins did to accounts and to who may join, the latest first. */
  app.get('/api/audit', (c) => {
    requireAdmin(c);
    return c.json<AuditEntry[]>(
      all('SELECT * FROM audit_log ORDER BY id DESC LIMIT 200').map((r) => ({ id: r.id, at: r.at, actorId: r.actor_id, action: r.action, userId: r.user_id, detail: r.detail })),
    );
  });

  /** An account that an admin acts on: one they look after, as the family tree says. */
  const otherRow = (c: Context<Env>) => {
    requireAdmin(c);
    const u = row(c, 'users', MEMBER_GONE);
    if (!looksAfter(c.get('user'), u.id)) throw fail(403, '내가 초대한 팀원과 그 아래만 관리할 수 있습니다. 슈퍼관리자에게 요청해 주세요.');
    return u;
  };

  /** Someone who lost the phone with the app: they log in with the password alone, and may set it up again. */
  app.delete('/api/users/:id/otp', (c) => {
    const u = otherRow(c);
    run('UPDATE users SET otp_secret = NULL, otp_pending = NULL WHERE id = ?', u.id);
    forgetWaiting(u.id);
    otpThrottle.clear(`user ${u.id}`); // a fresh start, as with a new phone
    audit(c.get('user').id, 'otp-removed', u.id);
    emit({ type: 'users' });
    return c.json({ ok: true });
  });

  app.post('/api/users/:id/reset', (c) => {
    const u = otherRow(c);
    if (u.is_agent) throw fail(400, 'AI 에이전트 계정은 로그인하지 않으므로 비밀번호가 필요 없습니다.');
    const token = createResetToken(db, u.id);
    audit(c.get('user').id, 'reset-link', u.id);
    return c.json({ token });
  });

  app.patch('/api/users/:id/inviter', async (c) => {
    requireSuper(c);
    const { invitedBy } = await body(c, z.object({ invitedBy: z.number().int().positive().nullable() }));
    tx(db, () => {
      const u = row(c, 'users', MEMBER_GONE);
      if (u.is_agent) throw fail(400, 'AI 에이전트는 초대 관계를 변경할 수 없습니다.');
      const parent = invitedBy === null ? null : get('SELECT * FROM users WHERE id = ?', invitedBy);
      if (invitedBy !== null && (!parent || !parent.active || parent.is_agent || !['admin', 'super'].includes(parent.role as string))) {
        throw fail(400, '활성화된 관리자를 선택해 주세요.');
      }
      if (invitedBy !== null && get(`WITH RECURSIVE descendants(id) AS (
        SELECT ? UNION SELECT u.id FROM users u JOIN descendants d ON u.invited_by = d.id
      ) SELECT 1 FROM descendants WHERE id = ?`, u.id, invitedBy)) {
        throw fail(400, '자신이나 하위 팀원 아래로 이동할 수 없습니다.');
      }
      if (u.invited_by === invitedBy) return;
      const before = u.invited_by === null ? '최상위' : get('SELECT name FROM users WHERE id = ?', u.invited_by)?.name ?? '알 수 없는 사람';
      run('UPDATE users SET invited_by = ? WHERE id = ?', invitedBy, u.id);
      audit(c.get('user').id, 'invite-parent', u.id, `${before} → ${parent?.name ?? '최상위'}`);
    });
    emit({ type: 'users' });
    return c.json({ ok: true });
  });

  app.patch('/api/users/:id', async (c) => {
    const u = otherRow(c);
    if (u.is_agent) throw fail(400, 'AI 에이전트는 관리 → AI 에이전트에서 관리합니다.');
    const { active, role, isGuest } = await body(c, z.object({ active: z.boolean().optional(), role: z.enum(ROLES).optional(), isGuest: z.literal(false).optional() }));
    if (role !== undefined && role !== u.role) requireSuper(c);
    if (active === false && u.id === c.get('user').id) throw fail(400, '자기 자신은 비활성화할 수 없습니다.');
    const losesSuper = u.role === 'super' && u.active && (active === false || (role !== undefined && role !== 'super'));
    if (losesSuper && !get("SELECT 1 FROM users WHERE role = 'super' AND active = 1 AND id != ?", u.id)) {
      throw fail(400, '슈퍼관리자가 한 명은 있어야 합니다. 다른 팀원을 먼저 슈퍼관리자로 지정해 주세요.');
    }
    // A guest who is given a part in running the team is on it; one who looks after no one any more hands them up.
    const guest = isGuest === false || (role && role !== 'member') ? 0 : undefined;
    patch('users', u.id, { active: active === undefined ? undefined : Number(active), role, guest });
    const by = c.get('user').id;
    if (active === false || role === 'member') {
      const up = u.invited_by ?? get("SELECT id FROM users WHERE role = 'super' AND active = 1 AND id != ? ORDER BY id LIMIT 1", u.id)?.id ?? null;
      run('UPDATE users SET invited_by = ? WHERE invited_by = ?', up, u.id);
    }
    if (isGuest === false && u.guest) audit(by, 'guest-in', u.id);
    if (active === false) {
      run('DELETE FROM sessions WHERE user_id = ?', u.id);
      endGone();
      forgetWaiting(u.id);
      // Links to set a password for them, and those they made for others to join, which they could pass on still.
      run('DELETE FROM invites WHERE user_id = ? OR created_by = ?', u.id, u.id);
    }
    if (active !== undefined && active !== !!u.active) audit(by, active ? 'activate' : 'deactivate', u.id);
    if (role !== undefined && role !== u.role) audit(by, 'role', u.id, role);
    emit({ type: 'users' });
    return c.json({ ok: true });
  });

  /** Whether another account goes by this name already, which would make mentions of it ambiguous. */
  const isNameTaken = (name: string, except = 0) => !!get('SELECT 1 FROM users WHERE lower(name) = lower(?) AND id != ?', name, except);

  /**
   * An account that an AI works with, apart from the people: it has a name only, no e-mail or password of its own,
   * since no one logs in with it. It is on every board, so it is in no organization.
   */
  app.post('/api/agents', async (c) => {
    requireSuper(c);
    if (x.llm.enabled === false) throw fail(403, 'AI 기능이 비활성화되어 있습니다.');
    if (!aiOn(x.llm, 'agents')) throw fail(403, AI_FEATURE_OFF);
    const { name } = await body(c, z.object({ name: text(40) }));
    if (isNameTaken(name)) throw fail(409, '같은 이름의 계정이 이미 있습니다. 다른 이름을 써 주세요.');
    const id = insert(
      "INSERT INTO users (name, email, password_hash, role, is_agent, created_at) VALUES (?, ?, '!', 'member', 1, ?)",
      name, `agent-${newToken()}@agents.invalid`, now(),
    );
    audit(c.get('user').id, 'agent-add', id, name);
    emit({ type: 'users' });
    return c.json({ id });
  });

  app.patch('/api/agents/:id', async (c) => {
    requireSuper(c);
    if (x.llm.enabled === false) throw fail(403, 'AI 기능이 비활성화되어 있습니다.');
    if (!aiOn(x.llm, 'agents')) throw fail(403, AI_FEATURE_OFF);
    const u = row(c, 'users', AGENT_GONE);
    if (!u.is_agent) throw fail(404, 'AI 에이전트를 찾을 수 없습니다.');
    const { name, active } = await body(c, z.object({ name: text(40).optional(), active: z.boolean().optional() }));
    if (name !== undefined && isNameTaken(name, u.id)) throw fail(409, '같은 이름의 계정이 이미 있습니다. 다른 이름을 써 주세요.');
    patch('users', u.id, { name, active: active === undefined ? undefined : Number(active) });
    const by = c.get('user').id;
    if (name !== undefined && name !== u.name) audit(by, 'agent-rename', u.id, u.name);
    if (active !== undefined && active !== !!u.active) audit(by, active ? 'activate' : 'deactivate', u.id);
    emit({ type: 'users' });
    return c.json({ ok: true });
  });
  /**
   * Takes an agent away for good, with the comments it wrote and what it told people of them. Not one that made cards
   * or other records, which would be left without whose they were: that one is deactivated instead.
   */
  app.delete('/api/agents/:id', (c) => {
    requireSuper(c);
    const u = row(c, 'users', AGENT_GONE);
    if (!u.is_agent) throw fail(404, 'AI 에이전트를 찾을 수 없습니다.');
    const boards = all('SELECT DISTINCT k.board_id FROM comments m JOIN cards k ON k.id = m.card_id WHERE m.user_id = ?', u.id).map((r) => r.board_id as number);
    try {
      tx(db, () => {
        run('DELETE FROM notices WHERE actor_id = ?', u.id);
        run('DELETE FROM comments WHERE user_id = ?', u.id);
        run('DELETE FROM users WHERE id = ?', u.id);
        endGone();
      });
    } catch (e) {
      if (!String((e as Error).message).includes('FOREIGN KEY')) throw e;
      throw fail(409, '이 에이전트가 만든 카드나 기록이 있어 지울 수 없습니다. 대신 비활성화해 두세요.');
    }
    audit(c.get('user').id, 'agent-delete', null, u.name);
    emit({ type: 'users' });
    for (const boardId of boards) emit({ type: 'board', boardId });
    return c.json({ ok: true });
  });
}
