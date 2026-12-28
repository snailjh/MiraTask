import { t as translate } from './i18n.ts';
/**
 * The files of a zip or of a folder the user picked, by their path inside it with `/` between folders. A zip is read
 * where it lies, a part at a time, so that one of a few GB is never all in memory.
 */
export type Entry = { path: string; size: number; blob: () => Promise<Blob> };

export class ZipError extends Error {}

const u16 = (v: DataView, at: number) => v.getUint16(at, true);
const u32 = (v: DataView, at: number) => v.getUint32(at, true);
const view = async (file: Blob, start: number, end: number) => new DataView(await file.slice(start, end).arrayBuffer());

/** Names in zips made on Windows without the UTF-8 flag are mostly in the Korean code page. */
const nameOf = (bytes: Uint8Array, isUtf8: boolean) => {
  if (isUtf8) return new TextDecoder().decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('euc-kr').decode(bytes);
  }
};

export async function readZip(file: Blob): Promise<Entry[]> {
  // The end record is in the last 22 bytes, after a comment of up to 64 KB.
  const tailStart = Math.max(0, file.size - 22 - 0xffff);
  const tail = await view(file, tailStart, file.size);
  let end = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--)
    if (u32(tail, i) === 0x06054b50) {
      end = i;
      break;
    }
  if (end < 0) throw new ZipError(translate("zip 파일이 아니거나 끝까지 받지 못한 파일입니다."));
  const count = u16(tail, end + 10);
  const centralSize = u32(tail, end + 12);
  const centralAt = u32(tail, end + 16);
  if (count === 0xffff || centralAt === 0xffffffff) throw new ZipError(translate("4GB가 넘는 zip은 읽을 수 없습니다. 압축을 풀어 폴더로 골라 주세요."));
  const dir = await view(file, centralAt, centralAt + centralSize);
  const entries: Entry[] = [];
  for (let at = 0, n = 0; n < count; n++) {
    if (at + 46 > dir.byteLength || u32(dir, at) !== 0x02014b50) throw new ZipError(translate("zip 파일의 목록이 깨졌습니다."));
    const flags = u16(dir, at + 8);
    const method = u16(dir, at + 10);
    const packed = u32(dir, at + 20);
    const size = u32(dir, at + 24);
    const nameLength = u16(dir, at + 28);
    const skip = nameLength + u16(dir, at + 30) + u16(dir, at + 32);
    const local = u32(dir, at + 42);
    const path = nameOf(new Uint8Array(dir.buffer, at + 46, nameLength), (flags & 0x0800) !== 0).replace(/\\/g, '/');
    at += 46 + skip;
    if (path.endsWith('/')) continue;
    if (flags & 1) throw new ZipError(translate("암호가 걸린 zip은 읽을 수 없습니다."));
    if (method !== 0 && method !== 8) throw new ZipError(translate("이 방식으로 압축된 zip은 읽을 수 없습니다({0}).", { 0: method }));
    entries.push({
      path,
      size,
      blob: async () => {
        const head = await view(file, local, local + 30);
        if (u32(head, 0) !== 0x04034b50) throw new ZipError(translate("zip 파일 안의 파일이 깨졌습니다: ") + path);
        const start = local + 30 + u16(head, 26) + u16(head, 28);
        const data = file.slice(start, start + packed);
        if (method === 0) return data;
        const out = await new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
        if (out.size !== size) throw new ZipError(translate("zip 파일 안의 파일을 풀지 못했습니다: ") + path);
        return out;
      },
    });
  }
  return entries;
}

/** The files of a folder picked with `webkitdirectory`. */
export const readFolder = (files: FileList | File[]): Entry[] =>
  [...files].map((f) => ({ path: (f.webkitRelativePath || f.name).replace(/\\/g, '/'), size: f.size, blob: async () => f }));
