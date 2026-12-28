import { t as translate, messages } from '../i18n.ts';
// Runs @@ commands inside the editor: colors them, streams the answer below, then puts it in their place.
import { Extension } from '@tiptap/core';
import { closeHistory as closeOwnHistory } from '@tiptap/pm/history';
import { DOMSerializer, Fragment, Slice, type Node } from '@tiptap/pm/model';
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import { toast } from '../ui.tsx';
import { blocksOf, followBlocks, pickedContent, placeBelow, referTo, removeBlocks, replaceBlocks, sectionOf, type Range, type Reference } from './blocks.ts';
import { hasNoNumbers, unknownNumbers } from './chart.ts';
import { askAi } from './client.ts';
import { commandMenu, directiveIndex, parseDirective, type CommandMenu, type Directive } from './commands.ts';
import { drawDiagram } from './diagram.ts';
import { toBlocks, toMarkdown } from './markdown.ts';
import { miraFace, setMira, type Expression, type FaceState } from './mira.ts';
import { buildPrompt, repairPrompt, RESULT_SYSTEM, resultPrompt, SYSTEM_PROMPT, TIDY_MAX, TIDY_SYSTEM, tidyPrompt, withCardLinks } from './prompts.ts';
import { extrasOf, levelHeadings, lostNumbers, plainSymbols, withoutPictures, withoutTitle, withPictures } from './tidy.ts';

const SILENCE_LIMIT = 180_000; // loading a large model can take minutes
/** How long MIRA shows that it took the request before it thinks, and how long it smiles or shakes its head after. */
const ATTENTIVE_TIME = 1200;
const DONE_TIME = 2400;
const FAILED_TIME = 3500;
const PREVIEW_INTERVAL = 120;
const THOUGHT_LINES = 5;
const CURSOR = ''; // a private-use character, so Markdown leaves it alone

/** A command in the document: from @@ to the end of its paragraph. */
interface Found extends Range {
  /** What follows @@. */
  rest: string;
  parsed: Directive;
}
interface Run extends Range {
  id: number;
  text: string;
  box: HTMLElement;
  /** The whole body is being written again. Its box stands above it, and any change to it takes the request back. */
  isWhole?: boolean;
}
interface State {
  found: Found[];
  /** The text or blocks the request is about. */
  reference: Reference | null;
  /** Blocks are being picked one by one. They stay picked without a command. */
  picking: boolean;
  /** Where the last command the cursor was in starts. Blocks may be chosen away from it. */
  anchor: number | null;
  /** "추가" was chosen for that text. It is not written out, so it is kept here. */
  appended: boolean;
  run: Run | null;
  /** The last request was taken back by what someone else wrote at the same time, on a page written by many. */
  stopped: boolean;
  decorations: DecorationSet;
}
type Meta = Partial<Pick<State, 'reference' | 'picking' | 'appended' | 'run'>>;

let nextRun = 1;
/** What 본문 정리 is, for the box and MIRA: writing that replaces what is there. */
const TIDY: Directive = messages({ valid: true, kind: 'text', subtype: null, action: 'replace', deep: false, request: '본문 정리' });
const DIAGRAM: Directive = { ...TIDY, kind: 'diagram', action: 'append', request: '' };
const key = new PluginKey<State>('ai');
const setMeta = (tr: Transaction, meta: Meta) => tr.setMeta(key, meta);
/** Set on a step that undo is to take back on its own: the editor's history, or that of a page written by many, ends its step there. */
export const CLOSE_UNDO = 'closeUndo';
const closeHistory = (tr: Transaction) => closeOwnHistory(tr).setMeta(CLOSE_UNDO, true);
/** A change that came from someone else on a page written by many at once. */
const isFromOthers = (tr: Transaction) => !!tr.getMeta(ySyncPluginKey)?.isChangeOrigin;
const textOf = (node: Node) => node.textBetween(0, node.content.size, '\n', (leaf) => (leaf.type.name === 'hardBreak' ? '\n' : ' '));

function findCommands(doc: Node): Found[] {
  const found: Found[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'table' || node.type.name === 'codeBlock') return false;
    if (node.type.name !== 'paragraph') return true;
    const text = textOf(node);
    const at = directiveIndex(text, (i) => !!node.nodeAt(i)?.marks.some((m) => m.type.name === 'code'));
    if (at >= 0) {
      const rest = text.slice(at + 2);
      found.push({ from: pos + 1 + at, to: pos + 1 + text.length, rest, parsed: parseDirective(rest) });
    }
    return false;
  });
  return found;
}

function decorate(doc: Node, { found, reference, run }: Omit<State, 'decorations'>): DecorationSet {
  const list: Decoration[] = [];
  for (const { from, to, rest, parsed } of found) {
    if (!parsed.valid && rest !== '.') continue;
    const kind = parsed.deep && parsed.kind === 'text' ? 'deep' : parsed.kind;
    const path = rest.startsWith('.') ? /^\S+/.exec(rest)![0].length : 0;
    list.push(Decoration.inline(from, to, { class: 'ai-directive', 'data-kind': kind }));
    list.push(Decoration.inline(from, from + 2 + path, { class: 'ai-command' }));
  }
  for (const { from, to } of reference?.ranges ?? []) {
    const deco = { class: 'ai-reference' };
    if (!reference!.isBlocks) list.push(Decoration.inline(from, to, deco));
    else if (!found.some((f) => f.from > from && f.to < to)) list.push(Decoration.node(from, to, deco));
    else {
      // The request is written inside the block: mark the rest of it.
      doc.nodeAt(from)!.forEach((child, offset) => {
        const at = from + 1 + offset;
        const end = at + child.nodeSize;
        if (child.isBlock && !found.some((f) => f.from > at && f.to < end)) list.push(Decoration.node(at, end, deco));
      });
    }
  }
  if (run) {
    const below = run.isWhole ? 0 : doc.resolve(run.to).after();
    list.push(Decoration.widget(below, run.box, { key: `run-${run.id}`, side: -1, ignoreSelection: true, stopEvent: () => true }));
  }
  return DecorationSet.create(doc, list);
}

