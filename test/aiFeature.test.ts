import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';
import { ask, listModels, llmFromEnv } from '../server/llm.ts';

test('super admins persist AI availability, block AI routes and network, and preserve manual work', async () => {
 const dir = mkdtempSync(join(tmpdir(), 'mira-ai-feature-'));
 const db = openDb(':memory:');
 let requests = 0;
 const server = createServer((req, res) => {
  requests++;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ data: [{ id: 'test-model', state: 'loaded' }, { id: 'text-embedding-bge-m3', type: 'embeddings' }] }));
 });
 await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
 const config = { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, model: 'test-model', embedModel: 'text-embedding-bge-m3', labelDelay: 3600000 };
 const app = createApp(db, join(dir, 'files'), config);
 const actor = () => {
  let cookie = '';
  return async (method: string, path: string, data?: unknown) => {
   const res = await app.request('/api' + path, { method, headers: { cookie, 'x-mira': '1', 'content-type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
   if (res.headers.getSetCookie().length) cookie = res.headers.getSetCookie().map((v) => v.split(';')[0]).join('; ');
   return { status: res.status, data: await res.json() as any };
  };
 };
 const root = actor(), sub = actor(), member = actor();
 try {
  await root('POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
  assert.equal((await root('GET', '/me')).data.aiEnabled, true);
  for (const [person, role, email] of [[sub, 'admin', 'sub@example.com'], [member, 'member', 'member@example.com']] as const) {
   const invite = await root('POST', '/invites', { role });
   await person('POST', '/invites/' + invite.data.token, { name: email, email, password: 'password-2' });
   assert.equal((await person('PATCH', '/ai/feature', { enabled: false })).status, 403);
  }
  assert.equal((await root('PATCH', '/ai/feature', { enabled: 'no' })).status, 400);
  const board = (await root('POST', '/boards', { name: '일반 업무', isPublic: true })).data.id;
  const detail = (await root('GET', `/boards/${board}`)).data;
  const card = (await root('POST', `/boards/${board}/cards`, { title: '기능 확인', columnId: detail.columns[0].id })).data.id;
  const changed = await root('PATCH', '/ai/feature', { enabled: false });
  assert.equal(changed.status, 200); assert.equal(changed.data.enabled, false);
  assert.equal((await member('GET', '/me')).data.aiEnabled, false);
  assert.equal((await root('GET', '/ai/feature')).data.enabled, false);
  const before = requests;
  for (const [method, path, body] of [
   ['POST', '/ai', { kind: 'text', prompt: 'AI 요청' }],
   ['GET', '/ai/models', undefined], ['GET', '/ai/server', undefined],
   ['POST', '/ai/labels/redo', {}], ['POST', '/summary-batch/run', {}],
   ['GET', `/boards/${board}/summaries/board`, undefined],
   ['POST', `/boards/${board}/chat`, { question: '요약' }],
   ['GET', '/search/similar?q=업무', undefined], ['POST', '/batch/run', { boardId: board }],
   ['POST', '/agents', { name: '숨긴 에이전트' }],
  ] as const) assert.equal((await root(method, path, body)).status, 403, path);
  assert.equal((await root('PATCH', `/cards/${card}`, { description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '수동 편집' }] }] } })).status, 200);
  assert.equal((await member('POST', `/cards/${card}/comments`, { body: '일반 댓글' })).status, 201);
  assert.equal((await root('GET', '/search?q=기능')).status, 200);
  assert.equal((await root('GET', `/boards/${board}/guide`)).data.ai, null);
  assert.equal(requests, before, 'AI is not contacted by blocked routes or ordinary editing');

  // A newly created server reads the persisted switch before it starts any background work.
  const restarted = createApp(db, join(dir, 'files'), config);
  assert.equal((await (await restarted.request('/api/me')).json() as any).aiEnabled, false);
  assert.equal((await root('PATCH', '/ai/feature', { enabled: true })).status, 200);
  assert.equal((await member('GET', '/me')).data.aiEnabled, true);
  assert.equal((await root('GET', '/ai/models')).status, 200);
  assert.ok(requests > before);
  assert.ok((await root('GET', '/audit')).data.some((e: { action: string; detail: string }) => e.action === 'ai-enabled' && e.detail === 'off'));
 } finally { await root('PATCH', '/ai/feature', { enabled: false }).catch(() => {}); await new Promise((resolve) => setTimeout(resolve, 20)); server.closeAllConnections(); server.close(); db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('disabled LLM configurations are rejected before any model or completion request', async () => {
 const config = { url: 'http://127.0.0.1:9/v1', enabled: false };
 await assert.rejects(listModels(config), /비활성화/);
 await assert.rejects(ask(config, { system: '', prompt: '', deep: false }, new AbortController().signal), /비활성화/);
});

test('turning off AI aborts an already streaming completion', async () => {
 const server = createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.write('data: {"choices":[{"delta":{"content":"hello"}}]}\n\n');
 });
 await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
 const controller = new AbortController();
 const config = { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, model: 'test-model', featureSignal: controller.signal };
 try {
  const stream = await ask(config, { model: 'test-model', system: '', prompt: 'test', deep: false }, new AbortController().signal);
  assert.deepEqual((await stream.next()).value, { text: 'hello' });
  controller.abort();
  await assert.rejects(stream.next(), /abort/i);
  await assert.rejects(listModels(config), /비활성화/);
 } finally { server.closeAllConnections(); server.close(); }
});

