import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import ICAL from 'ical.js';
import { createAccount, fetchCalendarObjects, propfind } from 'tsdav';
import { z } from 'zod';
import { calendarSourceNames, syncMinutes, type ImportSource } from '../shared/calendar.ts';
import { utcDay } from '../shared/dates.ts';
import { importedEntries } from './calendarImport.ts';
import { type App, DAY, fail } from './core.ts';
import type { Ctx } from './ctx.ts';

const servers = { naver: 'https://caldav.calendar.naver.com', icloud: 'https://caldav.icloud.com' };
const credentials = z.object({
  username: z.string().trim().min(1).max(100).regex(/^[a-zA-Z0-9_.-]+$/),
  password: z.string().min(1).max(128),
});
const appleCredentials = credentials.extend({
  username: z.string().trim().email().max(254),
  password: z.string().trim().regex(/^[a-zA-Z]{4}(-[a-zA-Z]{4}){3}$/, 'Apple에서 발급한 앱 암호를 입력하세요.'),
});
const connection = z.discriminatedUnion('source', [
  z.object({ source: z.literal('google'), url: z.string().trim().max(2048).regex(
    /^https:\/\/calendar\.google\.com\/calendar\/ical\/[^/?#\\]+\/private-[\w-]+\/basic\.ics$/,
    '구글 캘린더의 비공개 iCal 주소를 입력하세요.',
  ) }),
  appleCredentials.extend({ source: z.literal('icloud'), calendar: z.string().min(1).max(64) }),
  credentials.extend({ source: z.literal('naver'), calendar: z.string().min(1).max(64) }),
]);
type Connection = z.infer<typeof connection>;
type Row = { user_id: number; source: ImportSource; secret: string; checked: number };

async function limited(response: Response, max: number) {
  if (!response.ok || !response.body) throw new Error('Calendar unavailable');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > max) throw new Error('Calendar too large');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString();
}

async function discover(login: z.infer<typeof credentials> & { source: keyof typeof servers }) {
  const server = servers[login.source];
  const deadline = AbortSignal.timeout(100_000);
  const headers = { authorization: 'Basic ' + Buffer.from(login.username + ':' + login.password).toString('base64') };
  const request: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const shard = login.source === 'icloud' && /^https:\/\/p\d+-caldav\.icloud\.com$/.test(url.origin);
    if ((!shard && url.origin !== server) || url.username || url.password) throw new Error('Unexpected CalDAV origin');
    // A timeout on the full REPORT must not cancel the batched retry.
    const signal = AbortSignal.any([deadline, AbortSignal.timeout(45_000)]);
    const response = await fetch(url, { ...init, signal, redirect: 'manual' });
    if (url.pathname.startsWith('/.well-known/')) return response;
    if (response.status !== 207) throw new CalendarIssue('캘린더 서버에서 조회 요청을 거절했습니다 (HTTP ' + response.status + ').');
    const xml = await limited(response, 16_000_000);
    if (!/<(?:[\w.-]+:)?multistatus\b/i.test(xml)) throw new Error('Invalid CalDAV response');
    return new Response(xml, { status: 207, headers: { 'content-type': 'application/xml' } });
  };
  const options = { headers, fetch: request };
  const account = await createAccount({
    ...options, account: { serverUrl: server + '/', accountType: 'caldav' }, loadCollections: false, loadObjects: false,
  });
  const rows = await propfind({
    ...options, url: account.homeUrl!, depth: '1', props: { 'd:displayname': {}, 'd:resourcetype': {} },
  });
  const calendars = rows.filter((r) => r.ok && r.href && Object.hasOwn(r.props?.resourcetype ?? {}, 'calendar')).map((r, index) => {
    const url = new URL(r.href!, account.homeUrl).href;
    // tsdav wraps CDATA in an object instead of returning a plain string.
    const raw = r.props?.displayname;
    const text = raw?._cdata ?? raw?._text ?? raw;
    const name = (typeof text === 'string' && text.trim()) || `${calendarSourceNames[login.source]} 캘린더 ${index + 1}`;
    return { id: createHash('sha256').update(url).digest('hex'), name, url };
  });
  if (!calendars.length) throw new Error('No calendars');
  return { calendars, options };
}

class CalendarIssue extends Error {}