/** The prop MIRA holds for a command. */
const propOf = ({ kind, subtype, deep }: Directive) => (subtype ? `${kind}-${subtype}` : kind === 'text' && deep ? 'deep' : kind);

/** The box below a running command: MIRA's face, what is happening, and the answer so far. `onFace` hears each look of the face. */
function createBox(directive: Directive, onCancel: () => void, onFace: (face: FaceState) => void) {
  const { deep } = directive;
  const prop = propOf(directive);
  const el = document.createElement('div');
  el.className = 'ai-run';
  el.dataset.kind = prop.split('-')[0];
  el.contentEditable = 'false';
  const face = miraFace({ expression: 'attentive', prop, deep });
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const time = document.createElement('span');
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = translate("취소 (Esc)");
  cancel.addEventListener('mousedown', (e) => e.preventDefault());
  cancel.addEventListener('click', onCancel);
  const head = document.createElement('div');
  head.className = 'ai-run-head';
  head.append(face, status, time, cancel);
  // A window on the last few lines. It moves on by whole lines: the one being written stays out of sight below until it is full.
  const thoughts = document.createElement('div');
  thoughts.className = 'ai-thoughts';
  const lines = document.createElement('div');
  let line = ''; // as the model writes it
  let paragraph: HTMLElement | null = null; // that shows it
  const preview = document.createElement('div');
  preview.className = 'ai-preview';
  el.append(head, thoughts, preview);

  const started = Date.now();
  const timer = setInterval(() => (time.textContent = translate("{0}초", { 0: Math.round((Date.now() - started) / 1000) })), 1000);
  return {
    el,
    set(expression: Expression, text: string) {
      if (status.textContent === text) return;
      status.textContent = text;
      setMira(face, { expression, prop, deep });
      onFace({ expression, prop, deep });
    },
    think(part: string) {
      if (!lines.isConnected) thoughts.append(lines);
      for (const [i, piece] of part.split('\n').entries()) {
        if (i) {
          line = '';
          paragraph = null;
        }
        line += piece;
        const text = line.replace(/\*\*|`|^\s*(?:#+|[*-])\s+/g, '').trim();
        if (!text) continue;
        if (!paragraph) lines.append((paragraph = document.createElement('p')));
        paragraph.textContent = text;
      }
      const height = parseFloat(getComputedStyle(thoughts).lineHeight);
      const count = Math.max(1, Math.round(lines.offsetHeight / height) - 1);
      thoughts.style.height = `${Math.min(count, THOUGHT_LINES) * height}px`;
      lines.style.transform = `translateY(${Math.min(0, THOUGHT_LINES - count) * height}px)`;
      thoughts.toggleAttribute('data-full', count > THOUGHT_LINES);
    },
    show(blocks: Node[]) {
      thoughts.textContent = '';
      if (!blocks.length) return;
      preview.replaceChildren(DOMSerializer.fromSchema(blocks[0].type.schema).serializeFragment(Fragment.from(blocks)));
    },
    stop: () => clearInterval(timer),
    fail(message: string) {
      el.classList.add('is-failed');
      this.set('conflict', translate("{0} Enter를 누르면 다시 시도합니다.", { 0: message }));
      cancel.textContent = translate("닫기");
      time.textContent = '';
      thoughts.textContent = '';
      preview.replaceChildren();
    },
  };
}

/** Takes the command out of the document and returns where its reference is then. It may have been written inside it. */
function takeOut(tr: Transaction, command: Range, reference: Reference | null): Reference | null {
  const start = tr.steps.length;
  const $at = tr.doc.resolve(command.from);
  const container = $at.node($at.depth - 1);
  const index = $at.index($at.depth - 1);
  const isWhole = !$at.parent.textBetween(0, $at.parentOffset, ' ', ' ').trim();
  if (isWhole && container.childCount === 1 && $at.depth > 1) {
    // The command is all there is in a list item.
    removeBlocks(tr, [{ from: $at.before($at.depth - 1), to: $at.after($at.depth - 1) }]);
  } else if (isWhole && container.canReplace(index, index + 1)) tr.delete($at.before(), $at.after());
  else tr.delete(command.from, command.to);

  const map = tr.mapping.slice(start);
  const ranges = (reference?.ranges ?? []).map((r) => ({ from: map.map(r.from, 1), to: map.map(r.to, -1) })).filter((r) => r.from < r.to);
  return ranges.length ? { isBlocks: reference!.isBlocks, ranges } : null;
}

const referenceDoc = (doc: Node, { isBlocks, ranges }: Reference) =>
  isBlocks ? doc.copy(pickedContent(doc, ranges)) : doc.cut(ranges[0].from, ranges[0].to);

/** Puts the answer where the command was, in one step that a single undo takes back. */
function place(state: EditorState, run: Range, reference: Reference | null, blocks: Node[]): Transaction {
  let tr = closeHistory(state.tr);
  const $at = state.doc.resolve(run.from);
  const paragraph: Range = { from: $at.before(), to: $at.after() };
  const isWhole = !$at.parent.textBetween(0, $at.parentOffset, ' ', ' ').trim();
  const index = $at.index($at.depth - 1);
  const container = $at.node($at.depth - 1);
  const follow = state.selection.from >= run.from && state.selection.to <= run.to;
  const [first, ...others] = blocks;
  const isSentence = first.type.name === 'paragraph' && !others.length;
  let end: number;

  const target = reference && takeOut(tr, run, reference);
  if (!target) tr = closeHistory(state.tr); // what was to be replaced is gone: write it here
  if (target) {
    const { ranges } = target;
    const [{ from, to }] = ranges;
    if (target.isBlocks) end = replaceBlocks(tr, ranges, blocks);
    else {
      const size = tr.doc.content.size;
      const $from = tr.doc.resolve(from);
      if (isSentence && $from.sameParent(tr.doc.resolve(to))) tr.replaceWith(from, to, first.content);
      else tr.replaceRange(from, to, new Slice(Fragment.from(blocks), 0, 0));
      end = to + tr.doc.content.size - size;
    }
  } else if (isWhole && container.childCount === 1 && !others.length && first.type === $at.node($at.depth - 2)?.type) {
    // A list written from inside an item of the same kind of list: its items take this one's place.
    const item = $at.depth - 1;
    tr.replaceWith($at.before(item), $at.after(item), first.content);
    end = $at.before(item) + first.content.size;
  } else if (isWhole && container.canReplace(index, index + 1, Fragment.from(blocks))) {
    tr.replaceWith(paragraph.from, paragraph.to, blocks);
    end = tr.mapping.map(paragraph.to);
  } else {
    // There is text before the command, or it sits in a list item: go on from there.
    const inline = first.type.name === 'paragraph' ? first.content : Fragment.empty;
    tr.replaceWith(run.from, run.to, inline);
    end = run.from + inline.size;
    const below = inline.size ? others : blocks;
    if (below.length) {
      const after = tr.doc.resolve(run.from).after();
      tr.insert(after, below);
      end = after + Fragment.from(below).size;
    }
  }
  if (follow) {
    const $end = tr.doc.resolve(Math.min(end, tr.doc.content.size));
    const last = blocks.at(-1)!;
    // After a picture or table, go on below it rather than inside.
    const isBox = last.type.name === 'codeBlock' || last.type.name === 'table';
    if (isBox && $end.depth === 0 && !$end.nodeAfter) tr.insert($end.pos, state.schema.node('paragraph'));
    tr.setSelection(Selection.near(tr.doc.resolve($end.pos), isBox ? 1 : -1)).scrollIntoView();
  }
  return setMeta(tr, { run: null, reference: null, picking: false });
}

export type Ai = ReturnType<typeof createAi>;

/** `title` is the card's title, `guide` what is agreed on for its board. `onIdle` runs whenever the model stops working. */
export function createAi(hooks: { enabled?: () => boolean; title: () => string; guide: () => string; onIdle: () => void }) {
  const enabled = () => hooks.enabled?.() !== false;
  let active: AbortController | null = null;
  let dismissed: string | null = null; // the command whose menu was closed with Esc
  let held: EditorState | null = null; // an @ typed over a selection, kept back until the next key tells what it is for
  const menuKey: { current: ((e: KeyboardEvent) => boolean) | null } = { current: null };

  // MIRA on the toolbar follows the AI as in LiveNote (admin-mira.js). It waits blinking, holds the prop of the command
  // on the cursor's line, and shows each run: the request taken, thinking, writing, then a smile or a shake of the head.
  const watchers = new Set<(face: FaceState) => void>();
  let face: FaceState = { expression: 'idle' };
  let after: ReturnType<typeof setTimeout> | undefined; // until the face goes back to waiting
  let ready: string | null = null; // the command whose prop it holds
  const showFace = (next: FaceState) => {
    clearTimeout(after);
    after = undefined;
    face = next;
    for (const watch of watchers) watch(next);
  };
  const endFace = (next: FaceState, ms: number) => {
    showFace(next);
    ready = null;
    after = setTimeout(() => showFace({ expression: 'idle' }), ms);
  };
  /** A run's face. It thinks after a moment even before the model shows its thoughts. */
  let pondering: ReturnType<typeof setTimeout> | undefined;
  const runFace = (next: FaceState) => {
    clearTimeout(pondering);
    showFace(next);
    if (next.expression === 'attentive') pondering = setTimeout(() => active && face.expression === 'attentive' && showFace({ ...next, expression: 'thinking' }), ATTENTIVE_TIME);
  };
  const holdProp = (view: EditorView) => {
    if (active || after) return;
    const command = view.hasFocus() ? commandAt(view.state) : undefined;
    const directive = command?.parsed.valid ? command.parsed : null;
    const wanted = directive && `${propOf(directive)} ${directive.deep}`;
    if (wanted === ready) return;
    ready = wanted;
    showFace(directive ? { expression: 'attentive', prop: propOf(directive), deep: directive.deep } : { expression: 'idle' });
  };

  const commandAt = (state: EditorState) => {
    const { selection } = state;
    if (!selection.empty) return undefined;
    return key.getState(state)?.found.find((f) => selection.from >= f.from + 2 && selection.from <= f.to);
  };

  /** The command that is still being written, even when the cursor has left it. */
  const openCommand = (state: EditorState) => {
    const { found, anchor, run } = key.getState(state)!;
    return run ? undefined : found.find((f) => f.from === anchor);
  };

  /** Adds a line below what the request is about. */
  const writeBelow = (tr: Transaction, { isBlocks, ranges }: Reference, text: string, meta: Meta) => {
    const below = placeBelow(tr.doc, { isBlocks, ranges });
    const { schema } = tr.doc.type;
    const line = schema.node('paragraph', null, schema.text(text));
    tr.insert(below, line);
    tr.setSelection(TextSelection.create(tr.doc, below + 1 + text.length));
    // A list item grows by the line written inside it.
    const grown = ranges.map(({ from, to }) => ({ from, to: to > below ? to + line.nodeSize : to }));
    return setMeta(tr.scrollIntoView(), { ...meta, reference: { isBlocks, ranges: grown } });
  };
  /** Adds an @@ line below the selected text and remembers the selection. */
  const refer = (tr: Transaction, selection: Selection, commands: Range[]) => {
    const reference = referTo(tr.doc, selection, commands);
    return reference ? writeBelow(tr, reference, '@@', { picking: false, appended: false }) : null;
  };

  /** An @ over a selection waits for the next key, so the text stays where it is. */
  function typeAt(view: EditorView, e: Event): boolean {
    const { state } = view;
    if (state.selection.empty) return false;
    const isSecond = held?.doc === state.doc && held.selection.eq(state.selection);
    const asked = isSecond ? refer(state.tr, state.selection, key.getState(state)!.found) : null;
    held = isSecond ? null : state;
    if (isSecond && !asked) return false;
    if (asked) view.dispatch(asked);
    e.preventDefault();
    return true;
  }
  /** It was an ordinary @ after all. */
  function releaseAt(view: EditorView) {
    const { state } = view;
    if (held?.doc === state.doc && held.selection.eq(state.selection)) view.dispatch(state.tr.insertText('@', state.selection.from, state.selection.to));
    held = null;
  }

  async function start(view: EditorView, command: Found) {
    if (!enabled()) return;
    const { state } = view;
    const rest = state.tr; // the document without the command
    const reference = takeOut(rest, command, key.getState(state)!.reference);
    const { parsed } = command;
    if (active) return toast(translate("AI가 아직 쓰고 있습니다. 끝난 뒤에 다시 요청해 주세요."));
    if (parsed.kind === 'text' && !parsed.request) return toast(translate("@@ 뒤에 요청을 적어 주세요."));
    if (parsed.action === 'replace' && !reference) return toast(translate("바꿀 내용을 먼저 선택해 주세요. 글을 끌거나 블록 왼쪽의 동그라미를 누르면 됩니다."));

    const marked = state.tr.insertText(CURSOR, command.from, command.to).doc;
    const [before, after = ''] = toMarkdown(marked).split(CURSOR);
    const selected = reference && toMarkdown(referenceDoc(rest.doc, reference));
    const prompt = buildPrompt({ directive: parsed, title: hooks.title(), guide: hooks.guide(), before, after, reference: selected });
    const source = `${hooks.title()}\n${parsed.request}\n${selected ?? `${before}\n${after}`}`;
    if (parsed.kind === 'chart' && hasNoNumbers(source)) return toast(translate("차트로 만들 숫자가 없습니다. 본문이나 요청에 숫자를 적어 주세요."));

    const controller = (active = new AbortController());
    const clear = () => {
      if (!view.isDestroyed) view.dispatch(setMeta(view.state.tr, { run: null }));
    };
    const box = createBox(parsed, () => (active === controller ? controller.abort() : clear()), runFace);
    const text = `@@${command.rest}`;
    view.dispatch(setMeta(state.tr, { run: { id: nextRun++, from: command.from, to: command.to, text, box: box.el } }));
    box.set('attentive', translate("요청을 보냈어요"));
    box.el.scrollIntoView({ block: 'nearest' });

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      e.stopPropagation();
      controller.abort();
    };
    document.addEventListener('keydown', onKey, true);

    let answer = '';
    let isCut = false;
    let silent = false;
    let drawing: ReturnType<typeof setTimeout> | undefined;
    const silence = setTimeout(() => {
      silent = true;
      controller.abort();
    }, SILENCE_LIMIT);
    /** A heading that was selected still stands above the answer, so the answer must not begin with it again. */
    const answerBlocks = () => {
      const blocks = toBlocks(answer, parsed, state.schema);
      const isRepeated = parsed.action === 'append' && blocks.length > 1 && blocks[0].type.name === 'heading' && blocks[0].textContent.trim() === selected?.replace(/^#+ /, '').trim();
      return isRepeated ? blocks.slice(1) : blocks;
    };

    let isFirst = true;
    const draw = () => {
      drawing = undefined;
      box.show(answerBlocks());
      if (isFirst) box.el.scrollIntoView({ block: 'nearest' });
      isFirst = false;
    };

    const ask = (message: string, deep: boolean) =>
      askAi(
        { system: SYSTEM_PROMPT, prompt: message, deep, feature: 'writing' },
        {
          thought(part) {
            clearTimeout(silence);
            if (answer) return;
            box.set('thinking', translate("생각하고 있어요"));
            box.think(part);
          },
          text(part) {
            clearTimeout(silence);
            answer += part;
            box.set('open', translate("쓰고 있어요"));
            drawing ??= setTimeout(draw, PREVIEW_INTERVAL);
          },
          cut: () => (isCut = true),
        },
        controller.signal,
      );
    /** Why the diagram in the answer cannot be drawn, if there is one. */
    const findProblem = async () => {
      const [block] = toBlocks(answer, parsed, state.schema);
      if (block?.type.name !== 'codeBlock') return null;
      return drawDiagram(block.textContent).then(() => null, (e) => ({ code: block.textContent, reason: String(e?.message ?? e) }));
    };

    let problem: string | null = null;
    try {
      await ask(prompt, parsed.deep);
      const broken = parsed.kind === 'diagram' && (await findProblem());
      if (broken) {
        const first = answer;
        answer = '';
        box.set('thinking', translate("그림을 고치고 있어요"));
        await ask(repairPrompt(broken.code, broken.reason, parsed.subtype), false).catch(() => {});
        controller.signal.throwIfAborted();
        const isDrawing = toBlocks(answer, parsed, state.schema)[0]?.type.name === 'codeBlock';
        if (!isDrawing || (await findProblem())) answer = first;
      }
    } catch (e) {
      if (silent) problem = translate("AI가 오랫동안 답하지 않았습니다.");
      else if (!controller.signal.aborted) problem = e instanceof Error ? e.message : String(e);
    } finally {
      clearTimeout(silence);
      clearTimeout(drawing);
      document.removeEventListener('keydown', onKey, true);
      box.stop();
      active = null;
    }

    clearTimeout(pondering);
    const done = { prop: propOf(parsed), deep: parsed.deep };
    if (!view.isDestroyed) {
      const now = key.getState(view.state)!;
      if (controller.signal.aborted && !problem) {
        clear();
        endFace({ expression: 'idle' }, 0);
        if (now.stopped) toast(translate("다른 사람이 요청한 줄을 고쳐서 AI 요청을 멈췄습니다. 다시 요청해 주세요."));
      } else {
        const blocks = problem ? [] : answerBlocks();
        if (!blocks.length) {
          box.fail(problem ?? translate("AI가 빈 답을 보냈습니다."));
          endFace({ ...done, expression: 'conflict' }, FAILED_TIME);
        } else if (now.run) {
          endFace({ ...done, expression: 'happy' }, DONE_TIME);
          view.dispatch(place(view.state, now.run, parsed.action === 'replace' ? now.reference : null, blocks));
          view.dispatch(closeHistory(view.state.tr)); // what is typed next is undone separately
          const made = parsed.kind === 'chart' ? unknownNumbers(blocks[0].textContent, source) : [];
          if (made.length) toast(translate("본문에 없는 숫자가 차트에 있습니다. 맞는지 확인해 주세요: {0}", { 0: made.slice(0, 5).join(', ') }));
          if (isCut) toast(translate("답이 길어서 중간에 끊겼습니다. 이어서 쓰려면 다시 요청해 주세요."));
        }
      }
      hooks.onIdle();
    }
  }

  /**
   * 본문 정리: the whole body written again, then charts and diagrams added where it calls for them. With `record`, the
   * body is written instead from what is given, such as the record of a board whose work is over.
   */
  async function rewrite(view: EditorView, record?: string) {
    if (!enabled()) return;
    if (active) return toast(translate("AI가 아직 쓰고 있습니다. 끝난 뒤에 다시 요청해 주세요."));
    const { state } = view;
    const { schema } = state;
    const { doc: seen, pictures } = withoutPictures(state.doc);
    const body = toMarkdown(seen).trim();
    if (record === undefined && !body) return toast(translate("정리할 본문이 없습니다."));
    if (record === undefined && body.length > TIDY_MAX) return toast(translate("본문이 길어 한 번에 정리할 수 없습니다. 블록을 골라 @@로 나눠서 정리해 주세요."));
    const title = hooks.title();
    const guide = hooks.guide();

    const controller = (active = new AbortController());
    const clear = () => {
      if (!view.isDestroyed) view.dispatch(setMeta(view.state.tr, { run: null }));
    };
    const box = createBox(TIDY, () => (active === controller ? controller.abort() : clear()), runFace);
    view.dispatch(setMeta(state.tr, { run: { id: nextRun++, from: 0, to: 0, text: '', box: box.el, isWhole: true } }));
    box.set('attentive', record === undefined ? translate("본문을 정리해 달라고 했어요") : translate("보드 기록으로 결과 문서를 써 달라고 했어요"));
    box.el.scrollIntoView({ block: 'nearest' });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      e.stopPropagation();
      controller.abort();
    };
    document.addEventListener('keydown', onKey, true);
    let silent = false;
    let silence: ReturnType<typeof setTimeout> | undefined;
    const wait = () => {
      clearTimeout(silence);
      silence = setTimeout(() => ((silent = true), controller.abort()), SILENCE_LIMIT);
    };

    /** Asks the model; `onText` hears the answer so far. */
    const ask = async (system: string, prompt: string, onText?: (answer: string) => void) => {
      let answer = '';
      let isCut = false;
      wait();
      await askAi(
        { system, prompt, deep: false, feature: 'writing' },
        {
          thought(part) {
            wait();
            if (answer || onText === undefined) return;
            box.set('thinking', translate("생각하고 있어요"));
            box.think(part);
          },
          text(part) {
            wait();
            answer += part;
            onText?.(answer);
          },
          cut: () => (isCut = true),
        },
        controller.signal,
      );
      return { answer, isCut };
    };
    const blocksOfAnswer = (answer: string) => {
      const written = record === undefined ? answer : withCardLinks(answer, record);
      return toBlocks(levelHeadings(withoutTitle(plainSymbols(written), title)), TIDY, schema);
    };
    /** A flowchart of the steps, or null when none that can be drawn comes back. */
    const diagramOf = async (source: Node[]) => {
      const reference = toMarkdown(state.doc.copy(Fragment.from(source)));
      const prompt = buildPrompt({ directive: DIAGRAM, title, guide, before: '', after: '', reference });
      const tried = toBlocks((await ask(SYSTEM_PROMPT, prompt)).answer, DIAGRAM, schema)[0];
      if (tried?.type.name !== 'codeBlock') return null;
      const problem = await drawDiagram(tried.textContent).then(() => null, (e) => String(e?.message ?? e));
      if (!problem) return tried;
      const fixed = toBlocks((await ask(SYSTEM_PROMPT, repairPrompt(tried.textContent, problem, null))).answer, DIAGRAM, schema)[0];
      if (fixed?.type.name !== 'codeBlock') return null;
      return drawDiagram(fixed.textContent).then(() => fixed, () => null);
    };

    let problem: string | null = null;
    let blocks: Node[] = [];
    let lost: number[] = [];
    try {
      let drawing: ReturnType<typeof setTimeout> | undefined;
      let latest = '';
      const [system, prompt] = record === undefined ? [TIDY_SYSTEM, tidyPrompt({ title, guide, body })] : [RESULT_SYSTEM, resultPrompt({ title, guide, facts: record })];
      const { answer, isCut } = await ask(system, prompt, (answer) => {
        latest = answer;
        box.set('open', record === undefined ? translate("정리하고 있어요") : translate("쓰고 있어요"));
        drawing ??= setTimeout(() => {
          drawing = undefined;
          box.show(blocksOfAnswer(latest));
        }, PREVIEW_INTERVAL);
      });
      clearTimeout(drawing);
      // Half a body would put the rest out of sight: then nothing changes.
      if (isCut) throw new Error(record === undefined ? translate("본문이 길어 정리가 중간에 끊겼습니다. 블록을 골라 @@로 나눠서 정리해 주세요.") : translate("결과 문서가 길어 중간에 끊겼습니다. 다시 요청해 주세요."));
      blocks = blocksOfAnswer(answer);
      if (!blocks.some((b) => b.textContent.trim())) throw new Error(translate("AI가 빈 답을 보냈습니다."));
      box.show(blocks);

      const extras = extrasOf(blocks);
      const added = new Map<number, Node[]>();
      for (const extra of extras) {
        box.set('thinking', extra.kind === 'chart' ? translate("표를 차트로 그리고 있어요") : translate("절차를 다이어그램으로 그리고 있어요"));
        const made = extra.kind === 'chart' ? schema.node('codeBlock', { language: 'chart' }, schema.text(extra.chart!)) : await diagramOf(extra.source);
        if (made) added.set(extra.after, [...(added.get(extra.after) ?? []), made]);
      }
      blocks = blocks.flatMap((b, i) => [b, ...(added.get(i) ?? [])]);
      blocks = withPictures(blocks, pictures, schema);
      if (record === undefined) lost = lostNumbers(body, toMarkdown(state.doc.copy(Fragment.from(blocks))));
    } catch (e) {
      if (silent) problem = translate("AI가 오랫동안 답하지 않았습니다.");
      else if (!controller.signal.aborted) problem = e instanceof Error ? e.message : String(e);
    } finally {
      clearTimeout(silence);
      document.removeEventListener('keydown', onKey, true);
      box.stop();
      active = null;
    }

    clearTimeout(pondering);
    if (view.isDestroyed) return;
    const run = key.getState(view.state)!.run;
    if (problem) {
      clear();
      endFace({ prop: 'text', deep: false, expression: 'conflict' }, FAILED_TIME);
      toast(problem);
    } else if (controller.signal.aborted || !run?.isWhole) {
      // Cancelled, or the body was changed meanwhile.
      clear();
      endFace({ expression: 'idle' }, 0);
      if (key.getState(view.state)!.stopped) toast(translate("그사이 다른 사람이 본문을 고쳐서 정리를 멈췄습니다. 다 쓴 뒤에 다시 요청해 주세요."));
    } else {
      endFace({ prop: 'text', deep: false, expression: 'happy' }, DONE_TIME);
      const tr = closeHistory(view.state.tr).replaceWith(0, view.state.doc.content.size, blocks);
      tr.setSelection(Selection.atStart(tr.doc)).scrollIntoView();
      view.dispatch(setMeta(tr, { run: null, reference: null, picking: false }));
      view.dispatch(closeHistory(view.state.tr)); // what is typed next is undone separately
      view.focus(); // so that undo takes it back right away
      if (record !== undefined) toast(translate("결과 문서 초안을 썼습니다. 읽어 보고 고쳐 주세요. 되돌리려면 ⌘Z를 누르세요."));
      else toast(lost.length ? translate("본문을 정리했습니다. 원래 있던 숫자 중 {0}이(가) 보이지 않으니 확인해 주세요. 되돌리려면 ⌘Z를 누르세요.", { 0: lost.slice(0, 5).join(', ') }) : translate("본문을 정리했습니다. 되돌리려면 ⌘Z를 누르세요."));
    }
    hooks.onIdle();
  }

  const plugin = new Plugin<State>({
    key,
    state: {
      init: (_config, { doc }) => {
        const base = { found: findCommands(doc), reference: null, picking: false, anchor: null, appended: false, run: null, stopped: false };
        return { ...base, decorations: decorate(doc, base) };
      },
      apply(tr, old) {
        const meta = tr.getMeta(key) as Meta | undefined;
        if (!tr.docChanged && !tr.selectionSet && !meta) return old;
        const found = tr.docChanged ? findCommands(tr.doc) : old.found;

        let { run, stopped } = old;
        if (run?.isWhole && tr.docChanged) {
          run = null;
          stopped = isFromOthers(tr);
        } else if (run && tr.docChanged) {
          run = { ...run, from: tr.mapping.map(run.from, -1), to: tr.mapping.map(run.to, 1) };
          const { from, to, text } = run;
          // Changing the command takes the request back.
          if (!found.some((f) => f.from === from && f.to === to && `@@${f.rest}` === text)) {
            // Someone else wrote in the same paragraph, which then comes in again whole: the command is still there.
            const same = isFromOthers(tr) ? found.filter((f) => `@@${f.rest}` === text) : [];
            const again = same.sort((a, b) => Math.abs(a.from - from) - Math.abs(b.from - from))[0];
            run = again ? { ...run, from: again.from, to: again.to } : null;
            stopped = !again && isFromOthers(tr);
          }
        }
        if (meta?.run !== undefined) {
          run = meta.run;
          if (run) stopped = false;
        }

        const { selection } = tr;
        const here = selection.empty && found.find((f) => selection.from >= f.from + 2 && selection.from <= f.to);
        const was = old.anchor === null ? null : tr.mapping.map(old.anchor, 1);
        const anchor = here ? here.from : (found.find((f) => f.from === was)?.from ?? null);

        const picking = meta?.picking ?? old.picking;
        let { reference } = old;
        if (reference && tr.docChanged) {
          const ranges = reference.isBlocks
            ? followBlocks(tr, reference.ranges, blocksOf(tr.doc, found))
            : reference.ranges.map((r) => ({ from: tr.mapping.map(r.from, 1), to: tr.mapping.map(r.to, -1) }));
          reference = { ...reference, ranges: ranges.filter((r) => r.from < r.to) };
        }
        if (meta?.reference !== undefined) reference = meta.reference;
        else if (anchor !== null && !run && !picking && tr.selectionSet && !tr.docChanged && !selection.empty) {
          // The request came first, and what it is about is selected now.
          const command = found.find((f) => f.from === anchor)!;
          if (selection.to <= command.from || selection.from >= command.to) reference = referTo(tr.doc, selection, found) ?? reference;
        }
        if (!reference?.ranges.length || (!found.length && !picking)) reference = null;

        const appended = !!reference && (meta?.appended ?? old.appended);
        const next = { found, reference, picking, anchor, appended, run, stopped };
        if (!tr.docChanged && !meta && reference === old.reference) return { ...next, decorations: old.decorations };
        return { ...next, decorations: decorate(tr.doc, next) };
      },
    },
    view: () => ({
      update: (view) => {
        if (active && !key.getState(view.state)!.run) active.abort();
        holdProp(view);
      },
      destroy: () => active?.abort(),
    }),
    props: {
      decorations: (state) => enabled() ? key.getState(state)!.decorations : decorate(state.doc, { ...key.getState(state)!, found: [], run: null }),
      handleKeyDown(view, e) {
        if (!enabled()) return false;
        // A Hangul syllable being composed needs its own Enter first.
        if (e.isComposing || e.keyCode === 229) return false;
        if (!['Shift', 'Alt', 'CapsLock'].includes(e.key)) {
          const isText = e.key.length === 1 && !e.metaKey && !e.ctrlKey;
          if (isText && e.key === '@') return typeAt(view, e);
          if (isText) releaseAt(view);
          held = null;
        }
        if (menuKey.current?.(e)) return true;
        if (e.key !== 'Enter' || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return false;
        const command = commandAt(view.state);
        if (!command?.parsed.valid) return false;
        const run = key.getState(view.state)!.run;
        if (!(active && run?.from === command.from)) void start(view, command);
        return true;
      },
      // Typing @@ over a selection asks about it instead of replacing it.
      handleDOMEvents: {
        // The first key of an input method never gets to handleKeyDown. With Shift+2, beforeinput tells what was typed.
        keydown(view, e) {
          if (!enabled()) return false;
          if (e.keyCode === 229 && !e.isComposing && !(e.code === 'Digit2' && e.shiftKey)) releaseAt(view);
          return false;
        },
        beforeinput(view, e) {
          if (!enabled()) return false;
          if (e.inputType !== 'insertText' || e.isComposing) return false;
          if (e.data === '@') return typeAt(view, e);
          releaseAt(view);
          return false;
        },
        mousedown: () => ((held = null), false),
        blur: (view) => {
          held = null;
          setTimeout(() => !view.isDestroyed && holdProp(view)); // once the focus has gone
          return false;
        },
        focus: (view) => (holdProp(view), false),
      },
    },
  });

  return {
    extension: Extension.create({ name: 'ai', priority: 1000, addProseMirrorPlugins: () => [plugin] }),
    menuKey,
    isBusy: () => !!active,
    disable: () => { active?.abort(); menuKey.current = null; },
    /** For the button on the strip: tidies the whole body. */
    rewrite,
    isInCommand: (state: EditorState) => enabled() && !!commandAt(state),
    /** Hears each look of MIRA's face, the present one first. Returns how to stop. */
    watchFace(watch: (face: FaceState) => void) {
      watchers.add(watch);
      watch(face);
      return () => void watchers.delete(watch);
    },

    /** For the toolbar button: the same as typing @@ here. */
    begin(view: EditorView) {
      if (!enabled()) return;
      const { state, dispatch } = view;
      const { selection, tr } = state;
      const { found, reference, picking } = key.getState(state)!;
      if (picking && reference) return this.request(view, '@@');
      const asked = selection.empty ? null : refer(tr, selection, found);
      if (asked) return dispatch(asked);
      const { $from } = selection;
      if ($from.parent.type.name === 'paragraph' && !$from.parent.content.size) return dispatch(tr.insertText('@@').scrollIntoView());
      const below = $from.depth ? $from.after(1) : selection.to;
      tr.insert(below, state.schema.node('paragraph', null, state.schema.text('@@')));
      dispatch(tr.setSelection(TextSelection.create(tr.doc, below + 3)).scrollIntoView());
    },

    /** The blocks and which of them are picked. */
    picks(state: EditorState) {
      const { found, reference, picking, run } = key.getState(state)!;
      const blocks = blocksOf(state.doc, found);
      const picked = new Set(reference?.isBlocks ? reference.ranges.map((r) => r.from) : []);
      return {
        blocks: blocks.map((block, i) => {
          const section = sectionOf(blocks, i);
          const count = section.filter((b) => picked.has(b.from)).length;
          return { from: block.from, label: block.node.textContent.slice(0, 40), checked: count === section.length, mixed: count > 0 && count < section.length };
        }),
        count: picked.size,
        picking,
        hasCommand: !!openCommand(state),
        isInCommand: !!commandAt(state),
        isBusy: !!run,
      };
    },
    /** Picks the block at `index`, or lets go of it, along with every one since `since`. */
    pick({ state, dispatch }: EditorView, index: number, on: boolean, since = index) {
      const { found, reference, run } = key.getState(state)!;
      if (run) return;
      const blocks = blocksOf(state.doc, found);
      const ranges = new Map((reference?.isBlocks ? reference.ranges : []).map((r) => [r.from, r]));
      for (let i = Math.min(index, since); i <= Math.max(index, since); i++) {
        if (!blocks[i]) continue;
        for (const { from, to } of sectionOf(blocks, i)) on ? ranges.set(from, { from, to }) : ranges.delete(from);
      }
      const next = { isBlocks: true, ranges: [...ranges.values()].sort((a, b) => a.from - b.from) };
      dispatch(setMeta(state.tr, { picking: true, reference: next }));
    },
    setPicking: ({ state, dispatch }: EditorView, picking: boolean) => dispatch(setMeta(state.tr, { picking, reference: null })),
    isPicking: (state: EditorState) => key.getState(state)!.picking,
    /** Starts a request about the picked blocks or selected text below them, or goes back to the one being written. */
    request(view: EditorView, text: '@' | '@@' | '@@.바꾸기.', appended = false) {
      if (!enabled()) return;
      const { state } = view;
      const { found, reference: picked, run } = key.getState(state)!;
      const command = openCommand(state);
      const reference = picked ?? referTo(state.doc, state.selection, found);
      if (command && picked) view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, command.to)).scrollIntoView());
      else if (reference && !run) view.dispatch(writeBelow(state.tr, reference, text, { appended }));
      view.focus();
    },
    removePicked(view: EditorView) {
      const { reference, run } = key.getState(view.state)!;
      if (!reference?.isBlocks || run) return;
      const tr = removeBlocks(closeHistory(view.state.tr), reference.ranges);
      const at = Math.min(reference.ranges[0].from, tr.doc.content.size);
      tr.setSelection(Selection.near(tr.doc.resolve(at), -1));
      view.dispatch(setMeta(tr.scrollIntoView(), { reference: null, picking: false }));
      view.focus(); // so that undo works right away
    },
    /** Puts the picked blocks on the clipboard, as text and with their formatting. */
    copyPicked(view: EditorView): boolean {
      const { reference } = key.getState(view.state)!;
      if (!reference?.isBlocks) return false;
      const content = pickedContent(view.state.doc, reference.ranges);
      const { dom } = view.serializeForClipboard(new Slice(content, 0, 0));
      const text = toMarkdown(view.state.doc.copy(content));
      // navigator.clipboard needs HTTPS, which a server in the office may not have.
      const fill = (e: ClipboardEvent) => {
        e.preventDefault();
        e.stopImmediatePropagation();
        e.clipboardData!.setData('text/html', dom.innerHTML);
        e.clipboardData!.setData('text/plain', text);
      };
      document.addEventListener('copy', fill, true);
      const done = document.execCommand('copy');
      document.removeEventListener('copy', fill, true);
      return done;
    },

    /** The choices for the command being typed, and where it starts. */
    menu(state: EditorState): (CommandMenu & { at: number }) | null {
      if (!enabled()) return null;
      const command = commandAt(state);
      if (command && command.rest === dismissed) return null;
      dismissed = null;
      if (!command || active || state.selection.from !== command.to) return null;
      const { reference, appended } = key.getState(state)!;
      const menu = commandMenu(command.rest, !!reference && !appended);
      return menu && { ...menu, at: command.from };
    },
    choose({ state, dispatch }: EditorView, menu: CommandMenu & { at: number }, item: CommandMenu['items'][number]) {
      const start = menu.at + 2;
      const tr = state.tr.insertText(item.insert, start + menu.from, start + menu.to);
      dispatch(item.key === 'append' ? setMeta(tr, { appended: true }) : tr);
    },
    dismiss(view: EditorView) {
      dismissed = commandAt(view.state)?.rest ?? null;
      view.dispatch(view.state.tr.setMeta('menu', null)); // redraws
    },
  };
}
