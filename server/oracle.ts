// 오라클: what is true of Mira Task now, as the server knows it, beside 오메가 (omega.ts), which keeps what happened.
// Of what Mira Task does, its ledger is the manual's pages (manual.ts). The words people ask by that the manual does
// not use, it learns from Mira: where she read a question as of a page, sure of the page and that it does what is
// asked, and the pages found by the question's words and meaning have that page first too, the words of the question
// that no page of the manual has, as the oracle knows, are heard as that page's. Heard in two questions, a word is
// learned, and the page is found by it after as by a word of its title. Not a word the manual uses elsewhere, as 처리:
// that is the manual's own, and another page's. Not where she was unsure, as of 채팅, which is two things here; nor of a question that leans on
// the one before; nor that Mira Task does not do something, which a small model reads as near only with as much
// certainty: that is the ledger's to say. A 슈퍼관리자 sees what was learned and takes back what was learned wrong,
// which is not learned again. No one's name is kept with a word, nor the question it was heard in, but its hash.
import { createHash } from 'node:crypto';
import type { OracleWord } from '../shared/types.ts';
import type { Ctx } from './ctx.ts';

/**
 * How sure Mira must be of the page, and that it does what is asked, for the words to be heard: on e4b, of those she
 * read so, not leaning on a question before, and the search agreeing, all were right (help-eval, 18 of 18).
 */
export const PAGE_SURE = 0.8;
export const HAS_SURE = 0.95;
/** In how many questions a word must be heard as a page's to be learned. */
export const HEARD = 2;
/** The questions a word is remembered heard in, by their hashes. */
const KEPT = 5;
/** A word learned is two letters at least: one is too much of everything. */
const SHORTEST = 2;

/** What a word ends with as it is said, apart from what it is: 메신저로, 엑셀처럼. Taken off where two letters stay. */
const TAIL = /(?:처럼|으로|에서|에게|한테|이랑|까지|부터|보다|하고|랑|로|과|와|의|에|은|는|이|가|을|를|도|만)$/;
const wordOf = (w: string) => {
  const cut = w.replace(TAIL, '');
  return cut.length >= SHORTEST ? cut : w;
};

/** Words a question is put in, as '채팅 가능해?': not what it asks of, and on many pages' questions. */
const FRAME = new Set(['가능', '가능해', '가능한', '불가능', '궁금', '궁금해', '얼마', '얼마야', '얼마예요', '얼마나']);

/** A question that leans on one before it, by its words: what it asks of is not in it. */
const LEANS = /(?:^|\s)(?:그|이|저)(?:건|거|것|게|걸|곳|때|런|럼|래|쪽|분)|거기|아까|방금|위에서 말한/;

export type Heard = {
  /** The question, apart from those before it. */
  question: string;
  /** Whether a question came before it in the talk. */
  after: boolean;
  /** Its words: each as it is said and as the manual may write it (help.ts), and its stem. */
  words: { forms: string[]; stem: string }[];
  /** On how many of the manual's pages each word is. */
  onPages: number[];
  /** The page the question was read and found to be of, as the AI and the search agreed, or none. */
  page: { slug: string; title: string; text: string } | null;
  /** How sure Mira was of the page, and that it does what is asked; null where she did not say. */
  sure: { page: number | null; has: number | null } | null;
  /** Whether she read it as doing what is asked: 있음. */
  does: boolean;
};

/**
 * The words of a question that no page of the manual has: what it is asked by, which the manual does not say; none
 * that is a person's or a board's name, which is not of the manual.
 */
export function wordsToLearn(heard: Pick<Heard, 'words' | 'onPages' | 'page'>, names: string[]): string[] {
  if (!heard.page) return [];
  const out = new Set<string>();
  heard.words.forEach(({ stem }, i) => {
    if (heard.onPages[i] > 0) return;
    const word = wordOf(stem);
    if (word.length < SHORTEST || FRAME.has(word) || FRAME.has(stem)) return;
    if (names.some((n) => n.length >= SHORTEST && (word.includes(n) || n.includes(word)))) return;
    out.add(word);
  });
  return [...out];
}

const hashOf = (q: string) => createHash('sha256').update(q.trim()).digest('hex').slice(0, 16);

