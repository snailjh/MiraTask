import { t as translate } from './i18n.ts';
// Makes a PDF from a piece of the page. The browser has done the layout, so what is left is to put every word, line,
// box and picture on paper where it stands. Words stay text, which can be searched and copied.

import fontkit from '@pdf-lib/fontkit';
import { degrees, PDFDocument, rgb, StandardFonts, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import regularUrl from 'pretendard/dist/public/static/alternative/Pretendard-Regular.ttf?url';
import boldUrl from 'pretendard/dist/public/static/alternative/Pretendard-SemiBold.ttf?url';

/**
 * The letters used are copied into the PDF with their places written as halves, so a letter whose
 * data has an odd length shifts every one behind it and they vanish. Each is made even here.
 */
type LetterSet = { glyf: Uint8Array[]; offset: number; _addGlyph(id: number): number };
const evenFontkit: typeof fontkit = {
  ...fontkit,
  create(...args: Parameters<typeof fontkit.create>) {
    const font = fontkit.create(...args);
    const createSubset = font.createSubset.bind(font);
    font.createSubset = () => {
      const subset = createSubset();
      const letters = subset as unknown as LetterSet;
      const add = letters._addGlyph.bind(letters);
      letters._addGlyph = (id) => {
        const at = add(id);
        const data = letters.glyf[at]!;
        if (data.length % 2) {
          // The library only takes its own kind of buffer.
          const even = (data.constructor as unknown as { alloc(size: number): Uint8Array }).alloc(data.length + 1);
          even.set(data);
          letters.glyf[at] = even;
          letters.offset += 1;
        }
        return at;
      };
      return subset;
    };
    return font;
  },
};

const PT = 0.75; // points per CSS pixel
const PAPER = { width: 794, height: 1123 }; // A4
const MARGIN = 56;
/** How wide the piece of the page has to be. */
export const SHEET_WIDTH = PAPER.width - 2 * MARGIN;
/** What fits on one page, and therefore the height that nothing unbreakable may exceed. */
export const SHEET_HEIGHT = PAPER.height - 2 * MARGIN;
const SHARP = 3; // pixels of a picture per CSS pixel

interface Box { left: number; top: number; width: number; height: number }
type Color = { color: ReturnType<typeof rgb>; opacity: number };
/** Something on the paper. `draw` gets its page, and what turns a height on the sheet into one on that page. Areas may go on over pages. */
type Item = { box: Box; draw: (page: PDFPage, toPage: (y: number) => number) => void } | { box: Box; fill: Color };

const bytesOf = async (url: string) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(translate("글꼴을 불러오지 못했습니다."));
  return res.arrayBuffer();
};

const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
const colors = new Map<string, Color>();
/** Any color of CSS, such as oklch(), as the red, green and blue of the paper. */
function colorOf(css: string) {
  let found = colors.get(css);
  if (!found) {
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = css;
    pen.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
    found = { color: rgb(r / 255, g / 255, b / 255), opacity: a / 255 };
    colors.set(css, found);
  }
  return found;
}

const load = (src: string) =>
  new Promise<HTMLImageElement>((done, fail) => {
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = () => fail(new Error(translate("그림을 그리지 못했습니다.")));
    img.src = src;
  });

const SHAPE_STYLES = ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'stroke-opacity', 'opacity', 'display', 'visibility', 'font-family', 'font-size', 'font-weight', 'text-anchor', 'dominant-baseline'];
const isTurned = (el: Element) => !!(el as SVGGraphicsElement).getScreenCTM?.()?.b;

