// The manual of Mira Task, which comes with the code: the pages of docs/manual/<lang>/, written as Markdown with
// pictures of the screens beside them (scripts/manual.mjs takes those), go to a board of documents of their own, which
// the server writes again whenever they change, as after an update. Everyone on the team reads it, and nobody changes
// it (access.ts); 도움말 answers from it.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { plainText, type RichNode } from '../shared/richText.ts';
import type { Ctx } from './ctx.ts';
import { tx } from './db.ts';

/** Where the manuals are, one folder for each language. */
export const MANUAL_DIR = fileURLToPath(new URL('../docs/manual/', import.meta.url));
/** The name of the board, in the language of the manual. */
export const MANUAL_BOARD: Record<string, string> = { ko: 'Mira Task 사용법' };
/** Where the board was taken in before as a board file (관리 → 가져오기), before the manual came with the code. */
const MOVED_ONCE = (lang: string) => `mira-task-manual-${lang}`;

export interface ManualPage {
  /** Its name in links, `page:<slug>`: the file or folder name without its number and `.md`. */
  slug: string;
  title: string;
  /** Its text, without the title. */
  body: string;
  /** The slug of the chapter it is in; null for a chapter, whose page is its index.md. */
  chapter: string | null;
  /** Where it is in docs/manual, to say where a mistake is. */
  where: string;
}

export interface Manual {
  pages: ManualPage[];
  /** The pictures, by their names in `shot:<name>`: where each lies. */
  shots: Map<string, string>;
  /** Of all of it: a manual that changed is written again. */
  hash: string;
}

const slugOf = (name: string) => name.replace(/\.md$/, '').replace(/^\d+-/, '');
/** How the manual is written to its board: a change here writes every manual again, as a change of its pages does. */
const FORMAT = 1;

/** A page as the AI reads it in 도움말: its words, without the Markdown, the links to others, nor the list of related pages. */
export const pageText = (p: ManualPage) =>
  p.body
    .replace(/\n## 관련 페이지\n[\s\S]*?(?=\n## |$)/, '\n')
    .replace(/^!\[([^\]]*)\]\(shot:[\w-]+\)$/gm, '(화면: $1)')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
const SHOT = /\.(webp|png)$/;

/**
 * The manual in a language, as its folder has it: a folder for each chapter, `NN-name`, with the page of the chapter in
 * index.md and a file for each of the others; each begins with `# title`. Throws where that is not so, or where two
 * pages have one name, so that a mistake there is found by the tests and not by the people who read it.
 */
