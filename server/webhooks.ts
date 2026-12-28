import { createHmac, randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { Context } from 'hono';
import { stageOf, type WebhookEvent } from '../shared/types.ts';
import { cardPath } from '../shared/paths.ts';
import type { Core } from './core.ts';
import type { WebhookRow } from './rows.ts';

/** How long an address has to answer, and when it is tried again after it did not: then it is let be. */
const TIMEOUT_MS = 10_000;
const RETRY_MS = [10_000, 60_000];
const VERSION = 'Mira-Task-Webhook/1';

/**
 * Addresses a webhook may not go to: the computer of the server itself, where the AI server and the server's own pages
 * answer to anyone there, and the metadata of a cloud machine, which hands out its keys. The company's own network
 * stays open, for webhooks of its own systems. WEBHOOK_LOCAL=on opens the server's own computer, for a receiver run
 * on it, such as n8n; never the metadata.
 */
export function isClosedAddress(ip: string, local = localOpen()): boolean {
  let v = ip.toLowerCase().replace(/^\[|\]$/g, '');
  // IPv4 written in IPv6, as ::ffff:127.0.0.1 or ::ffff:7f00:1.
  const mapped = v.match(/^::ffff:(?:([\d.]+)|([\da-f]{1,4}):([\da-f]{1,4}))$/);
  if (mapped) v = mapped[1] ?? [parseInt(mapped[2], 16) >> 8, parseInt(mapped[2], 16) & 255, parseInt(mapped[3], 16) >> 8, parseInt(mapped[3], 16) & 255].join('.');
  if (isIP(v) === 4) {
    const [a, b] = v.split('.').map(Number);
    return (!local && (a === 127 || a === 0)) || (a === 169 && b === 254);
  }
  return (!local && (v === '::1' || v === '::')) || /^fe[89ab]/.test(v);
}
const localOpen = () => process.env.WEBHOOK_LOCAL === 'on';

/** Whether an address names such a place by itself, as localhost or 127.0.0.1 do, without a look-up. */
export function isClosedHost(address: string): boolean {
  const host = new URL(address).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return (!localOpen() && (host === 'localhost' || host.endsWith('.localhost'))) || (isIP(host) > 0 && isClosedAddress(host));
}

export const CLOSED_HOST = '서버 자신의 주소나 클라우드 메타데이터 주소로는 보낼 수 없습니다.';
class ClosedAddress extends Error {}

/** fetch, once the name of the host is looked up: not to such a place, whatever name it goes by. */
const guardedFetch: typeof fetch = async (input, init) => {
  const address = new URL(String(input));
  if (isClosedHost(address.href)) throw new ClosedAddress();
  const host = address.hostname.replace(/^\[|\]$/g, '');
  if (!isIP(host)) {
    const found = await lookup(host, { all: true }).catch(() => []);
    if (found.some((a) => isClosedAddress(a.address))) throw new ClosedAddress();
  }
  return globalThis.fetch(input, init);
};

/** What is sent of a card: what it is, where, and whose. */
export interface CardFacts {
  board: { id: number; name: string };
  card: {
    id: number;
    number: number;
    title: string;
    url: string;
    parentId: number | null;
    column: { id: number; name: string; stage: 'todo' | 'doing' | 'done' };
    assignee: { id: number; name: string } | null;
    priority: string | null;
    startDate: string | null;
    dueDate: string | null;
    doneDate: string | null;
    labels: string[];
  };
}

/**
 * Tells the addresses that a board's owners gave of what changes on it, by a POST of JSON, signed with the secret of
 * each in the X-Mira-Signature header as `sha256=` and the HMAC of the body. One at a time to each, in order; an
 * address that does not answer, or answers 429 or 5xx, is tried twice more. What came back last is noted.
 */
export class Webhooks {
  private readonly x: Pick<Core, 'get' | 'all' | 'run'>;
  /** What sends them. The tests give one that takes them. */
  fetch: typeof fetch = guardedFetch;
  private readonly queues = new Map<number, Promise<void>>();
  /** How long to wait before trying again. The tests do not wait. */
  retryMs = RETRY_MS;

  constructor(x: Pick<Core, 'get' | 'all' | 'run'>) {
    this.x = x;
  }

  /** What there is to tell of a card, while it is still there. `origin`: where this server is, for its link. */
  facts(cardId: number, origin: string): CardFacts | null {
    const { get, all } = this.x;
    const r = get(
      `SELECT c.*, b.name AS board_name, k.name AS column_name, u.name AS assignee_name FROM cards c JOIN boards b ON b.id = c.board_id
       JOIN columns k ON k.id = c.column_id LEFT JOIN users u ON u.id = c.assignee_id WHERE c.id = ? AND b.personal_of IS NULL`,
      cardId,
    );
    if (!r) return null;
    const columns = all('SELECT id, is_done FROM columns WHERE board_id = ? ORDER BY position', r.board_id).map((k) => ({ id: k.id as number, isDone: !!k.is_done }));
    return {
      board: { id: r.board_id, name: r.board_name },
      card: {
        id: r.id, number: r.number, title: r.title, url: origin + cardPath(r.board_id, r.number), parentId: r.parent_id,
        column: { id: r.column_id, name: r.column_name, stage: stageOf(columns as never, r.column_id) as CardFacts['card']['column']['stage'] },
        assignee: r.assignee_id === null ? null : { id: r.assignee_id, name: r.assignee_name },
        priority: r.priority, startDate: r.start_date, dueDate: r.due_date, doneDate: r.done_date,
        labels: all('SELECT l.name FROM card_labels x JOIN labels l ON l.id = x.label_id WHERE x.card_id = ? ORDER BY x.position', cardId).map((l) => l.name as string),
      },
    };
  }

  /** Where this server is, as the browser or program that changed something reached it. */
  originOf(c: Context): string {
    const url = new URL(c.req.url);
    return `${c.req.header('x-forwarded-proto') ?? url.protocol.slice(0, -1)}://${c.req.header('host') ?? url.host}`;
  }

  /**
   * Tells of what happened to a card, as it is now; or, deleted, as it was, which `before` holds. Nothing for the
   * own boards of people, which have no webhooks. `more`: what else there is to say, such as the comment.
   */
  card(c: Context, event: WebhookEvent, cardId: number, more: object = {}, before?: CardFacts | null) {
    const facts = before ?? this.facts(cardId, this.originOf(c));
    if (!facts) return;
    const actor = c.get('user') as { id: number; name: string } | undefined;
    this.send(facts.board.id, event, { ...facts, ...more, actor: actor ? { id: actor.id, name: actor.name } : null });
  }

  /** To each webhook of the board that wants to hear of it. */
  send(boardId: number, event: WebhookEvent, payload: object) {
    for (const h of this.x.all<WebhookRow>('SELECT * FROM webhooks WHERE board_id = ?', boardId)) {
      if ((JSON.parse(h.events) as string[]).includes(event)) this.queue(h, event, payload);
    }
  }

  private queue(h: WebhookRow, event: string, payload: object) {
    const body = JSON.stringify({ id: randomUUID(), event, at: new Date().toISOString(), ...payload });
    const next = (this.queues.get(h.id) ?? Promise.resolve()).then(() => this.deliver(h, event, body));
    this.queues.set(h.id, next);
    void next.finally(() => this.queues.get(h.id) === next && this.queues.delete(h.id));
  }

  /** When all that was to be sent is: for the tests. */
  async idle() {
    while (this.queues.size) await Promise.all(this.queues.values());
  }

  /** One try: what came back, which is noted on the webhook. */
  async attempt(h: WebhookRow, event: string, body: string): Promise<{ status: number | null; error: string | null; closed?: boolean }> {
    let status: number | null = null;
    let error: string | null = null;
    let closed = false;
    try {
      const res = await this.fetch(h.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json', 'user-agent': VERSION, 'x-mira-event': event, 'x-mira-delivery': JSON.parse(body).id,
          'x-mira-signature': `sha256=${createHmac('sha256', h.secret).update(body).digest('hex')}`,
        },
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      status = res.status;
      await res.body?.cancel();
    } catch (e) {
      closed = e instanceof ClosedAddress;
      error = closed ? CLOSED_HOST : (e as Error).name === 'TimeoutError' ? '10초 안에 응답이 없습니다.' : '주소에 연결하지 못했습니다.';
    }
    this.x.run('UPDATE webhooks SET sent_at = ?, status = ?, error = ? WHERE id = ?', Date.now(), status, error, h.id);
    return { status, error, closed };
  }

  /** Tries one webhook out with a ping, at once, and says what came back. */
  async ping(h: WebhookRow, payload: object) {
    return this.attempt(h, 'ping', JSON.stringify({ id: randomUUID(), event: 'ping', at: new Date().toISOString(), ...payload }));
  }

  private async deliver(h: WebhookRow, event: string, body: string) {
    for (let attempt = 0; ; attempt++) {
      // Deleted while it waited; or changed, as to another address.
      const now = this.x.get<WebhookRow>('SELECT * FROM webhooks WHERE id = ?', h.id);
      if (!now) return;
      const { status, closed } = await this.attempt(now, event, body);
      const again = !closed && (status === null || status === 429 || status >= 500);
      if (!again || attempt >= this.retryMs.length) return;
      await new Promise((r) => setTimeout(r, this.retryMs[attempt]).unref());
    }
  }
}
