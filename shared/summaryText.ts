/**
 * Now and then a small model writes down how it goes about the answer instead of the answer.
 * That shows in the lines after the first, which should each be about a card, or say more about the card above.
 */
export function check(text: string) {
  const [, ...rest] = text.split('\n').filter((l) => l.trim());
  const isCard = (line: string) => /^[\s\-*•]*#\d/.test(line);
  return { isWrong: rest.filter((l, i) => !isCard(l) && !(i && isCard(rest[i - 1]))).length > 2, hasCard: rest.some(isCard) };
}

const NO_ONE = /담당자[가를는도]?\s*(?:현재 |아직 )?(?:없|지정[^.]{0,6}(?:야|필요|않|안 )|정[해하할][^.]{0,8}(?:야|필요)|배정[^.]{0,6}(?:야|필요|않|안 ))|미지정|맡을 사람/;

/**
 * A line about a card that does have an assignee, without the sentences that say it has none. Those are from before
 * someone was chosen, or made up. Null when the line says nothing else.
 */
export function withoutNoOne(line: string, title: string): string | null {
  const at = line.indexOf(title);
  const colon = line.indexOf(':', at < 0 ? 0 : at + title.length);
  if (colon < 0) return line;
  const said = line.slice(colon + 1).split(/(?<=[.!?])\s+/);
  const left = said.filter((s) => !NO_ONE.test(s));
  if (left.length === said.length) return line;
  const rest = left.join(' ').trim();
  return rest && `${line.slice(0, colon + 1)} ${rest}` || null;
}

/**
 * A line about a card that begins with its number and title, as a small model now and then puts the name of the board
 * or other facts there instead, or the title once more after them.
 */
export function withTitle(line: string, number: number, title: string): string {
  const at = line.indexOf(`#${number}`);
  const start = at + `#${number}`.length;
  if (at < 0 || line.slice(start).trimStart().startsWith(`${title}:`)) return line;
  const colon = line.indexOf(':', start);
  if (colon < 0) return line;
  let rest = line.slice(colon + 1).trimStart();
  if (rest.startsWith(`${title}:`)) rest = rest.slice(title.length + 1).trimStart();
  return `${line.slice(0, at)}#${number} ${title}: ${rest}`;
}

/** Without the marks that the app does not show. */
export const clean = (text: string) => text.replace(/\*\*|^#+ +/gm, '').trim();

/**
 * What can be shown of an answer that is still being written. Only its first line until one about a card has come, as
 * the rest may turn out wrong. A line about a card waits for the end of its title, which says where the line belongs.
 */
export function shownOf(text: string, hasCard: boolean): string {
  const lines = clean(text).split('\n');
  if (!hasCard) return lines.find((l, i) => l.trim() && (i < lines.length - 1 || !/^[\s\-*•#]/.test(l))) ?? '';
  if (/^\s*(?:[-*•]|#\d)/.test(lines.at(-1)!) && !lines.at(-1)!.includes(':')) lines.pop();
  return lines.join('\n');
}