export function readManual(lang: string, dir = MANUAL_DIR): Manual | null {
  const source = join(dir, lang);
  if (!existsSync(source)) return null;
  const hash = createHash('sha256').update(`format ${FORMAT}\0`);
  const pages: ManualPage[] = [];
  const page = (folder: string, file: string, slug: string, chapter: string | null): ManualPage => {
    const text = readFileSync(join(source, folder, file), 'utf8');
    hash.update(`${folder}/${file}\0${text}\0`);
    const title = /^# (.+)$/m.exec(text)?.[1].trim();
    if (!title) throw new Error(`${folder}/${file}의 첫 줄에 # 제목이 없습니다.`);
    return { slug, title, body: text.replace(/^# .+\n/, ''), chapter, where: `${lang}/${folder}/${file}` };
  };
  for (const folder of readdirSync(source).filter((d) => /^\d+-/.test(d) && statSync(join(source, d)).isDirectory()).sort()) {
    const files = readdirSync(join(source, folder)).filter((f) => f.endsWith('.md')).sort();
    if (!files.includes('index.md')) throw new Error(`${lang}/${folder}/index.md가 없습니다.`);
    const chapter = slugOf(folder);
    pages.push(page(folder, 'index.md', chapter, null));
    for (const f of files.filter((f) => f !== 'index.md')) pages.push(page(folder, f, slugOf(f), chapter));
  }
  const seen = new Map<string, string>();
  for (const p of pages) {
    if (seen.has(p.slug)) throw new Error(`페이지 이름이 겹칩니다: ${p.slug} (${seen.get(p.slug)}, ${p.where})`);
    seen.set(p.slug, p.where);
  }
  const shots = new Map<string, string>();
  const shotDir = join(source, 'shots');
  if (existsSync(shotDir)) {
    for (const f of readdirSync(shotDir).filter((f) => SHOT.test(f)).sort()) {
      shots.set(f.replace(SHOT, ''), join(shotDir, f));
      hash.update(`shot ${f}\0`).update(readFileSync(join(shotDir, f)));
    }
  }
  return { pages, shots, hash: hash.digest('hex') };
}

type Marked = RichNode & { marks?: { type: string; attrs?: Record<string, unknown> }[] };

/** Text with **bold**, `code` and [links](...) as the editor's text nodes; `link` gives a link its address. */
function inline(text: string, link: (href: string) => string): Marked[] {
  const out: Marked[] = [];
  const re = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\)/g;
  let at = 0;
  const plain = (t: string, marks?: Marked['marks']) => { if (t) out.push(marks ? { type: 'text', text: t, marks } : { type: 'text', text: t }); };
  for (let m; (m = re.exec(text)); at = re.lastIndex) {
    plain(text.slice(at, m.index));
    // Bold may hold a link or code; only one level is read.
    if (m[1] !== undefined) for (const n of inline(m[1], link)) out.push({ ...n, marks: [...(n.marks ?? []), { type: 'bold' }] });
    else if (m[2] !== undefined) plain(m[2], [{ type: 'code' }]);
    else plain(m[3], [{ type: 'link', attrs: { href: link(m[4]) } }]);
  }
  plain(text.slice(at));
  return out;
}

const para = (text: string, link: (href: string) => string): RichNode => {
  const content = inline(text, link);
  return content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
};

/**
 * Markdown as the editor's document: headings (`##` the first level), paragraphs, lists, pictures of the screens,
 * code and tables, which is all the manual uses. `picture` gives the node of `![what it shows](shot:name)`, or null to
 * leave it out.
 */
export function toDoc(md: string, link: (href: string) => string, picture: (name: string, alt: string) => RichNode | null): RichNode {
  const lines = md.replace(/\r/g, '').split('\n');
  const content: RichNode[] = [];
  let i = 0;
  const listAt = (indent: number): RichNode => {
    const first = /^(\s*)(-|\d+\.) /.exec(lines[i])!;
    const ordered = first[2] !== '-';
    const items: RichNode[] = [];
    while (i < lines.length) {
      const m = /^(\s*)(-|\d+\.) (.*)$/.exec(lines[i]);
      if (!m || m[1].length < indent) break;
      if (m[1].length > indent) { items.at(-1)!.content!.push(listAt(m[1].length)); continue; }
      if ((m[2] !== '-') !== ordered) break;
      items.push({ type: 'listItem', content: [para(m[3], link)] });
      i++;
    }
    return { type: ordered ? 'orderedList' : 'bulletList', ...(ordered && { attrs: { start: parseInt(first[2], 10) } }), content: items };
  };
  while (i < lines.length) {
    const line = lines[i];
    let m: RegExpExecArray | null;
    if (!line.trim()) { i++; continue; }
    if ((m = /^(#{2,4}) (.+)$/.exec(line))) { content.push({ type: 'heading', attrs: { level: m[1].length - 1 }, content: inline(m[2], link) }); i++; continue; }
    if ((m = /^!\[([^\]]*)\]\(shot:([\w-]+)\)$/.exec(line.trim()))) { const node = picture(m[2], m[1]); if (node) content.push(node); i++; continue; }
    if ((m = /^```(\w*)$/.exec(line))) {
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i].startsWith('```'); i++) code.push(lines[i]);
      i++;
      content.push({ type: 'codeBlock', attrs: { language: m[1] || null }, content: code.length ? [{ type: 'text', text: code.join('\n') }] : [] });
      continue;
    }
    if (/^\s*(-|\d+\.) /.test(line)) { content.push(listAt(/^\s*/.exec(line)![0].length)); continue; }
    if (line.startsWith('|')) {
      const rows: string[][] = [];
      for (; i < lines.length && lines[i].startsWith('|'); i++) {
        if (/^\|[\s:|-]+\|$/.test(lines[i])) continue;
        rows.push(lines[i].slice(1, -1).split('|').map((c) => c.trim()));
      }
      content.push({ type: 'table', content: rows.map((cells, r) => ({ type: 'tableRow', content: cells.map((c) => ({ type: r ? 'tableCell' : 'tableHeader', content: [para(c, link)] })) })) });
      continue;
    }
    const text: string[] = [];
    for (; i < lines.length && lines[i].trim() && !/^(#{2,4} |!\[|```|\||\s*(-|\d+\.) )/.test(lines[i]); i++) text.push(lines[i].trim());
    content.push(para(text.join(' '), link));
  }
  return { type: 'doc', content };
}

/** What writing the manual did: made its board, changed it, found it as it is, or waits for a first 슈퍼관리자 to make it in the name of. */
export type ManualPut = 'made' | 'changed' | 'same' | 'waiting' | 'none';

/**
 * Writes the manual in a language to its board, where it is not as the code has it: the board is made the first time,
 * with someone to stand as who made it, the first 슈퍼관리자. Each page keeps its card, and so its number, by its name;
 * pages gone from the manual go from the board. A board taken in before as a board file of the manual becomes it.
 */
export function putManual(x: Ctx, lang = 'ko', dir = MANUAL_DIR): ManualPut {
  const { db, get, all, run, insert, now, files } = x;
  const manual = readManual(lang, dir);
  if (!manual) return 'none';
  const by = get<{ id: number }>("SELECT id FROM users WHERE role = 'super' AND is_agent = 0 ORDER BY id LIMIT 1")?.id;
  if (by === undefined) return 'waiting';
  const key = `manual:${lang}`;
  const known = get<{ id: number }>('SELECT id FROM boards WHERE manual = ?', lang);
  if (known && get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)?.value === manual.hash) return 'same';

  // The pictures, under a name of their own on each page, so that a picture that did not change keeps its file.
  const fileId = (slug: string, shot: string) => createHash('sha256').update(`${lang}/${slug}/${shot}\0`).update(readFileSync(manual.shots.get(shot)!)).digest('hex').slice(0, 32);
  let adopted = false;
  const boardId = tx(db, () => {
    let id = known?.id;
    if (id === undefined) {
      const before = get<{ id: number }>('SELECT id FROM boards WHERE move_id = ? AND manual IS NULL', MOVED_ONCE(lang))?.id;
      if (before !== undefined) {
        // Its pages were taken in without names: written again, from the first.
        run('DELETE FROM cards WHERE board_id = ?', before);
        run('UPDATE boards SET manual = ?, move_id = NULL WHERE id = ?', lang, before);
        id = before;
        adopted = true;
      } else {
        id = insert("INSERT INTO boards (name, created_by, created_at, is_public, kind, manual) VALUES (?, ?, ?, 1, 'docs', ?)", MANUAL_BOARD[lang] ?? 'Mira Task manual', by, now(), lang);
        run("INSERT INTO columns (board_id, name, is_done, position, color) VALUES (?, '문서', 0, 0, 'gray')", id);
      }
    }
    // Nobody runs it, nor is in it by name: the whole team reads it, as it is public.
    run('DELETE FROM board_members WHERE board_id = ?', id);
    run('DELETE FROM board_groups WHERE board_id = ?', id);
    run("UPDATE boards SET name = ?, is_public = 1, kind = 'docs', closed_at = NULL, personal_of = NULL, tutorial_of = NULL WHERE id = ?", MANUAL_BOARD[lang] ?? 'Mira Task manual', id);
    const column = get<{ id: number }>('SELECT id FROM columns WHERE board_id = ? ORDER BY position LIMIT 1', id)!.id;

    // The cards, by the names of the pages: those there were, and new ones for new pages.
    const cards = new Map(all<{ slug: string; card_id: number }>('SELECT slug, card_id FROM manual_pages WHERE board_id = ?', id).map((r) => [r.slug, r.card_id]));
    const wanted = new Set(manual.pages.map((p) => p.slug));
    for (const [slug, cardId] of cards) {
      if (!wanted.has(slug)) { run('DELETE FROM cards WHERE id = ?', cardId); cards.delete(slug); }
    }
    // What else is on it, which nobody could have put there but by the database.
    run('DELETE FROM cards WHERE board_id = ? AND id NOT IN (SELECT card_id FROM manual_pages WHERE board_id = ?)', id, id);
    const number = new Map<string, number>();
    for (const p of manual.pages) {
      let cardId = cards.get(p.slug);
      if (cardId === undefined) {
        const { next_number: n } = get<{ next_number: number }>('UPDATE boards SET next_number = next_number + 1 WHERE id = ? RETURNING next_number - 1 AS next_number', id)!;
        cardId = insert('INSERT INTO cards (board_id, column_id, number, title, position, created_by, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)', id, column, n, p.title, by, now());
        run('INSERT INTO manual_pages (card_id, board_id, slug) VALUES (?, ?, ?)', cardId, id, p.slug);
        cards.set(p.slug, cardId);
      }
      number.set(p.slug, get<{ number: number }>('SELECT number FROM cards WHERE id = ?', cardId)!.number);
    }

    const place = new Map<string, number>();
    for (const p of manual.pages) {
      const cardId = cards.get(p.slug)!;
      const link = (href: string) => {
        if (!href.startsWith('page:')) return href;
        const to = number.get(href.slice(5));
        if (to === undefined) throw new Error(`${p.where}: 없는 페이지로 가는 링크 ${href}`);
        return `/b/${id}/${to}`;
      };
      const pictures = new Map<string, string>();
      const doc = toDoc(p.body, link, (shot, alt) => {
        // A picture not taken yet is left out, rather than the page.
        if (!manual.shots.has(shot)) return null;
        const file = fileId(p.slug, shot);
        pictures.set(file, shot);
        return { type: 'image', attrs: { file, name: alt } };
      });
      for (const f of all<{ id: string }>('SELECT id FROM files WHERE card_id = ?', cardId)) {
        if (!pictures.has(f.id)) run('DELETE FROM files WHERE id = ?', f.id);
      }
      for (const [file, shot] of pictures) {
        if (get('SELECT 1 FROM files WHERE id = ?', file)) continue;
        const from = manual.shots.get(shot)!;
        copyFileSync(from, files.path(file));
        const type = from.endsWith('.webp') ? 'image/webp' : 'image/png';
        run('INSERT INTO files (id, card_id, user_id, name, type, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', file, cardId, by, `${shot}${from.slice(from.lastIndexOf('.'))}`, type, statSync(from).size, now());
      }
      const parent = p.chapter === null ? null : cards.get(p.chapter)!;
      const at = place.get(String(parent)) ?? 0;
      place.set(String(parent), at + 1);
      run(
        'UPDATE cards SET title = ?, description = ?, body_text = ?, page_parent_id = ?, page_position = ?, column_id = ?, parent_id = NULL, assignee_id = NULL, updated_at = ? WHERE id = ?',
        p.title, JSON.stringify(doc), plainText(doc), parent, at, column, now(), cardId,
      );
      // A page that was written together before it became the manual: the body is now as written here.
      run('UPDATE manual_pages SET text = ? WHERE card_id = ?', pageText(p), cardId);
      run('DELETE FROM card_ydocs WHERE card_id = ?', cardId);
      run('DELETE FROM card_yupdates WHERE card_id = ?', cardId);
    }
    run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value', key, manual.hash);
    return id;
  });
  x.sweepFiles();
  x.emit({ type: 'boards' });
  x.emit({ type: 'board', boardId });
  return known || adopted ? 'changed' : 'made';
}

/**
 * The manual of the server: written when it starts, and once the first 슈퍼관리자 has set it up, as it needs someone
 * to stand as who made it. Not where it was never started, as in the tests that are not about it.
 */
export class ManualBoard {
  #started = false;
  #x: Ctx;
  #langs: string[];
  #dir: string;
  constructor(x: Ctx, langs = ['ko'], dir = MANUAL_DIR) {
    this.#x = x;
    this.#langs = langs;
    this.#dir = dir;
  }
  /** `dir`: where the manuals are, in place of docs/manual, as in tests. */
  start(dir = this.#dir) {
    this.#started = true;
    this.#dir = dir;
    return this.put();
  }
  /** What was done with the manual in each language; nothing before it is started. */
  put(): Record<string, ManualPut | 'failed'> {
    const done: Record<string, ManualPut | 'failed'> = {};
    if (!this.#started) return done;
    for (const lang of this.#langs) {
      try {
        done[lang] = putManual(this.#x, lang, this.#dir);
        if (done[lang] === 'made' || done[lang] === 'changed') console.log(`사용법 보드를 ${done[lang] === 'made' ? '만들었습니다' : '새로 썼습니다'} (${lang})`);
      } catch (e) {
        done[lang] = 'failed';
        console.error(`사용법 보드를 쓰지 못했습니다 (${lang}).`, (e as Error).message);
      }
    }
    return done;
  }
}
