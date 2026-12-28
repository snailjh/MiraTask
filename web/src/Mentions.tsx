import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { useEditorState, type Editor } from '@tiptap/react';
import { useLayoutEffect, useRef } from 'react';
import { findMentions } from '../../shared/mentions.ts';
import type { User } from '../../shared/types.ts';
import { MentionList, typedName, useMentionMenu } from './MentionField.tsx';

/** For the body. `keys` gets the handler that the editor must ask first. */
export function EditorMentions(props: {
  editor: Editor;
  users: User[];
  me: User;
  /** Whether the cursor is in a request to the AI, which is not for people. */
  isRequest: () => boolean;
  keys: { current: ((e: KeyboardEvent) => boolean) | null };
}) {
  const { editor } = props;
  const list = useRef<HTMLDivElement>(null);
  const at = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const { selection } = e.state;
      const { $from } = selection;
      if (!e.isFocused || !selection.empty || !$from.parent.isTextblock || $from.parent.type.spec.code || props.isRequest()) return null;
      const typed = typedName($from.parent.textBetween(0, $from.parentOffset, undefined, ' '));
      return typed === undefined ? null : { typed, pos: selection.from };
    },
  });
  const menu = useMentionMenu(props.users, props.me, at?.typed, (user) => {
    editor.view.dispatch(editor.state.tr.insertText(`${user.name} `, at!.pos - at!.typed.length, at!.pos).scrollIntoView());
  });
  props.keys.current = menu.onKey;

  useLayoutEffect(() => {
    const el = list.current;
    if (!el || !at) return;
    const area = el.parentElement!.getBoundingClientRect();
    const cursor = editor.view.coordsAtPos(at.pos - at.typed.length - 1);
    const isAbove = innerHeight - cursor.bottom < el.offsetHeight + 12 && cursor.top > el.offsetHeight;
    el.style.left = `${Math.max(0, Math.min(cursor.left - area.left, area.width - el.offsetWidth))}px`;
    el.style.top = `${isAbove ? cursor.top - area.top - el.offsetHeight - 6 : cursor.bottom - area.top + 6}px`;
  });

  return menu.found.length > 0 ? <MentionList ref={list} menu={menu} me={props.me} /> : null;
}

const key = new PluginKey<DecorationSet>('mentions');
/** Send this after the list of people has changed. */
export const redrawMentions = (editor: Editor) => editor.view.dispatch(editor.state.tr.setMeta(key, true));

/** Colors the mentions in the body. */
export const mentionColors = (people: () => { users: User[]; me: User }) =>
  Extension.create({
    name: 'mentions',
    addProseMirrorPlugins: () => [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: () => DecorationSet.empty,
          apply: (tr, old) => {
            if (!tr.docChanged && !tr.getMeta(key)) return old;
            const { users, me } = people();
            const list: Decoration[] = [];
            tr.doc.descendants((node, pos) => {
              if (!node.isTextblock || node.type.spec.code) return;
              for (const m of findMentions(node.textBetween(0, node.content.size, undefined, ' '), users)) {
                const isMe = m.people.some((p) => p.id === me.id);
                list.push(Decoration.inline(pos + 1 + m.from, pos + 1 + m.to, { class: isMe ? 'mention is-me' : 'mention' }));
              }
            });
            return DecorationSet.create(tr.doc, list);
          },
        },
        props: { decorations: (state) => key.getState(state) },
      }),
    ],
  });
