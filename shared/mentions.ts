/** A pattern for the names of some people, the longest first. */
const anyOf = (people: { name: string }[]) =>
  [...new Set(people.map((p) => p.name))].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');

/** Splits a text into what is written and the people it names, such as 박준호 in "박준호님이". A name inside another word is none. */
export function splitNames<P extends { name: string }>(text: string, people: P[]): (string | P)[] {
  if (!people.length) return [text];
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}._])@?(${anyOf(people)})(?=$|[^\\p{L}\\p{N}]|님|씨|은|는|이|가|을|를|의|와|과|도|에|께|로|으로|한테|만|랑)`, 'u');
  return text.split(pattern).map((part, i) => (i % 2 ? people.find((p) => p.name === part)! : part));
}

/** Where a text calls someone by name, as in "@박준호 확인 부탁". Names can be followed by anything, such as "님". */
export function findMentions<P extends { name: string }>(text: string, people: P[]): { from: number; to: number; people: P[] }[] {
  if (!people.length || !text.includes('@')) return [];
  // Not in an e-mail address, and not after another @, which starts a request to the AI.
  const pattern = new RegExp(`(?<![A-Za-z0-9._@])@(${anyOf(people)})`, 'g');
  return [...text.matchAll(pattern)].map((m) => ({
    from: m.index,
    to: m.index + m[0].length,
    people: people.filter((p) => p.name === m[1]),
  }));
}
