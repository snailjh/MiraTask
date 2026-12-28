import { cut, flat, todayLine } from './aiText.ts';
import { plainText, type RichNode } from './richText.ts';
import { dateAtEnd, REPORT_HEADING, type ReportItem, slashed } from './workReport.ts';

/**
 * The AI writes the list under 보고 in a card's body in the words of the 주간업무 form, from what the card says. The
 * table then reads the body as it always does; the AI only offers the list, which someone looks at before it goes in.
 */

export const REPORT_SYSTEM = `당신은 기관의 주간업무 보고서를 쓰는 도우미입니다. 업무 카드 하나를 읽고, 그 카드의 보고 목록만 씁니다.
형식을 꼭 지키세요.
- 한 줄에 한 항목씩, 마크다운 목록으로만 씁니다.
- 본문과 댓글에 나오는 일을 하나도 빠뜨리지 말고 씁니다. 이미 끝낸 일(오늘이나 그 전에 한 일, '완료', '받음', '마침' 등)은 '- [x] '로, 앞으로 할 일과 하고 있는 일은 '- [ ] '로 시작합니다. 끝낸 일을 먼저 씁니다.
- 날짜는 따로 줄을 만들지 말고, 그 일의 줄 끝에 (12/23)처럼 월/일로 붙입니다. 끝낸 일은 끝낸 날, 할 일은 할 날이나 마감일입니다. 주어진 내용에 없으면 날짜를 쓰지 않습니다.
- 그 일의 세부 사항(일시 및 장소, 안건, 대상, 수량 등)은 바로 밑에 두 칸 들여서 '  - '로 씁니다. 세부가 없으면 쓰지 않습니다.
- 각 줄은 짧은 명사형으로 끝냅니다. 예: '자료 작성', '회의 개최', '시스템 반영'. '~했습니다', '~함', '~완료', '~할 예정'은 쓰지 않습니다.
- '지금의 보고 목록'은 전에 쓴 것입니다. 그 뒤에 본문이나 댓글에서 끝났다고 한 일은 '- [x] '로 바꾸고, 새로 나온 일은 더하세요.
- 카드 제목은 표에 따로 들어가므로 그대로 다시 쓰지 마세요. '하위 작업'으로 주어진 일도 표에 따로 들어가므로 쓰지 마세요.
- 주어진 내용에 없는 일, 날짜, 장소, 사람을 지어내지 마세요. 예시의 내용도 옮겨 쓰지 마세요.
- 목록 말고 다른 말(인사, 설명, 제목, 코드 블록)은 쓰지 마세요.`;

/** How it looks, from made-up work: the model learns the form from it, not the words. */
const EXAMPLE = `예시 카드: 연구윤리 교육 운영
내용: 대상자 명단은 12/9에 확정했고 외부 강사도 섭외를 마쳤다. 교육은 12/18 목요일 오후 2시 대회의실에서 하고, 끝나면 결과 보고서를 쓴다.
예시 답:
- [x] 교육 대상자 명단 확정 (12/9)
- [x] 외부 강사 섭외
- [ ] 연구윤리 교육 실시 (12/18)
  - 일시 및 장소: 12.18.(목) 14:00~, 대회의실
- [ ] 교육 결과 보고서 작성`;

const BODY = 6000; // characters of a body that the model reads
const COMMENT = 400;
const COMMENTS = 15;

export interface ReportCard {
  title: string;
  status: string;
  assignee: string | null;
  startDate: string | null;
  dueDate: string | null;
  doneDate: string | null;
  /** The body as Markdown, without the list under 보고. */
  body: string;
  /** What it says now, which the model may keep and put better. */
  report: string;
  comments: { who: string; at: string; text: string }[];
  subtasks: { title: string; status: string; dueDate: string | null; doneDate: string | null }[];
}

/** What the AI is asked, for a card and the two periods of the report. */
export function reportRequest(card: ReportCard, periods: { done: string; planned: string }) {
  const when = (c: { startDate?: string | null; dueDate: string | null; doneDate: string | null }) =>
    [c.startDate && `시작 ${slashed(c.startDate)}`, c.dueDate && `종료일 ${slashed(c.dueDate)}`, c.doneDate && `완료 ${slashed(c.doneDate)}`].filter(Boolean).join(', ');
  const lines = [
    `${todayLine()} 실적 기간은 ${periods.done}, 계획 기간은 ${periods.planned}입니다.`,
    '',
    EXAMPLE,
    '',
    `## 카드: ${card.title}`,
    `- 상태: ${card.status}${card.assignee ? ` | 담당 ${card.assignee}` : ''}${when(card) ? ` | ${when(card)}` : ''}`,
    card.subtasks.length > 0 && `- 하위 작업(표에 따로 들어감): ${card.subtasks.map((s) => `${s.title}(${s.status}${when(s) ? `, ${when(s)}` : ''})`).join('; ')}`,
    '',
    '## 본문',
    card.body.trim() ? cut(card.body.trim(), BODY) : '(비어 있음)',
    card.report.trim() && `\n## 지금의 보고 목록\n${card.report.trim()}`,
    card.comments.length > 0 && `\n## 댓글 (오래된 것부터)\n${card.comments.slice(-COMMENTS).map((m) => `- [${m.at}] ${m.who}: ${cut(flat(m.text), COMMENT)}`).join('\n')}`,
    '',
    '이제 이 카드의 보고 목록만 쓰세요.',
  ];
  return { system: REPORT_SYSTEM, prompt: lines.filter((l) => l !== false && l !== null && l !== undefined).join('\n') };
}

