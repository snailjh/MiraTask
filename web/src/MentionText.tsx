import { findMentions } from '../../shared/mentions.ts';
import { withSymbols } from '../../shared/symbols.ts';
import type { User } from '../../shared/types.ts';

/** Text as people wrote it, with the mentions colored. */
export function MentionText({ text: written, users, me }: { text: string; users: User[]; me: User }) {
  const text = withSymbols(written);
  const parts: React.ReactNode[] = [];
  let end = 0;
  for (const m of findMentions(text, users)) {
    parts.push(text.slice(end, m.from));
    parts.push(
      <span key={m.from} className={m.people.some((p) => p.id === me.id) ? 'mention is-me' : 'mention'}>{text.slice(m.from, m.to)}</span>,
    );
    end = m.to;
  }
  return <>{parts}{text.slice(end)}</>;
}
