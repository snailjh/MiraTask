import type { BackupPlace } from '../../shared/types.ts';
import { t as tr } from './i18n.ts';

/** What is wrong with a place backups go to, if anything: the top bar marks 관리 for it. */
export function backupTrouble({ error, last }: BackupPlace): string | null {
  if (error) return error;
  if (!last) return tr("아직 백업이 없습니다. 서버를 켜고 30초쯤 뒤에 처음으로 백업합니다.");
  const days = Math.floor((Date.now() - Date.parse(last.at)) / 86_400_000);
  return days >= 2 ? tr("{0}일 동안 백업하지 못했습니다.", { 0: days }) : null;
}
