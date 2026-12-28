import { generateJSON } from '@tiptap/core';
import { plainText, type RichNode } from '../../shared/richText.ts';
import { bytes, ExportError, htmlText, type PlannedFile } from './jiraConvert.ts';
import { bodyExtensions } from './livenote/extensions.ts';
import type { Entry } from './zipRead.ts';

/**
 * Reads what the bookmarklet of Confluence saved of a space (web/src/confluenceExport.ts), and makes the pages of a
 * board of documents of it, as the server takes them in (server/routes/imports.ts). The bodies are the HTML that
 * Confluence rendered for export, read here as the editor reads a paste, with the pictures of its attachments, and
 * links to other pages of the space that lead to those pages here.
 */

/** A page, under the one that `parent` names. Who wrote it is found here by `author`, else it is who takes it in. */
export type PlannedPage = {
  key: string;
  title: string;
  description: RichNode | null;
  parent: string | null;
  position: number;
  author: { name: string; email: string | null } | null;
  createdAt: string | null;
  updatedAt: string | null;
  comments: string[];
};
export type ConfluencePlan = {
  source: string;
  space: string;
  name: string;
  isTrial: boolean;
  /** How many pages there were in Confluence when it was read. */
  expected: number;
  /** Each after the one it is under. */
  pages: PlannedPage[];
  files: PlannedFile[];
  /** What Confluence would not give as it should, left out: pages, attachments and pictures, each said in a line. */
  skipped: string[];
};

/** The JSON of Confluence, read as it comes. */
type Json = any;

const cut = (s: string, max: number) => (s.length > max ? s.slice(0, max - 1) + '…' : s);
/** A time of Confluence, as the server takes it, or none. */
const isoOf = (s: unknown) => (typeof s === 'string' && !Number.isNaN(Date.parse(s)) && /T\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/.test(s) ? new Date(s).toISOString() : null);
/** A time as it was on the clock where Confluence is, for the first line of a comment. */
const timeOf = (s: unknown) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) ? `${s.slice(0, 10)} ${s.slice(11, 16)}` : '');

/**
 * Where a link to another page of the space leads, until that page is in: then the server makes it the page here, or
 * the page in Confluence while it is not, which a later import of the rest makes the page here.
 */
export const pageLink = (id: string) => `/confluence-page/${id}`;

/** The little pictures of Confluence, as the characters they are. */
const EMOTICONS: Record<string, string> = {
  smile: '🙂', sad: '🙁', cheeky: '😛', laugh: '😄', wink: '😉', 'thumbs-up': '👍', 'thumbs-down': '👎', information: 'ℹ️',
  tick: '✅', cross: '❌', warning: '⚠️', plus: '➕', minus: '➖', question: '❓', 'light-on': '💡', 'light-off': '💡',
  'yellow-star': '⭐', 'red-star': '⭐', 'green-star': '⭐', 'blue-star': '⭐', heart: '❤️', 'broken-heart': '💔',
};

/** The number of a page that a link of Confluence leads to, by what it says of itself or by its address. */
function pageOf(a: Element, url: URL | null) {
  if (a.getAttribute('data-linked-resource-type') === 'page') return a.getAttribute('data-linked-resource-id');
  return url?.searchParams.get('pageId') ?? /\/pages\/(\d+)(?:\/|$)/.exec(url?.pathname ?? '')?.[1] ?? null;
}

/**
 * Makes the HTML of a page of Confluence fit for a page here: no script, no table of contents of its own (a page has
 * one), information panels as quotes, task lists as checklists, the pictures of attachments as `confluence_<id>`,
 * which the server makes the files, and links to pages as `pageLink`. `names` find an attachment by the page it is
 * on and its file name, as a picture's address says.
 */