/** A drawing without its words, which are put on paper as text. Only turned ones stay in the picture. */
async function shapesOf(svg: SVGSVGElement, box: Box): Promise<HTMLImageElement> {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const copies = [...copy.querySelectorAll<SVGElement>('*')];
  [...svg.querySelectorAll('*')].forEach((el, i) => {
    const style = getComputedStyle(el);
    // Alone, the picture does not know the styles of the page.
    for (const name of SHAPE_STYLES) copies[i].style.setProperty(name, style.getPropertyValue(name));
    if (el.matches('foreignObject') || (el.matches('text') && !isTurned(el))) copies[i].style.display = 'none';
  });
  copy.removeAttribute('style');
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  copy.setAttribute('width', String(box.width * SHARP));
  copy.setAttribute('height', String(box.height * SHARP));
  return load(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`);
}

function paint(width: number, height: number, draw: (c: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  draw(canvas.getContext('2d')!);
  return canvas;
}

/** Splits a stretch of text until each part stands on one line. */
function linesOf(node: Text, from: number, to: number): { text: string; box: DOMRect }[] {
  const range = document.createRange();
  range.setStart(node, from);
  range.setEnd(node, to);
  const boxes = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
  if (!boxes.length) return [];
  const tops = new Set(boxes.map((b) => Math.round(b.top)));
  if (tops.size === 1 || to - from < 2) return [{ text: node.data.slice(from, to), box: range.getBoundingClientRect() }];
  let middle = (from + to) >> 1;
  if (/[\uDC00-\uDFFF]/.test(node.data[middle])) middle++; // not inside a character
  return middle >= to ? [] : [...linesOf(node, from, middle), ...linesOf(node, middle, to)];
}

/** Writes `sheet`, which has to be on the page and `SHEET_WIDTH` wide, with `footer` below each page. */
export async function toPdf(sheet: HTMLElement, title: string, footer: string): Promise<Blob> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(evenFontkit);
  pdf.setTitle(title, { showInWindowTitleBar: true });
  pdf.setCreator('Mira Task');
  const [regular, bold] = await Promise.all([regularUrl, boldUrl].map(async (url) => pdf.embedFont(await bytesOf(url), { subset: true })));
  const [mono, monoBold] = await Promise.all([StandardFonts.Courier, StandardFonts.CourierBold].map((name) => pdf.embedFont(name)));
  const known = new Set(regular.getCharacterSet());

  const origin = sheet.getBoundingClientRect();
  const place = (r: DOMRect): Box => ({ left: r.left - origin.left, top: r.top - origin.top, width: r.width, height: r.height });
  const items: Item[] = [];
  /** What no page may end in, besides the items themselves. */
  const whole: Box[] = [];
  const pictures = new Map<string, Promise<PDFImage>>();

  const rectangle = (box: Box, css: string) => {
    const fill = colorOf(css);
    if (fill.opacity && box.width > 0 && box.height > 0) items.push({ box, fill });
  };
  const picture = (box: Box, image: PDFImage) =>
    items.push({ box, draw: (page, toPage) => page.drawImage(image, { x: (MARGIN + box.left) * PT, y: toPage(box.top + box.height), width: box.width * PT, height: box.height * PT }) });

  async function write(node: Text) {
    const parent = node.parentElement!;
    const style = getComputedStyle(parent);
    if (style.visibility === 'hidden') return;
    // Inside a drawing everything is scaled along with it.
    const scale = (parent.closest<SVGGraphicsElement>(parent instanceof SVGElement ? 'text' : 'foreignObject')?.getScreenCTM()?.a) ?? 1;
    const size = parseFloat(style.fontSize) * scale;
    const isBold = Number(style.fontWeight) >= 600;
    const isMono = /mono|courier/i.test(style.fontFamily);
    const css = parent instanceof SVGElement ? style.fill : style.color;
    const { color, opacity } = colorOf(css);
    if (!opacity) return;
    const lines = new Set<string>();
    for (let el: Element | null = parent; el && el !== sheet; el = el.parentElement) getComputedStyle(el).textDecorationLine.split(' ').forEach((l) => lines.add(l));

    // The letters of code have a width of their own, so others within a word are put down apart from them.
    for (const { index, 0: word } of node.data.matchAll(isMono ? /[\x21-\x7e]+\s?|[^\s\x21-\x7e]+\s?/g : /\S+\s?/g)) {
      for (const { text, box: r } of linesOf(node, index, index + word.length)) {
        const box = place(r);
        const baseline = box.top + box.height * 0.79; // of the letters within the height of a line of text
        const shown = text.trimEnd();
        if (!shown) continue;
        const font: PDFFont = isMono && /^[\x20-\x7e]+$/.test(shown) ? (isBold ? monoBold : mono) : isBold ? bold : regular;
        if (font !== mono && font !== monoBold && [...shown].some((c) => !known.has(c.codePointAt(0)!))) {
          // Emoji and other letters that the font does not have.
          const key = [shown, size, css, isBold].join('|');
          if (!pictures.has(key)) {
            const canvas = paint(box.width * SHARP, box.height * SHARP, (c) => {
              c.scale(SHARP, SHARP);
              c.font = `${style.fontWeight} ${size}px ${style.fontFamily}`;
              c.fillStyle = css;
              c.fillText(shown, 0, box.height * 0.79);
            });
            pictures.set(key, pdf.embedPng(canvas.toDataURL('image/png')));
          }
          picture(box, await pictures.get(key)!);
        } else {
          const words = /\s$/.test(text) ? `${shown} ` : shown; // the space keeps words apart when they are copied
          items.push({
            box,
            draw: (page, toPage) =>
              page.drawText(words, { x: (MARGIN + box.left) * PT, y: toPage(baseline), size: size * PT, font, color, opacity, ...(style.fontStyle === 'italic' && { ySkew: degrees(12) }) }),
          });
        }
        const line = (y: number) => rectangle({ left: box.left, top: y, width: box.width, height: Math.max(0.7, size / 16) }, css);
        if (lines.has('underline')) line(baseline + size * 0.12);
        if (lines.has('line-through')) line(baseline - size * 0.3);
      }
    }
  }

  /** What stands before an item of a list. The browser draws it, and it is not in the page. */
  function mark(li: HTMLElement) {
    const type = getComputedStyle(li).listStyleType;
    if (getComputedStyle(li).display !== 'list-item' || type === 'none') return;
    const range = document.createRange();
    range.selectNodeContents(li);
    const first = [...range.getClientRects()].find((r) => r.height > 0);
    if (!first) return;
    const [{ left }, box] = [place(li.getBoundingClientRect()), place(first)];
    const size = parseFloat(getComputedStyle(li).fontSize);
    const { color } = colorOf(getComputedStyle(li).color);
    const middle = box.top + Math.min(box.height, size * 1.7) / 2;
    if (type !== 'decimal') {
      items.push({ box: { ...box, width: 0 }, draw: (page, toPage) => page.drawCircle({ x: (MARGIN + left - 12) * PT, y: toPage(middle), size: 2.2 * PT, color }) });
      return;
    }
    const list = li.parentElement as HTMLOListElement;
    const number = list.start + [...list.children].indexOf(li);
    const label = li.matches('.tiptap ol ol ol ol > li') ? '·'
      : li.matches('.tiptap ol ol ol > li') ? `(${number})`
      : li.matches('.tiptap ol ol > li') ? `${number})`
      : `${number}.`;
    const width = regular.widthOfTextAtSize(label, size);
    items.push({ box: { ...box, width: 0 }, draw: (page, toPage) => page.drawText(label, { x: (MARGIN + left - 5 - width) * PT, y: toPage(middle + size * 0.35), size: size * PT, font: regular, color }) });
  }

  function tick(input: HTMLInputElement) {
    const box = place(input.getBoundingClientRect());
    const { color } = colorOf(getComputedStyle(input).accentColor);
    const white = rgb(1, 1, 1);
    items.push({
      box,
      draw: (page, toPage) => {
        const at = (x: number, y: number) => ({ x: (MARGIN + box.left + box.width * x) * PT, y: toPage(box.top + box.height * y) });
        const side = { width: box.width * 0.88 * PT, height: box.height * 0.88 * PT };
        page.drawRectangle({ ...at(0.06, 0.94), ...side, color: input.checked ? color : white, borderColor: input.checked ? color : rgb(0.5, 0.54, 0.6), borderWidth: 0.8 });
        if (!input.checked) return;
        page.drawLine({ start: at(0.26, 0.52), end: at(0.43, 0.7), thickness: 1.3, color: white });
        page.drawLine({ start: at(0.43, 0.7), end: at(0.76, 0.32), thickness: 1.3, color: white });
      },
    });
  }

  const walker = document.createTreeWalker(sheet, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Text) {
      if (node.data.trim()) await write(node);
      continue;
    }
    const el = node as Element;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const box = place(r);
    if (el instanceof SVGElement) {
      if (el instanceof SVGSVGElement && !el.parentElement!.closest('svg')) {
        const shapes = await shapesOf(el, box);
        picture(box, await pdf.embedPng(paint(box.width * SHARP, box.height * SHARP, (c) => c.drawImage(shapes, 0, 0)).toDataURL('image/png')));
      }
      continue;
    }
    const style = getComputedStyle(el);
    rectangle(box, style.backgroundColor);
    for (const [side, part] of [
      ['Top', { ...box, height: parseFloat(style.borderTopWidth) }],
      ['Bottom', { ...box, top: box.top + box.height - parseFloat(style.borderBottomWidth), height: parseFloat(style.borderBottomWidth) }],
      ['Left', { ...box, width: parseFloat(style.borderLeftWidth) }],
      ['Right', { ...box, left: box.left + box.width - parseFloat(style.borderRightWidth), width: parseFloat(style.borderRightWidth) }],
    ] as const) if (style[`border${side}Style`] !== 'none') rectangle(part, style[`border${side}Color`]);
    if (el instanceof HTMLImageElement) {
      const ratio = Math.min(1, (box.width * SHARP) / el.naturalWidth);
      const canvas = paint(el.naturalWidth * ratio, el.naturalHeight * ratio, (c) => {
        c.fillStyle = '#fff'; // behind what is transparent
        c.fillRect(0, 0, c.canvas.width, c.canvas.height);
        c.drawImage(el, 0, 0, c.canvas.width, c.canvas.height);
      });
      picture(box, await pdf.embedJpg(canvas.toDataURL('image/jpeg', 0.92)));
    } else if (el instanceof HTMLInputElement) tick(el);
    else if (el.matches('li')) mark(el as HTMLElement);
    else if (el.matches('tr')) whole.push(box);
    else if (el.matches('h1, h2, h3')) whole.push({ ...box, height: box.height + 48 }); // not alone at the end of a page
  }

  // Where each page starts: as late as possible without cutting through anything.
  const solid = [...whole, ...items.flatMap((i) => ('fill' in i ? [] : [i.box]))].filter((b) => b.height < SHEET_HEIGHT);
  const total = Math.max(1, ...items.map((i) => i.box.top + i.box.height));
  const starts = [0];
  for (let from = 0; from + SHEET_HEIGHT < total; ) {
    let end = from + SHEET_HEIGHT;
    for (let cut: Box | undefined; (cut = solid.find((b) => b.top > from + 1 && b.top < end - 0.5 && b.top + b.height > end + 0.5)); ) end = cut.top;
    starts.push((from = end));
  }
  const pages = starts.map(() => pdf.addPage([PAPER.width * PT, PAPER.height * PT]));
  for (const item of items) {
    const { left, top, width, height } = item.box;
    starts.forEach((from, i) => {
      const to = starts[i + 1] ?? Infinity;
      const toPage = (y: number) => (PAPER.height - MARGIN - (y - from)) * PT;
      if ('fill' in item) {
        const [start, end] = [Math.max(top, from), Math.min(top + height, to)];
        if (end > start) pages[i].drawRectangle({ x: (MARGIN + left) * PT, y: toPage(end), width: width * PT, height: (end - start) * PT, ...item.fill });
      } else if (top + height / 2 >= from && top + height / 2 < to) item.draw(pages[i], toPage);
    });
  }
  const grey = rgb(0.42, 0.47, 0.55);
  pages.forEach((page, i) => {
    const count = `${i + 1} / ${pages.length}`;
    const y = (MARGIN / 2) * PT;
    page.drawText([...footer].filter((c) => known.has(c.codePointAt(0)!)).join(''), { x: MARGIN * PT, y, size: 8, font: regular, color: grey });
    page.drawText(count, { x: (PAPER.width - MARGIN) * PT - regular.widthOfTextAtSize(count, 8), y, size: 8, font: regular, color: grey });
  });
  return new Blob([(await pdf.save()) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
}
