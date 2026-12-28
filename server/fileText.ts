import { readFileSync, statSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import type { Db } from './db.ts';

/** What is read of one file, in characters, and up to which size a file is read at all. */
const MAX_TEXT = 200_000;
const MAX_SIZE = 40 * 1024 * 1024;
const BACKFILL = 30_000; // ms after the start, for the files that were there before

const TEXT = /\.(txt|md|markdown|csv|tsv|json|log|xml|ya?ml|ini|sql|js|ts|py|java|c|cpp|h|cs|go|rs|sh|html?)$/i;

/** The entries of a zip file, by name. Enough for the documents of Office and Hancom. */
function unzip(buffer: Buffer): Map<string, () => Buffer> {
  const entries = new Map<string, () => Buffer>();
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 66_000); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) return entries;
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  for (let n = 0; n < count && buffer.readUInt32LE(at) === 0x02014b50; n++) {
    const method = buffer.readUInt16LE(at + 10);
    const packed = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extra = buffer.readUInt16LE(at + 30);
    const comment = buffer.readUInt16LE(at + 32);
    const local = buffer.readUInt32LE(at + 42);
    const name = buffer.toString('utf8', at + 46, at + 46 + nameLength);
    entries.set(name, () => {
      const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
      const data = buffer.subarray(start, start + packed);
      return method === 8 ? inflateRawSync(data) : data;
    });
    at += 46 + nameLength + extra + comment;
  }
  return entries;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** The text in some XML, a line for each paragraph that `paragraph` ends. */
function xmlText(xml: string, paragraph: RegExp): string {
  return xml
    .replace(paragraph, '\n')
    .replace(/<(?:w:tab|hp:tab)\b[^>]*\/>/g, '\t')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, e: string) =>
      e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e] ?? all))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n');
}

/** Parts of a zip whose names match, in their natural order: slide2 before slide10. */
const partsOf = (zip: Map<string, () => Buffer>, name: RegExp) =>
  [...zip.keys()].filter((k) => name.test(k)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((k) => zip.get(k)!().toString('utf8'));

/** The words in a file, as far as they can be read. Empty when there are none, or it is not a kind that can be read. */
export async function extractText(path: string, name: string, type: string): Promise<string> {
  const size = statSync(path, { throwIfNoEntry: false })?.size ?? 0;
  if (!size || size > MAX_SIZE) return '';
  const ext = /\.(\w+)$/.exec(name)?.[1].toLowerCase() ?? '';
  if (type === 'application/pdf' || ext === 'pdf') {
    const { extractText: fromPdf, getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(readFileSync(path)));
    const { text } = await fromPdf(pdf, { mergePages: true });
    return text.replace(/[ \t]+/g, ' ').trim().slice(0, MAX_TEXT);
  }
  if (TEXT.test(name) || type.startsWith('text/') || type === 'application/json') {
    const text = readFileSync(path, 'utf8');
    return (/\.html?$/i.test(name) || type === 'text/html' ? xmlText(text.replace(/<(script|style)[^]*?<\/\1>/gi, ''), /<\/(p|div|li|h\d|tr)>|<br\s*\/?>/gi) : text).trim().slice(0, MAX_TEXT);
  }
  const zipped: Record<string, [RegExp, RegExp]> = {
    docx: [/^word\/document\.xml$/, /<\/w:p>/g],
    pptx: [/^ppt\/slides\/slide\d+\.xml$/, /<\/a:p>/g],
    xlsx: [/^xl\/sharedStrings\.xml$/, /<\/si>/g],
    hwpx: [/^Contents\/section\d+\.xml$/, /<\/hp:p>/g],
  };
  const kind = zipped[ext];
  if (!kind) return '';
  const zip = unzip(readFileSync(path));
  return partsOf(zip, kind[0]).map((xml) => xmlText(xml, kind[1]).trim()).filter(Boolean).join('\n\n').trim().slice(0, MAX_TEXT);
}

/**
 * The words in the attached files, read once each after they arrive, for the AI to look through. Kept in a table of
 * their own; a file that could not be read has an empty text.
 */
export class FileTexts {
  private queue: string[] = [];
  private isBusy = false;
  private db: Db;
  private pathOf: (id: string) => string;

  constructor(db: Db, pathOf: (id: string) => string) {
    this.db = db;
    this.pathOf = pathOf;
    setTimeout(() => this.backfill(), BACKFILL).unref();
  }

  /** Reads a file that has just been added. */
  add(id: string) {
    this.queue.push(id);
    void this.work();
  }

  /** The files that have not been read yet. */
  backfill() {
    const ids = this.db.prepare('SELECT id FROM files WHERE id NOT IN (SELECT file_id FROM file_texts) ORDER BY created_at DESC').all() as { id: string }[];
    this.queue.push(...ids.map((r) => r.id));
    void this.work();
  }

  /** Until everything that waits has been read. For tests. */
  async settled() {
    while (this.isBusy || this.queue.length) await new Promise((done) => setTimeout(done, 10));
  }

  private async work() {
    if (this.isBusy) return;
    this.isBusy = true;
    for (let id = this.queue.shift(); id !== undefined; id = this.queue.shift()) {
      const file = this.db.prepare('SELECT id, name, type FROM files WHERE id = ?').get(id) as { id: string; name: string; type: string } | undefined;
      if (!file || this.db.prepare('SELECT 1 FROM file_texts WHERE file_id = ?').get(id)) continue;
      let text = '';
      try {
        text = await extractText(this.pathOf(id), file.name, file.type);
      } catch (e) {
        console.error(`파일 내용을 읽지 못했습니다: ${file.name}`, (e as Error).message);
      }
      // The file may have gone while it was being read.
      if (this.db.prepare('SELECT 1 FROM files WHERE id = ?').get(id)) {
        this.db.prepare('INSERT OR REPLACE INTO file_texts (file_id, text) VALUES (?, ?)').run(id, text);
      }
      await new Promise((done) => setImmediate(done)); // lets requests through between files
    }
    this.isBusy = false;
  }
}
