import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { sharedPagePath, type DirectChat, type DirectChatView } from '../../shared/directChat.ts';
import type { CardRow } from '../rows.ts';
import { seenPeople } from '../access.ts';
import { type App, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';

/** Ephemeral, participant-only conversations. Contents never enter the database or AI context. */
export function directChatRoutes(app: App, x: Ctx) {
  const rooms = new Map<string, DirectChat>();
  const reads = new Map<string, Map<number, number>>();
  const view = (room: DirectChat, user: number): DirectChatView => ({
    ...room, readCount: reads.get(room.id)?.get(user) ?? 0, requestSeen: reads.get(room.id)?.has(user) ?? false,
  });
  const recent = new Map<number, number[]>();
  const requests = new Map<number, number[]>();
  const online = (id: number) => [...x.listeners.values()].includes(id);
  const visible = (me: number, other: number) => {
    const seen = seenPeople(me);
    return !!x.get(`SELECT u.id FROM users u WHERE u.id=? AND u.active=1 AND u.is_agent=0 AND ${seen.sql}`, other, ...seen.args);
  };
  const notify = (room: DirectChat) => x.listeners.forEach((user, send) => {
    if (user === room.from || user === room.to) send({ type: 'direct-chats' });
  });
  const remove = (room: DirectChat) => {
    rooms.delete(room.id);
    reads.delete(room.id);
    room.messages.length = 0;
    notify(room);
  };
  const sweep = () => {
    const now = Date.now();
    for (const room of rooms.values()) {
      const expired = now - room.updatedAt > (room.state === 'pending' ? 2 * 60_000 : 30 * 60_000);
      if (expired || !visible(room.from, room.to) || !visible(room.to, room.from)) remove(room);
    }
    for (const [id, times] of recent) if (!times.some((at) => now - at < 10_000)) recent.delete(id);
    for (const [id, times] of requests) if (!times.some((at) => now - at < 60_000)) requests.delete(id);
  };
  setInterval(sweep, 30_000).unref();
  const find = (id: string, user: number) => {
    sweep();
    const room = rooms.get(id);
    if (!room || (room.from !== user && room.to !== user)) throw fail(404, '종료되었거나 참여할 수 없는 대화입니다.');
    return room;
  };
  app.get('/api/direct-chats', (c) => {
    sweep();
    const user = c.get('user').id;
    c.header('Cache-Control', 'no-store');
    return c.json([...rooms.values()].filter((room) => room.from === user || room.to === user).map((room) => view(room, user)));
  });
  app.post('/api/direct-chats', async (c) => {
    const user = c.get('user').id;
    const { userId } = await x.body(c, z.object({ userId: z.number().int().positive() }));
    if (userId === user || c.get('user').isAgent || !visible(user, userId) || !visible(userId, user)) throw fail(403, '대화할 수 없는 사용자입니다.');
    sweep();
    const existing = [...rooms.values()].find((room) => [room.from, room.to].includes(user) && [room.from, room.to].includes(userId));
    if (existing) return c.json(view(existing, user));
    if (!online(user) || !online(userId)) throw fail(409, '상대방 또는 현재 화면의 실시간 연결이 끊어졌습니다. 온라인 상태에서 다시 요청해 주세요.');
    if ([...rooms.values()].filter((room) => room.from === user || room.to === user).length >= 10 ||
      [...rooms.values()].filter((room) => room.from === userId || room.to === userId).length >= 10) throw fail(429, '진행 중인 대화를 종료한 뒤 다시 요청해 주세요.');
    const now = Date.now();
    const attempts = (requests.get(user) ?? []).filter((at) => now - at < 60_000);
    if (attempts.length >= 5) throw fail(429, '채팅 요청을 너무 빠르게 보내고 있습니다. 잠시 후 다시 요청해 주세요.');
    requests.set(user, [...attempts, now]);
    const room: DirectChat = { id: randomUUID(), from: user, to: userId, state: 'pending', messages: [], updatedAt: now };
    rooms.set(room.id, room);
    notify(room);
    return c.json(view(room, user), 201);
  });
  app.post('/api/direct-chats/:id/read', async (c) => {
    const user = c.get('user').id;
    const { messageId } = await x.body(c, z.object({ messageId: z.uuid().nullable() }));
    const room = find(c.req.param('id'), user);
    const count = messageId === null ? 0 : room.messages.findIndex((message) => message.id === messageId) + 1;
    if (messageId !== null && count === 0) throw fail(400, '대화에 없는 메시지는 읽음 처리할 수 없습니다.');
    const progress = reads.get(room.id) ?? new Map<number, number>();
    if (!progress.has(user) || count > progress.get(user)!) {
      progress.set(user, Math.max(progress.get(user) ?? 0, count));
      reads.set(room.id, progress);
      x.listeners.forEach((id, send) => { if (id === user) send({ type: 'direct-chats' }); });
    }
    return c.json({ ok: true });
  });
  app.post('/api/direct-chats/:id/accept', (c) => {
    const room = find(c.req.param('id'), c.get('user').id);
    if (room.to !== c.get('user').id) throw fail(403, '요청을 받은 사용자만 수락할 수 있습니다.');
    if (!online(room.from) || !online(room.to)) throw fail(409, '두 사용자 모두 온라인일 때 대화를 시작할 수 있습니다.');
    room.state = 'active';
    room.updatedAt = Date.now();
    notify(room);
    return c.json({ ok: true });
  });
  app.post('/api/direct-chats/:id/messages', async (c) => {
    const user = c.get('user').id;
    const { text, clientId, page } = await x.body(c, z.object({
      text: z.string().trim().min(1).max(2000), clientId: z.uuid().optional(),
      page: z.string().max(2048).refine((value) => sharedPagePath(value) !== null).optional(),
    }));
    const room = find(c.req.param('id'), user);
    const previous = clientId && room.messages.find((item) => item.id === clientId);
    if (previous) {
      if (previous.senderId !== user || previous.text !== text || previous.page !== page) throw fail(409, '메시지 식별자가 중복되었습니다.');
      return c.json(previous);
    }
    if (room.state !== 'active') throw fail(409, '상대방이 수락한 뒤 메시지를 보낼 수 있습니다.');
    if (!online(room.from) || !online(room.to)) throw fail(409, '상대방 연결이 끊어졌습니다. 재접속하면 다시 보낼 수 있습니다.');
    const now = Date.now();
    const times = (recent.get(user) ?? []).filter((at) => now - at < 10_000);
    if (times.length >= 10) throw fail(429, '메시지를 너무 빠르게 보내고 있습니다. 잠시 후 다시 보내주세요.');
    if (room.messages.length >= 200) throw fail(409, '대화가 200개 메시지에 도달했습니다. 종료한 뒤 새 대화를 시작해 주세요.');
    recent.set(user, [...times, now]);
    const message = { id: clientId ?? randomUUID(), senderId: user, text, at: now, ...(page && { page }) };
    room.messages.push(message);
    room.updatedAt = now;
    notify(room);
    return c.json(message, 201);
  });
  app.get('/api/direct-chats/:id/messages/:messageId/page', (c) => {
    const user = c.get('user').id;
    const room = find(c.req.param('id'), user);
    const message = room.messages.find((item) => item.id === c.req.param('messageId'));
    const path = message?.page && sharedPagePath(message.page);
    if (!path) throw fail(404, '공유된 페이지를 찾을 수 없습니다.');
    const url = new URL(path, 'https://mira.invalid');
    const board = /^\/b\/(\d+)(?:\/(?:(\d+)-)?(\d+|guide|process|given|report)(?:\/(versions|assignees|ask))?)?$/.exec(url.pathname);
    let allowed = false;
    if (board) {
      if (board[3] && /^\d+$/.test(board[3])) {
        const card = x.get<CardRow>('SELECT * FROM cards WHERE board_id=? AND number=?', Number(board[2] ?? board[1]), Number(board[3]));
        allowed = !!card && x.sees(card, user);
      } else allowed = x.seesBoard(Number(board[1]), user);
    } else {
      const template = /^\/templates(?:\/(\d+))?$/.exec(url.pathname);
      allowed = url.pathname === '/' || !!template && (!template[1] || !!x.get('SELECT 1 FROM processes WHERE id=?', Number(template[1])));
    }
    c.header('Cache-Control', 'no-store');
    return c.json({ allowed, path: allowed ? path : null });
  });
  app.delete('/api/direct-chats/:id', (c) => {
    const room = find(c.req.param('id'), c.get('user').id);
    remove(room);
    return c.json({ ok: true });
  });
}
