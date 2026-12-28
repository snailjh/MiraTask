import { t as tr, getLanguage } from './i18n.ts';
import { useAiEnabled } from './api.ts';
import type { EditorEvents } from '@tiptap/core';
import { Fragment, Slice, type Node } from '@tiptap/pm/model';
import { Selection, TextSelection } from '@tiptap/pm/state';
import { dropPoint } from '@tiptap/pm/transform';
import { BlockMath, InlineMath } from '@tiptap/extension-mathematics';
import { Placeholder } from '@tiptap/extensions';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { Collaboration } from '@tiptap/extension-collaboration';
import { CollaborationCaret } from '@tiptap/extension-collaboration-caret';
import { ySyncPluginKey, yUndoPluginKey } from '@tiptap/y-tiptap';
import { Ban, CircleCheck, Heading2, LetterB, List, ListChecks, Palette, Paperclip, Table, TextAlignCenter, TextAlignEnd, TextAlignStart } from 'lucide-react';
import { Fragment as Group, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Editor } from '@tiptap/core';
import type { RichNode } from '../../shared/richText.ts';
import { bodyWithSymbols } from '../../shared/symbols.ts';
import { isPicture, type FileInfo, type LabelColor, type User } from '../../shared/types.ts';
import { createAi } from './livenote/ai.ts';
import { AiButton, AiMenu } from './livenote/AiControls.tsx';
import { BlockPicker } from './livenote/BlockPicker.tsx';
import { type Alignment, bodyExtensions, KATEX, sharedBodyExtensions } from './livenote/extensions.ts';
import { caretOf, colorOf, savedBody, type SharedPage, UndoSteps, useSharedPage, usePeople } from './collab.ts';
import { MathEditor, type MathTarget } from './MathEditor.tsx';
import { EditorMentions, mentionColors, redrawMentions } from './Mentions.tsx';
import { Avatar, Swatches, toast } from './ui.tsx';
import { filesIn, hasFiles } from './uploads.ts';
import { htmlOfRows, rowsOfTabs, withoutWidths } from './pasteTable.ts';
import { bringPictures, hasOutsidePictures } from './pastePictures.ts';
import { takePendingTidy, TIDY_EVENT, type Tidy } from './tidy.ts';
import { takeBodyFocus } from './bodyFocus.ts';

const SAVE_DELAY = 600;
const TOOLS = 40; // px

const PLACEHOLDER = '본문을 입력하세요. @ 로 팀원을 언급하고, @@ 로 AI에게 요청할 수 있습니다.';

/** A body without the empty lines at its end. The editor adds one by itself, which is no reason to save. */
function trimmed(doc: Node): Node {
  let end = doc.childCount;
  while (end > 1 && doc.child(end - 1).type.name === 'paragraph' && !doc.child(end - 1).childCount) end--;
  return doc.copy(Fragment.from(doc.children.slice(0, end)));
}

type BodyProps = {
  value: RichNode | null;
  /** The card's title, which tells the AI what the card is about. */
  title: string;
  /** `session`: on a page written by many at once, the shared state the body is from. */
  onSave: (value: RichNode | null, session?: string) => Promise<unknown>;
  /** Leave out where there is nothing to attach files to. */
  onAttach?: (file: File) => Promise<FileInfo | null>;
  placeholder?: string;
  /** What the AI should know about the board. */
  guide?: () => string;
  users: User[];
  me: User;
  /** Only to read: the card is someone else's. */
  isReadOnly?: boolean;
  /** The card whose body this is, for the button on the strip that tidies it. */
  cardId?: number;
  /** A page of a board of documents, written by many at once. */
  isShared?: boolean;
};

/**
 * The card body. Saves shortly after typing stops, and right away when the editor closes. On a page of a board of
 * documents everyone on it writes at once, and the body saved is what they have come to.
 */
export function BodyEditor(props: BodyProps) {
  return props.isShared && props.cardId !== undefined ? <SharedBody {...props} cardId={props.cardId} /> : <Body {...props} />;
}

