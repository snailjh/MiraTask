import { MarkdownManager } from '@tiptap/markdown';
import { type RichNode, toRichText } from '../../shared/richText.ts';
import type { LabelColor, Priority } from '../../shared/types.ts';
import { type JiraPerson, type PlannedIssue, type Stage } from './jiraConvert.ts';
import { t as tr } from './i18n.ts';
import { bodyExtensions } from './livenote/extensions.ts';

/**
 * Reads a board exported from Trello (Board menu → Print, export and share → Export as JSON), or rows of a CSV file
 * as Asana, Notion, Excel or Mira Task itself writes them, as cards that the server takes in the way it takes Jira's
 * issues (server/routes/imports.ts). Which column each list or status goes to is the user's to say, by `groups`.
 */

/** A list of Trello, or a status in a column of the CSV, whose cards go to one stage. */
export type Group = { key: string; name: string; count: number; stage: Stage };
export type PlannedCard = Omit<PlannedIssue, 'stage'> & { group: string; labels: { name: string; color: LabelColor }[] };
export type BoardPlan = {
  source: 'trello' | 'csv';
  /** What it is known by, so that taking in the same one again goes on in the same board. */
  project: string;
  name: string;
  groups: Group[];
  cards: PlannedCard[];
  parents: { key: string; parent: string }[];
  people: JiraPerson[];
  /** Cards left out: those archived in Trello, or rows without a title. */
  skipped: number;
};

export class ImportError extends Error {}

