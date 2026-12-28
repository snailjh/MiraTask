import { isPicture, type FileInfo } from '../../shared/types.ts';

/**
 * Pictures in what was copied from another site, such as an answer of ChatGPT: drawn in the page as `<svg>`, carried
 * in the copy as `data:`, or kept on that site, which this page may not reach. The body takes only the card's own files, so these are put among them first.
 */
const OWN = /^\/api\/files\/\w+$/;

/** The address of a file of ours, written in the copy as a whole address of this server. */
const ownPath = (src: string) => {
  try {
    const url = new URL(src, location.href);
    return url.origin === location.origin && OWN.test(url.pathname) ? url.pathname : null;
  } catch {
    return null;
  }
};

/** The little drawings of buttons and menus that come along with a copied page: not what was meant. */
function isIcon(svg: SVGSVGElement): boolean {
  if (svg.closest('button, [role=button], a[href]') && !svg.closest('figure')) return true;
  if ([...svg.querySelectorAll('use')].some((u) => /^[^#]/.test(u.getAttribute('href') ?? u.getAttribute('xlink:href') ?? ''))) return true;
  const [w, h] = sizeOf(svg);
  return !!w && !!h && w <= 32 && h <= 32;
}

function sizeOf(svg: Element): [number, number] {
  const box = (svg.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const length = (name: string, i: number) => {
    const v = parseFloat(svg.getAttribute(name) ?? '');
    return v > 0 && !/%$/.test(svg.getAttribute(name) ?? '') ? v : box.length === 4 && box[i] > 0 ? box[i] : 0;
  };
  return [length('width', 2), length('height', 3)];
}

const outsides = (doc: Document) => [
  ...[...doc.querySelectorAll('svg')].filter((s) => !s.parentElement?.closest('svg')),
  ...[...doc.querySelectorAll('img')].filter((i) => !OWN.test(i.getAttribute('src') ?? '')),
];

/** Whether there is a picture to bring in, or one of ours written with the whole address. */
export function hasOutsidePictures(html: string): boolean {
  return /<svg[\s>]|<img[\s>]/i.test(html) && outsides(new DOMParser().parseFromString(html, 'text/html')).some((e) => !(e instanceof SVGSVGElement && isIcon(e)));
}

const named = (name: string, type: string) => {
  const ext = type === 'image/svg+xml' ? 'svg' : type.split('/')[1].replace('jpeg', 'jpg');
  const base = name.replace(/[\\/:*?"<>|\s]+/g, ' ').trim().slice(0, 60) || '그림';
  return new RegExp(`\\.${ext}$`, 'i').test(base) ? base : `${base}.${ext}`;
};

/** The picture as a file, or null where the other site does not let it be taken. */
async function fileOf(el: Element, n: number): Promise<File | null> {
  if (el instanceof SVGSVGElement) {
    const svg = el.cloneNode(true) as SVGSVGElement;
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    if ([...svg.querySelectorAll('*')].some((e) => e.hasAttribute('xlink:href'))) svg.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
    // On its own it has no page around it to give it a size or a color.
    const [w, h] = sizeOf(svg);
    if (w && h) { svg.setAttribute('width', String(w)); svg.setAttribute('height', String(h)); }
    if (!svg.getAttribute('color')) svg.setAttribute('color', '#1f2328');
    const text = new XMLSerializer().serializeToString(svg);
    const title = svg.querySelector('title')?.textContent ?? svg.getAttribute('aria-label') ?? '';
    return new File([text], named(title || `그림 ${n}`, 'image/svg+xml'), { type: 'image/svg+xml' });
  }
  const src = el.getAttribute('src') ?? '';
  // Only a picture carried in the copy itself can be had: the page may not reach other sites, and the blob: of
  // another page cannot be read from here.
  const data = /^data:(image\/[\w.+-]+)(;[^,]*)?,(.*)$/is.exec(src);
  if (!data || !isPicture(data[1].toLowerCase())) return null;
  const type = data[1].toLowerCase();
  try {
    const bytes = /;base64/i.test(data[2] ?? '')
      ? Uint8Array.from(atob(data[3].replace(/\s+/g, '')), (c) => c.charCodeAt(0))
      : new TextEncoder().encode(decodeURIComponent(data[3]));
    return new File([bytes], named(el.getAttribute('alt') || `그림 ${n}`, type), { type });
  } catch {
    return null;
  }
}

/**
 * Puts the pictures of the copy among the card's files, and gives the copy back with them in it. Those that could not
 * be taken are left out and counted, for the person to download and add.
 */
export async function bringPictures(html: string, attach: (file: File) => Promise<FileInfo | null>): Promise<{ html: string; missed: number }> {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  let missed = 0, n = 0;
  for (const el of outsides(doc)) {
    const own = el instanceof HTMLImageElement && ownPath(el.getAttribute('src') ?? '');
    if (own) { el.setAttribute('src', own); continue; }
    if (el instanceof SVGSVGElement && isIcon(el)) { el.remove(); continue; }
    const file = await fileOf(el, ++n);
    const info = file && await attach(file);
    if (!info || !isPicture(info.type)) {
      missed++;
      el.remove();
      continue;
    }
    const img = doc.createElement('img');
    img.setAttribute('src', `/api/files/${info.id}`);
    img.setAttribute('alt', info.name);
    el.replaceWith(img);
  }
  return { html: doc.body.innerHTML, missed };
}
