import { findMentions } from '../shared/mentions.ts';
import { clean } from '../shared/summaryText.ts';
import { cardChatPrompt } from './chat.ts';
import type { Ctx } from './ctx.ts';
import { isLanguage, languageInstruction } from '../shared/locales.ts';
import { aiOn, ask, teamLanguage } from './llm.ts';
import type { AsUser } from './summaries.ts';

/** Sends a request inside, as someone. Returns whether it went through. */
export type ActAs = (userId: number, method: string, path: string, body: object) => Promise<{ id?: number } | null>;

const MAX_COMMENT = 4000;
const TIMEOUT = 5 * 60_000;
/** Pieces of the answer that come closer together than this, in ms, are sent to who called as one. */
const DRAFT_EVERY = 40;

/**
 * An answer without what a small model puts first although it was told not to: the name of who asked, which the
 * comment gets anyway, and a line that only tells what was asked.
 */
export function withoutAddress(text: string, name: string | undefined): string {
  let lines = text.split('\n');
  if (name) lines[0] = lines[0].replace(new RegExp(`^@?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(님)?(께서|이|은|,)?\\s*`), '');
  if (/(여쭤|물어|질문하)\S*\s*(셨습니다|봤습니다|주셨습니다)[.!]?$/.test(lines[0]) && lines.length > 1) lines = lines.slice(1);
  return lines.join('\n').trim();
}

/**
 * The accounts that an AI works with answer on the card where someone calls them by name in a comment, as a comment of
 * their own. They read the card as the one who called, who can see it.
 */
export class Agents {
  private queue: Promise<void> = Promise.resolve();
  private x: Ctx;
  private as: AsUser;
  private act: ActAs;

  constructor(x: Ctx, as: AsUser, act: ActAs) {
    this.x = x;
    this.as = as;
    this.act = act;
  }

  /** After a comment is saved. Agents do not answer agents, or there would be no end to it. */
  heard(cardId: number, authorId: number, commentId: number, body: string) {
    const agents = this.x.all('SELECT id, name FROM users WHERE is_agent = 1 AND active = 1') as { id: number; name: string }[];
    if (!agents.length || agents.some((a) => a.id === authorId)) return;
    const called = [...new Set(findMentions(body, agents).flatMap((m) => m.people))];
    for (const agent of called) {
      // One at a time, as the model answers one at a time.
      this.queue = this.queue.then(() => this.answer(agent, cardId, authorId, commentId, body)).catch((e) => console.error('에이전트가 답하지 못했습니다.', e));
    }
  }

  /** Until every answer that is waiting has been given. For tests. */
  settled = () => this.queue;

  private async answer(agent: { id: number; name: string }, cardId: number, authorId: number, commentId: number, body: string) {
    if (!aiOn(this.x.llm, 'agents')) return;
    const card = this.x.get('SELECT id, board_id, number, title FROM cards WHERE id = ?', cardId) as
      | { id: number; board_id: number; number: number; title: string }
      | undefined;
    if (!card) return;
    const question = body.replaceAll(`@${agent.name}`, '').replace(/\s+/g, ' ').trim() || '이 카드를 검토해 주세요.';
    const request = await cardChatPrompt(this.x, this.as, authorId, card, question, [], { agent, commentId });
    if (!request) return;
    const author = this.x.get('SELECT name, settings FROM users WHERE id = ?', authorId) as { name: string; settings: string } | undefined;
    const name = author?.name;
    // In the language that the one who asked chose, or else in that of the team.
    const chosen = (() => {
      try {
        return JSON.parse(author?.settings ?? '{}').language as unknown;
      } catch {
        return null;
      }
    })();
    request.system += languageInstruction(isLanguage(chosen) ? chosen : teamLanguage(this.x.db));
    // Who called sees the answer being written as the model streams it, in the comment it will be: the same words, and
    // then the comment itself in their place.
    const addressed = (text: string) => `${name ? `@${name} ` : ''}${text}`.slice(0, MAX_COMMENT);
    const draft = (text: string | null, commentId?: number) =>
      this.x.listeners.forEach((userId, send) => userId === authorId && send({ type: 'agent-draft', cardId: card.id, agentId: agent.id, text, commentId }));
    let text = '';
    let sent = 0;
    draft('');
    try {
      const parts = await ask(this.x.llm, { ...request, deep: false }, AbortSignal.timeout(TIMEOUT));
      for await (const part of parts) {
        if (!('text' in part)) continue;
        text += part.text;
        if (Date.now() - sent < DRAFT_EVERY) continue;
        sent = Date.now();
        draft(addressed(withoutAddress(clean(text), name)));
      }
      text = withoutAddress(clean(text), name);
      if (!text) throw new Error('답이 비어 있습니다.');
    } catch (e) {
      console.error(`${agent.name}: AI에게 묻지 못했습니다.`, (e as Error).message);
      text = '지금은 답할 수 없습니다. AI 서버에 연결하지 못했습니다. 잠시 뒤에 다시 불러 주세요.';
    }
    // The answer names who asked, so that they hear of it.
    const reply = addressed(text);
    const made = await this.act(agent.id, 'POST', `/api/cards/${card.id}/comments`, { body: reply });
    // The last words, and which comment now holds them: the draft gives way once that comment is there.
    draft(made?.id ? reply : null, made?.id);
    if (!made?.id) console.error(`${agent.name}: #${card.number}에 댓글을 달지 못했습니다.`);
  }
}