function SharedBody(props: BodyProps & { cardId: number }) {
  const { page, isSolo, key } = useSharedPage(props.cardId, props.me, !props.isReadOnly);
  // Nobody writing has opened it so: it reads as saved.
  if (isSolo) return <Body {...props} isReadOnly />;
  if (!page) return <section className="body-editor" data-section="body" aria-busy="true"><div className="body-area"><p className="muted body-loading">{tr("페이지를 여는 중입니다.")}</p></div></section>;
  return <Body key={key} {...props} shared={page} />;
}

/** Who else is writing or reading the page, and whether what was typed has not reached the server yet. */
function OnPage({ page, users }: { page: SharedPage; users: User[] }) {
  const people = usePeople(page);
  const isBehind = useSyncExternalStore(page.subscribe, () => page.isBehind);
  if (!people.length && !isBehind) return null;
  return (
    <div className="on-page" role="status">
      {isBehind && <span className="on-page-behind">{tr("연결이 끊겨 다시 보내는 중입니다")}</span>}
      {people.length > 0 && <span className="on-page-who">{tr("함께 보는 중")}</span>}
      {people.map((p) => {
        const user = users.find((u) => u.id === p.id);
        return <span key={p.id} className="on-page-person" title={p.name} style={{ '--ring': colorOf(p.id) } as React.CSSProperties}>{user ? <Avatar user={user} size={22} /> : p.name}</span>;
      })}
    </div>
  );
}

