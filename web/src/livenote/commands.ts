import { getLanguage } from '../i18n.ts';
// The @@ command language, ported from LiveNote (md-utils.js, command-options.js, command-menu.js).
//   @@요청            write below          @@.차트.막대 요청        a chart or diagram of a given type
//   @@.바꾸기.글 요청   replace the selection   @@.깊게.글 요청         think first

export type Kind = 'text' | 'check' | 'diagram' | 'chart';
export type Action = 'append' | 'replace';

interface Named {
  desc: string;
  /** Every accepted spelling. The first one is what the menu writes. */
  words: string[];
}
interface Subtype extends Named {
  type: string;
  label: string;
}

export const KINDS: Record<Kind | 'deep', Named> = {
  text: { desc: '글을 써요', words: ['글', 'text', 'write'] },
  check: { desc: '할 일을 체크리스트로 나눠요', words: ['체크리스트', '할일', 'checklist', 'todo'] },
  diagram: { desc: '흐름과 구조를 그려요', words: ['다이어그램', '도식', 'diagram', 'mermaid'] },
  chart: { desc: '숫자를 차트로 만들어요', words: ['차트', '그래프', 'chart', 'graph'] },
  deep: { desc: '충분히 생각하고 써요. 오래 걸려요', words: ['깊게', '꼼꼼히', 'think'] },
};

export const ACTIONS: Record<Action, Named> = {
  append: { desc: '선택한 곳 아래에 써요', words: ['추가', 'add'] },
  replace: { desc: '선택한 내용을 결과로 바꿔요', words: ['바꾸기', 'replace'] },
};

export const SUBTYPES: Record<'chart' | 'diagram', Subtype[]> = {
  chart: [
    { type: 'bar', label: '막대그래프', desc: '항목별 크기를 비교해요', words: ['막대그래프', '막대', 'bar'] },
    { type: 'line', label: '꺾은선그래프', desc: '시간에 따른 변화를 봐요', words: ['꺾은선그래프', '꺾은선', '선그래프', 'line'] },
    { type: 'pie', label: '원형 차트', desc: '전체에서 차지하는 비율을 봐요', words: ['원형차트', '원형', 'pie'] },
  ],
  diagram: [
    { type: 'flowchart', label: '순서도', desc: '절차와 조건에 따른 흐름을 그려요', words: ['순서도', '흐름도', 'flowchart'] },
    { type: 'sequenceDiagram', label: '시퀀스', desc: '사람과 시스템이 주고받는 과정을 그려요', words: ['시퀀스', 'sequence', 'sequenceDiagram'] },
    { type: 'mindmap', label: '마인드맵', desc: '주제에서 가지를 뻗어 생각을 정리해요', words: ['마인드맵', 'mindmap', 'mind'] },
    { type: 'stateDiagram-v2', label: '상태도', desc: '상태와 상태가 바뀌는 조건을 그려요', words: ['상태도', '상태', 'state'] },
    { type: 'timeline', label: '타임라인', desc: '사건을 시간 순서대로 정리해요', words: ['타임라인', '연표', 'timeline'] },
    { type: 'erDiagram', label: 'ER 다이어그램', desc: '데이터 항목과 관계를 그려요', words: ['ER', 'erDiagram', '데이터', '관계'] },
    { type: 'classDiagram', label: '클래스 다이어그램', desc: '클래스의 구조와 상속 관계를 그려요', words: ['클래스', 'class', 'classDiagram'] },
    { type: 'gantt', label: '간트 차트', desc: '작업별 일정과 기간을 그려요', words: ['간트', 'gantt', '일정'] },
    { type: 'pie', label: '원형 다이어그램', desc: '항목이 전체에서 차지하는 비율을 그려요', words: ['원형', '파이', 'pie'] },
    { type: 'quadrantChart', label: '사분면', desc: '두 가지 기준으로 항목을 배치해요', words: ['사분면', 'quadrant', 'quadrantChart'] },
  ],
};

const matches = (item: Named, word: string) => item.words.some((w) => w.toLowerCase() === word.toLowerCase());
const find = <K extends string>(items: Record<K, Named>, word = ''): K | null =>
  (Object.keys(items) as K[]).find((key) => matches(items[key], word)) ?? null;
const subtypesOf = (kind: string | null) => (kind === 'chart' || kind === 'diagram' ? SUBTYPES[kind] : null);

export interface Directive {
  /** False while a command is still being typed, or misspelled. */
  valid: boolean;
  kind: Kind;
  subtype: string | null;
  action: Action;
  deep: boolean;
  request: string;
}

/** Where a command starts in a line, or -1. `isCode` says which positions are inline code. */
export function directiveIndex(line: string, isCode: (index: number) => boolean = () => false): number {
  if (/^\s*@@ -\d/.test(line)) return -1; // "@@ -1,3 +1,4 @@" from a pasted patch
  for (let i = line.indexOf('@@'); i !== -1; i = line.indexOf('@@', i + 2)) {
    if (!isCode(i)) return i;
  }
  return -1;
}

