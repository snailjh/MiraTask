import { wordPattern } from '../shared/search.ts';

/** The part of a text around a word, or null when it is not there. */
export function excerpt(text: string, word: string): string | null {
  const found = new RegExp(wordPattern(word), 'i').exec(text);
  if (!found) return null;
  const start = found.index > 30 ? found.index - 24 : 0;
  return shorten(text, start, found.index + found[0].length + 70);
}
export const shorten = (text: string, start: number, end: number) =>
  `${start ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`.replace(/\s+/g, ' ');

/** Whether so much of a text is gone at once that someone may want it back. */
export function isLargeLoss(before: string, after: string): boolean {
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before[start] === after[start]) start++;
  let end = 0;
  while (end < shorter - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  const lost = before.length - start - end; // what was between the first and the last change
  return lost > 50 || (lost > 10 && lost > before.length / 2);
}
