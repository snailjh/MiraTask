import { t as tr } from './i18n.ts';
import { useAiEnabled } from './api.ts';
import { useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { User } from '../../shared/types.ts';
import { Avatar } from './ui.tsx';

/** The name being typed at the end of a text, after its @. */
export const typedName = (before: string) => /(?<![A-Za-z0-9._@])@([^\s@]{0,20})$/.exec(before)?.[1];

/** People whose name or e-mail starts like this, also while a syllable is still being put together. Not the one writing. */
function suggest(users: User[], me: User, typed: string): User[] {
  const query = typed.replace(/[ㄱ-ㅣ]$/, '').normalize('NFD').toLowerCase();
  const starts = (text: string) => text.normalize('NFD').toLowerCase().startsWith(query);
  return users.filter((u) => u.active && u.id !== me.id && (starts(u.name) || u.name.split(' ').some(starts) || starts(u.email))).slice(0, 8);
}

export interface MentionMenu {
  found: User[];
  index: number;
  setIndex: (index: number) => void;
  choose: (user: User) => void;
  /** True when the key was used here. */
  onKey: (e: KeyboardEvent) => boolean;
}

export function useMentionMenu(users: User[], me: User, typed: string | undefined, choose: (user: User) => void): MentionMenu {
  const [chosen, setChosen] = useState({ for: '', index: 0 });
  const [closed, setClosed] = useState(false); // with Esc, until the next @
  if (typed === undefined && closed) setClosed(false);
  const aiEnabled = useAiEnabled('agents');
  const found = typed === undefined || closed ? [] : suggest(aiEnabled ? users : users.filter((u) => !u.isAgent), me, typed);
  const index = chosen.for === typed ? Math.min(chosen.index, found.length - 1) : 0;
  return {
    found,
    index,
    setIndex: (i) => setChosen({ for: typed ?? '', index: i }),
    choose,
    onKey: (e) => {
      if (!found.length || e.isComposing || e.keyCode === 229) return false;
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (step) setChosen({ for: typed!, index: (index + step + found.length) % found.length });
      else if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && !e.metaKey && !e.ctrlKey) choose(found[index]);
      else if (e.key === 'Escape') setClosed(true);
      else return false;
      e.preventDefault();
      return true;
    },
  };
}

export function MentionList({ menu, me, ref }: { menu: MentionMenu; me: User; ref?: React.Ref<HTMLDivElement> }) {
  return (
    <div ref={ref} className="mention-menu" role="listbox" aria-label={tr("언급할 사람")} onMouseDown={(e) => e.preventDefault()}>
      {menu.found.map((u, i) => (
        <div key={u.id} role="option" aria-selected={i === menu.index} onMouseMove={() => i !== menu.index && menu.setIndex(i)} onClick={() => menu.choose(u)}>
          <Avatar user={u} size={22} /> <span>{u.name}{u.id === me.id ? tr(" (나)") : ''}</span> <small>{u.isAgent ? tr("AI 에이전트") : u.email}</small>
        </div>
      ))}
    </div>
  );
}

/** For a plain text field. The list belongs right before the field, inside a positioned element. */
export function useFieldMentions(props: { users: User[]; me: User; value: string; onChange: (value: string) => void }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState<number | null>(null); // null while the field is left or text is selected
  const typed = caret === null ? undefined : typedName(props.value.slice(0, caret));
  const next = useRef<number | null>(null);
  const menu = useMentionMenu(props.users, props.me, typed, (user) => {
    const start = caret! - typed!.length;
    next.current = start + user.name.length + 1;
    props.onChange(`${props.value.slice(0, start)}${user.name} ${props.value.slice(caret!)}`);
  });
  useLayoutEffect(() => {
    if (next.current === null) return;
    field.current!.setSelectionRange(next.current, next.current);
    setCaret(next.current);
    next.current = null;
  }, [props.value]);
  const follow = () => {
    const { selectionStart, selectionEnd } = field.current!;
    setCaret(selectionStart === selectionEnd ? selectionStart : null);
  };
  return {
    list: menu.found.length > 0 && <MentionList menu={menu} me={props.me} />,
    /** Put this first in the field's own key handler. */
    onKey: (e: ReactKeyboardEvent) => {
      if (!menu.onKey(e.nativeEvent)) return false;
      e.stopPropagation();
      return true;
    },
    field: { ref: field, onSelect: follow, onInput: follow, onBlur: () => setCaret(null) },
  };
}