type Json = any;
const markdown = new MarkdownManager({ extensions: bodyExtensions });
const cut = (s: string, max: number) => (s.length > max ? s.slice(0, max - 1) + '…' : s);
/** The day of a time, where the person is. */
const dayOf = (s: unknown) => {
  if (typeof s !== 'string' || !s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toLocaleDateString('sv');
};

/** A guess of the stage of a list or status by its name: the first one is to do, unless it says otherwise. */
export function stageByName(name: string, isFirst: boolean): Stage {
  if (/(done|complete|finish|closed|resolved|shipped|완료|끝|종료|해결|마침)/i.test(name)) return 'done';
  if (/(progress|doing|review|testing|진행|작업 ?중|검토|리뷰|테스트)/i.test(name)) return 'doing';
  if (isFirst || /(to ?do|backlog|new|open|todo|idea|할 ?일|백로그|대기|예정|아이디어|시작 전)/i.test(name)) return 'todo';
  return 'doing';
}

/** Who cards were given to, counted. `email` when the export says it. */
function peopleOf(cards: PlannedCard[], names: Map<string, { name: string; email: string | null }>): JiraPerson[] {
  const count = new Map<string, number>();
  for (const c of cards) if (c.person) count.set(c.person, (count.get(c.person) ?? 0) + 1);
  return [...count].map(([id, issues]) => ({ id, issues, name: names.get(id)?.name ?? id, email: names.get(id)?.email ?? null })).sort((a, b) => b.issues - a.issues);
}

// ---- Trello ----

const TRELLO_COLORS: Record<string, LabelColor> = {
  green: 'green', yellow: 'yellow', orange: 'orange', red: 'red', purple: 'purple', blue: 'blue', sky: 'teal', lime: 'green', pink: 'purple', black: 'gray',
};

/** The body of a card of Trello: its description, in Markdown, then its checklists, then links to its attachments. */
function trelloBody(card: Json, checklists: Json[]): RichNode | null {
  let doc: RichNode | null = null;
  const desc = String(card.desc ?? '').trim();
  if (desc) {
    try {
      doc = markdown.parse(desc) as RichNode;
    } catch {
      doc = toRichText(desc, []);
    }
  }
  const content: RichNode[] = [...(doc?.content ?? [])];
  /** Text with marks, which RichNode leaves out. */
  const marked = (text: string, marks: object[]) => ({ type: 'text', text, marks }) as RichNode;
  for (const list of checklists.toSorted((a, b) => a.pos - b.pos)) {
    const items = (list.checkItems ?? []).toSorted((a: Json, b: Json) => a.pos - b.pos);
    if (!items.length) continue;
    content.push({ type: 'paragraph', content: [marked(cut(String(list.name || 'Checklist'), 200), [{ type: 'bold' }])] });
    content.push(toRichText('', items.map((i: Json) => ({ text: cut(String(i.name ?? ''), 1000) || '-', done: i.state === 'complete' })))!.content![0]);
  }
  const links = (card.attachments ?? []).filter((a: Json) => typeof a.url === 'string' && /^https?:/.test(a.url));
  if (links.length) {
    content.push({
      type: 'paragraph',
      content: links.flatMap((a: Json, i: number) => [
        ...(i ? [{ type: 'text', text: ' · ' }] : [{ type: 'text', text: tr("Trello 첨부: ") }]),
        marked(cut(String(a.name || a.url), 200), [{ type: 'link', attrs: { href: a.url } }]),
      ]),
    });
  }
  return content.length ? { type: 'doc', content } : null;
}

/** Reads the JSON that Trello exports of a board. Archived lists and cards are left out. */
export function readTrello(text: string): BoardPlan {
  let board: Json;
  try {
    board = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    throw new ImportError(tr("JSON 파일을 읽지 못했습니다. Trello 보드 메뉴의 인쇄, 내보내기 및 공유 → JSON으로 내보내기로 받은 파일을 골라 주세요."));
  }
  if (!board || !Array.isArray(board.lists) || !Array.isArray(board.cards)) throw new ImportError(tr("Trello 보드를 내보낸 JSON이 아닙니다."));
  const lists = board.lists.filter((l: Json) => !l.closed).toSorted((a: Json, b: Json) => a.pos - b.pos);
  const open = new Set(lists.map((l: Json) => l.id));
  const labels = new Map<string, { name: string; color: LabelColor }>((board.labels ?? []).map((l: Json) => {
    const base = String(l.color ?? '').split('_')[0];
    return [l.id, { name: cut(String(l.name || base || 'label').trim(), 30), color: TRELLO_COLORS[base] ?? 'gray' }];
  }));
  const members = new Map<string, { name: string; email: string | null }>((board.members ?? []).map((m: Json) => [m.id, { name: String(m.fullName || m.username || m.id), email: null }]));
  const checklistsOf = new Map<string, Json[]>();
  for (const c of board.checklists ?? []) checklistsOf.set(c.idCard, [...(checklistsOf.get(c.idCard) ?? []), c]);
  // Newest first in the export; on the card, as they were written.
  const commentsOf = new Map<string, string[]>();
  for (const a of (board.actions ?? []).filter((a: Json) => a.type === 'commentCard' && a.data?.card?.id).toReversed()) {
    const who = a.memberCreator?.fullName ?? members.get(a.idMemberCreator)?.name ?? '';
    const when = typeof a.date === 'string' ? `${dayOf(a.date)} ${new Date(a.date).toTimeString().slice(0, 5)}` : '';
    commentsOf.set(a.data.card.id, [...(commentsOf.get(a.data.card.id) ?? []), cut(`Trello · ${who} · ${when}\n${a.data.text ?? ''}`, 10_000)]);
  }
  const kept = board.cards.filter((c: Json) => !c.closed && open.has(c.idList)).toSorted((a: Json, b: Json) => a.pos - b.pos);
  const cards: PlannedCard[] = kept.map((c: Json): PlannedCard => ({
    key: String(c.id),
    title: cut(String(c.name ?? '').trim(), 300) || tr("(제목 없음)"),
    description: trelloBody(c, checklistsOf.get(c.id) ?? []),
    group: String(c.idList),
    priority: 'medium',
    startDate: dayOf(c.start),
    dueDate: dayOf(c.due),
    doneDate: dayOf(c.dateLastActivity),
    person: (c.idMembers ?? []).find((id: string) => members.has(id)) ?? null,
    labels: (c.idLabels ?? []).flatMap((id: string) => labels.get(id) ?? []).slice(0, 20),
    comments: (commentsOf.get(c.id) ?? []).slice(0, 4_999),
  }));
  const groups = lists.map((l: Json, i: number): Group => ({
    key: String(l.id), name: String(l.name ?? ''), count: cards.filter((c) => c.group === l.id).length, stage: stageByName(String(l.name ?? ''), i === 0),
  }));
  return {
    source: 'trello',
    project: String(board.id ?? '').replace(/[^\w.:-]/g, '').slice(0, 100) || 'board',
    name: cut(String(board.name ?? 'Trello').trim(), 60),
    groups,
    cards,
    parents: [],
    people: peopleOf(cards, members),
    skipped: board.cards.length - kept.length,
  };
}

// ---- CSV ----

/** The text of a file, in UTF-8, or else in the Korean encoding that Excel saves CSV in. */
export function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('euc-kr').decode(bytes);
  }
}

