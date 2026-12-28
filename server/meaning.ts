import { createHash } from 'node:crypto';
import { tx, type Db } from './db.ts';
import { aiOn, aiSignal, requireAi, headersOf, type LlmConfig } from './llm.ts';

/** Why cards could not be found by meaning: the AI server does not answer, or answers without the embedding model. */
export type Unavailable = 'offline' | 'model';
class EmbedFailure extends Error {
  readonly why: Unavailable;
  constructor(why: Unavailable) {
    super(why === 'offline' ? 'The AI server does not answer' : 'No embeddings');
    this.why = why;
  }
}

/** A stretch of a card, small enough that its meaning does not get lost among others. */
interface Part {
  hash: string;
  source: 'title' | 'body' | 'comment';
  text: string;
  /** Of length 1, so that the product of two is how alike they are. */
  vector: Float32Array;
}
export interface Similar {
  cardId: number;
  score: number;
  source: Part['source'];
  text: string;
}

const SIZE = 600; // characters in a part
const OVERLAP = 80;
const MAX_PARTS = 30; // per card
const BATCH = 16;
const SETTLE = 1500; // ms; a body is saved many times while it is being written
/** After a failure, as when LM Studio is not running or has no embedding model: longer each time, up to the last. */
const RETRIES = [60_000, 2 * 60_000, 5 * 60_000, 10 * 60_000, 30 * 60_000];
/** Measured with bge-m3 on 40 Korean tasks and 30 questions: lower limits only added cards that had nothing to do with it. */
const MIN_SCORE = 0.48;
const BELOW_BEST = 0.08;

function* stretches(text: string) {
  const clean = text.trim();
  for (let at = 0; at < clean.length; at += SIZE - OVERLAP) {
    yield clean.slice(at, at + SIZE);
    if (at + SIZE >= clean.length) return;
  }
}

/** Finds cards by what they mean, with an embedding model that runs beside the AI. Without one it finds nothing. */
export class MeaningIndex {
  private cards = new Map<number, { boardId: number; parts: Part[] }>();
  private changed = new Set<number>();
  private timer: NodeJS.Timeout | undefined;
  private isBusy = false;
  private failures = 0;
  /** Why the last find() gave null. */
  unavailable: Unavailable = 'offline';
  private asked = new Map<string, Float32Array>();
  private db: Db;
  private llm: LlmConfig;

  constructor(db: Db, llm: LlmConfig) {
    this.db = db;
    this.llm = llm;
    for (const r of db.prepare('SELECT v.*, c.board_id FROM card_vectors v JOIN cards c ON c.id = v.card_id ORDER BY v.card_id, v.part').all() as any[]) {
      const card: { boardId: number; parts: Part[] } = this.cards.get(r.card_id) ?? { boardId: r.board_id, parts: [] };
      card.parts.push({ hash: r.hash, source: r.source, text: r.text, vector: new Float32Array(new Uint8Array(r.vector).buffer) });
      this.cards.set(r.card_id, card);
    }
    for (const b of db.prepare('SELECT id FROM boards').all()) this.changed.add(b.id as number);
    this.plan(SETTLE);
  }

  /** Another embedding model: every card is read again with it, and what was asked is forgotten. */
  modelChanged() {
    this.asked.clear();
    for (const b of this.db.prepare('SELECT id FROM boards').all()) this.changed.add(b.id as number);
    this.resume();
  }

  resume() {
    this.failures = 0;
    this.plan(0);
  }

  /** Call this after anything on a board has changed. */
  boardChanged(boardId: number) {
    this.changed.add(boardId);
    this.plan(SETTLE);
  }

  /** The cards closest to a text, the best first. Null when the model cannot be reached; `unavailable` says why. */
  async find(text: string, isAllowed: (cardId: number) => boolean, limit: number): Promise<Similar[] | null> {
    if (this.llm.enabled === false) return null;
    let query = this.asked.get(text);
    if (!query) {
      const answer = await this.embed([text], 5000).catch((e: unknown) => {
        this.unavailable = e instanceof EmbedFailure ? e.why : 'offline';
        return null;
      });
      if (!answer) return null;
      query = answer[0];
      if (this.asked.size >= 200) this.asked.delete(this.asked.keys().next().value!);
      this.asked.set(text, query);
      if (this.changed.size) this.resume(); // the model is back
    }
    const found: Similar[] = [];
    for (const [cardId, { parts }] of this.cards) {
      if (!isAllowed(cardId)) continue;
      let best: Similar | null = null;
      for (const { vector, source, text } of parts) {
        let score = 0;
        // Vectors of another model may have another length; they are about to be replaced.
        if (vector.length === query.length) for (let i = 0; i < query.length; i++) score += vector[i] * query[i];
        if (score >= MIN_SCORE && score > (best?.score ?? 0)) best = { cardId, score, source, text };
      }
      if (best) found.push(best);
    }
    found.sort((a, b) => b.score - a.score);
    return found.filter((f) => f.score >= found[0].score - BELOW_BEST).slice(0, limit);
  }