/** The names of people and boards, which are not words of the manual to learn. */
const namesOf = (x: Pick<Ctx, 'all'>) => [
  ...x.all<{ name: string }>('SELECT name FROM users'),
  ...x.all<{ name: string }>('SELECT name FROM boards WHERE manual IS NULL'),
].map((r) => r.name.replace(/\s+/g, '').toLowerCase()).filter(Boolean);

/**
 * What a question tells the oracle, once it was read and the pages found: where Mira was sure and the search agreed,
 * the words that the page lacks are heard as its, and learned in their second question. Returns the words heard.
 */
export function hear(x: Pick<Ctx, 'all' | 'get' | 'run'>, lang: string, heard: Heard): string[] {
  if (!heard.page || !heard.does || !heard.sure) return [];
  if ((heard.sure.page ?? 0) < PAGE_SURE || (heard.sure.has ?? 0) < HAS_SURE) return [];
  if (heard.after && LEANS.test(heard.question)) return [];
  const words = wordsToLearn(heard, namesOf(x));
  heardAs(x, lang, words, heard.page.slug, heard.question, Math.min(heard.sure.page!, heard.sure.has!));
  return words;
}

/** The words of a question that could be learned, as of a page: those no page has, nor anyone's or any board's name. */
export const wordsToHear = (x: Pick<Ctx, 'all'>, heard: Pick<Heard, 'words' | 'onPages'>) =>
  wordsToLearn({ ...heard, page: { slug: '', title: '', text: '' } }, namesOf(x));

/**
 * What a question tells the oracle of its ledger of what is not: where a row was found for it, not by its words but by
 * what Mira read it to want or the row she picked, the words given, which the server found nearer the row by meaning
 * than any other, are heard as the row's other names, and learned in their second question. Not of a question that
 * leans on the one before.
 */
export function hearAbsent(x: Pick<Ctx, 'all' | 'get' | 'run'>, lang: string, heard: { question: string; after: boolean; words: string[]; row: string; sure: number }): string[] {
  if (heard.after && LEANS.test(heard.question)) return [];
  heardAs(x, lang, heard.words, rowSlug(heard.row), heard.question, heard.sure);
  return heard.words;
}

/** Each word heard as a page's, or a row's, in the question: learned where heard so in another question before. */
function heardAs(x: Pick<Ctx, 'get' | 'run'>, lang: string, words: string[], slug: string, question: string, sure: number) {
  const asked = hashOf(question);
  const now = new Date().toISOString();
  for (const word of words) {
    const had = x.get<{ id: number; heard: string; sure: number; learned_at: string | null; refused_at: string | null }>(
      'SELECT id, heard, sure, learned_at, refused_at FROM oracle_words WHERE lang = ? AND word = ? AND slug = ?', lang, word, slug);
    if (!had) {
      x.run('INSERT INTO oracle_words (lang, word, slug, heard, sure, first_at) VALUES (?, ?, ?, ?, ?, ?)', lang, word, slug, JSON.stringify([asked]), sure, now);
      continue;
    }
    if (had.refused_at) continue;
    const seen = JSON.parse(had.heard) as string[];
    if (seen.includes(asked)) continue;
    const all = [...seen, asked].slice(-KEPT);
    x.run('UPDATE oracle_words SET heard = ?, sure = ?, learned_at = ? WHERE id = ?', JSON.stringify(all), Math.min(had.sure, sure),
      had.learned_at ?? (seen.length + 1 >= HEARD ? now : null), had.id);
  }
}

/**
 * Not a word heard as two pages': it says no one page, as 가능 in '채팅 가능해?' and '백업 가능해?' does not. Of those
 * not taken back.
 */
const ONE_PAGE = `o.word NOT IN (SELECT word FROM oracle_words WHERE lang = o.lang AND refused_at IS NULL GROUP BY word HAVING COUNT(DISTINCT slug) > 1)`;

/** The words learned, each with the page it is a word of: found by the manual's search as its own. */
export function learned(x: Pick<Ctx, 'all'>, lang: string): { word: string; slug: string }[] {
  return x.all<{ word: string; slug: string }>(`SELECT word, slug FROM oracle_words o WHERE lang = ? AND learned_at IS NOT NULL AND refused_at IS NULL AND ${ONE_PAGE}`, lang);
}

/** The pages each word of a question is learned for: a word as it is said begins with the word learned, 메신저로 with 메신저. */
export function taughtBy(words: string[][], known: { word: string; slug: string }[]): string[][] {
  return words.map((forms) => known.filter((k) => forms.some((f) => f.startsWith(k.word))).map((k) => k.slug));
}