function Body(props: BodyProps & { shared?: SharedPage }) {
  const shared = props.shared;
  const value = JSON.stringify(props.value);
  const synced = useRef(value); // what the server has, or is about to have
  const dirty = useRef(false);
  const missed = useRef<string | null>(null); // a change by someone else that arrived while typing
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const aiEnabled = useAiEnabled('writing');
  const language = getLanguage();
  const latestAiEnabled = useRef(aiEnabled);
  latestAiEnabled.current = aiEnabled;
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });
  const catchUp = useRef(() => {});
  const [ai] = useState(() => createAi({ enabled: () => latestAiEnabled.current, title: () => latest.current.title, guide: () => latest.current.guide?.() ?? '', onIdle: () => catchUp.current() }));
  /** A formula that was pressed, being changed. */
  const [math, setMath] = useState<MathTarget | null>(null);
  const pressMath = (node: Node, pos: number, isBlock: boolean) => {
    if (latest.current.isReadOnly || ai.isBusy()) return;
    setMath({ pos, latex: String(node.attrs.latex ?? ''), isBlock });
  };
  /** Done once the page, as Yjs has it, is on screen: the first to open it puts the body in then. */
  const firstRender = useRef(() => {});
  const [extensions] = useState(() => [
    ...(shared ? sharedBodyExtensions : bodyExtensions).filter((e) => e.name !== 'blockMath' && e.name !== 'inlineMath'),
    ...(shared ? [
      Collaboration.configure({ document: shared.doc, field: 'default', onFirstRender: () => firstRender.current() }),
      UndoSteps,
      CollaborationCaret.configure({
        provider: { awareness: shared.awareness },
        user: { id: props.me.id, name: props.me.name, color: colorOf(props.me.id) },
        render: (person) => caretOf(person as { id?: number; name?: string; color: string }, latest.current.users),
      }),
    ] : []),
    // Pressed, a formula opens where it is changed.
    BlockMath.configure({ katexOptions: { ...KATEX, displayMode: true }, onClick: (node, pos) => pressMath(node, pos, true) }),
    InlineMath.configure({ katexOptions: KATEX, onClick: (node, pos) => pressMath(node, pos, false) }),
    Placeholder.configure({ placeholder: () => latest.current.placeholder ?? (latestAiEnabled.current ? tr(PLACEHOLDER) : tr("본문을 입력하세요. @ 로 팀원을 언급할 수 있습니다.")) }),
    mentionColors(() => latest.current),
    ai.extension,
  ]);
  const mentionKeys = useRef<((e: KeyboardEvent) => boolean) | null>(null);

  const editor = useEditor({
    extensions,
    editable: !props.isReadOnly && !shared?.seeding,
    // A shared page has its body from Yjs.
    content: shared ? undefined : props.value && bodyWithSymbols(props.value),
    editorProps: {
      // The tools lie over the top of the text while it scrolls.
      scrollThreshold: { top: TOOLS, right: 0, bottom: 0, left: 0 },
      scrollMargin: { top: TOOLS + 5, right: 5, bottom: 5, left: 5 },
      attributes: { 'aria-label': tr("본문"), role: 'textbox', 'aria-multiline': 'true' },
      handleKeyDown: (_view, e) => mentionKeys.current?.(e) ?? false,
      handleDrop: (view, e) => {
        if (!hasFiles(e) || !latest.current.onAttach) return false;
        e.preventDefault();
        const at = view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos ?? view.state.doc.content.size;
        void attach.current(filesIn(e.dataTransfer!), at);
        return true;
      },
      transformPasted: (slice, view) => {
        if (view.state.selection.$from.parent.type.spec.code || !slice.content.size) return slice;
        const json = slice.toJSON() as { content: RichNode[] };
        const pasted = Slice.fromJSON(view.state.schema, { ...json, content: json.content.map((n) => withoutWidths(bodyWithSymbols(n))) });
        // Into an empty line, a first paragraph that stands in the middle or right comes whole, and stays so.
        const { $from } = view.state.selection;
        const first = pasted.content.firstChild;
        if (pasted.openStart === 1 && first?.isTextblock && first.attrs.textAlign && $from.parent.isTextblock && !$from.parent.content.size) return new Slice(pasted.content, 0, pasted.openEnd);
        return pasted;
      },
      handlePaste: (view, e) => {
        // Cells copied as text alone, a tab between them, come in as a table: as HTML, they would be one anyway.
        const data = e.clipboardData;
        const rows = data && !data.types.includes('text/html') && !view.state.selection.$from.parent.type.spec.code ? rowsOfTabs(data.getData('text/plain')) : null;
        if (rows) {
          view.pasteHTML(htmlOfRows(rows));
          return true;
        }
        // Pictures of another site, as in an answer copied from ChatGPT, come in once they are among the card's files.
        const html = data?.getData('text/html');
        if (html && latest.current.onAttach && !view.state.selection.$from.parent.type.spec.code && hasOutsidePictures(html)) {
          void pasteWithPictures.current(html, view.state.selection.from, view.state.selection.to);
          return true;
        }
        // Office programs add a picture of what was copied; the text is what is wanted then.
        if (!latest.current.onAttach || !e.clipboardData?.files.length || e.clipboardData.getData('text/plain')) return false;
        void attach.current(filesIn(e.clipboardData), view.state.selection.to);
        return true;
      },
      handleDoubleClickOn: (_view, _pos, node) => {
        if (node.type.name !== 'image') return false;
        open(`/api/files/${node.attrs.file}`, '_blank', 'noreferrer');
        return true;
      },
      handleDOMEvents: {
        // The editor swallows Esc by default, which would leave no way out with the keyboard.
        keydown: (view, e) => {
          if (e.key !== 'Escape' || e.isComposing) return false;
          e.stopPropagation();
          if (mentionKeys.current?.(e) || ai.menuKey.current?.(e)) return true;
          if (ai.isPicking(view.state)) {
            ai.setPicking(view, false);
            return true;
          }
          (document.activeElement as HTMLElement | null)?.blur();
          return true;
        },
      },
    },
    onUpdate: ({ transaction }) => {
      // On a shared page, only what was typed here is saved from here; the others save what they typed.
      if (shared && (transaction.getMeta(ySyncPluginKey)?.isChangeOrigin || shared.seeding)) return;
      dirty.current = true;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => flush.current(), SAVE_DELAY);
    },
    onBlur: () => {
      flush.current();
      catchUp.current();
    },
  });

  /** Attaches files to the card, and puts the pictures among them into the text. */
  const attach = useRef(async (_files: File[], _at: number) => {});
  attach.current = async (files, at) => {
    // Typing may go on during the upload.
    const follow = ({ transaction }: EditorEvents['transaction']) => {
      at = transaction.mapping.map(at);
    };
    editor.on('transaction', follow);
    for (const file of files) {
      const info = await latest.current.onAttach!(file);
      if (!info || !isPicture(info.type) || editor.isDestroyed) continue;
      const { tr, schema, selection } = editor.state;
      const picture = schema.node('image', { file: info.id, name: info.name });
      const size = tr.doc.content.size;
      const place = dropPoint(tr.doc, Math.min(at, size), new Slice(Fragment.from(picture), 0, 0)) ?? size;
      const isHere = editor.isFocused && selection.empty && selection.from === at;
      tr.insert(place, picture);
      if (isHere) tr.setSelection(Selection.near(tr.doc.resolve(place + picture.nodeSize))).scrollIntoView();
      editor.view.dispatch(tr);
      at = isHere ? editor.state.selection.from : place + picture.nodeSize;
    }
    editor.off('transaction', follow);
  };
  /** Pastes what was copied where it was pasted, though typing went on while its pictures were sent. */
  const pasteWithPictures = useRef(async (_html: string, _from: number, _to: number) => {});
  pasteWithPictures.current = async (html, from, to) => {
    const follow = ({ transaction }: EditorEvents['transaction']) => {
      from = transaction.mapping.map(from, -1);
      to = Math.max(from, transaction.mapping.map(to));
    };
    editor.on('transaction', follow);
    const slow = setTimeout(() => toast(tr("그림을 카드 파일로 올리는 중입니다…")), 800);
    try {
      const brought = await bringPictures(html, latest.current.onAttach!);
      if (editor.isDestroyed) return;
      const { doc } = editor.state;
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.between(doc.resolve(Math.min(from, doc.content.size)), doc.resolve(Math.min(to, doc.content.size)))));
      editor.view.pasteHTML(brought.html);
      if (brought.missed) toast(tr("그림 {0}개는 원래 사이트에서 가져올 수 없어 빠졌습니다. 내려받아 넣어 주세요.", { 0: brought.missed }));
    } finally {
      clearTimeout(slow);
      editor.off('transaction', follow);
    }
  };
  const picker = useRef<HTMLInputElement>(null);

  const flush = useRef(() => {});
  flush.current = () => {
    clearTimeout(timer.current);
    if (!dirty.current) return;
    dirty.current = false;
    const next = editor.isEmpty && !editor.isActive('taskList') ? null : (editor.getJSON() as RichNode);
    const json = JSON.stringify(next);
    const saved = JSON.parse(synced.current || 'null') as RichNode | null;
    if (json === synced.current || (next && saved && trimmed(editor.schema.nodeFromJSON(saved)).eq(trimmed(editor.state.doc)))) {
      catchUp.current(); // nothing of our own stands against what others wrote meanwhile
      return;
    }
    missed.current = null; // the last save wins
    synced.current = json;
    latest.current.onSave(next, props.shared?.session ?? undefined).catch(() => {
      dirty.current = true; // tried again on the next edit or when leaving
      synced.current = '';
    });
  };

  const show = (json: string) => {
    missed.current = null;
    synced.current = json;
    const body = JSON.parse(json) as RichNode | null;
    editor.commands.setContent(body && bodyWithSymbols(body), { emitUpdate: false });
  };

  catchUp.current = () => {
    if (missed.current !== null && !editor.isFocused && !ai.isBusy()) show(missed.current);
  };

  useEffect(() => {
    if (shared) return; // what the others wrote comes in through Yjs
    if (value === synced.current) missed.current = null;
    else if (dirty.current || editor.isFocused || ai.isBusy()) missed.current = value;
    else show(value);
  }, [value]);

  useEffect(() => {
    const save = () => flush.current();
    addEventListener('beforeunload', save);
    return () => {
      removeEventListener('beforeunload', save);
      save();
    };
  }, []);

  useEffect(() => redrawMentions(editor), [props.users]);

  // A page that is being put into its shared state is written on once it is in: putting it in would stop the AI.
  // Asked for while it was still loading, from the title.
  useEffect(() => {
    if (takeBodyFocus() && !props.isReadOnly) editor.commands.focus();
  }, []);
  const isSeeding = useSyncExternalStore(shared?.subscribe ?? noSubscribe, () => !!shared?.seeding);
  useEffect(() => {
    if (props.cardId === undefined || props.isReadOnly || isSeeding) return;
    const onTidy = (e: Event) => {
      const { cardId, record } = (e as CustomEvent<Tidy>).detail;
      if (cardId !== props.cardId) return;
      e.preventDefault();
      void ai.rewrite(editor.view, record);
    };
    addEventListener(TIDY_EVENT, onTidy);
    const pending = takePendingTidy(props.cardId);
    if (pending) void ai.rewrite(editor.view, pending.record);
    return () => removeEventListener(TIDY_EVENT, onTidy);
  }, [props.cardId, props.isReadOnly, isSeeding]);

  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      check: e.isActive('taskList'),
      bullet: e.isActive('bulletList'),
      heading: e.isActive('heading'),
      align: ((e.isActive('heading') ? e.getAttributes('heading') : e.getAttributes('paragraph')).textAlign ?? 'left') as Alignment,
      bold: e.isActive('bold'),
      table: e.isActive('table'),
      canMerge: e.can().mergeCells(),
      canSplit: e.can().splitCell(),
      colored: e.isActive('textColor') || e.isActive('highlight'),
      picking: ai.isPicking(e.state),
    }),
  });

  /** `how`: when it cannot be used now, what to do so that it can; it stays to be read, not taken away. */
  const tool = (label: string, on: boolean, run: () => void, children: ReactNode, how?: string) => (
    <button
      type="button"
      aria-label={label}
      title={how ?? label}
      aria-pressed={on}
      aria-disabled={how ? true : undefined}
      onMouseDown={(e) => e.preventDefault()} // keeps the text selection
      onClick={how ? undefined : run}
    >
      {children}
    </button>
  );

  useEffect(() => {
    if (!aiEnabled) ai.disable();
    editor.view.dispatch(editor.state.tr);
  }, [editor, aiEnabled, ai, language]);

  useEffect(() => {
    editor.setEditable(!props.isReadOnly && !isSeeding);
  }, [editor, props.isReadOnly, isSeeding]);

  firstRender.current = () => {
    if (!shared?.seeding) return;
    void (async () => {
      // As the server has it now, not as the screen had it: another way may have written it meanwhile.
      const body = await savedBody(shared.cardId);
      if (editor.isDestroyed) return;
      editor.commands.setContent(body && bodyWithSymbols(body), { emitUpdate: false });
      synced.current = JSON.stringify(body);
      yUndoPluginKey.getState(editor.state)?.undoManager.clear(); // putting it in is no change to take back
      await shared.seed();
    })().catch(() => {});
  };

  return (
    <section className="body-editor" data-section="body" data-read-only={props.isReadOnly || undefined}>
      <div className="body-tools" hidden={props.isReadOnly} role="toolbar" aria-label={tr("본문 서식")} data-shown={active.picking || undefined}>
        {tool(tr("제목"), active.heading, () => editor.chain().focus().toggleHeading({ level: 2 }).run(), <Heading2 size={16} />)}
        {tool(tr("굵게"), active.bold, () => editor.chain().focus().toggleBold().run(), <LetterB size={16} />)}
        {tool(tr("글머리 목록"), active.bullet, () => editor.chain().focus().toggleBulletList().run(), <List size={16} />)}
        {tool(tr("체크리스트"), active.check, () => editor.chain().focus().toggleTaskList().run(), <ListChecks size={16} />)}
        {([['left', tr("왼쪽 정렬"), TextAlignStart], ['center', tr("가운데 정렬"), TextAlignCenter], ['right', tr("오른쪽 정렬"), TextAlignEnd]] as const).map(([align, label, Icon]) => (
          <Group key={align}>{tool(label, active.align === align, () => editor.chain().focus().setTextAlign(align).run(), <Icon size={16} />)}</Group>
        ))}
        <ColorTool editor={editor} isTable={active.table} isColored={active.colored} />
        {active.table ? (
          <>
            {tool(tr("아래에 행 추가"), false, () => editor.chain().focus().addRowAfter().run(), tr("행+"))}
            {tool(tr("오른쪽에 열 추가"), false, () => editor.chain().focus().addColumnAfter().run(), tr("열+"))}
            {tool(tr("행 삭제"), false, () => editor.chain().focus().deleteRow().run(), tr("행−"))}
            {tool(tr("열 삭제"), false, () => editor.chain().focus().deleteColumn().run(), tr("열−"))}
            {tool(tr("셀 합치기"), false, () => editor.chain().focus().mergeCells().run(), tr("합치기"), active.canMerge ? undefined : tr("셀 합치기: 합칠 셀들을 끌어서 고르세요"))}
            {tool(tr("셀 나누기"), false, () => editor.chain().focus().splitCell().run(), tr("나누기"), active.canSplit ? undefined : tr("셀 나누기: 합친 셀 안을 누르세요"))}
            {tool(tr("표 삭제"), false, () => editor.chain().focus().deleteTable().run(), tr("표 삭제"))}
          </>
        ) : (
          tool(tr("표"), false, () => editor.chain().focus().insertTable({ rows: 3, cols: 3 }).run(), <Table size={16} />)
        )}
        {props.onAttach && tool(tr("파일 첨부"), false, () => picker.current!.click(), <Paperclip size={16} />)}
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          aria-label={tr("첨부할 파일")}
          onChange={(e) => {
            void attach.current([...e.target.files!], editor.state.selection.to);
            e.target.value = ''; // so the same file can be chosen again
          }}
        />
        {tool(tr("블록 선택"), active.picking, () => ai.setPicking(editor.view, !active.picking), <CircleCheck size={16} />)}
        {aiEnabled && <AiButton onClick={() => { editor.commands.focus(); ai.begin(editor.view); }} watchFace={ai.watchFace} />}
      </div>
      {shared && <OnPage page={shared} users={props.users} />}
      <div className="body-area">
        <EditorContent editor={editor} className="body-text" />
        {math && <MathEditor editor={editor} target={math} onClose={() => setMath(null)} />}
        {aiEnabled && <AiMenu editor={editor} ai={ai} />}
        <EditorMentions editor={editor} users={props.users} me={props.me} isRequest={() => ai.isInCommand(editor.state)} keys={mentionKeys} />
        <BlockPicker editor={editor} ai={ai} />
      </div>
    </section>
  );
}

