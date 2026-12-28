/** Splits what someone typed into the words to look for. */
export const searchWords = (query: string): string[] =>
  query.normalize('NFC').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6).map((w) => w.slice(0, 60));

/** Words this long are found however they are spaced: "결제오류" also finds "결제 오류". Shorter ones would match by accident. */
export const ANY_SPACING = 3;

/** A regular expression that finds a word the way the search does. Use it with the `i` flag. */
export function wordPattern(word: string): string {
  const letters = [...word].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return letters.join(word.length >= ANY_SPACING ? '\\s*' : '');
}