/** The list in an answer, finished or not, without what a model writes around it. */
export function reportAnswer(text: string): ReportItem[] {
  const items: ReportItem[] = [];
  let parentDone: boolean | null = null;
  for (const raw of text.replace(/^\s*<think>[\s\S]*?(?:<\/think>|$)/, '').split('\n')) {
    const line = /^(\s*)(?:[-*+•]|\d+[.)])\s+(?:\[([ xX])\]\s*)?(.*)$/.exec(raw.replace(/\t/g, '  '));
    if (!line) continue;
    const words = line[3].replace(/\*\*/g, '').trim();
    const { text: itemText, date } = dateAtEnd(words);
    if (!itemText) continue;
    const depth = line[1].length >= 2 ? 1 : 0;
    const box = line[2] === undefined ? null : line[2] !== ' ';
    // What is under an item goes with it, to 실적 or to 계획.
    const done = depth === 0 ? box : (box ?? parentDone);
    if (depth === 0) parentDone = box;
    items.push({ text: itemText, depth, done, date });
  }
  return items;
}

/** Blocks of a body as the model reads them: headings, lists with their ticks and depth, and the words of the rest. */
export function bodyText(blocks: RichNode[]): string {
  const words = (n: RichNode) => plainText({ type: 'doc', content: [n] }).replace(/\s+/g, ' ').trim();
  const out: string[] = [];
  const list = (node: RichNode, depth: number) => {
    (node.content ?? []).forEach((item, i) => {
      const mark = node.type === 'orderedList' ? `${i + 1}.` : item.type === 'taskItem' ? `- [${item.attrs?.checked === true ? 'x' : ' '}]` : '-';
      const children = item.content ?? [];
      const own = children.filter((c) => !/List$/.test(c.type)).map(words).filter(Boolean).join(' ');
      out.push(`${'  '.repeat(depth)}${mark} ${own}`);
      children.filter((c) => /List$/.test(c.type)).forEach((c) => list(c, depth + 1));
    });
  };
  for (const b of blocks) {
    if (/List$/.test(b.type)) list(b, 0);
    else if (b.type === 'heading') out.push(`${'#'.repeat(Number(b.attrs?.level ?? 2))} ${words(b)}`);
    else if (b.type === 'table') for (const row of b.content ?? []) out.push(`| ${(row.content ?? []).map(words).join(' | ')} |`);
    else {
      const w = plainText({ type: 'doc', content: [b] }).trim();
      if (w) out.push(w);
    }
  }
  return out.join('\n');
}

const paragraph = (text: string): RichNode => ({ type: 'paragraph', content: [{ type: 'text', text }] });

/** The list as a body has it: checklist items for what is done or to do, their details in a list under each. */
export function reportList(items: ReportItem[]): RichNode[] {
  const blocks: RichNode[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.depth === 1 && blocks.length) continue; // taken with the item above
    const under: RichNode[] = [];
    for (let j = i + 1; j < items.length && items[j].depth === 1; j++) under.push({ type: 'listItem', content: [paragraph(said(items[j]))] });
    const content = [paragraph(said(it)), ...(under.length ? [{ type: 'bulletList', content: under }] : [])];
    const isCheck = it.done !== null;
    const node: RichNode = isCheck ? { type: 'taskItem', attrs: { checked: it.done }, content } : { type: 'listItem', content };
    const kind = isCheck ? 'taskList' : 'bulletList';
    const last = blocks.at(-1);
    if (last?.type === kind) last.content!.push(node);
    else blocks.push({ type: kind, content: [node] });
  }
  return blocks;
}
const said = (it: ReportItem) => (it.date ? `${it.text} (${it.date})` : it.text);

const isReportHeading = (b: RichNode) => b.type === 'heading' && plainText(b).trim() === REPORT_HEADING;

/** Where the list under 보고 is in a body: the heading and what belongs under it. */
function sectionOf(blocks: RichNode[]): { at: number; end: number } | null {
  const at = blocks.findIndex(isReportHeading);
  if (at < 0) return null;
  const level = Number(blocks[at].attrs?.level ?? 1);
  let end = at + 1;
  while (end < blocks.length && !(blocks[end].type === 'heading' && Number(blocks[end].attrs?.level ?? 1) <= level)) end++;
  return { at, end };
}

/** A body without its 보고 part, and that part apart, both as blocks. */
export function splitReport(doc: RichNode | null): { rest: RichNode[]; report: RichNode[] } {
  const blocks = doc?.content ?? [];
  const s = sectionOf(blocks);
  return s ? { rest: [...blocks.slice(0, s.at), ...blocks.slice(s.end)], report: blocks.slice(s.at + 1, s.end) } : { rest: blocks, report: [] };
}

/** The body with the list under 보고 put in place of what was there, or at its end under a new heading. */
export function withReport(doc: RichNode | null, items: ReportItem[]): RichNode {
  const blocks = doc?.content ?? [];
  const section = [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: REPORT_HEADING }] }, ...reportList(items)];
  const s = sectionOf(blocks);
  // Text after the list that is not a list, like a note, stays under the heading.
  const kept = s ? blocks.slice(s.at + 1, s.end).filter((b) => !['bulletList', 'orderedList', 'taskList'].includes(b.type)) : [];
  const content = s ? [...blocks.slice(0, s.at), ...section, ...kept, ...blocks.slice(s.end)] : [...blocks.filter((b, i) => !(i === blocks.length - 1 && b.type === 'paragraph' && !b.content?.length)), ...section];
  return { type: 'doc', ...doc?.attrs && { attrs: doc.attrs }, content };
}