test('the 슈퍼관리자 turns each part of the AI on or off, and only that part is refused', async () => {
 const dir = mkdtempSync(join(tmpdir(), 'mira-ai-features-'));
 const db = openDb(':memory:');
 const server = createServer((_req, res) => {
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ data: [{ id: 'test-model', state: 'loaded' }, { id: 'text-embedding-bge-m3', type: 'embeddings' }] }));
 });
 await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
 const config = { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, model: 'test-model', embedModel: 'text-embedding-bge-m3', labelDelay: 3600000 };
 const app = createApp(db, join(dir, 'files'), config);
 const actor = () => {
  let cookie = '';
  return async (method: string, path: string, data?: unknown) => {
   const res = await app.request('/api' + path, { method, headers: { cookie, 'x-mira': '1', 'content-type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
   if (res.headers.getSetCookie().length) cookie = res.headers.getSetCookie().map((v) => v.split(';')[0]).join('; ');
   const text = await res.text();
   return { status: res.status, data: (() => { try { return JSON.parse(text); } catch { return text; } })() as any };
  };
 };
 const root = actor(), member = actor();
 try {
  await root('POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
  const invite = await root('POST', '/invites', { role: 'member' });
  await member('POST', '/invites/' + invite.data.token, { name: '멤버', email: 'member@example.com', password: 'password-2' });
  const all = (await root('GET', '/me')).data.aiFeatures;
  assert.deepEqual(Object.values(all), Object.values(all).map(() => true), 'all on until turned off');
  assert.equal((await member('PATCH', '/ai/features', { chat: false })).status, 403);
  assert.equal((await root('PATCH', '/ai/features', { dancing: false })).status, 400);
  const board = (await root('POST', '/boards', { name: '일반 업무', isPublic: true })).data.id;

  const off = await root('PATCH', '/ai/features', { chat: false, process: false, labels: false, guides: false, agents: false, search: false, translation: false });
  assert.equal(off.status, 200);
  assert.equal(off.data.chat, false);
  assert.equal(off.data.summaries, true);
  assert.equal((await member('GET', '/me')).data.aiFeatures.chat, false, 'everyone sees it');
  assert.equal((await member('GET', '/me')).data.aiEnabled, true, 'the AI as a whole stays on');
  for (const [method, path, body] of [
   ['POST', `/boards/${board}/chat`, { question: '요약' }],
   ['POST', '/ai', { system: 'S', prompt: 'P', feature: 'process' }],
   ['POST', '/ai/labels/redo', {}],
   ['POST', '/batch/run', { boardId: board }],
   ['POST', '/agents', { name: '숨긴 에이전트' }],
   ['GET', '/search/similar?q=업무', undefined],
   ['POST', '/ai/translate', { kind: 'board', id: board, language: 'en' }],
  ] as const) {
   const res = await root(method, path, body);
   assert.equal(res.status, 403, path);
   assert.equal(res.data.error, '이 AI 기능은 꺼져 있습니다.', path);
  }
  assert.equal((await root('GET', `/boards/${board}/summaries/board`)).status, 200, 'what is still on goes on');
  assert.equal((await root('GET', '/search?q=업무')).status, 200, 'the plain search stays');
  assert.notEqual((await root('POST', '/ai', { system: 'S', prompt: 'P', feature: 'writing' })).status, 403);
  assert.equal((await root('GET', `/boards/${board}/guide`)).data.ai, null);

  const restarted = createApp(db, join(dir, 'files'), config);
  const cookie = (await restarted.request('/api/login', { method: 'POST', headers: { 'x-mira': '1', 'content-type': 'application/json' }, body: JSON.stringify({ email: 'root@example.com', password: 'password-1' }) })).headers.get('set-cookie')!.split(';')[0];
  assert.equal(((await (await restarted.request('/api/me', { headers: { cookie } })).json()) as any).aiFeatures.chat, false, 'kept across a restart');

  assert.equal((await root('PATCH', '/ai/features', { chat: true })).data.chat, true);
  assert.notEqual((await root('POST', `/boards/${board}/chat`, { question: '요약' })).status, 403);
  const audit = (await root('GET', '/audit')).data.filter((e: { action: string }) => e.action === 'ai-feature').map((e: { detail: string }) => e.detail);
  assert.ok(audit.includes('chat off') && audit.includes('chat on'), JSON.stringify(audit));
  assert.ok(!audit.includes('summaries off'), 'only what changed is recorded');
 } finally { await new Promise((resolve) => setTimeout(resolve, 20)); server.closeAllConnections(); server.close(); db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('someone turns the AI summaries off for themselves only: their summaries refuse, the rest of the AI and the team keep going', async () => {
 const dir = mkdtempSync(join(tmpdir(), 'mira-ai-mine-'));
 const db = openDb(':memory:');
 const server = createServer((req, res) => {
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ data: [{ id: 'test-model', state: 'loaded' }] }));
 });
 await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
 const config = { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, model: 'test-model', labelDelay: 3600000 };
 const app = createApp(db, join(dir, 'files'), config);
 const actor = () => {
  let cookie = '';
  return async (method: string, path: string, data?: unknown) => {
   const res = await app.request('/api' + path, { method, headers: { cookie, 'x-mira': '1', 'content-type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
   if (res.headers.getSetCookie().length) cookie = res.headers.getSetCookie().map((v) => v.split(';')[0]).join('; ');
   return { status: res.status, data: await res.json() as any };
  };
 };
 const root = actor(), member = actor();
 try {
  await root('POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
  const invite = await root('POST', '/invites', { role: 'member' });
  await member('POST', '/invites/' + invite.data.token, { name: '팀원', email: 'member@example.com', password: 'password-2' });
  const board = (await root('POST', '/boards', { name: '일반 업무', isPublic: true })).data.id;
  assert.equal((await member('PATCH', '/me/settings', { aiSummaries: 'no' })).status, 400);
  assert.equal((await member('PATCH', '/me/settings', { aiSummaries: false })).data.aiSummaries, false);
  const me = (await member('GET', '/me')).data;
  assert.deepEqual([me.aiEnabled, me.aiFeatures.summaries, me.settings.aiSummaries], [true, true, false], 'the team still has them; the screen hides them for this one');
  const own = (await member('GET', '/boards')).data.find((b: { isPersonal: boolean }) => b.isPersonal).id;
  for (const path of [`/boards/${own}/summaries/personal`, `/boards/${own}/calendar-summary`]) {
   const answer = await member('GET', path);
   assert.deepEqual([answer.status, answer.data.error], [403, '내 계정에서 AI 요약을 껐습니다. 내 계정 › 화면에서 켤 수 있습니다.'], path);
  }
  assert.notEqual((await member('POST', `/boards/${own}/chat`, { question: '요약' })).status, 403, 'asking is not a summary');
  assert.notEqual((await member('POST', '/ai', { kind: 'text', prompt: 'AI 요청' })).status, 403, 'nor writing');
  assert.equal((await root('GET', `/boards/${board}/summaries/board`)).status, 200, 'the others keep them');
  await member('PATCH', '/me/settings', { aiSummaries: true });
  assert.equal((await member('GET', `/boards/${own}/summaries/personal`)).status, 200);
 } finally { await new Promise((resolve) => setTimeout(resolve, 20)); server.closeAllConnections(); server.close(); db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('an evaluation fixes the temperature and seed of every request, and otherwise each request keeps its own', async () => {
  const bodies: any[] = [];
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    bodies.push(JSON.parse(text));
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: '네' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  const before = { t: process.env.LLM_TEMPERATURE, s: process.env.LLM_SEED };
  try {
    const run = async (config: object, temperature?: number) => {
      for await (const _ of await ask({ url, ...config } as never, { model: 'm', system: 's', prompt: 'p', deep: false, temperature }, AbortSignal.timeout(5000)));
      return bodies.at(-1);
    };
    const own = await run({}, 0);
    assert.equal(own.temperature, 0);
    assert.equal('seed' in own, false);
    assert.equal((await run({})).temperature, 0.4);
    process.env.LLM_TEMPERATURE = '0.2';
    process.env.LLM_SEED = '42';
    const fixed = llmFromEnv();
    assert.deepEqual([fixed.temperature, fixed.seed], [0.2, 42]);
    const sent = await run({ temperature: fixed.temperature, seed: fixed.seed }, 0);
    assert.deepEqual([sent.temperature, sent.seed], [0.2, 42]);
    process.env.LLM_TEMPERATURE = ' ';
    process.env.LLM_SEED = 'x';
    assert.deepEqual([llmFromEnv().temperature, llmFromEnv().seed], [undefined, undefined], 'nothing fixed where nothing is set');
  } finally {
    for (const [k, v] of [['LLM_TEMPERATURE', before.t], ['LLM_SEED', before.s]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    server.close();
  }
});
