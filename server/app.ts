import { BUSY, Busy } from './auth.ts';
import { trashRoutes } from './routes/trash.ts';
import { translationRoutes } from './routes/translations.ts';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { compress } from 'hono/compress';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { Backups } from './backup.ts';
import { startAutoUpdate, type Updater, updateRoutes } from './update.ts';
import { type Env, fail, INSIDE, wordingOf } from './core.ts';
import { makeCtx } from './ctx.ts';
import type { Db } from './db.ts';
import { AI_DISABLED, AI_FEATURE_OFF, aiOn, aiReadiness, NO_CHAT_MODEL, NO_EMBED_MODEL, isSummariesOffFor, llmFromEnv, SUMMARIES_OFF_FOR_ME } from './llm.ts';
import { AI_FEATURES, type AiFeature, type AiFeatures } from '../shared/types.ts';
import { makeNoticeMail } from './noticeMail.ts';
import { type MakeMailer, type Mailer, MailSwitch, mailFromEnv, SecretBox } from './mail.ts';
import { type Oidc, oidcFromEnv } from './oidc.ts';
import { accountRoutes } from './routes/accounts.ts';
import { webhookRoutes } from './routes/webhooks.ts';
import { adminRoutes } from './routes/admin.ts';
import { aiRoutes } from './routes/ai.ts';
import { calendarRoutes } from './routes/calendar.ts';
import { directChatRoutes } from './routes/directChats.ts';
import { archivedDocumentRoutes } from './routes/archivedDocuments.ts';
import { calendarSyncRoutes } from './calendarSync.ts';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { boardRoutes } from './routes/boards.ts';
import { cardRoutes } from './routes/cards.ts';
import { importRoutes } from './routes/imports.ts';
import { fileRoutes } from './routes/files.ts';
import { holidayRoutes } from './routes/holidays.ts';
import { linkRoutes } from './routes/links.ts';
import { makeRepeats } from './repeat.ts';
import { groupRoutes } from './routes/groups.ts';
import { memberRoutes } from './routes/members.ts';
import { noticeRoutes } from './routes/notices.ts';
import { processRoutes } from './routes/processes.ts';
import { reportRoutes } from './routes/reports.ts';
import { searchRoutes } from './routes/search.ts';
import { summaryRoutes } from './routes/summaries.ts';
import { tutorialRoutes } from './routes/tutorial.ts';
import { moveInRoute, moveOutRoutes, type OnMoveIn } from './routes/move.ts';
import { boardMoveRoutes } from './routes/boardMove.ts';
import { announcementRoutes } from './routes/announcement.ts';
import { announceRelease } from './releaseNotice.ts';
import { pageRoutes } from './routes/pages.ts';
import { ManualBoard } from './manual.ts';
import { collabRoutes } from './routes/collab.ts';
import { type ActAs, Agents } from './agent.ts';
import { type AsUser, SummaryBatch } from './summaries.ts';

