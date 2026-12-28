import { messages } from './i18n.ts';
/** A kind of file, as people tell them apart: its name and the color it usually has. */
interface FileKind {
  name: string;
  color: string;
}

const KINDS: [FileKind, string[]][] = messages([
  [{ name: 'PDF', color: '#e5483f' }, ['pdf']],
  [{ name: '문서', color: '#2f6fe4' }, ['doc', 'docx', 'odt', 'rtf', 'pages']],
  [{ name: '한글 문서', color: '#1f9bd8' }, ['hwp', 'hwpx']],
  [{ name: '표', color: '#1f9d55' }, ['xls', 'xlsx', 'xlsm', 'csv', 'tsv', 'ods', 'numbers', 'cell']],
  [{ name: '발표 자료', color: '#ef7d22' }, ['ppt', 'pptx', 'key', 'odp', 'show']],
  [{ name: '압축 파일', color: '#d3a00f' }, ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'alz', 'egg']],
  [{ name: '소리', color: '#8e5cd9' }, ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'wma', 'aiff']],
  [{ name: '영상', color: '#e0478f' }, ['mp4', 'mov', 'avi', 'mkv', 'webm', 'm4v', 'wmv']],
  [{ name: '그림', color: '#14a39a' }, ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'heic', 'heif', 'tif', 'tiff', 'bmp', 'psd', 'ai', 'sketch', 'fig']],
  [{ name: '코드', color: '#5f6b7a' }, ['js', 'ts', 'tsx', 'jsx', 'py', 'java', 'kt', 'swift', 'c', 'h', 'cpp', 'cs', 'go', 'rs', 'rb', 'php', 'html', 'css', 'json', 'xml', 'yml', 'yaml', 'sh', 'sql']],
  [{ name: '글', color: '#7d8896' }, ['txt', 'md', 'log']],
]);
const BY_EXTENSION = new Map(KINDS.flatMap(([kind, extensions]) => extensions.map((e) => [e, kind] as const)));
const OTHER: FileKind = messages({ name: '파일', color: '#97a1ad' });

/** What kind a file is, by the end of its name or else by its type, and the letters to write on its icon. */
export function fileKind(name: string, type: string): FileKind & { label: string } {
  const extension = /\.([a-z0-9]{1,8})$/i.exec(name)?.[1].toLowerCase();
  const known = extension && BY_EXTENSION.get(extension);
  if (known) return { ...known, label: extension.toUpperCase() };
  const [group, sub = ''] = type.split('/');
  const byType = sub === 'pdf' ? 'pdf' : { image: 'png', audio: 'mp3', video: 'mp4', text: 'txt' }[group];
  const kind = byType ? BY_EXTENSION.get(byType)! : OTHER;
  const label = (extension ?? (byType && sub.replace(/^x-/, '').split(/[.+-]/)[0]) ?? '').toUpperCase().slice(0, 4);
  return { ...kind, label: label || 'FILE' };
}

/**
 * A sheet of paper with a folded corner and a band in the kind's color that names the extension, the way file
 * managers show documents. It looks the same on every computer, and borrows no program's logo.
 */
export function FileKindIcon({ name, type }: { name: string; type: string }) {
  const { name: kind, color, label } = fileKind(name, type);
  const text = label.slice(0, 4);
  return (
    <svg className="file-sheet" viewBox="0 0 28 34" width="28" height="34" role="img" aria-label={kind}>
      <path className="file-sheet-paper" d="M5 1.5h13.5l7 7V31a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 31V3A1.5 1.5 0 0 1 5 1.5z" />
      <path className="file-sheet-fold" d="M18.5 1.5V7a1.5 1.5 0 0 0 1.5 1.5h5.5" />
      <path className="file-sheet-lines" d="M8 8.5h7M8 12h13" />
      <rect x="1" y="17" width="23" height="10" rx="2" fill={color} />
      <text x="12.5" y="24.6" textAnchor="middle" {...(text.length > 3 && { textLength: 19, lengthAdjust: 'spacingAndGlyphs' })}>
        {text}
      </text>
    </svg>
  );
}
