import { LANGUAGE_IDS, resolveLanguage, languageInstruction } from '../../shared/locales.ts';
import { stream } from 'hono/streaming';
import { z } from 'zod';
import type { AiModels, AiServer, LabelRedo } from '../../shared/types.ts';
import type { Context } from 'hono';
import { type App, type Env, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import { chatPrompt, resultFacts, type Turn as ChatTurn } from '../chat.ts';
import { helpPrompt, type Sure, worldsInView } from '../help.ts';
import { lookInWorlds, withAlso } from '../worldSearch.ts';
import { teamPrompt } from '../teamWorld.ts';
import { activityPrompt } from '../activityWorld.ts';
import { forget, keepTalk, memoryPrompt, sameAnswer, talksOf } from '../miraMemory.ts';
import { oracleWords, refuse } from '../oracle.ts';
import { calendarPrompt } from '../calendarWorld.ts';
/** The worlds that answer from their own facts, not the board's nor the manual's. */
type OwnWorld = 'team' | 'activity' | 'memory' | 'calendar';
import { hashOf } from '../../shared/summary.ts';
import { withoutToday } from '../../shared/aiText.ts';
import type { WorldKey } from '../worlds.ts';
import { isOn, isUiScreen, type UiScreenKey } from '../../shared/uiWorld.ts';
import { AI_FEATURE_OFF, aiOn, ask, canEmbed, listModels, LlmError, serverUrl, teamLanguage } from '../llm.ts';
import { aiRequest } from '../schemas.ts';
import { tx } from '../db.ts';
import type { AsUser } from '../summaries.ts';

/**
 * Told the whole of an answer once it is written, with the hash of the facts it was written from; and, where what is
 * said is kept, the answer given before to the same question of facts with that hash.
 */
type Keep = ((text: string, factsHash?: string) => void) & { again?: (factsHash: string) => { at: string; answer: string } | null };
/** The worlds whose facts an answer needs besides those of the world that answers, and those facts. */
type Also = { worlds: WorldKey[]; briefs: { world: WorldKey; text: string }[] };
const none: Also = { worlds: [], briefs: [] };

const turn = z.object({ role: z.enum(['me', 'ai']), text: z.string().max(4000), at: z.iso.datetime().optional() });
const chatRequest = z.object({
  question: z.string().trim().min(1).max(2000),
  turns: z.array(turn).max(12).default([]),
  /** What is in view where Mira is asked (shared/uiWorld.ts): what the page says, which only tells her where to begin. */
  screen: z.string().max(20).refine(isUiScreen).optional(),
});
/** Turns of a conversation that are kept. */
export const KEPT_TURNS = 100;

/** The model, and asking it. */
export function aiRoutes(app: App, x: Ctx, as: AsUser) {
  const { db, llm, get, run, body, boardRow, requireSuper, now, audit, autoLabels } = x;

  const llmFailure = (e: unknown) => (e instanceof LlmError ? fail(502, e.message) : e);

  // The admins choose the server, LM Studio on this computer or on another one, and one model on it, for everything
  // that the AI does here. The batches, the search and the labels hold the same `llm`, and follow.
  // The token that LM Studio may ask for is kept, but never shown again.
  const ownUrl = llm.url;
  const ownToken = llm.token;
  const setting = (key: string) => get('SELECT value FROM settings WHERE key = ?', key)?.value as string | undefined;
  const keep = (key: string, value: string | null) => {
    run('DELETE FROM settings WHERE key = ?', key);
    if (value !== null) run('INSERT INTO settings VALUES (?, ?)', key, value);
  };
  llm.url = setting('aiUrl') ?? ownUrl;
  // Bind an existing saved token to the endpoint that used it before this setting was introduced.
  if (setting('aiToken') && !setting('aiTokenUrl')) keep('aiTokenUrl', llm.url);
  const savedToken = (url: string) => setting('aiTokenUrl') === url ? setting('aiToken') : undefined;
  llm.token = savedToken(llm.url) ?? (llm.url === ownUrl ? ownToken : undefined);
  const server = (): AiServer => ({ url: llm.url, chosen: setting('aiUrl') ?? null, own: ownUrl, hasToken: !!llm.token, language: teamLanguage(db) });

  /** For admins, to see what the AI makes of the cards now: their labels are given anew. */
  app.post('/api/ai/labels/redo', (c) => {
    requireSuper(c);
    return c.json({ count: autoLabels.redo() });
  });

  app.get('/api/ai/labels/redo', (c) => {
    requireSuper(c);
    return c.json<LabelRedo | null>(autoLabels.redone());
  });

  app.get('/api/ai/server', (c) => {
    requireSuper(c);
    return c.json(server());
  });

  /** The language of what the AI writes for the whole team. Guides are written again in it at their next run. */
  app.put('/api/ai/language', async (c) => {
    requireSuper(c);
    const { language } = await body(c, z.object({ language: z.enum(LANGUAGE_IDS) }));
    run("INSERT INTO settings VALUES ('aiLanguage', ?) ON CONFLICT DO UPDATE SET value = excluded.value", language);
    audit(c.get('user').id, 'feature', null, `aiLanguage ${language}`);
    return c.json(server());
  });

  /** A new address, or the server's own with null. A token replaces the one there is, null takes it away, and without one it stays. */
  app.patch('/api/ai/server', async (c) => {
    requireSuper(c);
    const p = await body(c, z.object({ url: z.string().trim().min(1).max(300).nullable(), token: z.string().trim().max(500).nullable().optional() }));
    const next = p.url === null ? ownUrl : serverUrl(p.url);
    if (!next) throw fail(400, '주소를 읽을 수 없습니다. 예: 192.168.0.10:1234');
    const chosenToken = p.token === undefined ? savedToken(next) ?? null : p.token || null;
    const token = chosenToken ?? (next === ownUrl ? ownToken : undefined);
    // Kept only once it answers, or everything that the AI does would stop.
    const found = await listModels({ ...llm, url: next, token }).catch((e) => e);
    if (found instanceof LlmError && /토큰/.test(found.message)) throw fail(400, found.message);
    if (found instanceof Error) {
      throw fail(400, '{0}에 연결할 수 없습니다. 그 컴퓨터에서 LM Studio의 서버를 켜고, 같은 네트워크에서 쓰도록(Serve on Local Network) 해 주세요.', { 0: next });
    }
    if (!found.models.length) throw fail(400, '이 주소에서 사용할 수 있는 AI 모델을 찾지 못했습니다.');
    tx(x.db, () => {
      keep('aiUrl', p.url === null ? null : next);
      keep('aiToken', chosenToken);
      keep('aiTokenUrl', chosenToken ? next : null);
    });
    audit(c.get('user').id, 'ai-server', null, next);
    llm.url = next;
    llm.token = token;
    return c.json(server());
  });

  const ownModel = llm.model;
  const chosenModel = () => get("SELECT value FROM settings WHERE key = 'aiModel'")?.value as string | undefined;
  llm.model = chosenModel() ?? ownModel;

  const ownEmbed = llm.embedModel;
  const chosenEmbed = () => setting('aiEmbedModel');
  llm.embedModel = chosenEmbed() ?? ownEmbed;

  /**
   * What the admins chose of the AI let go of, all at once: the address and its token, the model and the embedding
   * model. Back to what the server's own setting says, without asking it first, as it may be down or not there.
   */
  app.delete('/api/ai/server', (c) => {
    requireSuper(c);
    tx(x.db, () => {
      for (const key of ['aiUrl', 'aiToken', 'aiTokenUrl', 'aiModel', 'aiEmbedModel']) keep(key, null);
    });
    audit(c.get('user').id, 'ai-server', null, `${ownUrl} (reset)`);
    llm.url = ownUrl;
    llm.token = ownToken;
    llm.model = ownModel;
    if (llm.embedModel !== ownEmbed) {
      llm.embedModel = ownEmbed;
      x.meaning.modelChanged();
      autoLabels.cardsChanged();
    }
    return c.json(server());
  });

  app.get('/api/ai/models', async (c) => {
    requireSuper(c);
    const found = await listModels({ ...llm, model: ownModel }).catch((e) => {
      throw llmFailure(e);
    });
    return c.json<AiModels & { chosen: string | null; embedChosen: string | null; embedDefault: string | null }>({ ...found, chosen: chosenModel() ?? null, embedChosen: chosenEmbed() ?? null, embedDefault: ownEmbed ?? null });
  });

  /** The embedding model, or the server's own with null: kept once it makes an embedding, and every card is read again with it. */
  app.patch('/api/ai/embed-model', async (c) => {
    requireSuper(c);
    const { chosen } = await body(c, z.object({ chosen: z.string().trim().min(1).max(200).nullable() }));
    const next = chosen ?? ownEmbed;
    if (next && next !== llm.embedModel && process.env.AI_SETUP_CHECK !== 'off' && !(await canEmbed(llm, next))) {
      throw fail(400, '이 모델로 임베딩을 만들 수 없습니다. LM Studio에서 그 모델을 받았는지, 임베딩 모델이 맞는지 확인해 주세요.');
    }
    keep('aiEmbedModel', chosen);
    audit(c.get('user').id, 'ai-server', null, `embedding ${next ?? ''}`);
    if (next !== llm.embedModel) {
      llm.embedModel = next;
      x.meaning.modelChanged();
      autoLabels.cardsChanged();
    }
    return c.json({ ok: true });
  });

  app.patch('/api/ai/models', async (c) => {
    requireSuper(c);
    const { chosen } = await body(c, z.object({ chosen: z.string().min(1).max(200).nullable() }));
    run("DELETE FROM settings WHERE key = 'aiModel'");
    if (chosen) run("INSERT INTO settings VALUES ('aiModel', ?)", chosen);
    llm.model = chosen ?? ownModel;
    return c.json({ ok: true });
  });

  /** Answers being written for each person. The model writes one at a time, so that one person could keep it from everyone. */
  const writing = new Map<number, number>();
  const MOST_AT_ONCE = 3;

  // Answers with one JSON object per line. The last one is {"done":true} or {"error":"…"}.
  /** `first`: a line that comes before the answer, such as the pages it is from. */
  /** An answer that the server says without the AI, in the lines the AI's would come in. */
  const lines = (c: Context<Env>, said: object[], keep?: Keep) => {
    keep?.(said.map((l) => ('text' in l ? String(l.text) : '')).join(''));
    c.header('content-type', 'application/x-ndjson; charset=utf-8');
    c.header('cache-control', 'no-store');
    return c.body([...said, { done: true }].map((l) => `${JSON.stringify(l)}\n`).join(''));
  };
  /** `keep`: told the whole answer once it is written, to be kept as what was said. */
  const answer = async (c: Context<Env>, request: { system: string; prompt: string; deep: boolean }, first?: object, keep?: Keep) => {
    const userId = c.get('user').id;
    request = { ...request, system: request.system + languageInstruction(resolveLanguage(null, [c.req.header('accept-language') ?? 'ko'])) };
    // A snapshot of the world: asked the same of it as it was, the answer given then, at once and without the AI.
    const factsHash = keep?.again ? hashOf(`${request.system}\n${withoutToday(request.prompt)}`) : undefined;
    const same = factsHash ? keep!.again!(factsHash) : null;
    if (same) return lines(c, [...(first ? [{ ...first, again: same.at }] : []), { text: same.answer }], keep && ((text) => keep(text, factsHash)));
    if ((writing.get(userId) ?? 0) >= MOST_AT_ONCE) throw fail(429, 'AI가 아직 앞의 답을 쓰고 있습니다. 끝난 뒤에 다시 시도해 주세요.');
    writing.set(userId, (writing.get(userId) ?? 0) + 1);
    let isCounted = true;
    const done = () => {
      if (!isCounted) return;
      isCounted = false;
      const left = (writing.get(userId) ?? 1) - 1;
      if (left) writing.set(userId, left);
      else writing.delete(userId);
    };
    const stop = new AbortController();
    const signal = AbortSignal.any([stop.signal, c.req.raw.signal, ...(llm.featureSignal ? [llm.featureSignal] : [])]); // also stops the model when the reader leaves
    signal.addEventListener('abort', done);
    const parts = await ask(llm, request, signal).catch((e) => {
      done();
      if (llm.enabled === false) throw fail(403, 'AI 기능이 비활성화되어 있습니다.');
      throw llmFailure(e);
    });
    c.header('content-type', 'application/x-ndjson; charset=utf-8');
    c.header('cache-control', 'no-store');
    return stream(c, async (s) => {
      s.onAbort(() => stop.abort());
      const write = (line: object) => s.write(`${JSON.stringify(line)}\n`);
      try {
        if (first) await write(first);
        let said = '';
        for await (const part of parts) {
          if ('text' in part && typeof part.text === 'string') said += part.text;
          await write(part);
        }
        await write({ done: true });
        try { keep?.(said, factsHash); } catch (e) { console.error(e); }
      } catch (e) {
        if (signal.aborted) return;
        if (!(e instanceof LlmError)) console.error(e);
        await write({ error: e instanceof LlmError ? e.message : 'AI 답을 읽지 못했습니다.' });
      } finally {
        done();
      }
    });
  };

  app.post('/api/ai', async (c) => {
    const { feature, ...request } = await body(c, aiRequest);
    if (!aiOn(llm, feature)) throw fail(403, AI_FEATURE_OFF);
    return answer(c, request);
  });

  /** A question about one board, answered from its cards only: those that the user sees. */
  app.post('/api/boards/:id/chat', async (c) => {
    const b = boardRow(c);
    const { question, turns } = await body(c, chatRequest);
    const request = await chatPrompt(x, as, c.get('user').id, b.id, question, turns);
    if (!request) throw fail(404, '보드를 찾을 수 없습니다.');
    if ('direct' in request) return lines(c, [{ text: request.direct }]);
    return answer(c, { ...request, deep: false });
  });

  /** An answer from a world whose facts the server writes for the one who asks: the team, what was done lately, or what was said with Mira. */
  const fromWorld = (c: Context<Env>, world: OwnWorld, question: string, turns: ChatTurn[], keep?: Keep, also: Also = none, sure: Sure | null = null) => {
    const made = ({ team: teamPrompt, activity: activityPrompt, memory: memoryPrompt, calendar: calendarPrompt } as const)[world](x, c.get('user'), question, turns);
    return answer(c, { ...withAlso(made, also.briefs), deep: false }, { about: 'use', world, also: also.worlds, sources: [], ...(sure && { sure }) }, keep);
  };
  const ownWorld = (w: WorldKey): w is OwnWorld => w === 'team' || w === 'activity' || w === 'memory' || w === 'calendar';
  /** Whether Mira keeps what this one says with her: on for the team, and not turned off by them. */
  const remembers = (c: Context<Env>) => {
    if (!aiOn(llm, 'memory')) return false;
    try {
      return JSON.parse(x.get<{ settings: string }>('SELECT settings FROM users WHERE id = ?', c.get('user').id)?.settings ?? '{}').miraMemory !== false;
    } catch {
      return true;
    }
  };
  /**
   * A question asked of Mira, read over what every world in view has of it (worldSearch.ts): the world that answers,
   * and what those it needs besides hold, briefly. Where the manual has no page of it, and another world was read to
   * be needed, that one answers.
   */
  const asking = async (c: Context<Env>, question: string, turns: ChatTurn[], now: { screen: UiScreenKey; board?: string; boardId?: number }) => {
    const user = c.get('user');
    const inView = { ...now, remembers: remembers(c) };
    const looking = lookInWorlds(x, user, question, worldsInView(inView), now.boardId).catch((e) => { console.error(e); return null; });
    let help = await helpPrompt(x, user, question, turns, 'ko', c.req.raw.signal, { ...inView, looking });
    const looked = await looking;
    if (help && 'direct' in help && help.world === 'use' && help.also.length) help = { ...help, world: help.also[0], about: help.also[0] === 'board' ? 'work' : 'use', also: help.also.slice(1) };
    const briefs = (help?.also ?? []).map((world) => ({ world, text: world === 'use' ? help?.useBrief ?? null : looked?.brief(world) ?? null }))
      .filter((b): b is { world: WorldKey; text: string } => !!b.text);
    return { help, also: { worlds: briefs.map((b) => b.world), briefs } };
  };

  /** How what is answered is kept, where Mira keeps it: with the world it came from and the board in view. */
  const keeping = (c: Context<Env>, question: string, boardId: number | null) => (remembers(c)
    ? (world: WorldKey): Keep => Object.assign((text: string, factsHash?: string) => keepTalk(x, c.get('user'), { world, boardId, question, answer: text, factsHash }), {
      again: (factsHash: string) => sameAnswer(x, c.get('user').id, question, boardId, factsHash),
    })
    : (): Keep | undefined => undefined);

  /** What the oracle learned from Mira (oracle.ts), for the 슈퍼관리자: the words people ask by, and the pages they are of. */
  app.get('/api/ai/oracle', (c) => {
    x.requireSuper(c);
    c.header('cache-control', 'no-store');
    return c.json({ words: oracleWords(x, 'ko') });
  });
  /** A word learned wrong, taken back: not found by, nor learned again. */
  app.delete('/api/ai/oracle/:id', (c) => {
    x.requireSuper(c);
    const id = Number(c.req.param('id'));
    const title = oracleWords(x, 'ko').find((w) => w.id === id)?.title;
    const word = refuse(x, id);
    if (word) x.audit(c.get('user').id, 'oracle-refuse', null, `${word.word} ${title ?? word.slug}`);
    return c.json({ ok: true });
  });

  /** What one has said with Mira, which is theirs alone to see and to forget. */
  app.get('/api/mira/talks', (c) => {
    c.header('cache-control', 'no-store');
    return c.json({ talks: talksOf(x, c.get('user').id), on: remembers(c), teamOn: aiOn(llm, 'memory') });
  });
  app.delete('/api/mira/talks/:id', (c) => {
    forget(x, c.get('user').id, Number(c.req.param('id')));
    return c.json({ ok: true });
  });
  app.delete('/api/mira/talks', (c) => {
    forget(x, c.get('user').id);
    return c.json({ ok: true });
  });

  /**
   * A question asked of Mira where no board is in view: answered from the world it is about, the manual most often, the
   * pages it was from linked under it. Kept, with the answer, where Mira keeps what one says with her.
   */
  app.post('/api/ai/help', async (c) => {
    const { question, turns, screen } = await body(c, chatRequest);
    const keep = keeping(c, question, null);
    const { help: request, also } = await asking(c, question, turns, { screen: screen ?? 'any' });
    if (!request) throw fail(404, '이 서버에는 Mira Task 사용법이 없습니다.');
    if (ownWorld(request.world)) return fromWorld(c, request.world, question, turns, keep(request.world), also, request.sure);
    // How sure the AI was of how it read the question, said with what was found: for the evaluations, and what learns by it.
    const sure = request.sure ? { sure: request.sure } : {};
    if ('absent' in request) return lines(c, [{ sources: request.sources, absent: request.absent, ...sure }, { text: request.said }], keep('use'));
    if ('direct' in request) return lines(c, [{ sources: request.sources, notFound: true, ...sure }, { text: request.direct }], keep('use'));
    return answer(c, { ...withAlso({ system: request.system, prompt: request.prompt }, also.briefs), deep: false }, { sources: request.sources, also: also.worlds, ...sure, ...(request.onlyFor && { onlyFor: request.onlyFor }), ...(request.understood && { understood: request.understood }), ...(request.place && { place: request.place }) }, keep('use'));
  });

  /**
   * A question asked in 도움말 beside a board: read first by what it is about, it is answered from the manual where it
   * asks how Mira Task is used, and from the cards of the board where it asks about the work on it, as the board's own
   * question is (above). The first line says which, with what was found for it: no pages, for the work.
   */
  app.post('/api/boards/:id/ask', async (c) => {
    const b = boardRow(c);
    const { question, turns, screen } = await body(c, chatRequest);
    // The board in view as the server knows it; of a kanban one, what the page says more, as a card open on it.
    const kind = b.kind === 'docs' ? 'docs' : screen && isOn(screen, 'kanban') ? screen : 'kanban';
    const keep = keeping(c, question, b.id);
    const { help, also } = await asking(c, question, turns, { screen: kind, board: b.personal_of ? '내 작업' : b.name, boardId: b.id });
    if (help && ownWorld(help.world)) return fromWorld(c, help.world, question, turns, keep(help.world), also, help.sure);
    const sure = help?.sure ? { sure: help.sure } : {};
    if (!help || help.about === 'work') {
      const request = await chatPrompt(x, as, c.get('user').id, b.id, question, turns, { talks: remembers(c) });
      if (!request) throw fail(404, '보드를 찾을 수 없습니다.');
      if ('direct' in request) return lines(c, [{ about: 'work', world: 'board', sources: [], ...sure }, { text: request.direct }], keep('board'));
      return answer(c, { ...withAlso(request, also.briefs), deep: false }, { about: 'work', world: 'board', also: also.worlds, sources: [], ...sure }, keep('board'));
    }
    if ('absent' in help) return lines(c, [{ about: 'use', world: 'use', sources: help.sources, absent: help.absent, ...sure }, { text: help.said }], keep('use'));
    if ('direct' in help) return lines(c, [{ about: 'use', world: 'use', sources: help.sources, notFound: true, ...sure }, { text: help.direct }], keep('use'));
    return answer(c, { ...withAlso({ system: help.system, prompt: help.prompt }, also.briefs), deep: false }, { about: 'use', world: 'use', also: also.worlds, sources: help.sources, ...sure, ...(help.onlyFor && { onlyFor: help.onlyFor }), ...(help.understood && { understood: help.understood }), ...(help.place && { place: help.place }) }, keep('use'));
  });

  /** What a board's result page is written from, by the AI in the editor: its record, as the user sees it. */
  app.get('/api/boards/:id/result-facts', async (c) => {
    const b = boardRow(c);
    if (b.kind === 'docs') throw fail(400, '문서 보드는 결과 문서를 만들지 않습니다.');
    const found = await resultFacts(x, as, c.get('user').id, b.id);
    if (!found) throw fail(404, '보드를 찾을 수 없습니다.');
    c.header('cache-control', 'no-store');
    return c.json(found);
  });

  // The conversation that the user is having with the AI about a board, kept until they start a new one.
  app.get('/api/boards/:id/chat', (c) => {
    const r = get<{ turns: string }>('SELECT turns FROM board_chats WHERE user_id = ? AND board_id = ?', c.get('user').id, boardRow(c).id);
    return c.json<{ turns: ChatTurn[] }>({ turns: r ? JSON.parse(r.turns) : [] });
  });
  app.put('/api/boards/:id/chat', async (c) => {
    const id = boardRow(c).id;
    const { turns } = await body(c, z.object({ turns: z.array(turn).max(KEPT_TURNS) }));
    if (!turns.length) run('DELETE FROM board_chats WHERE user_id = ? AND board_id = ?', c.get('user').id, id);
    else {
      run(
        'INSERT INTO board_chats (user_id, board_id, turns, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET turns = excluded.turns, updated_at = excluded.updated_at',
        c.get('user').id, id, JSON.stringify(turns), now(),
      );
    }
    return c.json({ ok: true });
  });
}