const noSubscribe = () => () => {};

type Paint = { label: string; value: LabelColor | null; set: (color: LabelColor | null) => void };

/** Colors for letters, behind letters, and table cells. The text keeps its selection while one is picked. */
function ColorTool({ editor, isTable, isColored }: { editor: Editor; isTable: boolean; isColored: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as globalThis.Node) && setOpen(false);
    const onBlur = () => setOpen(false);
    document.addEventListener('pointerdown', onDown);
    editor.on('blur', onBlur);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      editor.off('blur', onBlur);
    };
  }, [open, editor]);

  const mark = (name: 'textColor' | 'highlight') => (color: LabelColor | null) => {
    const chain = editor.chain().focus();
    (color ? chain.setMark(name, { color }) : chain.unsetMark(name)).run();
  };
  const paints: Paint[] = [
    { label: tr("글자 색"), value: editor.getAttributes('textColor').color ?? null, set: mark('textColor') },
    { label: tr("글자 배경"), value: editor.getAttributes('highlight').color ?? null, set: mark('highlight') },
    ...(isTable ? [{ label: tr("셀 배경"), value: editor.getAttributes('tableCell').fill ?? editor.getAttributes('tableHeader').fill ?? null, set: (color: LabelColor | null) => editor.chain().focus().setCellAttribute('fill', color).run() }] : []),
  ];
  return (
    <span className="color-tool" ref={ref}>
      <button
        type="button"
        aria-label={tr("색")}
        title={tr("색")}
        aria-expanded={open}
        aria-pressed={isColored}
        onMouseDown={(e) => e.preventDefault()} // keeps the text selection
        onClick={() => setOpen(!open)}
      >
        <Palette size={16} />
      </button>
      {open && (
        <div
          className="menu-panel color-panel"
          onMouseDown={(e) => e.preventDefault()}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            setOpen(false);
            editor.commands.focus();
          }}
        >
          {paints.map((p) => (
            <div key={p.label} className="color-row">
              <small>{p.label}</small>
              <Swatches label={p.label} value={p.value} onPick={(c) => { p.set(c); setOpen(false); }} />
              <button type="button" className="swatch-none" aria-label={tr("{0} 없애기", { 0: p.label })} title={tr("없애기")} disabled={!p.value} onClick={() => { p.set(null); setOpen(false); }}>
                <Ban size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
    </span>
  );
}