export function cleanConfluence(html: string, source: string, names: Map<string, string>, page = '') {
  const body = new DOMParser().parseFromString(`<body>${html}`, 'text/html').body;
  body.querySelectorAll('script, style, iframe, object, embed, form, input, button, textarea, select, noscript, .toc-macro, .aui-icon, .confluence-information-macro-icon, .expand-control-icon').forEach((el) => el.remove());
  const replace = (el: Element, tag: string, children: Node[] = [...el.childNodes]) => {
    const next = document.createElement(tag);
    next.append(...children);
    el.replaceWith(next);
    return next;
  };
  body.querySelectorAll('.confluence-information-macro').forEach((panel) => {
    const inside = panel.querySelector('.confluence-information-macro-body');
    const title = panel.querySelector('.title');
    const quote = replace(panel, 'blockquote', inside ? [...inside.childNodes] : [...panel.childNodes]);
    if (title?.textContent?.trim()) {
      const strong = document.createElement('p');
      strong.innerHTML = `<strong></strong>`;
      strong.firstElementChild!.textContent = title.textContent.trim();
      quote.prepend(strong);
    }
  });
  body.querySelectorAll('ul.inline-task-list').forEach((list) => {
    list.setAttribute('data-type', 'taskList');
    list.querySelectorAll(':scope > li').forEach((li) => {
      li.setAttribute('data-type', 'taskItem');
      li.setAttribute('data-checked', String(li.classList.contains('checked')));
      if (!li.querySelector(':scope > p')) {
        const p = document.createElement('p');
        p.append(...[...li.childNodes].filter((n) => !(n instanceof Element && /^(UL|OL)$/.test(n.tagName))));
        li.prepend(p);
      }
    });
  });
  body.querySelectorAll('a.confluence-userlink, a.user-mention').forEach((a) => a.replaceWith(`@${a.textContent?.trim() ?? ''}`));
  body.querySelectorAll('img').forEach((img) => {
    if (img.matches('.emoticon') || /\/images\/icons\//.test(img.getAttribute('src') ?? '')) {
      const emoticon = img.getAttribute('data-emoticon-name') || /emoticon-([\w-]+)/.exec(img.className)?.[1] || '';
      return img.replaceWith(EMOTICONS[emoticon] ?? img.getAttribute('alt') ?? '');
    }
    const src = img.getAttribute('data-image-src') || img.getAttribute('src') || '';
    const at = /\/download\/(?:attachments|thumbnails)\/(\d+)\/([^?#]+)/.exec(src);
    let named = '';
    try {
      named = at ? decodeURIComponent(at[2].replace(/\+/g, ' ')).normalize('NFC') : '';
    } catch {}
    let file = img.getAttribute('data-linked-resource-type') === 'attachment' || img.matches('.confluence-embedded-image') ? img.getAttribute('data-linked-resource-id') : null;
    if (file && !names.has(`id:${file.replace(/^att/, '')}`)) file = null;
    const alias = img.getAttribute('data-linked-resource-default-alias')?.normalize('NFC');
    file = file?.replace(/^att/, '') ?? (at && names.get(`${at[1]}/${named}`)) ?? (alias && page && names.get(`${page}/${alias}`)) ?? (page && names.get(`src:${page}:${src}`)) ?? null;
    let last = '';
    try {
      last = decodeURIComponent(new URL(src, source + '/').pathname.split('/').pop() ?? '');
    } catch {}
    const name = alias || img.getAttribute('alt') || named || (/\.\w{2,5}$/.test(last) ? last : '') || '그림';
    if (!file) return img.replaceWith(`[그림: ${name}]`);
    const picture = document.createElement('img');
    picture.setAttribute('src', `/api/files/confluence_${file}`);
    picture.setAttribute('alt', name);
    const link = img.closest('a');
    (link && link.textContent?.trim() === '' && link.querySelectorAll('img').length === 1 ? link : img).replaceWith(picture);
  });
  body.querySelectorAll('a').forEach((a) => {
    const href = a.getAttribute('href');
    let url: URL | null = null;
    try {
      url = href && !href.startsWith('#') ? new URL(href, source + '/') : null;
    } catch {}
    const page = pageOf(a, url);
    if (page && /^\d+$/.test(page)) a.setAttribute('href', pageLink(page));
    else if (url && /^(https?|mailto):$/.test(url.protocol)) a.setAttribute('href', url.href);
    else a.removeAttribute('href');
  });
  body.querySelectorAll('h1').forEach((el) => replace(el, 'h2'));
  body.querySelectorAll('h5, h6').forEach((el) => replace(el, 'h4'));
  return body.innerHTML;
}

const bodyOf = (html: string) => generateJSON(html, bodyExtensions) as RichNode;

function descriptionOf(page: Json, source: string, names: Map<string, string>) {
  const html = page.body?.export_view?.value ?? page.body?.view?.value;
  if (typeof html !== 'string' || !html.trim()) return null;
  const doc = bodyOf(cleanConfluence(html, source, names, String(page.id)));
  if (!plainText(doc).trim() && !JSON.stringify(doc).includes('"image"')) return null;
  // A request holds up to 1 MB: a body that alone would take most of it is left in Confluence.
  return bytes(doc) < 600_000 ? doc : bodyOf(`<p>본문이 너무 커서 옮기지 못했습니다. Confluence의 원래 페이지에서 보세요.</p>`);
}

function commentOf(c: Json) {
  const who = c.history?.createdBy?.displayName ?? c.history?.createdBy?.username ?? '';
  const text = typeof c.body?.view?.value === 'string' ? htmlText(c.body.view.value) : '';
  const quoted = c.extensions?.location === 'inline' && c.extensions?.inlineProperties?.originalSelection;
  const where = c.ancestors?.length ? ' · 답글' : quoted ? ` · 본문 "${cut(String(quoted), 60)}"에 단 댓글` : '';
  return cut(`Confluence · ${who} · ${timeOf(c.history?.createdDate)}${where}\n${text || '(내용 없음)'}`, 10_000);
}

/** As many comments as leave room in a request for the rest of the page; the others are left in Confluence. */
function fitComments(all: string[]) {
  let room = 300_000;
  const kept = all.filter((c, i) => i < 4_999 && (room -= bytes(c)) >= 0);
  return kept.length === all.length ? all : [...kept, `댓글이 너무 많아 ${all.length - kept.length}개는 옮기지 못했습니다. Confluence의 원래 페이지에서 보세요.`];
}

/**
 * Reads an export, checking that it is whole: every page that the manifest lists, with as many comments, and every
 * attachment with its size. `onStep` hears how far it is.
 */
export async function readConfluenceExport(entries: Entry[], onStep?: (done: number, total: number) => void): Promise<ConfluencePlan> {
  const manifests = entries.filter((e) => e.path === 'manifest.json' || e.path.endsWith('/manifest.json'));
  if (!manifests.length) throw new ExportError('manifest.json이 없습니다. 북마클릿으로 받은 zip 파일을 골라 주세요.');
  if (manifests.length > 1) throw new ExportError('내보낸 것이 여러 개 들어 있습니다. 하나만 골라 주세요.');
  const root = manifests[0].path.slice(0, -'manifest.json'.length);
  const byPath = new Map(entries.map((e) => [e.path, e]));
  const read = async (path: string): Promise<Json> => {
    const entry = byPath.get(root + path);
    if (!entry) throw new ExportError(`${path}이 없습니다. 내보낸 파일이 덜 들어 있습니다.`);
    try {
      return JSON.parse((await (await entry.blob()).text()).replace(/^﻿/, ''));
    } catch {
      throw new ExportError(`${path}을 읽지 못했습니다.`);
    }
  };

  const m = await read('manifest.json');
  if (typeof m.space !== 'string') throw new ExportError(m.project ? 'Jira에서 받은 파일입니다. 위의 Jira에서 받기에 올려 주세요.' : 'Confluence에서 받은 파일이 아닙니다.');
  const space = m.space;
  let source = String(m.source ?? '');
  try {
    source = new URL(source).href.replace(/\/+$/, '');
  } catch {
    throw new ExportError('manifest.json에 Confluence 주소가 없습니다.');
  }
  if (!/^~?[\w.-]+$/.test(space)) throw new ExportError('manifest.json의 스페이스 키가 이상합니다.');
  // What Confluence would not give is left out and told of, so that the rest comes in; a later import adds it.
  const errors: Json[] = Array.isArray(m.errors) ? m.errors : [];
  const skipped: string[] = [
    ...errors.map((e) => (e?.id ? `페이지 ${e.id}: ` : '') + String(e?.error ?? '')),
    ...(Array.isArray(m.skipped) ? m.skipped : []).map((e: Json) => `${e?.title ?? e?.id} · ${e?.file}: ${e?.error}`),
  ];
  if (!m.trial && !m.complete && !errors.length) throw new ExportError('끝까지 받지 못한 파일입니다. Confluence에서 다시 받아 주세요.');
  const listed: Json[] = m.pages ?? [];
  const failed = new Set(errors.filter((e) => /^[0-9]+$/.test(String(e?.id ?? ''))).map((e) => String(e.id)));
  if (!m.trial && listed.length + failed.size < m.expected_pages) throw new ExportError(`Confluence에는 페이지가 ${m.expected_pages}쪽인데 ${listed.length}쪽만 들어 있습니다.`);
  const ids = new Set<string>();
  for (const item of listed) {
    if (!/^[0-9]+$/.test(String(item.id))) throw new ExportError(`manifest.json의 페이지 번호가 이상합니다: ${item.id}`);
    if (ids.has(item.id)) throw new ExportError(`${item.id} 페이지가 두 번 들어 있습니다.`);
    ids.add(item.id);
  }
  const info = await read('space.json');

  // Every attachment by its number, and by the page it is on with its name, as the address of a picture has it.
  const names = new Map<string, string>();
  const files: PlannedFile[] = [];
  /** A file of the zip as the manifest says it is, or why not. */
  const entryOf = (item: Json, a: Json, name: string) => {
    const entry = byPath.get(root + String(a.path ?? ''));
    const wrong = !entry ? '파일이 zip에 없습니다.' : entry.size !== a.size ? '크기가 manifest.json과 다릅니다.' : !/^[0-9a-f]{64}$/.test(a.sha256 ?? '') ? 'manifest.json의 정보가 이상합니다.' : '';
    if (wrong) skipped.push(`${item.title} · ${name}: ${wrong}`);
    return wrong ? null : entry!;
  };
  for (const item of listed) {
    for (const a of item.attachments ?? []) {
      if (!/^[0-9]+$/.test(String(a.id))) {
        skipped.push(`${item.title} · ${a.filename}: 첨부 번호가 이상합니다.`);
        continue;
      }
      const entry = entryOf(item, a, String(a.filename));
      if (!entry) continue;
      names.set(`id:${a.id}`, String(a.id));
      names.set(`${item.id}/${String(a.filename).normalize('NFC')}`, String(a.id));
      files.push({ key: String(item.id), id: String(a.id), name: String(a.filename), type: a.mediaType || 'application/octet-stream', size: a.size, sha256: a.sha256, entry });
    }
    // A picture the page showed that was none of its attachments, numbered past any number of Confluence.
    for (const [n, a] of (item.images ?? []).entries()) {
      const name = String(a.path ?? '').split('/').pop()?.replace(/^\d+_/, '') || '그림';
      const entry = entryOf(item, a, name);
      if (!entry || typeof a.src !== 'string' || n > 9998) continue;
      const id = `99${item.id}${String(n + 1).padStart(4, '0')}`;
      names.set(`src:${item.id}:${a.src}`, id);
      files.push({ key: String(item.id), id, name, type: /^image\/[\w.+-]+$/.test(a.mediaType ?? '') ? a.mediaType : 'application/octet-stream', size: a.size, sha256: a.sha256, entry });
    }
  }

  const childrenOf = new Map<string, string[]>(listed.map((i) => [String(i.id), (i.children ?? []).map(String)]));
  const planned: PlannedPage[] = [];
  for (const [n, item] of listed.entries()) {
    onStep?.(n, listed.length);
    const page = await read(`pages/${item.id}.json`);
    const comments: Json[] = await read(`comments/${item.id}.json`);
    if (String(page.id) !== String(item.id)) throw new ExportError(`pages/${item.id}.json에 다른 페이지(${page.id})가 들어 있습니다.`);
    if (!Array.isArray(comments) || comments.length !== item.comments) throw new ExportError(`${item.title}의 댓글 수가 manifest.json과 다릅니다.`);
    // Under the nearest page above it that came too; at the top when none did, as in a trial.
    const above = ((page.ancestors ?? []) as Json[]).map((a) => String(a.id)).filter((id) => ids.has(id));
    const parent = above.at(-1) ?? null;
    const order = parent ? childrenOf.get(parent) ?? [] : [];
    const position = parent ? (order.includes(String(item.id)) ? order.indexOf(String(item.id)) : order.length + n) : String(item.id) === String(m.home) ? 0 : n + 1;
    const by = page.history?.createdBy;
    const email = typeof by?.email === 'string' && by.email.includes('@') ? by.email.trim().toLowerCase() : null;
    planned.push({
      key: String(item.id),
      title: cut(String(page.title ?? '').trim(), 300) || String(item.id),
      description: descriptionOf(page, source, names),
      parent,
      position,
      author: by ? { name: String(by.displayName ?? by.username ?? '').trim(), email } : null,
      createdAt: isoOf(page.history?.createdDate),
      updatedAt: isoOf(page.version?.when) ?? isoOf(page.history?.lastUpdated?.when),
      comments: fitComments(comments.toSorted((a, b) => String(a.history?.createdDate ?? '').localeCompare(String(b.history?.createdDate ?? ''))).map(commentOf)),
    });
  }
  onStep?.(listed.length, listed.length);

  // Each page after the one it is under, so that it has somewhere to go.
  const byKey = new Map(planned.map((p) => [p.key, p]));
  const depth = (p: PlannedPage, seen = new Set<string>()): number => (p.parent && !seen.has(p.key) && byKey.has(p.parent) ? 1 + depth(byKey.get(p.parent)!, seen.add(p.key)) : 0);
  const pages = planned.map((p) => ({ p, d: depth(p) })).sort((a, b) => a.d - b.d || a.p.position - b.p.position).map((x) => x.p);
  return {
    source,
    space,
    name: cut(String(info.name ?? '').trim(), 60) || space,
    isTrial: !!m.trial,
    expected: Number(m.expected_pages) || listed.length,
    pages,
    files,
    skipped,
  };
}
