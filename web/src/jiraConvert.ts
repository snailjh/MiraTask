import { generateJSON } from '@tiptap/core';
import { plainText, type RichNode } from '../../shared/richText.ts';
import type { Priority } from '../../shared/types.ts';
import { bodyExtensions } from './livenote/extensions.ts';
import type { Entry } from './zipRead.ts';

/**
 * Reads what the bookmarklet, or the exporter of jira-to-dooray, saved of a project of Jira, and makes cards of its
 * issues as the server takes them in (server/routes/imports.ts). The bodies are HTML that Jira rendered, read here as
 * the editor reads a paste, with the pictures of its attachments.
 */

export type Stage = 'todo' | 'doing' | 'done';
/** An issue as a card. Who it is given to is by `person`, a key of `Plan.people`, until the user says who that is here. */
export type PlannedIssue = {
  key: string;
  title: string;
  description: RichNode | null;
  stage: Stage;
  priority: Priority;
  startDate: string | null;
  dueDate: string | null;
  doneDate: string | null;
  person: string | null;
  comments: string[];
};
export type PlannedFile = { key: string; id: string; name: string; type: string; size: number; sha256: string; entry: Entry };
/** Someone an issue was given to in Jira. */
export type JiraPerson = { id: string; name: string; email: string | null; issues: number };
export type Plan = {
  source: string;
  project: string;
  name: string;
  isTrial: boolean;
  /** How many issues there were in Jira when it was read. */
  expected: number;
  issues: PlannedIssue[];
  parents: { key: string; parent: string }[];
  files: PlannedFile[];
  people: JiraPerson[];
};

export class ExportError extends Error {}

/** The JSON of Jira, read as it comes. */
type Json = any;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const dateOf = (s: unknown) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);
/** A time of Jira, as it was on the clock where Jira is. */
const timeOf = (s: unknown) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) ? `${s.slice(0, 10)} ${s.slice(11, 16)}` : '');
const cut = (s: string, max: number) => (s.length > max ? s.slice(0, max - 1) + '…' : s);

export const stageOf = (category: unknown): Stage => (category === 'done' ? 'done' : category === 'indeterminate' ? 'doing' : 'todo');

/** By the name, as most Jiras keep the names they came with, in English or Korean; else by the number of the built-in ones. */
export function priorityOf(p: Json): Priority {
  const name = String(p?.name ?? '').toLowerCase();
  if (/highest|blocker|critical|urgent|가장 높음|매우 높음|긴급|치명/.test(name)) return 'urgent';
  if (/high|major|높음/.test(name)) return 'high';
  if (/low|minor|trivial|낮음/.test(name)) return 'low';
  if (/medium|normal|보통|중간/.test(name)) return 'medium';
  return (['urgent', 'urgent', 'high', 'medium', 'low', 'low'] as const)[Number(p?.id)] ?? 'medium';
}

