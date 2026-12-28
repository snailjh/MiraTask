import { serverText, t as translate } from './i18n.ts';
import { useSyncExternalStore } from 'react';
import { MAX_FILE_MB, type FileInfo } from '../../shared/types.ts';
import { refreshAfterChange } from './api.ts';
import { toast } from './ui.tsx';

interface Upload {
  id: number;
  cardId: number;
  name: string;
  /** From 0 to 100. */
  percent: number;
}

// Kept outside the panel, so that uploads go on when the card is closed.
let uploads: Upload[] = [];
const listeners = new Set<() => void>();
const set = (next: Upload[]) => {
  uploads = next;
  listeners.forEach((l) => l());
};
let nextId = 1;

export const useUploads = (cardId: number) =>
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => uploads,
  ).filter((u) => u.cardId === cardId);

/** Attaches a file to a card. Shows any error, and gives null then. */
export async function upload(cardId: number, file: File): Promise<FileInfo | null> {
  if (file.size > MAX_FILE_MB * 1024 * 1024) {
    toast(translate("{0}: {1}MB까지 올릴 수 있습니다.", { 0: file.name, 1: MAX_FILE_MB }));
    return null;
  }
  const id = nextId++;
  set([...uploads, { id, cardId, name: file.name, percent: 0 }]);
  try {
    // fetch cannot tell how much has been sent.
    const request = new XMLHttpRequest();
    request.open('POST', `/api/cards/${cardId}/files?name=${encodeURIComponent(file.name)}`);
    request.setRequestHeader('x-mira', '1');
    request.responseType = 'json';
    request.upload.onprogress = (e) =>
      set(uploads.map((u) => (u.id === id ? { ...u, percent: Math.floor((e.loaded / (e.total || 1)) * 100) } : u)));
    await new Promise<void>((done) => {
      request.onloadend = () => done();
      request.send(file);
    });
    if (request.status !== 201) throw new Error(serverText(request.response, "올리지 못했습니다. 네트워크를 확인해 주세요."));
    return request.response as FileInfo;
  } catch (e) {
    toast(`${file.name}: ${(e as Error).message}`);
    return null;
  } finally {
    await refreshAfterChange();
    set(uploads.filter((u) => u.id !== id));
  }
}

const PORTRAIT = 256; // px, enough for the largest place it is shown at

/** Makes a small square JPEG of any picture the browser can show. Fails for other files. */
export async function toPortrait(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    const side = Math.min(width, height);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = PORTRAIT;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#fff'; // JPEG has no transparency
    context.fillRect(0, 0, PORTRAIT, PORTRAIT);
    context.imageSmoothingQuality = 'high';
    // In upright photos the face is above the middle.
    context.drawImage(image, (width - side) / 2, (height - side) / 3, side, side, 0, 0, PORTRAIT, PORTRAIT);
    return await new Promise((done, fail) => canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error())), 'image/jpeg', 0.9));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Set while something from this very page is being dragged. Browsers offer pictures on a page as files, too. */
let isOurs = false;
addEventListener('dragstart', () => (isOurs = true), true);
addEventListener('dragend', () => (isOurs = false), true);

/** Whether files from outside are being dragged. */
export const hasFiles = (e: DragEvent) => !isOurs && !!e.dataTransfer?.types.includes('Files');

/** The files that were dropped or pasted, without folders. */
export function filesIn(data: DataTransfer): File[] {
  const isFolder = [...data.items].filter((i) => i.kind === 'file').map((i) => !!i.webkitGetAsEntry()?.isDirectory);
  if (isFolder.includes(true)) toast(translate("폴더는 올릴 수 없습니다. 압축 파일로 묶어 올려 주세요."));
  return [...data.files].filter((_, i) => !isFolder[i]);
}
