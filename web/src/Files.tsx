import { t as tr } from './i18n.ts';
import { LoaderCircle, Paperclip, Plus } from 'lucide-react';
import { FileKindIcon } from './fileKinds.tsx';
import { useRef } from 'react';
import { isPicture, type FileInfo } from '../../shared/types.ts';
import type { RichNode } from '../../shared/richText.ts';
import { useAction } from './api.ts';
import { formatSize } from './format.ts';
import { ConfirmButton, PartHead } from './ui.tsx';
import { useUploads } from './uploads.ts';

/** Everything attached to the open card, also the pictures in its body. */
export function Files(props: { cardId: number; files: FileInfo[]; body: RichNode | null; onAttach: (file: File) => Promise<unknown>; isReadOnly?: boolean }) {
  const { cardId, files, body } = props;
  const action = useAction();
  const uploads = useUploads(cardId);
  const picker = useRef<HTMLInputElement>(null);
  const bodyJson = JSON.stringify(body);
  return (
    <section className="file-section" data-section="files" aria-label={tr("첨부파일")}>
      <PartHead name={tr("첨부파일")} Icon={Paperclip} count={files.length + uploads.length > 0 && String(files.length)}>
        {!props.isReadOnly && <button className="icon-button" aria-label={tr("파일 추가")} title={tr("파일 추가")} onClick={() => picker.current!.click()}><Plus size={16} /></button>}
      </PartHead>
      <ul>
        {files.map((f) => {
          const opens = isPicture(f.type) || f.type === 'application/pdf';
          return (
            <li key={f.id}>
              <a href={`/api/files/${f.id}`} target={opens ? '_blank' : undefined} rel="noreferrer" draggable={false}>
                <span className="file-icon">
                  {isPicture(f.type) ? <img src={`/api/files/${f.id}`} alt="" loading="lazy" draggable={false} /> : <FileKindIcon name={f.name} type={f.type} />}
                </span>
                <span className="file-name">{f.name}</span>
              </a>
              <span className="muted">{formatSize(f.size)}</span>
              {!props.isReadOnly && (
                <ConfirmButton
                  className="link"
                  aria-label={tr("{0} 삭제", { 0: f.name })}
                  confirmText={bodyJson.includes(f.id) ? tr("본문에서도 삭제") : tr("정말 삭제")}
                  onConfirm={() => action.mutate({ method: 'DELETE', path: `/files/${f.id}` })}
                >{tr("삭제")}</ConfirmButton>
              )}
            </li>
          );
        })}
        {uploads.map((u) => (
          <li key={u.id}>
            <span className="file-icon"><LoaderCircle size={18} className="spin" /></span>
            <span className="file-name">{u.name}</span>
            <span className="muted">{u.percent}%</span>
          </li>
        ))}
      </ul>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        aria-label={tr("추가할 파일")}
        onChange={async (e) => {
          const chosen = [...e.target.files!];
          e.target.value = ''; // so the same file can be chosen again
          for (const file of chosen) await props.onAttach(file);
        }}
      />
    </section>
  );
}