/** The text of Jira's wiki markup, for comments that came without their HTML. */
export function wikiText(s: string) {
  return s
    .replace(/\r\n?/g, '\n')
    .replace(/\{(code|noformat|quote|panel|color)(:[^}]*)?\}/g, '')
    .replace(/\[([^|\]\n]+)\|([^\]\n]+)\]/g, (_, label: string, to: string) => (label.trim() === to.trim() ? to : `${label} (${to})`))
    .replace(/\[~([^\]\n]+)\]/g, '@$1')
    .replace(/\[((?:https?|mailto|file):[^\]\n]+)\]/g, '$1')
    .replace(/!([^!\s|][^!\n|]*?\.[A-Za-z0-9]{2,5})(\|[^!\n]*)?!/g, '[그림: $1]')
    .replace(/^h[1-6]\.\s*/gm, '')
    .replace(/^bq\.\s*/gm, '> ')
    .replace(/(^|[\s(])\*(\S(?:[^*\n]*\S)?)\*(?=[\s).,!?:;]|$)/gm, '$1$2')
    .replace(/^([*#-]+)\s+/gm, (_, m: string) => '  '.repeat(m.length - 1) + '• ')
    .replace(/\\\\/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The text of HTML that Jira rendered, with its lines. */
export function htmlText(html: string) {
  const body = new DOMParser().parseFromString(`<body>${html}`, 'text/html').body;
  body.querySelectorAll('img').forEach((img) => (isIcon(img) ? img.remove() : img.replaceWith(`[그림: ${img.getAttribute('alt') || '그림'}]`)));
  body.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  body.querySelectorAll('li').forEach((li) => li.prepend('• '));
  body.querySelectorAll('p, div, li, tr, pre, blockquote, h1, h2, h3, h4, h5, h6').forEach((el) => el.append('\n'));
  body.querySelectorAll('td, th').forEach((el) => el.append('\t'));
  return (body.textContent ?? '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** The little pictures Jira draws itself, as smileys and the mark after a link to an attachment. */
const isIcon = (img: Element) => /\/images\/icons\//.test(img.getAttribute('src') ?? '') || img.matches('.emoticon, .rendericon');
/** The number of the attachment of Jira that a picture, or the link around it, shows. */
const attachmentOf = (url: string | null | undefined) => /\/secure\/(?:attachment|thumbnail)\/(\d+)\//.exec(url ?? '')?.[1];

/**
 * Makes the HTML of Jira fit for a card: no script, links that go to Jira from anywhere, and headings in the sizes a
 * card has. A picture of an attachment stands for it by its number, as `jira_<number>`, until the attachment is in:
 * then the server makes it the file (server/routes/imports.ts). `names` are those of the issue's attachments.
 */
export function cleanHtml(html: string, source: string, names = new Map<string, string>()) {
  const body = new DOMParser().parseFromString(`<body>${html}`, 'text/html').body;
  body.querySelectorAll('script, style, iframe, object, embed, form, input, button, textarea, select, noscript').forEach((el) => el.remove());
  body.querySelectorAll('img').forEach((img) => {
    if (isIcon(img)) return img.remove();
    const link = img.closest('a');
    const id = attachmentOf(img.getAttribute('src')) ?? attachmentOf(link?.getAttribute('href'));
    const name = (id && names.get(id)) || img.getAttribute('alt') || decodeURIComponent(img.getAttribute('src')?.split('/').pop()?.split('?')[0] ?? '') || '그림';
    if (!id) return img.replaceWith(`[그림: ${name}]`);
    const picture = document.createElement('img');
    picture.setAttribute('src', `/api/files/jira_${id}`);
    picture.setAttribute('alt', name);
    // A thumbnail is in a link to the whole picture, which is the picture now.
    (link && link.textContent?.trim() === '' && link.querySelectorAll('img').length === 1 ? link : img).replaceWith(picture);
  });
  body.querySelectorAll('a').forEach((a) => {
    const href = a.getAttribute('href');
    let url: URL | null = null;
    try {
      url = href ? new URL(href, source + '/') : null;
    } catch {}
    if (url && /^(https?|mailto):$/.test(url.protocol)) a.setAttribute('href', url.href);
    else a.removeAttribute('href');
  });
  const rename = (from: string, to: string) =>
    body.querySelectorAll(from).forEach((el) => {
      const next = document.createElement(to);
      next.append(...el.childNodes);
      el.replaceWith(next);
    });
  rename('h1', 'h2');
  rename('h5, h6', 'h4');
  return body.innerHTML;
}

const bodyOf = (html: string) => generateJSON(html, bodyExtensions) as RichNode;

/** The body of a card from an issue: what was written in Jira, with its pictures. None where nothing was written. */
function descriptionOf(issue: Json, source: string) {
  const rendered = issue.renderedFields?.description;
  const names = new Map<string, string>((issue.fields?.attachment ?? []).map((a: Json) => [String(a.id), String(a.filename ?? '')]));
  const written = typeof rendered === 'string' && rendered.trim() ? cleanHtml(rendered, source, names)
    : typeof issue.fields?.description === 'string' && issue.fields.description.trim()
      ? wikiText(issue.fields.description).split('\n').map((l) => `<p>${esc(l)}</p>`).join('')
      : '';
  if (!written) return null;
  const doc = bodyOf(written);
  if (!plainText(doc).trim() && !JSON.stringify(doc).includes('"image"')) return null;
  // A request holds up to 1 MB: a body that alone would take most of it is left in Jira.
  return bytes(doc) < 600_000 ? doc : bodyOf(`<p>본문이 너무 커서 옮기지 못했습니다. Jira의 ${esc(issue.key)}에서 보세요.</p>`);
}

const encoder = new TextEncoder();
export const bytes = (v: unknown) => encoder.encode(JSON.stringify(v)).length;

function commentOf(c: Json) {
  const who = c.author?.displayName ?? c.author?.name ?? '';
  const text = typeof c.renderedBody === 'string' && c.renderedBody.trim() ? htmlText(c.renderedBody) : wikiText(String(c.body ?? ''));
  return cut(`Jira · ${who} · ${timeOf(c.created)}\n${text || '(내용 없음)'}`, 10_000);
}

/** As many comments as leave room in a request for the rest of the issue; the others are left in Jira. */
function fitComments(all: string[], key: string) {
  let room = 300_000;
  const kept = all.filter((c, i) => i < 4_999 && (room -= bytes(c)) >= 0);
  return kept.length === all.length ? all : [...kept, `댓글이 너무 많아 ${all.length - kept.length}개는 옮기지 못했습니다. Jira의 ${key}에서 보세요.`];
}

/** The path of an attachment from the root of the export. jira-to-dooray wrote where it was on the disk. */
const relative = (path: string) => {
  const p = path.replace(/\\/g, '/');
  const at = p.lastIndexOf('/attachments/');
  return p.startsWith('attachments/') || at < 0 ? p : p.slice(at + 1);
};

/**
 * Reads an export, checking that it is whole: every issue that the manifest lists, with as many comments, and every
 * attachment with its size. `onStep` hears how far it is, as there may be thousands of issues to read.
 */
export async function readExport(entries: Entry[], onStep?: (done: number, total: number) => void): Promise<Plan> {
  const manifests = entries.filter((e) => e.path === 'manifest.json' || e.path.endsWith('/manifest.json'));
  if (!manifests.length) throw new ExportError('manifest.json이 없습니다. 북마클릿으로 받은 zip 파일이나, 내보낸 폴더를 골라 주세요.');
  if (manifests.length > 1) throw new ExportError('내보낸 것이 여러 개 들어 있습니다. 하나만 골라 주세요.');
  const root = manifests[0].path.slice(0, -'manifest.json'.length);
  const byPath = new Map(entries.map((e) => [e.path, e]));
  const read = async (path: string): Promise<Json> => {
    const entry = byPath.get(root + path);
    if (!entry) throw new ExportError(`${path}이 없습니다. 내보낸 파일이 덜 들어 있습니다.`);
    try {
      return JSON.parse((await (await entry.blob()).text()).replace(/^﻿/, ''));
    } catch (e) {
      throw e instanceof ExportError ? e : new ExportError(`${path}을 읽지 못했습니다.`);
    }
  };

  const m = await read('manifest.json');
  if (typeof m.space === 'string') throw new ExportError('Confluence에서 받은 파일입니다. 아래의 받은 Confluence 파일 올리기에 올려 주세요.');
  const project = String(m.project ?? '');
  let source = String(m.source ?? '').replace(/\/+$/, '');
  try {
    source = new URL(source).href.replace(/\/+$/, '');
  } catch {
    throw new ExportError('manifest.json에 Jira 주소가 없습니다.');
  }
  if (!/^[A-Z][A-Z0-9_]*$/.test(project)) throw new ExportError('manifest.json의 프로젝트 키가 이상합니다.');
  if (m.errors?.length) {
    const [first] = m.errors;
    throw new ExportError(`Jira에서 받을 때 ${m.errors.length}건이 잘못되었습니다${first ? ` (${first.key ? first.key + ': ' : ''}${first.error})` : ''}. Jira에서 다시 받아 주세요.`);
  }
  if (!m.trial && !m.complete) throw new ExportError('끝까지 받지 못한 파일입니다. Jira에서 다시 받아 주세요.');
  const listed: Json[] = m.issues ?? [];
  if (!m.trial && listed.length !== m.expected_issues) throw new ExportError(`Jira에는 이슈가 ${m.expected_issues}건인데 ${listed.length}건만 들어 있습니다.`);
  const keyPattern = new RegExp(`^${project}-[0-9]+$`);
  const keys = new Set<string>();
  for (const item of listed) {
    if (!keyPattern.test(item.key)) throw new ExportError(`다른 프로젝트의 이슈가 섞였습니다: ${item.key}`);
    if (keys.has(item.key)) throw new ExportError(`${item.key}가 두 번 들어 있습니다.`);
    keys.add(item.key);
  }

  const projectInfo = await read('project.json');

  const issues: PlannedIssue[] = [];
  const parents: Plan['parents'] = [];
  const files: PlannedFile[] = [];
  const people = new Map<string, JiraPerson>();
  for (const [n, item] of listed.entries()) {
    onStep?.(n, listed.length);
    const issue = await read(`issues/${item.key}.json`);
    const comments: Json[] = await read(`comments/${item.key}.json`);
    if (issue.key !== item.key) throw new ExportError(`issues/${item.key}.json에 다른 이슈(${issue.key})가 들어 있습니다.`);
    if (!Array.isArray(comments) || comments.length !== item.comments) throw new ExportError(`${item.key}의 댓글 수가 manifest.json과 다릅니다.`);
    const f = issue.fields ?? {};
    const stage = stageOf(f.status?.statusCategory?.key);
    const created = dateOf(f.created);
    const dueDate = dateOf(f.duedate);
    const startDate = created && dueDate && dueDate < created ? dueDate : created;
    let person: string | null = null;
    if (f.assignee) {
      const email = typeof f.assignee.emailAddress === 'string' && f.assignee.emailAddress.includes('@') ? f.assignee.emailAddress.trim().toLowerCase() : null;
      const name = String(f.assignee.displayName ?? f.assignee.name ?? '').trim() || (email ?? '이름 없음');
      person = String(f.assignee.key ?? f.assignee.name ?? f.assignee.accountId ?? email ?? name);
      const known = people.get(person) ?? { id: person, name, email, issues: 0 };
      known.issues++;
      people.set(person, known);
    }
    issues.push({
      key: item.key,
      title: cut(String(f.summary ?? '').trim(), 300) || item.key,
      description: descriptionOf(issue, source),
      stage,
      priority: priorityOf(f.priority),
      startDate,
      dueDate,
      doneDate: stage === 'done' ? dateOf(f.resolutiondate) ?? dateOf(f.statuscategorychangedate) ?? dateOf(f.updated) : null,
      person,
      comments: fitComments(comments.map(commentOf), item.key),
    });
    if (f.parent?.key && keys.has(f.parent.key)) parents.push({ key: item.key, parent: f.parent.key });
    const types = new Map<string, string>((f.attachment ?? []).map((a: Json) => [String(a.id), String(a.mimeType ?? '')]));
    for (const a of item.attachments ?? []) {
      const path = relative(String(a.path ?? ''));
      const entry = byPath.get(root + path);
      if (!entry) throw new ExportError(`${item.key}의 첨부 ${a.filename}이 없습니다.`);
      if (entry.size !== a.size) throw new ExportError(`${item.key}의 첨부 ${a.filename}의 크기가 manifest.json과 다릅니다.`);
      if (!/^[0-9a-f]{64}$/.test(a.sha256 ?? '') || !/^[0-9]+$/.test(String(a.id))) throw new ExportError(`manifest.json의 ${item.key} 첨부 정보가 이상합니다.`);
      files.push({ key: item.key, id: String(a.id), name: String(a.filename), type: types.get(String(a.id)) || 'application/octet-stream', size: a.size, sha256: a.sha256, entry });
    }
  }
  onStep?.(listed.length, listed.length);
  return {
    source,
    project,
    name: cut(String(projectInfo.name ?? '').trim(), 60) || project,
    isTrial: !!m.trial,
    expected: Number(m.expected_issues) || listed.length,
    issues,
    parents,
    files,
    people: [...people.values()].sort((a, b) => b.issues - a.issues),
  };
}

/** The issues in parts that each fit in a request, which holds up to 1 MB. */
export function batches<T>(items: T[], max = 700_000, count = 200): T[][] {
  const out: T[][] = [];
  let part: T[] = [];
  let size = 0;
  for (const item of items) {
    const n = bytes(item);
    if (part.length && (size + n > max || part.length >= count)) {
      out.push(part);
      part = [];
      size = 0;
    }
    part.push(item);
    size += n;
  }
  if (part.length) out.push(part);
  return out;
}
