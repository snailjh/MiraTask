import { seenCards } from './access.ts';
import type { Ctx } from './ctx.ts';
import type { MailSwitch } from './mail.ts';

/** How often it looks whether the mail of the day is due. */
const CHECK = 10 * 60 * 1000;
/** From when in the morning, by the clock of the server, on a weekday. */
export const MAIL_HOUR = 9;
/** The most notices told in one mail; the rest are counted. */
const LISTED = 20;

const WHAT_KO: Record<string, string> = { comment: '댓글에서 나를 언급', body: '본문에서 나를 언급', assigned: '나에게 카드를 맡김', reply: '내 요청에 답함', ready: '내 차례가 됨' };
const WHAT_EN: Record<string, string> = { comment: 'mentioned you in a comment', body: 'mentioned you in a card', assigned: 'gave you a card', reply: 'answered you', ready: 'your step is ready' };

type Row = { id: number; kind: string; actor: string; number: number; title: string; board_id: number; board: string; created_at: string };

/**
 * 알림 메일: once a weekday morning, to who chose it under 계정 설정, the notices they have not read since the last one.
 * Only where the server sends mail, and so has an address of its own. Links go to where the team last logged in from,
 * or to PUBLIC_URL.
 */
export function makeNoticeMail(x: Ctx, mail: MailSwitch, publicUrl = process.env.PUBLIC_URL?.trim()) {
  const { all, get, run } = x;

  /** Where the page is, for the links. */
  const origin = () => (publicUrl || get<{ value: string }>("SELECT value FROM settings WHERE key = 'origin'")?.value || '').replace(/\/$/, '');

  function unread(userId: number, since: string) {
    const seen = seenCards(userId);
    return all<Row>(
      `SELECT n.id, n.kind, a.name AS actor, c.number, c.title, c.board_id, b.name AS board, n.created_at
       FROM notices n JOIN users a ON a.id = n.actor_id JOIN cards c ON c.id = n.card_id JOIN boards b ON b.id = c.board_id
       WHERE n.user_id = ? AND n.is_read = 0 AND n.is_done = 0 AND n.created_at > ? AND ${seen.sql}
       ORDER BY n.id DESC`,
      userId, since, ...seen.args,
    );
  }

  function letter(name: string, rows: Row[], isKo: boolean) {
    const home = origin();
    const lines = rows.slice(0, LISTED).map((r) => {
      const what = (isKo ? WHAT_KO : WHAT_EN)[r.kind] ?? r.kind;
      const link = home ? `\n  ${home}/b/${r.board_id}/${r.number}` : '';
      return isKo ? `- ${r.actor}님이 ${what}: ${r.board} #${r.number} ${r.title}${link}` : `- ${r.actor} ${what}: ${r.board} #${r.number} ${r.title}${link}`;
    });
    const more = rows.length - LISTED;
    const text = isKo
      ? [
          `${name}님, 읽지 않은 알림이 ${rows.length}개 있습니다.`, '', ...lines,
          ...(more > 0 ? ['', `그 밖에 ${more}개가 더 있습니다.`] : []), '',
          ...(home ? [`모두 보기: ${home}`, ''] : []),
          '이 메일은 계정 설정 › 화면 › 알림 메일에서 끌 수 있습니다.', '', '- Mira Task',
        ]
      : [
          `${name}, you have ${rows.length} unread notices.`, '', ...lines,
          ...(more > 0 ? ['', `and ${more} more.`] : []), '',
          ...(home ? [`See them all: ${home}`, ''] : []),
          'You can turn this mail off under Account settings › Appearance › Notice mail.', '', '- Mira Task',
        ];
    return { subject: isKo ? `[Mira Task] 읽지 않은 알림 ${rows.length}개` : `[Mira Task] ${rows.length} unread notices`, text: text.join('\n') };
  }

  /** Sends the mail of the day to each who is due. How many were sent. */
  async function sendDue(at = new Date()) {
    if (!mail.isOn()) return 0;
    const day = at.getDay();
    if (day === 0 || day === 6 || at.getHours() < MAIL_HOUR) return 0;
    const morning = new Date(at.getFullYear(), at.getMonth(), at.getDate(), MAIL_HOUR).toISOString();
    const due = all<{ id: number; name: string; email: string; language: string | null; sent_at: string | null }>(
      `SELECT u.id, u.name, u.email, json_extract(u.settings, '$.language') AS language, m.sent_at
       FROM users u LEFT JOIN notice_mails m ON m.user_id = u.id
       WHERE u.active = 1 AND u.is_agent = 0 AND u.email <> '' AND json_extract(u.settings, '$.noticeMail') = 1
         AND (m.sent_at IS NULL OR m.sent_at < ?)`,
      morning,
    );
    let sent = 0;
    for (const u of due) {
      // Since the last mail; the first one tells of the last day.
      const rows = unread(u.id, u.sent_at ?? new Date(at.getTime() - 86_400_000).toISOString());
      // Noted before it is sent, so that a mail that fails is not sent again every ten minutes.
      run('INSERT INTO notice_mails (user_id, sent_at) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET sent_at = excluded.sent_at', u.id, at.toISOString());
      if (!rows.length) continue;
      const { subject, text } = letter(u.name, rows, !u.language || u.language === 'auto' || u.language === 'ko');
      try {
        await mail.send(u.email, subject, text);
        sent++;
      } catch (e) {
        console.error('알림 메일', u.id, e instanceof Error ? e.message : e);
      }
    }
    return sent;
  }

  return {
    sendDue,
    start() {
      // Mail may be set up later, in the page: it looks all the same, and sends nothing while there is none.
      const tick = () => void sendDue().catch((e) => console.error('알림 메일', e));
      setTimeout(tick, 30_000).unref();
      setInterval(tick, CHECK).unref();
    },
  };
}