  private plan(delay: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.update(), delay);
    this.timer.unref();
  }

  /** Search by meaning and asking a board use it; with both off it is not kept up, and resume() starts it again. */
  private get isWanted() {
    return aiOn(this.llm, 'search') || aiOn(this.llm, 'chat');
  }

  private async update() {
    if (this.llm.enabled === false || !this.isWanted) return;
    if (this.isBusy || !this.changed.size) return;
    this.isBusy = true;
    const boards = [...this.changed];
    this.changed.clear();
    try {
      for (const id of boards) await this.updateBoard(id);
      this.failures = 0;
      if (this.changed.size) this.plan(SETTLE);
    } catch {
      // Most likely LM Studio is not running, or has no embedding model.
      boards.forEach((id) => this.changed.add(id));
      this.plan(RETRIES[Math.min(this.failures++, RETRIES.length - 1)]);
    } finally {
      this.isBusy = false;
    }
  }

  private async updateBoard(boardId: number) {
    const rows = this.db.prepare('SELECT id, title, body_text FROM cards WHERE board_id = ?').all(boardId) as { id: number; title: string; body_text: string }[];
    const left = new Set(rows.map((r) => r.id));
    for (const [id, card] of this.cards) if (card.boardId === boardId && !left.has(id)) this.cards.delete(id);

    const comments = this.db.prepare('SELECT body FROM comments WHERE card_id = ? ORDER BY id DESC');
    const stale = rows
      .map((r) => {
        const told = (comments.all(r.id) as { body: string }[]).map((m) => m.body);
        const wanted: Omit<Part, 'vector' | 'hash'>[] = [
          ...[...stretches(r.body_text)].map((text) => ({ source: 'body' as const, text })),
          ...told.flatMap((body) => [...stretches(body)].map((text) => ({ source: 'comment' as const, text }))),
        ];
        // The title says what the rest is about, so every part starts with it.
        const parts = [{ source: 'title' as const, text: '' }, ...wanted].slice(0, MAX_PARTS).map((p) => {
          const full = p.text ? `${r.title}\n${p.text}` : r.title;
          return { ...p, full, hash: createHash('sha256').update(`${this.llm.embedModel}\n${full}`).digest('base64url') };
        });
        return { id: r.id, parts };
      })
      .filter(({ id, parts }) => parts.map((p) => p.hash).join() !== this.cards.get(id)?.parts.map((p) => p.hash).join());

    for (const { id, parts } of stale) {
      const known = new Map(this.cards.get(id)?.parts.map((p) => [p.hash, p.vector]));
      const missing = parts.filter((p) => !known.has(p.hash));
      for (let i = 0; i < missing.length; i += BATCH) {
        const some = missing.slice(i, i + BATCH);
        (await this.embed(some.map((p) => p.full), 60_000)).forEach((v, k) => known.set(some[k].hash, v));
      }
      const next = parts.map(({ hash, source, text }): Part => ({ hash, source, text, vector: known.get(hash)! }));
      tx(this.db, () => {
        if (!this.db.prepare('SELECT 1 FROM cards WHERE id = ?').get(id)) return; // deleted meanwhile
        this.db.prepare('DELETE FROM card_vectors WHERE card_id = ?').run(id);
        const add = this.db.prepare('INSERT INTO card_vectors (card_id, part, hash, source, text, vector) VALUES (?, ?, ?, ?, ?, ?)');
        next.forEach((p, i) => add.run(id, i, p.hash, p.source, p.text, new Uint8Array(p.vector.buffer)));
        this.cards.set(id, { boardId, parts: next });
      });
    }
  }

  async embed(texts: string[], timeout: number): Promise<Float32Array[]> {
    requireAi(this.llm);
    const res = await fetch(`${this.llm.url}/embeddings`, {
      method: 'POST',
      signal: aiSignal(this.llm, AbortSignal.timeout(timeout)),
      redirect: 'error',
      headers: headersOf(this.llm, { 'content-type': 'application/json' }),
      body: JSON.stringify({ model: this.llm.embedModel, input: texts }),
    }).catch(() => {
      throw new EmbedFailure('offline');
    });
    const { data } = ((await res.json().catch(() => ({}))) as { data?: { index: number; embedding: number[] }[] });
    if (!res.ok || data?.length !== texts.length) throw new EmbedFailure('model');
    return data
      .toSorted((a, b) => a.index - b.index)
      .map(({ embedding }) => {
        const length = Math.hypot(...embedding) || 1;
        return Float32Array.from(embedding, (x) => x / length);
      });
  }
}
