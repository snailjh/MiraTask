import { getLanguage, t as tr } from './i18n.ts';
import { generateHTML } from '@tiptap/core';
import katex from 'katex';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import type { RichNode } from '../../shared/richText.ts';
import { bodyWithSymbols, withSymbols } from '../../shared/symbols.ts';
import type { BoardDetail, Card, CardDetail, User } from '../../shared/types.ts';
import { formatDay, formatSize, PRIORITY_NAMES } from './format.ts';
import { renderChart } from './livenote/chart.ts';
import { drawDiagram } from './livenote/diagram.ts';
import { bodyExtensions, KATEX } from './livenote/extensions.ts';
import { swatchStyle } from './livenote/swatch.ts';
import { SHEET_WIDTH, toPdf } from './pdf.ts';

interface Props {
  card: Card;
  detail: CardDetail;
  board: BoardDetail;
  users: User[];
}

/** The body as plain elements, with its charts and diagrams drawn. */
async function drawBody(doc: RichNode): Promise<HTMLElement> {
  const body = document.createElement('div');
  body.className = 'tiptap';
  body.innerHTML = generateHTML(bodyWithSymbols(doc), bodyExtensions);
  for (const cell of body.querySelectorAll<HTMLElement>('td, th')) {
    const style = swatchStyle(cell.textContent ?? '');
    if (style) cell.style.cssText += style; // as in the editor, where it is only drawn
  }
  // Formulas, which the HTML of the body only names. Without the MathML that KaTeX hides for screen readers, which
  // would be put on paper over the drawn formula, as every word is.
  for (const math of body.querySelectorAll<HTMLElement>('[data-type="block-math"], [data-type="inline-math"]')) {
    katex.render(math.dataset.latex ?? '', math, { ...KATEX, output: 'html', displayMode: math.dataset.type === 'block-math' });
  }
  for (const code of body.querySelectorAll('pre > code')) {
    const source = code.textContent!;
    let drawing: HTMLElement | null = null;
    if (code.classList.contains('language-chart')) drawing = renderChart(source);
    else if (code.classList.contains('language-mermaid')) {
      const svg = await drawDiagram(source, false).catch(() => null);
      if (svg) {
        drawing = document.createElement('div');
        drawing.innerHTML = svg; // Mermaid has already sanitized it (securityLevel: strict)
      }
    }
    if (!drawing) continue; // its source says more than nothing
    drawing.querySelector('.chart-data')?.remove();
    drawing.classList.add('pdf-drawing');
    code.parentElement!.replaceWith(drawing);
  }
  return body;
}

function Sheet({ card, detail, board, users, body }: Props & { body: HTMLElement | null }) {
  const nameOf = (id: number | null) => (id === null ? tr("미지정") : users.find((u) => u.id === id)?.name ?? tr("알 수 없음"));
  const columnOf = (c: Card) => board.columns.find((k) => k.id === c.columnId)?.name ?? '';
  const parent = board.cards.find((c) => c.id === card.parentId);
  const subtasks = board.cards.filter((c) => c.parentId === card.id);
  const labels = board.labels.filter((l) => card.labelIds.includes(l.id)).map((l) => l.name);
  const facts = [
    [tr("상태"), columnOf(card)],
    [tr("우선순위"), PRIORITY_NAMES[card.priority]],
    [tr("작성자"), nameOf(card.createdBy)],
    [tr("담당자"), nameOf(card.assigneeId)],
    [tr("시작일"), card.startDate && formatDay(card.startDate)],
    [tr("종료일"), card.dueDate && formatDay(card.dueDate)],
    [tr("라벨"), labels.join(', ')],
    [tr("상위 카드"), parent && `#${parent.number} ${parent.title}`],
  ].filter(([, value]) => value);
  return (
    <>
      <p className="pdf-place">{board.board.name} · #{card.number}</p>
      <h1>{card.title}</h1>
      <dl>{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      {body && <div ref={(el) => el?.replaceChildren(body)} />}
      {subtasks.length > 0 && (
        <section>
          <h2>{tr("하위 작업 ")}{subtasks.length}</h2>
          <table>
            <thead><tr><th>{tr("제목")}</th><th>{tr("상태")}</th><th>{tr("담당자")}</th><th>{tr("종료일")}</th></tr></thead>
            <tbody>
              {subtasks.map((s) => (
                <tr key={s.id}><td>#{s.number} {s.title}</td><td>{columnOf(s)}</td><td>{nameOf(s.assigneeId)}</td><td>{s.dueDate && formatDay(s.dueDate)}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {detail.files.length > 0 && (
        <section>
          <h2>{tr("첨부파일 ")}{detail.files.length}</h2>
          {detail.files.map((f) => <p key={f.id}>{f.name} <small>{formatSize(f.size)}</small></p>)}
        </section>
      )}
      {detail.comments.length > 0 && (
        <section>
          <h2>{tr("댓글 ")}{detail.comments.length}</h2>
          {detail.comments.map((m) => (
            <div key={m.id} className="pdf-comment">
              <p><b>{nameOf(m.userId)}</b> <small>{new Date(m.createdAt).toLocaleString(getLanguage(), { dateStyle: 'medium', timeStyle: 'short' })}</small></p>
              <p className="comment-body">{withSymbols(m.body)}</p>
            </div>
          ))}
        </section>
      )}
    </>
  );
}

/** Downloads a card with everything on it as a PDF. */
export async function downloadCard(props: Props) {
  const { card, detail, board } = props;
  const body = detail.description && (await drawBody(detail.description));
  const sheet = document.createElement('div');
  sheet.className = 'pdf-sheet';
  sheet.style.width = `${SHEET_WIDTH}px`;
  sheet.inert = true;
  document.body.append(sheet);
  const root = createRoot(sheet);
  try {
    flushSync(() => root.render(<Sheet {...props} body={body} />));
    // A picture that is gone leaves an empty place.
    await Promise.all([...sheet.querySelectorAll('img')].map((img) => img.decode().catch(() => img.remove())));
    await new Promise((done) => setTimeout(done, 50)); // charts are drawn once they know how wide they are
    await document.fonts.ready;
    const today = new Date().toLocaleDateString(getLanguage(), { dateStyle: 'long' });
    const pdf = await toPdf(sheet, card.title, `${board.board.name} · #${card.number} ${shorten(card.title)} · ${today}`);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(pdf);
    link.download = `#${card.number} ${card.title.replace(/[\\/:*?"<>|\n]/g, ' ').slice(0, 80).trim()}.pdf`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  } finally {
    root.unmount();
    sheet.remove();
  }
}

const shorten = (text: string) => (text.length > 50 ? `${text.slice(0, 50)}…` : text);