async function readObjects(calendar: { url: string }, options: Awaited<ReturnType<typeof discover>>['options']) {
  try {
    return await fetchCalendarObjects({ ...options, calendar, useMultiGet: false, urlFilter: () => true });
  } catch {
    // Both providers can need collection discovery followed by calendar-multiget.
  }
  // Some DAV servers reject a REPORT requesting every event body at once.
  const rows = await propfind({
    ...options, url: calendar.url, depth: '1', props: { 'd:resourcetype': {}, 'd:getetag': {} },
  });
  const base = calendar.url.replace(/\/?$/, '/');
  const paths = new Set<string>();
  let listed = false;
  for (const row of rows) {
    if (!row.ok || !row.href) throw new Error('Incomplete calendar listing');
    const url = new URL(row.href, base).href;
    if (url.replace(/\/?$/, '/') === base) {
      listed = true;
      continue;
    }
    if (!url.startsWith(base)) throw new Error('Unexpected event URL');
    if (!Object.hasOwn(row.props?.resourcetype ?? {}, 'collection')) paths.add(url);
  }
  if (!listed && !paths.size) throw new Error('Missing calendar listing');
  if (paths.size > 5000) throw new CalendarIssue('캘린더의 일정이 5,000개를 초과했습니다.');
  const urls = [...paths];
  const objects: Awaited<ReturnType<typeof fetchCalendarObjects>> = [];
  let size = 0;
  for (let i = 0; i < urls.length; i += 50) {
    const batch = await fetchCalendarObjects({ ...options, calendar, objectUrls: urls.slice(i, i + 50), urlFilter: () => true });
    for (const item of batch) size += Buffer.byteLength(item.data);
    if (size > 16_000_000) throw new CalendarIssue('일정 데이터가 16MB를 초과했습니다.');
    objects.push(...batch);
  }
  return objects;
}

async function download(config: Connection) {
  if (config.source === 'google') {
    const response = await fetch(config.url, { redirect: 'error', signal: AbortSignal.timeout(45_000) });
    return limited(response, 8_000_000);
  }
  const { calendars, options } = await discover(config).catch(() => {
    throw new CalendarIssue('캘린더 목록을 다시 불러오지 못했습니다. 계정과 앱 암호를 확인해 주세요.');
  });
  const calendar = calendars.find((item) => item.id === config.calendar);
  if (!calendar) throw new CalendarIssue('선택한 캘린더를 찾을 수 없습니다. 목록을 다시 불러와 주세요.');
  const objects = await readObjects(calendar, options).catch((error) => {
    if (error instanceof CalendarIssue) throw new CalendarIssue('선택한 캘린더에서 일정을 가져오지 못했습니다. ' + error.message);
    if (error instanceof Error && error.name === 'TimeoutError') throw new CalendarIssue('선택한 캘린더의 일정 조회 시간이 초과됐습니다.');
    throw new CalendarIssue('캘린더 목록은 확인했지만 선택한 캘린더에서 일정을 가져오지 못했습니다.');
  });
  const root = new ICAL.Component('vcalendar');
  root.addPropertyWithValue('version', '2.0');
  const zones = new Set<string>();
  for (const object of objects) {
    const part = new ICAL.Component(ICAL.parse(object.data));
    if (part.name !== 'vcalendar') throw new Error('Invalid calendar');
    for (const component of [...part.getAllSubcomponents()]) {
      if (component.name === 'vtimezone') {
        const zone = String(component.getFirstPropertyValue('tzid'));
        if (zones.has(zone)) continue;
        zones.add(zone);
      } else if (component.name !== 'vevent') continue;
      root.addSubcomponent(component);
    }
  }
  return root.toString();
}