/** The rows of CSV, as RFC 4180 writes it, with commas, semicolons or tabs between the fields. */
export function parseCsv(text: string): string[][] {
  const first = text.slice(0, text.search(/\r?\n|$/));
  const delimiter = [',', ';', '\t'].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === delimiter) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field || row.length) rows.push([...row, field]);
  return rows.filter((r) => r.some((f) => f.trim()));
}

/** The names a column goes by, in what writes CSV and in Mira Task's own export, lowercased and without spaces. */
const COLUMNS = {
  title: ['title', 'name', 'summary', 'task', 'taskname', 'cardname', '제목', '이름', '작업', '업무', '요약', '카드'],
  description: ['description', 'desc', 'notes', 'body', 'details', '설명', '내용', '본문', '메모'],
  status: ['status', 'state', 'column', 'list', 'listname', 'stage', 'section', 'section/column', '상태', '컬럼', '단계', '목록'],
  priority: ['priority', '우선순위', '중요도'],
  start: ['start', 'startdate', 'startdateandtime', 'startedat', '시작', '시작일'],
  due: ['due', 'duedate', 'deadline', 'enddate', '마감', '마감일', '기한', '종료일'],
  done: ['completed', 'completedat', 'donedate', 'resolved', 'resolveddate', '완료일'],
  assignee: ['assignee', 'owner', 'assignedto', '담당', '담당자'],
  assigneeEmail: ['assigneeemail', 'owneremail', '담당자이메일'],
  labels: ['labels', 'label', 'tags', 'tag', '라벨', '태그'],
  key: ['number', 'no', 'no.', 'id', 'key', 'issuekey', 'taskid', '번호', '키'],
  parent: ['parent', 'parentid', 'parentkey', 'parenttask', 'parentnumber', '상위', '상위카드', '상위번호'],
} as const;
type Field = keyof typeof COLUMNS;

const PRIORITY_WORDS: [Priority, RegExp][] = [
  ['urgent', /^(urgent|critical|highest|blocker|긴급|최고|매우 ?높음)$/i],
  ['high', /^(high|major|높음|상)$/i],
  ['low', /^(low|lowest|minor|trivial|낮음|하)$/i],
];
const priorityOf = (s: string): Priority => PRIORITY_WORDS.find(([, re]) => re.test(s.trim()))?.[0] ?? 'medium';

/** A day as it is written in a cell: 2026-12-20, 2026/12/20, 2026.12.20, 12/20/2026, or a whole time. */
export function cellDay(s: string): string | null {
  const t = s.trim();
  let m = /^(\d{4})[-/.]\s?(\d{1,2})[-/.]\s?(\d{1,2})\.?(?:$|[ T])/.exec(t);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  if (m) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return t ? dayOf(t) : null;
}

