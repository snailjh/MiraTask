import type { Language } from './locales.ts';
import type { RichNode } from './richText.ts';
import { hashOf } from './summary.ts';

export const TRANSLATION_KINDS = ['title', 'body', 'comment', 'label', 'guide', 'guide-ai', 'announcement'] as const;
/** What a person may have translated without turning on translation of everything, by a button. */
export const isManualKind = (kind: TranslationKind) => kind === 'body' || kind === 'announcement';
export type TranslationKind = typeof TRANSLATION_KINDS[number];
export type TranslationContent = string | RichNode | null;
// Editors and query caches may retain a different property order for the same document.
export const translationVersion = (value: TranslationContent) => hashOf(JSON.stringify(value, (_key,item:unknown) =>
 item && typeof item==='object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).toSorted(([a],[b])=>a<b?-1:a>b?1:0)) : item));
export interface TranslationResult {
 state: 'pending' | 'ready' | 'same' | 'failed' | 'changed';
 version: string;
 content?: TranslationContent;
 done?: number;
 total?: number;
}
export interface TranslationPart { key: string; text: string; kept: string[] }
export interface TranslationPlan {
 parts: TranslationPart[];
 render: (translated: ReadonlyMap<string, string>) => TranslationContent;
}

const TOKEN = /⟦KEEP_\d+⟧/g;
const opaque = new Set(['codeBlock','code','math','inlineMath','blockMath','mathematics','inlineMathBlock','diagram','chart','image','file','mention']);
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Role-like display names are ordinary vocabulary outside mentions and personal salutations.
const roleNames = new Set(['관리자','슈퍼관리자','서브관리자','사용자','멤버','일반멤버','일반 멤버','외부','게스트','테스트','admin','administrator','superadmin','super admin','user','member','guest','owner','test']);
const htmlTags = 'a|abbr|address|area|article|aside|audio|b|base|bdi|bdo|blockquote|body|br|button|canvas|caption|cite|code|col|colgroup|data|datalist|dd|del|details|dfn|dialog|div|dl|dt|em|embed|fieldset|figcaption|figure|footer|form|h[1-6]|head|header|hgroup|hr|html|i|iframe|img|input|ins|kbd|label|legend|li|link|main|map|mark|menu|meta|meter|nav|noscript|object|ol|optgroup|option|output|p|picture|pre|progress|q|rp|rt|ruby|s|samp|script|search|section|select|slot|small|source|span|strong|style|sub|summary|sup|table|tbody|td|template|textarea|tfoot|th|thead|time|title|tr|track|u|ul|var|video|wbr|svg|path|math';
const htmlNames = htmlTags.replace(/[a-z]/g,c=>`[${c}${c.toUpperCase()}]`);

/** Mask identities and literal data before asking a model; the model never controls document structure or attributes. */
export function protectedText(text: string, names: readonly string[] = []) {
 const people = names.filter(n => n.length >= 2).toSorted((a,b)=>b.length-a.length).map(n=>escape(n)+(roleNames.has(n.trim().toLowerCase())?'(?=님|씨|さん|様)':''));
 const pattern = new RegExp([
  '⟦KEEP_\\d+⟧', '```[\\s\\S]*?(?:```|$)', '~~~[\\s\\S]*?(?:~~~|$)', '`[^`\\n]+(?:`|$)',
  '\\\\\\([\\s\\S]*?\\\\\\)', '\\\\\\[[\\s\\S]*?\\\\\\]', '\\$\\$[\\s\\S]*?\\$\\$', '\\$(?!\\s)[^$\\n]+\\$(?![0-9])',
  '!?\\[[^\\]\\n]*\\]\\([^\\n)]*\\)',
  '<!--[^]*?-->', '<\\/?(?:(?:'+htmlNames+')|[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)+)(?=[\\s/>])(?:[^<>"\'\\n]|"[^"\\n]*"|\'[^\'\\n]*\')*>', '[<>]',
  '[\\w.+-]+@[\\w.-]+\\.[A-Za-z]{2,}', '(?:[A-Za-z][A-Za-z0-9+.-]*://|[Mm][Aa][Ii][Ll][Tt][Oo]:|[Ww]{3}\\.)[^\\s<>]+',
  '@[^\\s@{}<>.,:;!?()\\[\\]]+', '#\\d+', '\\|', '[\\p{Sc}]', '@', '\\b[A-Za-z](?:\\s*[=^+*/-]\\s*(?:[A-Za-z]|[0-9]+(?:\\.[0-9]+)?))+\\b',
  ...(people.length ? ['(?:'+people.join('|')+')'] : []),
  '[\\p{N}]+(?:[.,:/−+%-][\\p{N}]+)*%?',
 ].join('|'), 'gu');
 const kept: string[] = [];
 const masked = text.replace(pattern, (value) => `⟦KEEP_${kept.push(value)-1}⟧`);
 return {text:masked, kept};
}

export function validTranslation(source: string, answer: string): boolean {
 const tokens = (s: string) => [...s.matchAll(TOKEN)].map(m=>m[0]).sort();
 if (JSON.stringify(tokens(source)) !== JSON.stringify(tokens(answer))) return false;
 const bare = answer.replace(TOKEN, '');
 if (answer.length > source.length*5+300) return false;
 if ((source.match(/\*/g)?.length??0)!==(answer.match(/\*/g)?.length??0)) return false;
 // Any literal numbers, links, code or markup would be newly invented: originals are all masked.
 return !/[\p{N}`|<>\r\n]|[a-z][a-z0-9+.-]*:\/\/|www\.|@|mailto:|javascript:|data:|~~~|[\p{Sc}]|!?\[[^\]]*\]\([^)]*\)/iu.test(bare) && !!answer.trim();
}

/** Small independent text runs retain rich-text marks and layout, with sentence-sized chunks for long paragraphs. */
export function translationPlan(value: TranslationContent, names: readonly string[] = []): TranslationPlan {
 const parts: TranslationPart[] = [];
 const planText = (text: string, path: string) => {
  const masked = protectedText(text, names);
  const chunks: string[] = [];
  let chunk = '';
  for (const token of masked.text.match(/⟦KEEP_\d+⟧|[^]/gu) ?? []) {
   const index=token.match(/^⟦KEEP_(\d+)⟧$/)?.[1];
   const literal=index===undefined?undefined:masked.kept[Number(index)];
   // Keep angle delimiters and literal HTML in place; the model translates only the text between them.
   const fixed=literal==='<'||literal==='>'||!!literal&&literal.startsWith('<')&&literal.endsWith('>');
   if (token === '\n' || token === '\r' || fixed) { if (chunk) chunks.push(chunk); chunks.push(token); chunk=''; continue; }
   if (chunk.length >= 1000 && (/\s|[。.!?]/u.test(token) || chunk.length >= 1200)) { chunks.push(chunk); chunk = ''; }
   chunk += token;
  }
  if (chunk) chunks.push(chunk);
  const renderers = chunks.map((chunk, i) => {
   const kept: string[] = [];
   const local = chunk.replace(/⟦KEEP_(\d+)⟧/g, (_all,n:string)=>`⟦KEEP_${kept.push(masked.kept[Number(n)])-1}⟧`);
   const prefix = local.match(/^(?:\s*(?:#{1,6}\s+|[-*+]\s+|⟦KEEP_\d+⟧[.)]\s+|>\s+))|^\s*/)?.[0] ?? '';
   const rest = local.slice(prefix.length);
   const suffix = rest.match(/\s*$/)?.[0] ?? '';
   const core = rest.slice(0,rest.length-suffix.length);
   const key = `${path}:${i}`;
   if (/[\p{L}]/u.test(core.replace(TOKEN,''))) parts.push({key,text:core,kept});
   return (translated: ReadonlyMap<string,string>) => (prefix+(translated.get(key)??core)+suffix).replace(/⟦KEEP_(\d+)⟧/g, (_all,n:string)=>kept[Number(n)]);
  });
  return (translated: ReadonlyMap<string,string>) => renderers.map(render=>render(translated)).join('');
 };
 const walk = (node: RichNode, path: string): ((translated: ReadonlyMap<string,string>)=>RichNode) => {
  const marks = (node as RichNode & {marks?:{type:string}[]}).marks;
  if (opaque.has(node.type) || marks?.some(m=>m.type==='code')) return () => node;
  if (node.type==='text' && node.text) {
   const render = planText(node.text,path);
   return translated => ({...node,text:render(translated)});
  }
  const children = node.content?.map((child,i)=>walk(child,`${path}.${i}`));
  return translated => children ? {...node,content:children.map(render=>render(translated))} : node;
 };
 const render = typeof value === 'string' ? planText(value,'text') : value ? walk(value,'doc') : () => null;
 return {parts,render};
}
export type TranslationLanguage = Language;