export function calendarSyncRoutes(app: App, x: Ctx, directory: string) {
  const { body, get, run, all } = x;
  const minutes = () => {
    const value = Number(get<{ value: string }>("SELECT value FROM settings WHERE key='calendarSyncMinutes'")?.value ?? 15);
    return syncMinutes.some((item) => item === value) ? value : 15;
  };
  app.get('/api/calendar/sync-settings', (c) => c.json({ minutes: minutes() }));
  app.patch('/api/calendar/sync-settings', async (c) => {
    x.requireSuper(c);
    const setting = await body(c, z.object({ minutes: z.number().int().refine((value) => syncMinutes.some((item) => item === value)) }));
    run("INSERT INTO settings (key, value) VALUES ('calendarSyncMinutes', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", String(setting.minutes));
    return c.json({ minutes: minutes() });
  });
  const path = join(directory, 'calendar-sync.key');
  function key(create = false) {
    if (create && !get('SELECT 1 FROM calendar_sync LIMIT 1')) {
      try {
        writeFileSync(path, randomBytes(32), { flag: 'wx', mode: 0o600 });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      }
    }
    return readFileSync(path);
  }
  function seal(user: number, config: Connection) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key(true), iv);
    cipher.setAAD(Buffer.from(`${user}:${config.source}`));
    const data = Buffer.concat([cipher.update(JSON.stringify(config)), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
  }
  function open(row: Row) {
    const bytes = Buffer.from(row.secret, 'base64');
    const cipher = createDecipheriv('aes-256-gcm', key(), bytes.subarray(0, 12));
    cipher.setAAD(Buffer.from(`${row.user_id}:${row.source}`));
    cipher.setAuthTag(bytes.subarray(12, 28));
    return connection.parse(JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString()));
  }
  const load = async (config: Connection) => {
    const snapshot = await download(config);
    importedEntries(snapshot, config.source, utcDay(Date.now()), utcDay(Date.now() + DAY * 42));
    return snapshot;
  };
  const pending = new Map<string, Promise<boolean>>();
  function refresh(row: Row) {
    const existing = pending.get(row.secret);
    if (existing) return existing;
    const task = Promise.resolve().then(async () => {
      try {
        const snapshot = await load(open(row));
        const now = Date.now();
        run('UPDATE calendar_sync SET snapshot=?, synced=?, checked=?, failed=0 WHERE user_id=? AND source=? AND secret=?',
          snapshot, now, now, row.user_id, row.source, row.secret);
        return true;
      } catch {
        run('UPDATE calendar_sync SET checked=?, failed=1 WHERE user_id=? AND source=? AND secret=?',
          Date.now(), row.user_id, row.source, row.secret);
        return false;
      } finally {
        pending.delete(row.secret);
      }
    });
    pending.set(row.secret, task);
    return task;
  }
  /** A calendar service the 슈퍼관리자 turned off under 관리 › 기능 takes no new connections; those made go on. */
  const offered = (source: ImportSource) => {
    if (get<{ value: string }>('SELECT value FROM settings WHERE key = ?', source + 'Calendar')?.value === '0') {
      throw fail(403, '이 캘린더 서비스의 동기화는 꺼져 있습니다. 슈퍼관리자에게 관리 › 기능에서 켜 달라고 요청하세요.');
    }
  };
  const unavailable = () => fail(502, '캘린더를 읽을 수 없습니다. 연결 정보와 일정 파일을 확인해 주세요.');
  for (const source of ['naver', 'icloud'] as const) {
    app.post('/api/calendar/sync/' + source + '/list', async (c) => {
      offered(source);
      const login = await body(c, source === 'icloud' ? appleCredentials : credentials);
      const { calendars } = await discover({ ...login, source }).catch(() => { throw unavailable(); });
      return c.json(calendars.map(({ id, name }) => ({ id, name })));
    });
  }
  app.put('/api/calendar/sync', async (c) => {
    const user = c.get('user').id;
    const config = await body(c, connection);
    offered(config.source);
    const snapshot = await load(config).catch((error) => {
      if (error instanceof CalendarIssue) throw fail(400, error.message);
      if (config.source === 'google') throw unavailable();
      throw fail(400, '가져온 일정의 날짜, 반복 규칙 또는 시간대를 처리하지 못했습니다.');
    });
    const now = Date.now();
    const result = run('INSERT OR IGNORE INTO calendar_sync (user_id, source, secret, snapshot, synced, checked) VALUES (?, ?, ?, ?, ?, ?)',
      user, config.source, seal(user, config), snapshot, now, now);
    if (!result.changes) throw fail(409, '이미 연결되어 있습니다. 기존 연결을 해제한 뒤 다시 연결하세요.');
    return c.json({ ok: true });
  });
  app.post('/api/calendar/sync/:source', async (c) => {
    const row = get<Row>('SELECT user_id, source, secret, checked FROM calendar_sync WHERE user_id=? AND source=?', c.get('user').id, c.req.param('source'));
    if (!row) throw fail(404, '연결된 캘린더가 없습니다.');
    if (!await refresh(row)) throw unavailable();
    return c.json({ ok: true });
  });
  app.delete('/api/calendar/sync/:source', (c) => {
    run('DELETE FROM calendar_sync WHERE user_id=? AND source=?', c.get('user').id, c.req.param('source'));
    return c.json({ ok: true });
  });
  let running = false;
  return async function syncDue() {
    if (running) return;
    const interval = minutes() * 60_000;
    if (!interval) return;
    running = true;
    try {
      const due = all<Row>(`SELECT s.user_id, s.source, s.secret, s.checked FROM calendar_sync s
        JOIN users u ON u.id=s.user_id WHERE u.active=1 AND s.checked<=? ORDER BY s.checked`, Date.now() - interval);
      for (const row of due) {
        if (get('SELECT 1 FROM calendar_sync WHERE secret=? AND checked=?', row.secret, row.checked)) await refresh(row);
      }
    } finally {
      running = false;
    }
  };
}