/** Reads rows of CSV. `project`: what the file is known by, as its hash. The first row names the columns. */
export function readCsv(rows: string[][], project: string, fileName: string): BoardPlan {
  const [head, ...body] = rows;
  if (!head || !body.length) throw new ImportError(tr("CSV 파일에 줄이 없습니다. 첫 줄에 칸 이름, 그 아래에 카드가 한 줄씩 있어야 합니다."));
  const names = head.map((h) => h.trim().toLowerCase().replace(/\s+/g, ''));
  const at = (field: Field) => names.findIndex((n) => (COLUMNS[field] as readonly string[]).includes(n));
  const col = Object.fromEntries((Object.keys(COLUMNS) as Field[]).map((f) => [f, at(f)])) as Record<Field, number>;
  if (col.title < 0) throw new ImportError(tr("제목 칸을 찾지 못했습니다. 첫 줄에 제목이나 title 칸이 있어야 합니다. 있는 칸: {0}", { 0: head.slice(0, 8).join(', ') }));
  const cell = (r: string[], f: Field) => (col[f] < 0 ? '' : (r[col[f]] ?? '').trim());
  const rowsWithTitle = body.filter((r) => cell(r, 'title'));
  // Its own numbers, when every row has one, keep the subtasks with their cards.
  const ownKeys = col.key >= 0 && new Set(rowsWithTitle.map((r) => cell(r, 'key'))).size === rowsWithTitle.length
    && rowsWithTitle.every((r) => /^[\w.:-]{1,100}$/.test(cell(r, 'key')));
  const people = new Map<string, { name: string; email: string | null }>();
  const cards = rowsWithTitle.map((r, i): PlannedCard => {
    const email = [cell(r, 'assigneeEmail'), cell(r, 'assignee')].find((s) => /^[^\s@]+@[^\s@]+$/.test(s))?.toLowerCase() ?? null;
    const name = cell(r, 'assignee') && !/@/.test(cell(r, 'assignee')) ? cell(r, 'assignee') : (email ?? '');
    const person = email ?? (name || null);
    if (person) people.set(person, { name: name || person, email });
    return {
      key: ownKeys ? cell(r, 'key') : `row-${i + 2}`,
      title: cut(cell(r, 'title'), 300),
      description: toRichText(cut(cell(r, 'description').replace(/\r\n?/g, '\n'), 100_000), []),
      group: cell(r, 'status'),
      priority: priorityOf(cell(r, 'priority')),
      startDate: cellDay(cell(r, 'start')),
      dueDate: cellDay(cell(r, 'due')),
      doneDate: cellDay(cell(r, 'done')),
      person,
      labels: [...new Set(cell(r, 'labels').split(/[,;|]/).map((l) => cut(l.trim(), 30)).filter(Boolean))].slice(0, 20).map((name) => ({ name, color: 'gray' as const })),
      comments: [],
    };
  });
  const byKey = new Set(cards.map((c) => c.key));
  const parents = ownKeys && col.parent >= 0
    ? rowsWithTitle.flatMap((r) => (cell(r, 'parent') && byKey.has(cell(r, 'parent')) && cell(r, 'parent') !== cell(r, 'key') ? [{ key: cell(r, 'key'), parent: cell(r, 'parent') }] : []))
    : [];
  const seen = [...new Set(cards.map((c) => c.group))];
  const groups = seen.map((key, i): Group => ({ key, name: key, count: cards.filter((c) => c.group === key).length, stage: key ? stageByName(key, i === 0) : 'todo' }));
  return {
    source: 'csv',
    project,
    name: cut(fileName.replace(/\.(csv|tsv|txt)$/i, '').trim() || 'CSV', 60),
    groups,
    cards,
    parents,
    people: peopleOf(cards, people),
    skipped: body.length - rowsWithTitle.length,
  };
}

/** What a file is known by: the first half of its SHA-256. */
export async function hashOf(bytes: Uint8Array): Promise<string> {
  if (crypto.subtle) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
    return [...digest.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Where the page is not https there is no crypto.subtle: four FNV-1a hashes of 32 bits, which tell files apart as well.
  return [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b].map((seed) => {
    let h = seed >>> 0;
    for (const b of bytes) h = Math.imul(h ^ b, 0x01000193) >>> 0;
    return h.toString(16).padStart(8, '0');
  }).join('');
}