/** What the oracle learned, for the 슈퍼관리자: the newest first, with the page's title as it is now. */
export function oracleWords(x: Pick<Ctx, 'all'>, lang: string): OracleWord[] {
  return x.all<{ id: number; word: string; slug: string; title: string | null; heard: string; sure: number; learned_at: string }>(
    // A row of the ledger, by its page's title and the row's name: 'Mira Task에 없는 기능 · 모바일 앱'.
    `SELECT o.id, o.word, o.slug, c.title || CASE WHEN instr(o.slug, '#') > 0 THEN ' · ' || substr(o.slug, instr(o.slug, '#') + 1) ELSE '' END AS title,
       o.heard, o.sure, o.learned_at FROM oracle_words o
     LEFT JOIN manual_pages m ON m.slug = CASE WHEN instr(o.slug, '#') > 0 THEN substr(o.slug, 1, instr(o.slug, '#') - 1) ELSE o.slug END
       AND m.board_id = (SELECT id FROM boards WHERE manual = o.lang)
     LEFT JOIN cards c ON c.id = m.card_id
     WHERE o.lang = ? AND o.learned_at IS NOT NULL AND o.refused_at IS NULL AND ${ONE_PAGE} ORDER BY o.learned_at DESC, o.id DESC`, lang,
  ).map((r) => ({ id: r.id, word: r.word, slug: r.slug, title: r.title, heard: (JSON.parse(r.heard) as string[]).length, sure: r.sure, learnedAt: r.learned_at }));
}

/** Takes back a word learned wrong: it is not found by after, nor learned again. */
export function refuse(x: Pick<Ctx, 'get' | 'run'>, id: number): { word: string; slug: string } | null {
  const word = x.get<{ word: string; slug: string }>('SELECT word, slug FROM oracle_words WHERE id = ? AND refused_at IS NULL', id);
  if (word) x.run('UPDATE oracle_words SET refused_at = ? WHERE id = ?', new Date().toISOString(), id);
  return word ?? null;
}

/**
 * The ledger of what Mira Task does not do: a page of the manual, so that people read it too, whose table has in each
 * row what is not, by its names, and what is done instead. That a thing is not there is the oracle's to say, by it,
 * and not the AI's: a small model reads what is not as near something that is, as sure as it reads what is.
 */
export const ABSENT_PAGE = `없는-기능`;

/** What a row of the ledger is kept by, where a word is learned as its other name: the ledger's page, and the row's name. */
export const rowSlug = (name: string) => `${ABSENT_PAGE}#${name}`;

/** The rows of the ledger with the words learned as their other names. */
export const withLearned = (rows: Absence[], known: { word: string; slug: string }[]): Absence[] =>
  rows.map((a) => ({ ...a, names: a.names.map((n) => ({ ...n, terms: [...n.terms, ...known.filter((k) => k.slug === rowSlug(n.name)).map((k) => k.word)] })) }));

export type Absence = {
  /** Each name of what is not, with the other words it is asked by, as the row says them in brackets. */
  names: { name: string; terms: string[] }[];
  /** What is done instead, as the row says it. */
  instead: string;
};

/** The rows of the ledger, of the text of its page: `| 모바일 앱 (아이폰, 안드로이드) | 브라우저에서 씁니다. |`. */
export function absencesOf(text: string): Absence[] {
  const rows = text.split('\n').filter((l) => l.startsWith('|') && !/^\|\s*:?-/.test(l)).slice(1);
  return rows.map((l) => l.split('|').slice(1, -1).map((c) => c.trim())).filter((c) => c.length >= 2 && c[0] && c[1]).map(([what, instead]) => ({
    names: what.split(/,(?![^(]*\))/).map((part) => {
      const name = part.replace(/\([^)]*\)/g, '').trim();
      const other = /\(([^)]*)\)/.exec(part)?.[1].split(',').map((s) => s.trim()).filter(Boolean) ?? [];
      return { name, terms: [name, ...other] };
    }).filter((n) => n.name),
    instead,
  })).filter((a) => a.names.length > 0);
}

/** 이 or 가 after a word, as its last letter ends: 모바일 앱이, 화상회의가. */
export const subjectOf = (word: string) => {
  const c = word.trim().at(-1)?.charCodeAt(0) ?? 0;
  return `${word}${c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0 ? '이' : '가'}`;
};