/** The version of Mira Task, as package.json says. */
export const VERSION: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const PAGE_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** `filesDir` is where attached files are kept. `mail`: what sends the codes that show an address is someone's. */
export function createApp(db: Db, filesDir: string, llm = llmFromEnv(), backups?: Backups, mail: Mailer | null = mailFromEnv(), oidc: Oidc | null = oidcFromEnv(), onMoveIn?: OnMoveIn, makeMailer?: MakeMailer, updater?: Updater) {
  const app = new Hono<Env>();
  let aiController = new AbortController();
  const offAtStart = (() => {
    try { return JSON.parse((db.prepare("SELECT value FROM settings WHERE key = 'aiOff'").get() as { value: string } | undefined)?.value ?? '[]') as string[]; }
    catch { return []; }
  })();
  llm = {
    ...llm,
    enabled: db.prepare("SELECT value FROM settings WHERE key = 'aiEnabled'").get()?.value !== '0',
    off: new Set(AI_FEATURES.filter((f) => offAtStart.includes(f))),
    featureSignal: aiController.signal,
  };
  if (!llm.enabled) aiController.abort();
  const x = makeCtx(db, filesDir, llm, backups);
  const as: AsUser = async (userId, path) => {
    const res = await app.request(path, { headers: { [INSIDE]: `${x.inside} ${userId}` } });
    return res.ok ? res.json() : null;
  };
  const act: ActAs = async (userId, method, path, body) => {
    if (!aiOn(llm, 'agents')) return null;
    const res = await app.request(path, {
      method,
      headers: { [INSIDE]: `${x.inside} ${userId}`, 'x-mira': '1', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.ok ? res.json() : null;
  };
  const agents = new Agents(x, as, act);
  const manual = new ManualBoard(x);
  const summaries = new SummaryBatch(
    db,
    llm,
    as,
    (userId) => x.listeners.forEach((id, send) => id === userId && send({ type: 'summaries' })),
  );

  app.onError((e, c) => {
    if (e instanceof HTTPException) return c.json({ error: e.message, ...wordingOf(e) }, e.status);
    if (e instanceof Busy) return c.json({ error: BUSY }, 503);
    console.error(e);
    return c.json({ error: '서버에서 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.' }, 500);
  });

  // Text goes compressed to a browser that takes it: the page's own files, and what the server answers, such as a board
  // of thousands of cards. Not the stream of events nor the AI's answers, which go out word by word, nor files.
  app.use('*', compress());

  // When someone last changed anything: an update by itself waits for a while after, and not for a tab left open. Only
  // what someone logged in did and the server took: anyone else's requests, which fail, would put updates off for good.
  let lastChange = 0;
  // Requests that leave nothing changed: they do not put off an update by themselves.
  const NO_CHANGE = /^\/api\/(?:logout|login(?:\/.*)?|notices\/read|direct-chats\/\d+\/read|cards\/\d+\/collab\/presence|ai|ai\/translate|ai\/help|update|update\/check|admin\/mail\/test|email-codes\/resend)$/;
  app.use('/api/*', async (c, next) => {
    await next();
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.res.status < 400 && c.get('user') && !NO_CHANGE.test(c.req.path)) lastChange = Date.now();
  });

  // What browsers are to refuse: showing our pages inside another site, and running scripts that are not our own files.
  // Styles may be written into the page, as diagrams bring theirs.
  app.use('*', async (c, next) => {
    await next();
    const set = (name: string, value: string) => c.res.headers.has(name) || c.res.headers.set(name, value);
    if (c.res.headers.get('content-type')?.startsWith('text/html')) set('content-security-policy', PAGE_POLICY);
    set('x-frame-options', 'DENY');
    set('x-content-type-options', 'nosniff');
    set('referrer-policy', 'same-origin');
    if (c.req.header('x-forwarded-proto') === 'https') set('strict-transport-security', 'max-age=31536000');
  });

  const limit = bodyLimit({ maxSize: 1024 * 1024, onError: () => { throw fail(400, '내용이 너무 깁니다.'); } });
  // Uploads have a limit of their own.
  app.use('/api/*', (c, next) => (/^\/api\/(cards|imports)\/\d+\/files$|^\/api\/move\/in(?:\/replace)?$|^\/api\/board-move\/in$/.test(c.req.path) ? next() : limit(c, next)));

  // Browsers only let our own pages set a custom header, which blocks cross-site request forgery. Another program uses
  // an API token, which browsers never send by themselves.
  app.use('/api/*', async (c, next) => {
    if (c.req.method !== 'GET' && !c.req.header('x-mira') && !c.req.header('authorization')?.startsWith('Bearer ')) throw fail(403, '허용되지 않은 요청입니다.');
    await next();
  });

  // The paths there that go on with a name, not a number.
  const NAMED = new Set(['imports/jira', 'sessions/others']);
  // The number of a board, a card and the like is written in digits only. Read with Number(), +1, 0x1, 1e0 and ' 1'
  // would be the same one under another name, past a rule that goes by how the path is written, as that of API tokens.
  app.use('/api/*', async (c, next) => {
    const m = c.req.path.match(/^\/api\/(?:me\/)?(boards|cards|columns|labels|comments|users|groups|webhooks|processes|versions|agents|links|announcements|imports|trash|tokens|sessions|logins)\/([^/]+)/);
    if (m && !/^\d+$/.test(m[2]) && !NAMED.has(`${m[1]}/${m[2]}`)) throw fail(404, '찾을 수 없습니다.');
    await next();
  });

  /** For whoever watches the server, such as Docker: that it answers, and which version it is. No login. */
  // settling: the version just put in place by the Update button is still watched, and may go back (launcher.ts).
  app.get('/api/health', (c) => c.json({ ok: true, version: VERSION, ...(updater?.settling && { settling: true }) }));
  /** Turns the AI on or off for everyone. `by`: who did, for the record; none when the server decides by itself. */
  const setAi = (enabled: boolean, by: number | null) => {
    if (enabled === llm.enabled) return;
    x.run("INSERT INTO settings VALUES ('aiEnabled', ?) ON CONFLICT DO UPDATE SET value = excluded.value", enabled ? '1' : '0');
    llm.enabled = enabled;
    if (enabled) { aiController = new AbortController(); llm.featureSignal = aiController.signal; x.autoLabels.cardsChanged(); x.meaning.resume(); }
    else aiController.abort();
    if (by !== null) x.audit(by, 'ai-enabled', null, enabled ? 'on' : 'off');
    x.emit({ type: 'ai-settings' });
  };
  /** Search by meaning, where there is no embedding model for it. */
  const searchOff = () => {
    if (llm.off?.has('search')) return;
    (llm.off ??= new Set()).add('search');
    x.run("INSERT INTO settings VALUES ('aiOff', ?) ON CONFLICT DO UPDATE SET value = excluded.value", JSON.stringify([...llm.off]));
    x.emit({ type: 'ai-settings' });
  };
  /** Whether the AI is checked before it is turned on. AI_SETUP_CHECK=off does without, as the tests of what the AI says when it cannot be reached need. */
  const checksAi = () => process.env.AI_SETUP_CHECK !== 'off';
  /**
   * A new server starts with the AI on only where there is an AI server with a model to talk with, so that the page
   * does not offer an AI that cannot answer. The 슈퍼관리자 turns it on under 관리 → AI once there is one. Without the
   * embedding model, search by meaning stays off.
   */
  app.use('/api/setup', async (c, next) => {
    await next();
    if (c.req.method !== 'POST' || c.res.status !== 200) return;
    // The manual is written in the name of the first 슈퍼관리자, who is there now.
    manual.put();
    if (!checksAi()) return;
    const { problem, embeds } = await aiReadiness(llm);
    if (problem) setAi(false, null);
    else if (!embeds) searchOff();
  });
  const takeIn = moveInRoute(app, x, dirname(filesDir), VERSION, onMoveIn);
  // In this order: what comes after accountRoutes needs a login.
  // The mail of .env, unless the 슈퍼관리자 gives an account of their own in the page.
  const mails = new MailSwitch(db, mail, new SecretBox(dirname(filesDir)), makeMailer);
  accountRoutes(app, x, mails, oidc);
  app.get('/api/ai/feature', (c) => c.json({ enabled: llm.enabled !== false }));
  app.patch('/api/ai/feature', async (c) => {
    x.requireSuper(c);
    const { enabled } = await x.body(c, z.object({ enabled: z.boolean() }));
    // Turned on only once it can answer.
    const ready = enabled && !llm.enabled && checksAi() ? await aiReadiness(llm) : null;
    if (ready?.problem) throw fail(400, ready.problem);
    if (ready && !ready.embeds) searchOff();
    setAi(enabled, c.get('user').id);
    return c.json({ enabled });
  });
  /** Each part of the AI, on or off: for the 슈퍼관리자, who turns them on or off one by one. */
  const aiFeatures = (): AiFeatures => Object.fromEntries(AI_FEATURES.map((f) => [f, !llm.off?.has(f)])) as AiFeatures;
  app.get('/api/ai/features', (c) => c.json(aiFeatures()));
  app.patch('/api/ai/features', async (c) => {
    x.requireSuper(c);
    const change = await x.body(c, z.partialRecord(z.enum(AI_FEATURES), z.boolean()));
    const off = (llm.off ??= new Set());
    // Search by meaning is turned on only where the embedding model is; an AI turned off is checked when it is turned on.
    if (change.search && off.has('search') && llm.enabled !== false && checksAi()) {
      const { problem, embeds } = await aiReadiness(llm);
      if (!embeds) throw fail(400, problem && problem !== NO_CHAT_MODEL ? problem : NO_EMBED_MODEL);
    }
    for (const [feature, on] of Object.entries(change) as [AiFeature, boolean][]) {
      if (on === !off.has(feature)) continue;
      if (on) off.delete(feature);
      else off.add(feature);
      x.audit(c.get('user').id, 'ai-feature', null, `${feature} ${on ? 'on' : 'off'}`);
      if (on && feature === 'labels' && llm.enabled !== false) x.autoLabels.cardsChanged();
      if (on && (feature === 'search' || feature === 'chat') && llm.enabled !== false) x.meaning.resume();
    }
    x.run("INSERT INTO settings VALUES ('aiOff', ?) ON CONFLICT DO UPDATE SET value = excluded.value", JSON.stringify([...off]));
    x.emit({ type: 'ai-settings' });
    return c.json(aiFeatures());
  });
  /** Which part of the AI a request is for, by its path; the answers of /api/ai say it in their body. */
  const featureOf = (path: string): AiFeature | undefined =>
    /^\/api\/ai\/labels(?:\/|$)/.test(path) ? 'labels'
    : /^\/api\/ai\/translate$/.test(path) ? 'translation'
    : /^\/api\/agents(?:\/|$)/.test(path) ? 'agents'
    : /^\/api\/batch(?:\/|$)/.test(path) ? 'guides'
    : /^\/api\/summary-batch(?:\/|$)|^\/api\/boards\/\d+\/(?:summaries|calendar-summary)(?:\/|$)/.test(path) ? 'summaries'
    : /^\/api\/boards\/\d+\/chat(?:\/|$)|^\/api\/ai\/help$/.test(path) ? 'chat'
    : /^\/api\/boards\/\d+\/result-facts$/.test(path) ? 'writing'
    : /^\/api\/search\/similar$/.test(path) ? 'search'
    : undefined;
  app.use('/api/*', async (c, next) => {
    const path = c.req.path;
    const isAi = /^\/api\/(?:ai(?:\/|$)|agents(?:\/|$)|batch(?:\/|$)|summary-batch(?:\/|$)|search\/similar$)/.test(path)
      || /^\/api\/boards\/\d+\/(?:chat|summaries|calendar-summary|result-facts)(?:\/|$)/.test(path);
    if (llm.enabled === false && isAi) throw fail(403, AI_DISABLED);
    const feature = featureOf(path);
    if (feature && !aiOn(llm, feature)) throw fail(403, AI_FEATURE_OFF);
    // The summaries of a board, for who has turned them off for themselves; the batch that writes them is the team's.
    if (/^\/api\/boards\/\d+\/(?:summaries|calendar-summary)(?:\/|$)/.test(path) && isSummariesOffFor((db.prepare('SELECT settings FROM users WHERE id = ?').get(c.get('user').id) as { settings?: string } | undefined)?.settings)) throw fail(403, SUMMARIES_OFF_FOR_ME);
    await next();
  });
  boardRoutes(app, x);
  memberRoutes(app, x);
  webhookRoutes(app, x);
  groupRoutes(app, x);
  tutorialRoutes(app, x);
  adminRoutes(app, x);
  moveOutRoutes(app, x, dirname(filesDir), VERSION, takeIn, onMoveIn);
  boardMoveRoutes(app, x, dirname(filesDir), VERSION);
  announcementRoutes(app, x);
  holidayRoutes(app, x);
  linkRoutes(app, x);
  reportRoutes(app, x);
  processRoutes(app, x);
  cardRoutes(app, x);
  trashRoutes(app, x);
  pageRoutes(app, x);
  collabRoutes(app, x);
  archivedDocumentRoutes(app, x);
  searchRoutes(app, x);
  noticeRoutes(app, x, agents);
  fileRoutes(app, x);
  importRoutes(app, x);
  aiRoutes(app, x, as);
  translationRoutes(app, x);
  calendarRoutes(app, x);
  directChatRoutes(app, x);
  const syncCalendars = calendarSyncRoutes(app, x, dirname(filesDir));
  summaryRoutes(app, x, summaries);
  updateRoutes(app, x, updater);
  const stopAutoUpdate = updater ? startAutoUpdate(x, updater, () => lastChange) : () => {};

  app.all('/api/*', () => {
    throw fail(404, '없는 주소입니다.');
  });

  return Object.assign(app, {
    manual, repeats: makeRepeats(x), noticeMail: makeNoticeMail(x, mails), syncCalendars, webhooks: x.webhooks, stopAutoUpdate, lastChange: () => lastChange,
    announceRelease: (o: Parameters<typeof announceRelease>[1]) => announceRelease(x, o),
  });
}