/** A request in words for a checklist, which is then made as one: a small model writes it as a plain list otherwise. */
const ASKS_CHECKLIST = /체크\s?리스트|checklist|to-?do\s?list|할\s?일\s?목록/i;

/** Reads what follows @@. The dotted path ends at the first space; the rest is the request. */
export function parseDirective(rest: string): Directive {
  const raw = rest.trim();
  const plain: Directive = { valid: true, kind: ASKS_CHECKLIST.test(raw) ? 'check' : 'text', subtype: null, action: 'append', deep: false, request: raw };
  if (!raw.startsWith('.')) return plain;

  const [, path, request = ''] = /^(\S+)(?:\s+([\s\S]*))?$/.exec(raw)!;
  const parts = path.slice(1).split('.');
  const action = find(ACTIONS, parts[0]);
  if (action) parts.shift();
  const deep = find(KINDS, parts[0]) === 'deep';
  if (deep) parts.shift();
  const word = parts.shift();
  // "@@.깊게 요청" and "@@.바꾸기 요청" write text.
  const kind = word === undefined && (deep || action) ? (ASKS_CHECKLIST.test(request) ? 'check' : 'text') : find(KINDS, word);
  const subtypes = subtypesOf(kind);
  const wanted = subtypes ? parts.shift() : undefined;
  const subtype = wanted ? subtypes!.find((s) => matches(s, wanted)) : undefined;
  return {
    ...plain,
    valid: !!kind && kind !== 'deep' && parts.length === 0 && (!wanted || !!subtype),
    kind: kind && kind !== 'deep' ? kind : 'text',
    subtype: subtype?.type ?? null,
    action: action ?? 'append',
    deep,
    request,
  };
}

// ---- Completion menu ----

export interface MenuItem {
  /** Also names the icon. */
  key: string;
  name: string;
  desc: string;
  /** Replaces the text after @@ from `from` to `to`. */
  insert: string;
}
export interface CommandMenu {
  mode: 'action' | 'kind' | 'chart' | 'diagram';
  from: number;
  to: number;
  items: MenuItem[];
}

const INITIALS = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const isInitial = (c: string) => c >= 'ㄱ' && c <= 'ㅎ';
const initialOf = (c: string) => {
  const code = c.charCodeAt(0) - 0xac00;
  return code >= 0 && code < 11172 ? INITIALS[Math.floor(code / 588)] : c;
};

/** Finds words by their first consonants: ㄷㅇ → 다이어그램, 차ㅌ → 차트. */
export function initialsMatch(word: string, query: string): boolean {
  return (
    [...query].some(isInitial) &&
    query.length <= word.length &&
    [...query].every((c, i) => (isInitial(c) ? initialOf(word[i]) === c : word[i] === c))
  );
}

const found = (item: Named, query: string) =>
  !query || item.words.some((w) => w.toLowerCase().startsWith(query.toLowerCase())) || initialsMatch(item.words[0], query);

/** What to offer for the text typed after @@, or null when there is nothing left to choose. */
export function commandMenu(rest: string, hasSelection: boolean): CommandMenu | null {
  if (rest && !rest.startsWith('.')) return null; // a plain request
  if (/\s/.test(rest)) return null; // the request has begun

  const typed = rest.slice(1).split('.');
  const query = typed.pop()!;
  const done = [...typed];
  // Everything up to the part being typed stays as it is.
  const menu = (mode: CommandMenu['mode'], items: (Named & { key: string; name?: string; ends: string })[]): CommandMenu | null => {
    const shown = items.filter((i) => found(i, query));
    if (!shown.length) return null;
    return {
      mode,
      from: rest.length - query.length,
      to: rest.length,
      items: shown.map((i) => ({
        key: i.key,
        name: i.name ?? i.words[0],
        desc: i.desc,
        insert: `${rest ? '' : '.'}${i.key === 'append' ? '' : (getLanguage() === 'ko' ? i.words[0] : i.words.find(w => /^[a-z]/i.test(w)) ?? i.words[0]) + i.ends}`,
      })),
    };
  };

  if (hasSelection && !done.length && (!rest || !find(KINDS, query))) {
    const actions = menu('action', (['replace', 'append'] as const).map((key) => ({ ...ACTIONS[key], key, ends: '.' })));
    if (actions) return actions;
  }
  if (find(ACTIONS, done[0])) done.shift();
  const deep = find(KINDS, done[0]) === 'deep';
  if (deep) done.shift();

  const [first, ...more] = done;
  const kind = first === undefined ? null : find(KINDS, first);
  const subtypes = subtypesOf(kind);
  if (subtypes && !more.length) {
    return menu(kind as 'chart' | 'diagram', subtypes.map((s) => ({ ...s, key: `${kind}-${s.type}`, name: s.label, ends: ' ' })));
  }
  if (first !== undefined) return null;
  const kinds = (Object.keys(KINDS) as (Kind | 'deep')[]).filter((key) => !(deep && key === 'deep'));
  return menu('kind', kinds.map((key) => ({ ...KINDS[key], key, ends: key === 'deep' || subtypesOf(key) ? '.' : ' ' })));
}
