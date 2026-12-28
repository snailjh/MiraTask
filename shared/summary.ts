import { linesThatFit, opening, roomAfter, SELF_RULE } from './aiText.ts';
import { check, clean, shownOf } from './summaryText.ts';

/** What is asked for, and the form it has to have: an opening line, and then one for each card. */
export interface Task {
  system: string;
  /** Said last, as a small model keeps best to what it read last. */
  reminder: string;
  filter?: (text: string, facts: string) => string;
}

/**
 * What the AI writes of a board: 'board' sums it up for the reader, 'delays' tells why a process is late, and
 * 'weekly' puts the weekly report of the board in two lines, 'weekly-mine' that of the reader's own work on it.
 */
export type SummaryKind = 'board' | 'delays' | 'weekly' | 'weekly-mine' | 'calendar' | 'personal';
export const SUMMARY_KINDS: readonly SummaryKind[] = ['board', 'delays', 'weekly', 'weekly-mine', 'calendar', 'personal'];

const SYSTEM = `당신은 팀의 칸반 보드를 보고 지금 무엇부터 해야 하는지 짚어 주는 도우미입니다.
읽는 사람이 카드를 열지 않고도 내용을 알 수 있어야 합니다. 한국어 존댓말로 아래 형식에 맞춰 쓰세요.

첫 줄: 전체 상황을 한 문장으로. '커뮤니케이션'이 있으면 누가 무엇을 요청하거나 답했는지, '담당자 미지정' 묶음이 있으면 담당자가 없는 카드가 몇 개인지 쓰세요.
다음 줄부터: 카드를 한 줄에 하나씩, 모두 합쳐 최대 12개. 카드는 【 】로 적힌 제목 아래 묶여 있습니다. 주어진 묶음의 순서대로, 묶음 안에서는 급한 것부터 쓰세요. 묶음의 제목은 쓰지 마세요.
- #번호 제목: 무엇을 하는 일인지, 본문과 댓글에 나온 지금 상황과 다음에 할 일을 1~2문장으로.

- '몇 단계 중 몇 단계'라고 적힌 카드는 순서가 있는 프로세스의 한 단계입니다. 몇 단계인지 쓰고, 지금 시작할 수 있는지, 아니면 어떤 앞 단계가 먼저 끝나야 하는지 쓰세요. 지금 시작할 수 있는 단계를 먼저 쓰세요.
- '시작할 차례인데 아직 시작 안 함'이라고 적힌 단계는 누가 시작해야 하는지, 예정일이 지났으면 며칠 지났는지 꼭 쓰세요.
- '내가 맡긴 일'은 읽는 사람이 만들어 다른 사람에게 맡긴 카드입니다. 담당자 이름과 어디까지 했는지를 쓰고, 담당자의 댓글이 있으면 그 요점을 꼭 쓰세요. 완료된 것은 완료했다고 쓰세요.
- '담당자 미지정'이라고 적힌 카드는 맡은 사람이 없는 일입니다. 담당자를 정해야 한다고 꼭 쓰세요. 다른 카드에는 이 말을 쓰지 마세요.
- 단계가 적혀 있지 않은 카드는 앞 단계나 프로세스를 말하지 마세요.
${SELF_RULE}
- 본문과 댓글을 그대로 옮기지 말고 요점만 간추리세요.
- 본문이나 댓글이 없는 카드는 상태, 마감, 담당만 짧게 쓰세요. 내용을 짐작해서 채우지 마세요.
- 마감이 적혀 있지 않은 카드는 마감을 말하지 마세요.
- 마감이 지난 일은 '임박'이 아니라 며칠 지났다고 쓰세요. 담당이 읽는 사람이 아니면 담당자 이름을 밝히세요.
- 주어진 사실만 쓰세요. 이름, 날짜, 진행 상황, 원인을 지어내지 마세요.
- 읽는 사람에게 직접 말하듯 쓰세요. 읽는 사람의 이름은 쓰지 말고, 그 사람이 할 일은 '~하셔야 합니다'처럼 쓰세요. 다른 사람은 '박준호님'처럼 이름에 '님'을 붙이세요.
- 다른 사람이 읽는 사람에게 부탁했으면 '박준호님이 ~를 부탁했습니다'라고 쓰세요. '부탁드렸습니다'는 쓰지 마세요.
- '상태', '할 일 상태', '건', '미지정된' 같은 딱딱한 말 대신 '아직 시작 전입니다', '담당자가 없습니다'처럼 쉬운 말로 쓰세요.
- 더 할 말이 없으면 거기서 끝내세요. '진행이 필요합니다', '확인 부탁드립니다' 같은 빈말을 붙이지 마세요.
- 인사말, 제목, 굵은 글씨는 쓰지 마세요.`;

const REMINDER = `이제 요약을 쓰세요. 첫 줄은 전체 상황 한 문장, 그다음 줄부터는 모두 아래 형식입니다. 줄마다 '- #번호 제목:'으로 시작하고, 번호와 제목은 위에 적힌 그대로 옮기세요. 제목 자리에 보드 이름이나 다른 내용을 넣지 마세요. 같은 카드는 한 번만 쓰고, 묶음 제목은 쓰지 마세요.
- #번호 제목: 설명 1~2문장`;
export const SUMMARY: Task = { system: SYSTEM, reminder: REMINDER };

const TRIES = 3;

/** Asks the AI, and hands on the text of the answer piece by piece. */
export type Stream = (request: { system: string; prompt: string }, text: (part: string) => void, signal: AbortSignal) => Promise<void>;

/** Tells facts that are the same apart. Not for secrets: the same on the server and in the browser, and quick. */
export function hashOf(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (b >>> 0).toString(36) + (a >>> 0).toString(36);
}

/** What the AI is asked, for someone named `name`. The facts are few enough to fit; what would not is left out, last first. */
export function summaryRequest({ system, reminder }: Task, facts: string, name: string) {
  const fitted = linesThatFit(facts.split('\n'), roomAfter(system, opening(name), reminder), () => '(그 밖의 내용은 길어서 뺐습니다)');
  return { system, prompt: `${opening(name)}\n\n${fitted.join('\n')}\n\n${reminder}` };
}

/** The whole answer. `show` gets what can be read of it so far, and an empty text when it starts over. */
export async function writeSummary(task: Task, facts: string, name: string, stream: Stream, show: (text: string) => void, signal: AbortSignal): Promise<string> {
  for (let left = TRIES; left; left--) {
    let text = '';
    const wrong = new AbortController();
    show('');
    await stream(
      summaryRequest(task, facts, name),
      (part) => {
        text += part;
        const { isWrong, hasCard } = check(text.slice(0, text.lastIndexOf('\n') + 1));
        if (isWrong) wrong.abort();
        else if (!task.filter) show(shownOf(text, hasCard));
      },
      AbortSignal.any([signal, wrong.signal]),
    ).catch((e) => {
      if (!wrong.signal.aborted || signal.aborted) throw e;
    });
    if (wrong.signal.aborted || check(text).isWrong) continue;
    if (!clean(text)) throw new Error('답이 비어 있습니다.');
    if (!task.filter) return clean(text);
    const filtered = task.filter(clean(text), facts);
    if (!filtered) continue;
    show(filtered);
    return filtered;
  }
  throw new Error('AI가 형식에 맞지 않는 답을 썼습니다.');
}
