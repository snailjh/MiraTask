// The screenshots of the README: a server of its own with empty data, filled with an example team in English, and
// photographed in Chrome. Run `npm run build` first; the pictures go to docs/screenshots/.
//   node scripts/screenshots.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import { chromium } from 'playwright-core';

const PORT = 4701;
const base = `http://localhost:${PORT}`;
const out = new URL('../docs/screenshots/', import.meta.url).pathname;
const data = mkdtempSync(joinPath(tmpdir(), 'mira-shots-'));
const server = spawn('node', ['server/index.ts'], {
  env: { ...process.env, PORT: String(PORT), DATA_DIR: data, HELP_GREETING: 'off', LLM_URL: 'http://127.0.0.1:9/v1', LABEL_DELAY: '36000000' },
  stdio: 'ignore',
});
const stop = () => { server.kill(); rmSync(data, { recursive: true, force: true }); };
process.on('exit', stop);

for (let i = 0; i < 50; i++) {
  try { if ((await fetch(base + '/api/me')).status === 401) break; } catch {}
  await new Promise((r) => setTimeout(r, 200));
}

const H = { 'x-mira': '1', 'content-type': 'application/json' };
const client = () => {
  let cookie = '';
  const call = async (method, path, body) => {
    const r = await fetch(base + '/api' + path, { method, headers: { ...H, cookie }, body: body && JSON.stringify(body) });
    const set = r.headers.getSetCookie();
    if (set.length) cookie = set.map((v) => v.split(';')[0]).join('; ');
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
    return r.status === 204 ? null : r.json();
  };
  call.cookie = () => cookie;
  return call;
};
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const doc = (...parts) => ({ type: 'doc', content: parts });
const para = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const list = (...items) => ({ type: 'bulletList', content: items.map((t) => ({ type: 'listItem', content: [para(t)] })) });

// The team.
const alex = client();
await alex('POST', '/setup', { name: 'Alex Kim', email: 'alex@example.com', password: 'password-1' });
// No model runs here, so the AI is off rather than showing that it cannot be reached.
await alex('PATCH', '/ai/feature', { enabled: false });
const join = async (name, email, body, by = alex) => {
  const c = client();
  const { token } = await by('POST', '/invites', body);
  await c('POST', `/invites/${token}`, { name, email, password: 'password-2' });
  return { call: c, id: (await c('GET', '/me')).user.id };
};
const jordan = await join('Jordan Lee', 'jordan@example.com', { role: 'admin' });
const sam = await join('Sam Park', 'sam@example.com', undefined, jordan.call);
const riley = await join('Riley Choi', 'riley@example.com', undefined, jordan.call);
const casey = await join('Casey Han', 'casey@example.com', undefined, jordan.call);
const morgan = await join('Morgan Yoo', 'morgan@example.com', undefined, alex);

// A board with its labels and cards.
const boardId = (await jordan.call('POST', '/boards', { name: 'Website Redesign' })).id;
const { columns } = await jordan.call('GET', `/boards/${boardId}`);
const [todo, doing, done] = columns.map((c) => c.id);
const label = async (name, color) => (await jordan.call('POST', `/boards/${boardId}/labels`, { name, color })).id;
const design = await label('Design', 'purple'), front = await label('Frontend', 'blue'), bug = await label('Bug', 'red'), content = await label('Content', 'green');
const card = (columnId, title, more = {}) => jordan.call('POST', `/boards/${boardId}/cards`, { columnId, title, ...more });
const hero = await card(doing, 'New landing page hero', {
  assigneeId: sam.id, priority: 'high', startDate: day(-3), dueDate: day(2), labelIds: [design, front],
  description: doc(para('Replace the current hero with the new illustration and a shorter headline.'), list('Headline under 8 words', 'Primary button above the fold', 'Works in dark mode'), para('Copy is in the brand doc; check with Riley before shipping.')),
});
await card(doing, 'Checkout fails on Safari 17', { assigneeId: casey.id, priority: 'urgent', dueDate: day(0), labelIds: [bug, front] });
await card(doing, 'Rewrite pricing page copy', { assigneeId: riley.id, priority: 'medium', dueDate: day(4), labelIds: [content] });
await card(todo, 'Accessibility audit of forms', { assigneeId: morgan.id, priority: 'medium', dueDate: day(9), labelIds: [front] });
await card(todo, 'Customer story: Northwind', { assigneeId: riley.id, priority: 'low', dueDate: day(12), labelIds: [content] });
await card(todo, 'Icon set for feature grid', { assigneeId: sam.id, priority: 'medium', dueDate: day(7), labelIds: [design] });
await card(todo, 'Set up analytics events', { priority: 'low' });
await card(done, 'Moodboard and color palette', { assigneeId: sam.id, labelIds: [design] });
await card(done, 'Sitemap and page inventory', { assigneeId: riley.id, labelIds: [content] });
for (const title of ['Headline under 8 words', 'Export illustration at 2x', 'Dark mode check']) {
  await sam.call('POST', `/boards/${boardId}/cards`, { columnId: todo, title, parentId: hero.id, assigneeId: sam.id });
}
await riley.call('POST', `/cards/${hero.id}/comments`, { body: 'Headline options are in the brand doc. I like the second one.' });
await sam.call('POST', `/cards/${hero.id}/comments`, { body: 'Agreed, going with that one. Draft will be up tomorrow.' });

// A private board, and a group that works on it.
const privateId = (await jordan.call('POST', '/boards', { name: 'Launch Plan', isPublic: false })).id;
const groupId = (await jordan.call('POST', '/groups', { name: 'Web team' })).id;
for (const u of [sam, casey, riley]) await jordan.call('PUT', `/groups/${groupId}/users/${u.id}`);
await jordan.call('PUT', `/boards/${privateId}/members/groups/${groupId}`);
const marketing = (await alex('POST', '/groups', { name: 'Marketing' })).id;
await alex('PUT', `/groups/${marketing}/users/${morgan.id}`);
await alex('PUT', `/groups/${marketing}/users/${riley.id}`);

// The pictures, as Jordan sees them.
const browser = await chromium.launch({ channel: 'chrome' });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'en-US', colorScheme: 'light' });
const [name, value] = jordan.call.cookie().split('=');
await context.addCookies([{ name, value, url: base }]);
const page = await context.newPage();
page.setDefaultTimeout(10_000);
const shot = async (file) => { await page.waitForTimeout(600); await page.screenshot({ path: out + file }); console.log('saved', file); };

await page.goto(`${base}/b/${boardId}`);
await page.locator('.column').first().waitFor();
await shot('board.png');

await page.goto(`${base}/b/${boardId}/${hero.number}`);
await page.locator('.card-panel').waitFor();
await shot('card.png');

await page.goto(`${base}/calendar`);
await shot('calendar.png');

await page.goto(`${base}/b/${privateId}`);
await page.locator('.column').first().waitFor();
await page.getByLabel('Team', { exact: true }).click();
await page.locator('dialog.team-dialog').waitFor();
await shot('team.png');
await page.locator('dialog.team-dialog .group-section').scrollIntoViewIfNeeded();
await shot('groups.png');

await browser.close();
process.exit(0);
