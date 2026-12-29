import { t as tr, messages } from './i18n.ts';
import { useAiEnabled } from './api.ts';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Step } from '../../shared/process.ts';
import type { User } from '../../shared/types.ts';
import { askAi } from './livenote/client.ts';
import { changedFields, parallelEdit, assignable, isCut, readAnswer, SYSTEM, toPrompt, type Turn } from './processAi.ts';
import { isEnter } from './ui.tsx';
import { MessageComposer } from './MessageComposer.tsx';

/** Writing the steps of a process together with the AI. */

export const EXAMPLES = messages(['신규 입사자 온보딩 절차를 만들어 줘', '월말 결산 업무를 단계로 나눠 줘', '신제품 출시 프로세스를 10단계로 짜 줘']);
/** Conversations with the AI, by process, until the page is closed. */
const talks = new Map<Talk['id'], Turn[]>();

/** What the AI is talked to about: a template, or the process of a board. */
interface Talk {
  id: number | `board-${number}`;
  name: string;
  steps: Step[];
}

export interface Chat {
  turns: Turn[];
  /** The steps while the AI writes the first ones. */
  draft: Step[] | null;
  isBusy: boolean;
  error: string | null;
  send: (text: string) => void;
  stop: () => void;
}

export function useChat(process: Talk, users: User[], me: User, onSteps: (steps: Step[], source: 'local' | 'model') => void): Chat {
  const aiEnabled = useAiEnabled('process');
  const [turns, setTurns] = useState<Turn[]>(() => talks.get(process.id) ?? []);
  const [draft, setDraft] = useState<Step[] | null>(null);
  const [stopper, setStopper] = useState<AbortController | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef({ process, onSteps });
  useEffect(() => {
    latest.current = { process, onSteps };
  });
  const running = useRef<AbortController | null>(null);
  useEffect(() => { if (!aiEnabled) running.current?.abort(); return () => running.current?.abort(); }, [aiEnabled]);

  const add = (turn: Turn) => {
    const next = [...(talks.get(process.id) ?? []), turn];
    talks.set(process.id, next);
    setTurns(next);
  };

  const send = async (request: string) => {
    if (!aiEnabled) return;
    const before = process.steps;
    const said = turns;
    const mayAssign = assignable([...said.filter((t) => t.role === 'me').map((t) => t.text), request].join('\n'), me);
    const stop = new AbortController();
    running.current = stop;
    setStopper(stop);
    setError(null);
    add({ role: 'me', text: request, at: new Date().toISOString() });
    try {
      const local = parallelEdit(before, request);
      const ask = async () => {
        if (local) return { steps: local, reply: tr("두 단계가 동시에 시작하도록 조정했습니다."), isBroken: false };
        let text = '';
        await askAi(
          { system: SYSTEM, prompt: toPrompt(process.name, before, users, me, said, request), deep: false, feature: 'process' },
          {
            thought: () => {},
            text: (part) => {
              text += part;
              // A chart that exists already changes in one go, instead of being taken apart and built again.
              if (before.length || !part.includes('\n')) return;
              const { steps } = readAnswer(text.slice(0, text.lastIndexOf('\n')), users, before, mayAssign);
              if (steps.length) setDraft(steps);
            },
            cut: () => {},
          },
          stop.signal,
        );
        const answer = readAnswer(text, users, before, mayAssign);
        // Now and then it stops right after the head of the table, or a few lines into it, and says it has changed
        // something all the same.
        return { ...answer, isBroken: (!answer.steps.length && (!answer.reply || text.includes('|'))) || (answer.steps.length > 0 && isCut(before, answer.steps, request)) };
      };
      let answer = await ask();
      if (answer.isBroken) answer = await ask();
      const { reply, steps, isBroken } = answer;
      if (isBroken) throw new Error(tr("AI가 알아볼 수 없는 답을 썼습니다. 다시 말해 주세요."));
      if (stop.signal.aborted) return;
      if (steps.length) {
        const current = latest.current.process;
        if (current.id !== process.id || JSON.stringify(current.steps) !== JSON.stringify(before)) {
          throw new Error(tr("요청 중에 단계가 변경됐습니다. 다시 요청해 주세요."));
        }
        const changes = before.length && !local && changedFields(before, steps, typeof process.id === 'number');
        if (changes && !window.confirm(tr("기존 단계의 ") + changes + tr("이 변경됩니다. 적용할까요?"))) {
          add({ role: 'ai', text: tr("변경을 취소했습니다."), at: new Date().toISOString() });
          return;
        }
        latest.current.onSteps(steps, local ? 'local' : 'model');
      }
      add({ role: 'ai', text: reply || tr("흐름도를 고쳤습니다."), at: new Date().toISOString() });
    } catch (e) {
      if (!stop.signal.aborted) setError((e as Error).message);
    } finally {
      setDraft(null);
      setStopper(null);
    }
  };

  return { turns, draft, isBusy: !!stopper, error, send: (text) => void send(text), stop: () => stopper?.abort() };
}

export const EXAMPLE_CHANGE = '예: 보안 교육을 계정 발급 뒤로 옮기고 3일로 늘려 줘';

/** `children` stand beside the button that sends. */
export function EnabledTalkForm({ chat, placeholder, children }: { chat: Pick<Chat, 'isBusy' | 'send' | 'stop'> & { isReady?: boolean }; placeholder: string; children?: ReactNode }) {
  const { isBusy } = chat;
  const [text, setText] = useState('');
  const send = () => {
    if (!text.trim() || isBusy || chat.isReady === false) return;
    chat.send(text.trim());
    setText('');
  };
  return (
    <form className="talk-form" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <MessageComposer tools={children} busy={isBusy} disabled={!text.trim() || chat.isReady === false} onStop={chat.stop}>
      <textarea
        rows={2}
        maxLength={4000}
        aria-label={tr("AI에게 할 말")}
        placeholder={placeholder}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (!isEnter(e) || e.shiftKey) return;
          e.preventDefault();
          send();
        }}
      />
      </MessageComposer>
    </form>
  );
}

export function TalkForm(props: Parameters<typeof EnabledTalkForm>[0]) {
  const enabled = useAiEnabled('process');
  return enabled ? <EnabledTalkForm {...props} /> : null;
}
