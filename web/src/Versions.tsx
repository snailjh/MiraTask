import { getLanguage, t as tr } from './i18n.ts';
import { Extension, getSchema } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { EditorContent, useEditor } from '@tiptap/react';
import { RotateCcw, RotateCcwClock } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { RichNode } from '../../shared/richText.ts';
import { bodyWithSymbols } from '../../shared/symbols.ts';
import type { User, Version } from '../../shared/types.ts';
import { useAction, useVersion, useVersions } from './api.ts';
import { formatTime } from './format.ts';
import { bodyExtensions } from './livenote/extensions.ts';
import { Avatar, toast } from './ui.tsx';

/**
 * Earlier bodies of a card, to read and to bring back. A version is shown beside the one before it, so that what its
 * writer changed stands out on both sides: what went away on the left, what came in on the right.
 */
export function Versions({ cardId, users, canRestore, onRestored }: { cardId: number; users: User[]; canRestore: boolean; onRestored: () => void }) {
  const versions = useVersions(cardId).data;
  const [picked, setPicked] = useState<number | null>(null);
  // Opens with the latest change, which is the one most often wanted.
  const at = Math.max(0, versions?.findIndex((v) => v.id === picked) ?? 0);
  const newer = versions?.[at];
  const older = versions?.[at + 1];
  const newBody = useVersion(cardId, newer?.id ?? 0).data;
  const oldBody = useVersion(cardId, older?.id ?? 0).data;
  const restore = useAction(() => {
    toast(tr("이 버전으로 되돌렸습니다. 바뀌기 전 본문도 버전 기록에 남아 있습니다."));
    onRestored();
  });
  const nameOf = (userId: number | null) => (userId === null ? tr("기록 시작 전") : users.find((u) => u.id === userId)?.name ?? tr("알 수 없음"));
  /** The one who began a version, and the others who wrote it with them on a page written by many. */
  const whoOf = (v: Version) => [v.userId, ...(v.writers ?? [])].map(nameOf).join(', ');

  const isLoaded = !!newer && newBody?.id === newer.id && (!older || oldBody?.id === older.id);
  const [left, right] = [older && isLoaded ? bodyWithSymbols(oldBody!.description ?? emptyDoc) : null, isLoaded ? bodyWithSymbols(newBody!.description ?? emptyDoc) : null];
  const changes = useMemo(() => (right ? compare(left, right) : null), [JSON.stringify([left, right])]);

  if (!versions) return null;
  if (!newer) return <div className="panel-body"><p className="muted">{tr("아직 기록이 없습니다. 본문을 고치면 그때부터 버전이 남습니다.")}</p></div>;
  const restoreButton = (v: Version) =>
    v.id !== versions[0].id && canRestore && (
      <button className="button" disabled={restore.isPending || !isLoaded} onClick={() => restore.mutate({ method: 'POST', path: `/versions/${v.id}/restore` })}>
        <RotateCcw size={14} />{tr(" 이 버전으로 되돌리기")}</button>
    );
  const head = (v: Version, label: string, note: string) => {
    const author = users.find((u) => u.id === v.userId);
    return (
      <header>
        {author ? <Avatar user={author} size={26} /> : <RotateCcwClock size={18} />}
        <span className="version-head">
          <b>{label} · {whoOf(v)}</b>
          <small title={new Date(v.savedAt).toLocaleString(getLanguage())}>{formatTime(v.savedAt)} · {note}</small>
        </span>
        {restoreButton(v)}
      </header>
    );
  };
  const who = whoOf(newer);
  const summary = !changes ? '' : !older ? tr("처음 남은 버전입니다") : changes.count ? tr("고친 곳 {0}곳", { 0: changes.count }) : tr("본문 내용은 그대로입니다");

  return (
    <div className="versions">
      <ol aria-label={tr("버전")}>
        {versions.map((v, i) => {
          const author = users.find((u) => u.id === v.userId);
          return (
            <li key={v.id}>
              <button aria-pressed={v.id === newer.id} title={new Date(v.savedAt).toLocaleString(getLanguage())} onClick={() => setPicked(v.id)}>
                {author ? <Avatar user={author} size={26} /> : <RotateCcwClock size={18} />}
                <span>
                  <b>{formatTime(v.savedAt)}{i === 0 && <em>{tr("현재")}</em>}</b>
                  <small>{whoOf(v)}</small>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <section className="version-page" aria-label={tr("이전 버전")}>
        {older ? head(older, tr("이전"), tr("빨간 곳이 이 버전 뒤에 지워졌습니다")) : <header><span className="version-head"><b>{tr("이전 버전 없음")}</b><small>{tr("이보다 앞선 기록이 없습니다")}</small></span></header>}
        <div className="version-body">
          {older && left && changes && <Page doc={left} marks={changes.left} />}
        </div>
      </section>
      <section className="version-page" aria-label={tr("고른 버전")}>
        {head(newer, at === 0 ? tr("현재") : tr("이 버전"), summary)}
        <div className="version-body">
          {right && changes && <Page doc={right} marks={changes.right} by={who} />}
        </div>
      </section>
    </div>
  );
}

const emptyDoc: RichNode = { type: 'doc', content: [{ type: 'paragraph' }] };
const schema = getSchema(bodyExtensions);

/** A paragraph, heading, picture and so on of a body, with where its letters are. */
interface Block {
  key: string;
  from: number;
  to: number;
  text: string;
  /** The position of each letter of `text`, for marking a part of it. */
  at: number[];
  isText: boolean;
}

function blocksOf(doc: RichNode): Block[] {
  const blocks: Block[] = [];
  schema.nodeFromJSON(doc).descendants((node: Node, pos, parent) => {
    if (!node.isTextblock && !node.isAtom) return true;
    if (node.isAtom || node.content.size) {
      let text = '';
      const at: number[] = [];
      node.forEach((child, offset) => {
        if (!child.isText) return;
        for (let i = 0; i < child.text!.length; i++) at.push(pos + 1 + offset + i);
        text += child.text;
      });
      blocks.push({ key: JSON.stringify([node, parent?.type.name, parent?.attrs.checked]), from: pos, to: pos + node.nodeSize, text, at, isText: node.isTextblock });
    }
    return false;
  });
  return blocks;
}

/** Which items of `a` and of `b` are the same, in order: the longest common subsequence. */
function common<T>(a: T[], b: T[]): [number, number][] {
  const table = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) pairs.push([i++, j++]);
    else if (table[i + 1][j] >= table[i][j + 1]) i++;
    else j++;
  }
  return pairs;
}

/** Past this many words in a paragraph, a changed one is marked whole. */
const MOST_WORDS = 1500;

interface Mark { from: number; to: number; isBlock: boolean }

/** What differs between two bodies: whole blocks, and the words within a block that was changed. */
function compare(before: RichNode | null, after: RichNode) {
  const left = before ? blocksOf(before) : [];
  const right = blocksOf(after);
  const marks = { left: [] as Mark[], right: [] as Mark[] };
  let count = 0;
  const whole = (side: Mark[], b: Block) => side.push({ from: b.from, to: b.to, isBlock: true });
  /** Marks the words that differ, in a block changed into another. */
  const words = (a: Block, b: Block) => {
    const split = (block: Block) => block.text.split(/(\s+)/).filter(Boolean);
    const [x, y] = [split(a), split(b)];
    if (x.length + y.length > MOST_WORDS || !a.isText || !b.isText || !a.text.trim() || !b.text.trim()) {
      whole(marks.left, a);
      whole(marks.right, b);
      return;
    }
    const same = common(x, y);
    const mark = (block: Block, parts: string[], kept: Set<number>, side: Mark[]) => {
      let offset = 0;
      parts.forEach((part, i) => {
        if (!kept.has(i) && part.trim()) side.push({ from: block.at[offset], to: block.at[offset + part.length - 1] + 1, isBlock: false });
        offset += part.length;
      });
    };
    mark(a, x, new Set(same.map(([i]) => i)), marks.left);
    mark(b, y, new Set(same.map(([, j]) => j)), marks.right);
    if (JSON.stringify(x) === JSON.stringify(y)) {
      // The same words with another look, such as bold or a checked box.
      whole(marks.left, a);
      whole(marks.right, b);
    }
  };

  const pairs = [...common(left.map((b) => b.key), right.map((b) => b.key)), [left.length, right.length]];
  let i = 0;
  let j = 0;
  for (const [nextI, nextJ] of pairs) {
    const gone = left.slice(i, nextI);
    const came = right.slice(j, nextJ);
    count += Math.max(gone.length, came.length);
    // Blocks changed in place pair up; the rest went away or came in whole.
    for (let k = 0; k < Math.max(gone.length, came.length); k++) {
      if (gone[k] && came[k]) words(gone[k], came[k]);
      else if (gone[k]) whole(marks.left, gone[k]);
      else whole(marks.right, came[k]);
    }
    i = nextI + 1;
    j = nextJ + 1;
  }
  return { ...marks, count };
}

/** A body to read, with its changes marked: on the left what went away, on the right what came in and by whom. */
function Page({ doc, marks, by }: { doc: RichNode; marks: Mark[]; by?: string }) {
  const side = by === undefined ? 'gone' : 'came';
  const title = by === undefined ? tr("이 뒤에 지워진 곳") : tr("{0} 님이 고친 곳", { 0: by });
  const editor = useEditor(
    {
      extensions: [
        ...bodyExtensions,
        Extension.create({
          name: 'changes',
          addProseMirrorPlugins: () => [
            new Plugin({
              props: {
                decorations: (s) =>
                  DecorationSet.create(
                    s.doc,
                    marks.map((m) =>
                      m.isBlock ? Decoration.node(m.from, m.to, { class: `${side} whole`, title }) : Decoration.inline(m.from, m.to, { class: side, title }),
                    ),
                  ),
              },
            }),
          ],
        }),
      ],
      content: doc,
      editable: false,
    },
    [JSON.stringify(doc), marks],
  );
  return <EditorContent editor={editor} className="prose" />;
}
